"use strict";
// Continuum GPU path tracer (WebGL2).
// Runs the same light transport as render-kernel.js — BVH traversal, Lambert + GGX
// (visible-normal sampling), glass, emission, next-event estimation with one light
// picked by power, environment, thin-lens depth of field, Russian roulette — in a
// fragment shader, one sample per pixel per pass. Sums accumulate in four float
// render targets (beauty + coverage, albedo + luminance², normal + depth, object ID +
// sample count) that read back into an ordinary kernel frame, so tone mapping,
// passes, EXR, denoising and batch output are shared with the CPU renderer.
// Scene data travels in float textures: triangles (7 texels each), BVH nodes (2),
// materials (3), lights (4) and object ID colours (1).
(function continuumRenderGpu(root) {
  const K = root.ContinuumRenderKernel || (typeof require === "function" ? require("./render-kernel.js") : null);
  const TEX_W = 2048;
  const MAX_STACK = 64;

  const VERT = `#version 300 es
in vec2 aPos;
void main() { gl_Position = vec4(aPos, 0.0, 1.0); }`;

  const FRAG = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;

uniform sampler2D uTri, uNode, uMat, uObj, uLight, uAttr, uImg;
uniform sampler2D uPrev0, uPrev1, uPrev2, uPrev3;
uniform int uTexW, uNodeCount, uLightCount, uSample, uSeed, uMaxBounces, uEnvMode, uTransparent;
uniform float uTotalPower, uClamp, uEnvIntensity, uTanH, uAspect, uLensRadius, uFocusDistance, uRayEps;
uniform vec2 uRes;
uniform vec3 uEye, uForward, uRight, uUp, uEnvColor;

layout(location = 0) out vec4 o0;
layout(location = 1) out vec4 o1;
layout(location = 2) out vec4 o2;
layout(location = 3) out vec4 o3;

const float PI = 3.14159265358979;
const float INV_PI = 0.318309886183791;
const float LIGHT_REF2 = 22500.0; // (150 mm)^2
const float INF = 1e30;

vec4 fetch(sampler2D s, int i) { return texelFetch(s, ivec2(i % uTexW, i / uTexW), 0); }

// ---- random numbers: the kernel's PCG hash ----
uint rngState;
uint pcg(uint v) {
  uint state = v * 747796405u + 2891336453u;
  uint word = ((state >> ((state >> 28u) + 4u)) ^ state) * 277803737u;
  return (word >> 22u) ^ word;
}
float rnd() { rngState = pcg(rngState); return float(rngState) / 4294967296.0; }

float lum(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }

void basis(vec3 n, out vec3 t, out vec3 b) {
  float s = n.z >= 0.0 ? 1.0 : -1.0;
  float a = -1.0 / (s + n.z);
  float bb = n.x * n.y * a;
  t = vec3(1.0 + s * n.x * n.x * a, s * bb, -s * n.x);
  b = vec3(bb, s + n.y * n.y * a, -n.y);
}

// ---- intersection ----
float rayBox(vec3 lo, vec3 hi, vec3 o, vec3 inv, float tMax) {
  vec3 t0 = (lo - o) * inv, t1 = (hi - o) * inv;
  vec3 tmin3 = min(t0, t1), tmax3 = max(t0, t1);
  float tmin = max(max(tmin3.x, tmin3.y), tmin3.z);
  float tmax = min(min(tmax3.x, tmax3.y), tmax3.z);
  return (tmax >= max(tmin, 0.0) && tmin < tMax) ? tmin : INF;
}

// Returns t (INF = miss); tri, u, v through out params.
float intersect(vec3 o, vec3 d, float tMax, bool anyHit, out int triOut, out float uOut, out float vOut) {
  triOut = -1; uOut = 0.0; vOut = 0.0;
  if (uNodeCount == 0) return INF;
  vec3 inv = 1.0 / d;
  float best = tMax;
  int stackN[${MAX_STACK}];
  float stackT[${MAX_STACK}];
  int sp = 0;
  float rootT = rayBox(fetch(uNode, 0).xyz, fetch(uNode, 1).xyz, o, inv, best);
  if (rootT >= INF) return INF;
  stackN[0] = 0; stackT[0] = rootT; sp = 1;
  while (sp > 0) {
    sp--;
    int ni = stackN[sp];
    if (stackT[sp] >= best) continue;
    vec4 a = fetch(uNode, ni * 2), bnode = fetch(uNode, ni * 2 + 1);
    int count = int(bnode.w + 0.5);
    if (count > 0) {
      int first = int(a.w + 0.5);
      for (int k = first; k < first + count; k++) {
        vec3 v0 = fetch(uTri, k * 7).xyz, e1 = fetch(uTri, k * 7 + 1).xyz, e2 = fetch(uTri, k * 7 + 2).xyz;
        vec3 p = cross(d, e2);
        float det = dot(e1, p);
        if (abs(det) < 1e-12) continue;
        float id = 1.0 / det;
        vec3 tv = o - v0;
        float u = dot(tv, p) * id;
        if (u < 0.0 || u > 1.0) continue;
        vec3 q = cross(tv, e1);
        float v = dot(d, q) * id;
        if (v < 0.0 || u + v > 1.0) continue;
        float t = dot(e2, q) * id;
        if (t > uRayEps && t < best) {
          best = t; triOut = k; uOut = u; vOut = v;
          if (anyHit) return t;
        }
      }
    } else {
      int left = ni + 1, right = int(a.w + 0.5);
      float tl = rayBox(fetch(uNode, left * 2).xyz, fetch(uNode, left * 2 + 1).xyz, o, inv, best);
      float tr = rayBox(fetch(uNode, right * 2).xyz, fetch(uNode, right * 2 + 1).xyz, o, inv, best);
      if (sp > ${MAX_STACK - 2}) continue; // deeper than any BVH Continuum builds
      if (tl < tr) {
        if (tr < INF) { stackN[sp] = right; stackT[sp] = tr; sp++; }
        stackN[sp] = left; stackT[sp] = tl; sp++;
      } else {
        if (tl < INF) { stackN[sp] = left; stackT[sp] = tl; sp++; }
        if (tr < INF) { stackN[sp] = right; stackT[sp] = tr; sp++; }
      }
    }
  }
  return triOut < 0 ? INF : best;
}

// ---- environment ----
vec3 environment(vec3 d) {
  if (uEnvMode == 0) return vec3(0.0);
  if (uEnvMode == 1) return uEnvColor * uEnvIntensity;
  float y = d.y;
  if (uEnvMode == 2) {
    if (y < 0.0) return vec3(0.16, 0.15, 0.14) * uEnvIntensity * (0.6 + 0.4 * exp(y * 4.0));
    float t = pow(1.0 - y, 3.0);
    return vec3(0.32 + 0.5 * t, 0.48 + 0.4 * t, 0.85 + 0.1 * t) * uEnvIntensity;
  }
  float top = clamp(y, 0.0, 1.0), bottom = clamp(-y, 0.0, 1.0);
  float v = 0.55 + 0.55 * pow(top, 1.5) - 0.35 * pow(bottom, 0.8);
  return vec3(v * 0.97, v, v * 1.03) * uEnvIntensity;
}

// ---- materials ----
struct Mat { vec3 base; float metal; float rough; float alpha2; float transmission; float ior; float f0d; vec3 emission; float emissionStrength; int graph; };
Mat material(int i) {
  vec4 a = fetch(uMat, i * 4), b = fetch(uMat, i * 4 + 1), c = fetch(uMat, i * 4 + 2), e = fetch(uMat, i * 4 + 3);
  Mat m; m.base = a.rgb; m.metal = a.a; m.rough = b.x; m.alpha2 = b.y; m.transmission = b.z; m.ior = b.w; m.f0d = c.x; m.emission = c.yzw;
  m.emissionStrength = e.x; m.graph = int(floor(e.y + 0.5));
  return m;
}

float ggxD(float nh, float a2) { float d = nh * nh * (a2 - 1.0) + 1.0; return a2 / (PI * d * d); }
float smithG1(float nv, float a2) { return (2.0 * nv) / (nv + sqrt(a2 + (1.0 - a2) * nv * nv)); }

vec3 sampleVndf(vec3 wo, float alpha, float r1, float r2) {
  vec3 vh = normalize(vec3(alpha * wo.x, alpha * wo.y, wo.z));
  float lensq = vh.x * vh.x + vh.y * vh.y;
  vec3 T1 = lensq > 0.0 ? vec3(-vh.y, vh.x, 0.0) / sqrt(lensq) : vec3(1.0, 0.0, 0.0);
  vec3 T2 = cross(vh, T1);
  float r = sqrt(r1), phi = 2.0 * PI * r2;
  float t1 = r * cos(phi), t2 = r * sin(phi);
  float s = 0.5 * (1.0 + vh.z);
  t2 = (1.0 - s) * sqrt(max(0.0, 1.0 - t1 * t1)) + s * t2;
  vec3 nh = T1 * t1 + T2 * t2 + vh * sqrt(max(0.0, 1.0 - t1 * t1 - t2 * t2));
  return normalize(vec3(alpha * nh.x, alpha * nh.y, max(1e-6, nh.z)));
}

float specularProbability(Mat m, float cosO) {
  if (m.metal >= 0.999) return 1.0;
  if (m.f0d <= 0.0 && m.metal <= 0.0) return 0.0;
  float f0 = m.f0d * (1.0 - m.metal) + lum(m.base) * m.metal;
  float f = f0 + (1.0 - f0) * pow(1.0 - cosO, 5.0);
  return clamp(f + m.metal * 0.5, 0.08, 0.92);
}

// f(wo, wi) * cos(wi) in .rgb and pdf in .a (local frame, opaque lobes).
vec4 evalOpaque(Mat m, vec3 wo, vec3 wi) {
  if (wi.z <= 0.0 || wo.z <= 0.0) return vec4(0.0);
  vec3 h = normalize(wo + wi);
  vec3 f0 = vec3(m.f0d) + (m.base - vec3(m.f0d)) * m.metal;
  vec3 F = (m.f0d <= 0.0 && m.metal <= 0.0) ? vec3(0.0) : f0 + (1.0 - f0) * pow(1.0 - clamp(dot(wi, h), 0.0, 1.0), 5.0);
  float D = ggxD(h.z, m.alpha2);
  float G = smithG1(wo.z, m.alpha2) * smithG1(wi.z, m.alpha2);
  float spec = (D * G) / (4.0 * wo.z * wi.z);
  vec3 diff = m.base * (1.0 - m.metal) * INV_PI;
  vec3 f = (diff * (1.0 - F) + F * spec) * wi.z;
  float ps = specularProbability(m, wo.z);
  float pdfSpec = (D * smithG1(wo.z, m.alpha2)) / (4.0 * wo.z);
  return vec4(f, ps * pdfSpec + (1.0 - ps) * wi.z * INV_PI);
}

// ---- lights ----
vec3 sampleCone(vec3 axis, float cosMax, float r1, float r2) {
  float cosT = 1.0 - r1 * (1.0 - cosMax), sinT = sqrt(max(0.0, 1.0 - cosT * cosT)), phi = 2.0 * PI * r2;
  vec3 t, b; basis(axis, t, b);
  return t * (cos(phi) * sinT) + b * (sin(phi) * sinT) + axis * cosT;
}
// Returns radiance / pdf; wi and dist through out params.
vec3 sampleLight(int i, vec3 p, out vec3 wi, out float dist) {
  vec4 a = fetch(uLight, i * 4), b = fetch(uLight, i * 4 + 1), c = fetch(uLight, i * 4 + 2), e = fetch(uLight, i * 4 + 3);
  int type = int(a.x + 0.5); // 0 point, 1 spot, 2 directional
  vec3 dir = b.xyz;
  if (type == 2) {
    wi = e.x < 0.99999 ? sampleCone(-dir, e.x, rnd(), rnd()) : -dir;
    dist = INF;
    return c.rgb;
  }
  vec3 target = a.yzw;
  if (b.w > 0.0) {
    float z = 1.0 - 2.0 * rnd(), rr = sqrt(max(0.0, 1.0 - z * z)), phi = 2.0 * PI * rnd();
    target += vec3(rr * cos(phi), rr * sin(phi), z) * b.w;
  }
  vec3 d = target - p;
  dist = length(d);
  wi = d / dist;
  float falloff = LIGHT_REF2 / max(1e-6, dist * dist);
  if (type == 1) {
    float cs = dot(-wi, dir);
    float s = clamp((cs - e.y) / max(1e-6, e.z - e.y), 0.0, 1.0);
    falloff *= s * s * (3.0 - 2.0 * s);
  }
  return c.rgb * falloff;
}

/*GRAPH_CODE*/

vec3 clampLight(vec3 r, int depth) {
  if (uClamp > 0.0 && depth > 0) { float l = max(r.x, max(r.y, r.z)); if (l > uClamp) r *= uClamp / l; }
  return r;
}

void main() {
  vec2 pix = floor(gl_FragCoord.xy);
  int px = int(pix.x), py = int(pix.y); // row py of the texture = image row py (top = 0)
  rngState = pcg(uint(px * 1973 + py * 9277 + uSample * 26699 + uSeed * 101));

  // Camera ray (thin lens when the aperture is open).
  float sx = ((float(px) + rnd()) / uRes.x) * 2.0 - 1.0, sy = 1.0 - ((float(py) + rnd()) / uRes.y) * 2.0;
  vec3 dir = normalize(uForward + uRight * (sx * uTanH * uAspect) + uUp * (sy * uTanH));
  vec3 origin = uEye;
  if (uLensRadius > 0.0) {
    vec3 focusPoint = origin + dir * (uFocusDistance / dot(dir, uForward));
    float r = sqrt(rnd()) * uLensRadius, phi = 2.0 * PI * rnd();
    origin += uRight * (r * cos(phi)) + uUp * (r * sin(phi));
    dir = normalize(focusPoint - origin);
  }
  vec3 camOrigin = origin, camDir = dir;

  vec3 throughput = vec3(1.0), radiance = vec3(0.0);
  bool miss = false, firstSet = false;
  vec3 fAlbedo = vec3(0.0), fNormal = vec3(0.0), fId = vec3(0.0);
  float fDepth = 0.0;
  vec3 o = origin, d = dir;

  for (int depth = 0; depth <= 32; depth++) {
    if (depth > uMaxBounces) break;
    int tri; float hu, hv;
    float t = intersect(o, d, INF, false, tri, hu, hv);
    if (tri < 0) {
      if (depth == 0) { miss = true; if (uTransparent == 1) break; }
      radiance += clampLight(throughput * environment(d), depth);
      break;
    }
    vec3 p = o + d * t;
    vec4 t0 = fetch(uTri, tri * 7), t1 = fetch(uTri, tri * 7 + 1), t2 = fetch(uTri, tri * 7 + 2);
    vec3 ng = fetch(uTri, tri * 7 + 3).xyz;
    float w = 1.0 - hu - hv;
    vec3 ns = normalize(w * fetch(uTri, tri * 7 + 4).xyz + hu * fetch(uTri, tri * 7 + 5).xyz + hv * fetch(uTri, tri * 7 + 6).xyz);
    int matIndex = int(t0.w + 0.5), objIndex = int(t1.w + 0.5), flags = int(t2.w + 0.5);
    bool front = dot((flags & 1) == 1 ? ns : ng, d) < 0.0;
    if (dot(ng, d) > 0.0) ng = -ng;
    if (dot(ns, d) > 0.0) ns = -ns;
    Mat m = material(matIndex);
    /*GRAPH_APPLY*/
    if (depth == 0) {
      firstSet = true; fAlbedo = m.base; fNormal = ns; fId = fetch(uObj, objIndex).rgb;
      fDepth = dot(camOrigin + camDir * t - uEye, uForward);
    }
    if (front && (m.emission.r + m.emission.g + m.emission.b) > 0.0) radiance += clampLight(throughput * m.emission, depth);

    vec3 tb, bb; basis(ns, tb, bb);
    vec3 wo = vec3(dot(-d, tb), dot(-d, bb), dot(-d, ns));
    if (wo.z <= 0.0) wo.z = 1e-4;
    float offs = uRayEps * max(1.0, length(p) * 1e-4);
    vec3 pOff = p + ng * offs;

    // Glass lobe.
    if (m.transmission > 0.0 && rnd() < m.transmission) {
      float eta = front ? 1.0 / m.ior : m.ior;
      vec3 hm = ns;
      if (m.rough > 0.05) { vec3 hl = sampleVndf(wo, sqrt(m.alpha2), rnd(), rnd()); hm = tb * hl.x + bb * hl.y + ns * hl.z; }
      float cosI = clamp(-dot(d, hm), 0.0, 1.0);
      float sin2T = eta * eta * (1.0 - cosI * cosI);
      float f0 = pow((1.0 - m.ior) / (1.0 + m.ior), 2.0);
      float F = sin2T >= 1.0 ? 1.0 : f0 + (1.0 - f0) * pow(1.0 - cosI, 5.0);
      if (rnd() < F) { d = normalize(d + hm * (2.0 * cosI)); o = pOff; }
      else {
        float cosT = sqrt(max(0.0, 1.0 - sin2T));
        d = normalize(d * eta + hm * (eta * cosI - cosT));
        o = p - ng * offs;
        throughput *= m.base;
      }
      continue;
    }

    // Direct light: one light, picked by power.
    if (uLightCount > 0) {
      int pick = 0; float prob = 1.0;
      if (uLightCount > 1) {
        float u = rnd() * uTotalPower, acc = 0.0;
        for (pick = 0; pick < uLightCount - 1; pick++) { acc += fetch(uLight, pick * 4 + 2).w; if (u < acc) break; }
        prob = fetch(uLight, pick * 4 + 2).w / uTotalPower;
      }
      vec3 wi; float dist;
      vec3 Li = sampleLight(pick, p, wi, dist);
      if (dot(wi, ng) > 0.0) {
        vec4 e = evalOpaque(m, wo, vec3(dot(wi, tb), dot(wi, bb), dot(wi, ns)));
        if (e.r + e.g + e.b > 0.0) {
          int st; float su, sv;
          float sh = intersect(pOff, wi, dist >= INF ? INF : dist - uRayEps * 2.0, true, st, su, sv);
          if (st < 0) radiance += clampLight(throughput * e.rgb * Li / prob, depth);
        }
      }
    }

    // Continue by sampling the BSDF.
    float ps = specularProbability(m, wo.z);
    vec3 wiL;
    if (rnd() < ps) { vec3 hl = sampleVndf(wo, sqrt(m.alpha2), rnd(), rnd()); wiL = hl * (2.0 * dot(wo, hl)) - wo; }
    else { float r = sqrt(rnd()), phi = 2.0 * PI * rnd(); wiL = vec3(r * cos(phi), r * sin(phi), sqrt(max(0.0, 1.0 - r * r))); }
    if (wiL.z <= 0.0) break;
    vec4 e = evalOpaque(m, wo, wiL);
    if (!(e.a > 0.0)) break;
    throughput *= e.rgb / e.a;
    vec3 wi = tb * wiL.x + bb * wiL.y + ns * wiL.z;
    if (dot(wi, ng) <= 0.0) break;
    o = pOff; d = wi;
    if (depth >= 3) {
      float q = clamp(max(throughput.r, max(throughput.g, throughput.b)), 0.05, 0.95);
      if (rnd() > q) break;
      throughput /= q;
    }
  }

  ivec2 ip = ivec2(px, py);
  vec4 p0 = texelFetch(uPrev0, ip, 0), p1 = texelFetch(uPrev1, ip, 0), p2 = texelFetch(uPrev2, ip, 0), p3 = texelFetch(uPrev3, ip, 0);
  bool ok = !(any(isnan(radiance)) || any(isinf(radiance)));
  vec3 c = ok ? radiance : vec3(0.0);
  float l = ok ? lum(c) : 0.0;
  o0 = p0 + vec4(c, miss ? 0.0 : 1.0);
  bool hit = !miss && firstSet;
  o1 = p1 + vec4(hit ? fAlbedo : vec3(0.0), l * l);
  o2 = p2 + vec4(hit ? fNormal : vec3(0.0), hit ? fDepth : 0.0);
  o3 = p3 + vec4(hit ? fId : vec3(0.0), 1.0);
}`;

  // ---------- shader graphs → GLSL ----------
  // Each distinct graph becomes a GLSL function with its settings baked in as constants,
  // mirroring render-nodes.js node by node (same integer hash, Perlin, fBm, Voronoi,
  // image sampling with repeat/clip, UDIM and box projection, bump by nudged evaluation).
  const IMG_W = 4096;
  const NOISE_GLSL = `
struct Ctx { vec3 world; vec2 uv; vec3 object; vec3 normal; vec3 objectNormal; vec3 tangent; vec3 bitangent; };
struct GOut { vec3 base; float rough; float metal; float emission; float alpha; int mask; vec2 bump; };
int gTri; float gU, gV; vec3 gP;
float hash3(int x, int y, int z) {
  uint h = (uint(x) * 0x8da6b343u) ^ (uint(y) * 0xd8163841u) ^ (uint(z) * 0xcb1ab31fu);
  h = (h ^ (h >> 15u)) * 0x2c1b3c6du;
  h = (h ^ (h >> 12u)) * 0x297a2d39u;
  return float(h ^ (h >> 15u)) / 4294967296.0;
}
const vec3 GRAD[12] = vec3[12](vec3(1,1,0), vec3(-1,1,0), vec3(1,-1,0), vec3(-1,-1,0), vec3(1,0,1), vec3(-1,0,1), vec3(1,0,-1), vec3(-1,0,-1), vec3(0,1,1), vec3(0,-1,1), vec3(0,1,-1), vec3(0,-1,-1));
float fadeN(float t) { return t * t * t * (t * (t * 6.0 - 15.0) + 10.0); }
float gradN(ivec3 c, vec3 d) { int k = min(11, int(floor(hash3(c.x, c.y, c.z) * 12.0))); return dot(GRAD[k], d); }
float perlin(vec3 p) {
  vec3 fl = floor(p); ivec3 i = ivec3(fl); vec3 f = p - fl;
  float u = fadeN(f.x), v = fadeN(f.y), w = fadeN(f.z);
  float x00 = mix(gradN(i, f), gradN(i + ivec3(1,0,0), f - vec3(1,0,0)), u);
  float x10 = mix(gradN(i + ivec3(0,1,0), f - vec3(0,1,0)), gradN(i + ivec3(1,1,0), f - vec3(1,1,0)), u);
  float x01 = mix(gradN(i + ivec3(0,0,1), f - vec3(0,0,1)), gradN(i + ivec3(1,0,1), f - vec3(1,0,1)), u);
  float x11 = mix(gradN(i + ivec3(0,1,1), f - vec3(0,1,1)), gradN(i + ivec3(1,1,1), f - vec3(1,1,1)), u);
  return mix(mix(x00, x10, v), mix(x01, x11, v), w);
}
float fbm(vec3 p, int octaves, float roughness) {
  float sum = 0.0, amp = 1.0, nrm = 0.0, f = 1.0;
  for (int i = 0; i < 10; i++) { if (i >= octaves) break; sum += amp * perlin(p * f); nrm += amp; amp *= roughness; f *= 2.0; }
  return clamp(0.5 + 0.5 * (sum / nrm) * 1.4, 0.0, 1.0);
}
void voronoiN(vec3 p, out float dist, out vec3 col) {
  ivec3 b = ivec3(floor(p)); float best = 1e30; ivec3 cell = b;
  for (int i = -1; i <= 1; i++) for (int j = -1; j <= 1; j++) for (int k = -1; k <= 1; k++) {
    ivec3 c = b + ivec3(i, j, k);
    vec3 fp = vec3(c) + vec3(hash3(c.x, c.y, c.z), hash3(c.x + 17, c.y, c.z), hash3(c.x, c.y + 31, c.z));
    float d = length(fp - p);
    if (d < best) { best = d; cell = c; }
  }
  dist = best;
  col = vec3(hash3(cell.x, cell.y, cell.z + 101), hash3(cell.x + 7, cell.y, cell.z + 13), hash3(cell.x, cell.y + 3, cell.z + 57));
}
float srgbDecode(float v) { v = clamp(v, 0.0, 1.0); return v <= 0.04045 ? v / 12.92 : pow((v + 0.055) / 1.055, 2.4); }
int wrapI(int i, int n) { return int(float(i) - float(n) * floor(float(i) / float(n))); }
vec4 atlasAt(int off, int w, int h, int ix, int iy) { int k = off + wrapI(iy, h) * w + wrapI(ix, w); return texelFetch(uImg, ivec2(k % ${IMG_W}, k / ${IMG_W}), 0); }
vec4 sampleImg(int off, int w, int h, float u, float v, bool closest, bool clip) {
  if (clip && (u < 0.0 || u > 1.0 || v < 0.0 || v > 1.0)) return vec4(0.0);
  float x = fract(u) * float(w) - 0.5, y = (1.0 - fract(v)) * float(h) - 0.5;
  if (closest) return atlasAt(off, w, h, int(floor(x + 0.5)), int(floor(y + 0.5)));
  float x0 = floor(x), y0 = floor(y), tx = x - x0, ty = y - y0;
  int ix = int(x0), iy = int(y0);
  vec4 a = atlasAt(off, w, h, ix, iy), b = atlasAt(off, w, h, ix + 1, iy), c = atlasAt(off, w, h, ix, iy + 1), e = atlasAt(off, w, h, ix + 1, iy + 1);
  return mix(mix(a, b, tx), mix(c, e, tx), ty);
}
// Surface point context for the current hit, and the same point nudged along the surface.
vec2 attrUv(float bu, float bv) {
  vec4 a = fetch(uAttr, gTri * 4), b = fetch(uAttr, gTri * 4 + 1);
  float w = 1.0 - bu - bv;
  return vec2(w * a.x + bu * a.z + bv * b.x, w * a.y + bu * a.w + bv * b.y);
}
vec3 attrLocal(float bu, float bv) {
  vec4 b = fetch(uAttr, gTri * 4 + 1), c = fetch(uAttr, gTri * 4 + 2), d = fetch(uAttr, gTri * 4 + 3);
  vec3 l0 = vec3(b.z, b.w, c.x), l1 = c.yzw, l2 = d.xyz;
  return (1.0 - bu - bv) * l0 + bu * l1 + bv * l2;
}
Ctx makeCtx(int tri, float u, float v, vec3 p, vec3 ns, vec3 ngRaw) {
  gTri = tri; gU = u; gV = v; gP = p;
  int flags = int(fetch(uTri, tri * 7 + 2).w + 0.5);
  Ctx c; c.world = p; c.normal = ns;
  c.uv = (flags & 2) != 0 ? attrUv(u, v) : vec2(0.0);
  c.object = (flags & 4) != 0 ? attrLocal(u, v) : p;
  c.objectNormal = ngRaw;
  if ((flags & 4) != 0) { vec3 l0 = attrLocal(0.0, 0.0), l1 = attrLocal(1.0, 0.0), l2 = attrLocal(0.0, 1.0); c.objectNormal = normalize(cross(l1 - l0, l2 - l0)); }
  basis(ns, c.tangent, c.bitangent);
  return c;
}
Ctx nudgeCtx(Ctx c, int axis, float h) {
  vec3 e1 = fetch(uTri, gTri * 7 + 1).xyz, e2 = fetch(uTri, gTri * 7 + 2).xyz;
  vec3 d = (axis == 0 ? c.tangent : c.bitangent) * h;
  float e11 = dot(e1, e1), e12 = dot(e1, e2), e22 = dot(e2, e2), det = e11 * e22 - e12 * e12;
  if (det == 0.0) det = 1e-12;
  float d1 = dot(d, e1), d2 = dot(d, e2);
  float du = (e22 * d1 - e12 * d2) / det, dv = (e11 * d2 - e12 * d1) / det;
  int flags = int(fetch(uTri, gTri * 7 + 2).w + 0.5);
  Ctx n = c; n.world = gP + d;
  n.uv = (flags & 2) != 0 ? attrUv(gU + du, gV + dv) : vec2(0.0);
  n.object = (flags & 4) != 0 ? attrLocal(gU + du, gV + dv) : n.world;
  return n;
}
`;

  const srgbLin = v => { v = Math.min(1, Math.max(0, Number(v) || 0)); return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
  const hexOrArray = (c, fallback) => {
    if (Array.isArray(c)) return c.slice(0, 3).map(srgbLin);
    if (typeof c === "string" && /^#?[0-9a-f]{6}$/i.test(c)) { const h = c.replace("#", ""); return [0, 2, 4].map(i => srgbLin(parseInt(h.slice(i, i + 2), 16) / 255)); }
    return fallback;
  };
  const glf = x => { const v = Number(x); if (!Number.isFinite(v)) return "0.0"; const t = String(v); return /[.e]/.test(t) ? t : `${t}.0`; };
  const v3 = a => `vec3(${glf(a[0])}, ${glf(a[1])}, ${glf(a[2])})`;
  const OUT_KIND = {
    texcoord: { object: "v", world: "v", uv: "v", normal: "v" }, rgb: { color: "v" }, value: { value: "f" }, mapping: { vector: "v" },
    checker: { color: "v", fac: "f" }, noise: { fac: "f", color: "v" }, voronoi: { distance: "f", color: "v" }, wave: { fac: "f" }, gradient: { fac: "f" },
    image: { color: "v", alpha: "f" }, colorRamp: { color: "v", alpha: "f" }, mix: { color: "v" }, math: { value: "f" }, invert: { color: "v" }, bump: { normal: "v" }
  };
  const convert = (expr, from, to) => (to === "value" ? (from === "f" ? expr : `lum(${expr})`) : (from === "f" ? `vec3(${expr})` : expr));

  // images: { slots: Map(hash -> { off, w, h }) } — filled as graphs reference images.
  function graphGlsl(graph, gi, images) {
    const Nodes = root.ContinuumRenderNodes || (typeof require === "function" ? require("./render-nodes.js") : null);
    const NODES = Nodes.NODES;
    const nodes = graph.nodes, ids = Object.keys(nodes);
    const nm = id => `g${gi}n${ids.indexOf(id)}`;
    const linkTo = new Map();
    for (const l of graph.links || []) linkTo.set(`${l.to[0]}:${l.to[1]}`, l.from);
    const outId = ids.find(id => nodes[id].type === "output");
    const helpers = [];

    // Code for every node feeding `targets` ([nodeId, ...]), in dependency order.
    function emit(targets) {
      const done = new Set(), lines = [];
      const visit = id => {
        if (done.has(id)) return;
        done.add(id);
        const node = nodes[id], def = NODES[node.type];
        for (const name of Object.keys(def.inputs)) { const from = linkTo.get(`${id}:${name}`); if (from) visit(from[0]); }
        if (node.type !== "output") lines.push(...nodeCode(id));
      };
      targets.forEach(visit);
      return lines;
    }
    function input(id, name, kind) {
      const node = nodes[id], from = linkTo.get(`${id}:${name}`);
      if (from) return { expr: convert(`${nm(from[0])}_${from[1]}`, OUT_KIND[nodes[from[0]].type]?.[from[1]] || "v", kind), linked: true };
      const p = node.params || {};
      if (p[name] != null) return { expr: kind === "color" ? v3(hexOrArray(p[name], [0.5, 0.5, 0.5])) : kind === "vector" ? (Array.isArray(p[name]) ? v3(p[name]) : "vec3(0.0)") : glf(Number(p[name]) || 0), linked: false };
      if (kind === "vector") return { expr: node.type === "image" ? "vec3(C.uv, 0.0)" : "C.object", linked: false };
      return { expr: kind === "color" ? "vec3(0.5)" : "0.0", linked: false };
    }
    function nodeCode(id) {
      const node = nodes[id], p = node.params || {}, X = nm(id), L = [];
      const V = () => input(id, "vector", "vector").expr;
      switch (node.type) {
        case "texcoord": L.push(`vec3 ${X}_object = C.object; vec3 ${X}_world = C.world; vec3 ${X}_uv = vec3(C.uv, 0.0); vec3 ${X}_normal = C.normal;`); break;
        case "rgb": L.push(`vec3 ${X}_color = ${v3(hexOrArray(p.color, [0.6, 0.6, 0.6]))};`); break;
        case "value": L.push(`float ${X}_value = ${glf(Number(p.value) || 0)};`); break;
        case "mapping": {
          const sc = p.scale || [1, 1, 1], r = (p.rotation || [0, 0, 0]).map(d => (Number(d) || 0) * Math.PI / 180), o = p.offset || [0, 0, 0];
          const [c0, s0, c1, s1, c2, s2] = [Math.cos(r[0]), Math.sin(r[0]), Math.cos(r[1]), Math.sin(r[1]), Math.cos(r[2]), Math.sin(r[2])].map(glf);
          L.push(`vec3 ${X}_v = ${V()} * ${v3(sc.map(Number))};`,
            `${X}_v = vec3(${X}_v.x, ${X}_v.y * ${c0} - ${X}_v.z * ${s0}, ${X}_v.y * ${s0} + ${X}_v.z * ${c0});`,
            `${X}_v = vec3(${X}_v.z * ${s1} + ${X}_v.x * ${c1}, ${X}_v.y, ${X}_v.z * ${c1} - ${X}_v.x * ${s1});`,
            `${X}_v = vec3(${X}_v.x * ${c2} - ${X}_v.y * ${s2}, ${X}_v.x * ${s2} + ${X}_v.y * ${c2}, ${X}_v.z);`,
            `vec3 ${X}_vector = ${X}_v + ${v3(o.map(x => Number(x) || 0))};`);
          break;
        }
        case "checker": {
          const size = glf(Math.max(1e-6, Number(p.size) || 10));
          L.push(`vec3 ${X}_q = ${V()};`,
            `int ${X}_par = (int(floor(${X}_q.x / ${size} + 1e-6)) + int(floor(${X}_q.y / ${size} + 1e-6)) + int(floor(${X}_q.z / ${size} + 1e-6))) & 1;`,
            `vec3 ${X}_color = ${X}_par == 1 ? ${input(id, "color2", "color").expr} : ${input(id, "color1", "color").expr};`,
            `float ${X}_fac = float(${X}_par);`);
          break;
        }
        case "noise": {
          const sc = glf(1 / Math.max(1e-6, Number(p.size) || 20)), dist = Number(p.distortion) || 0;
          const rough = glf(Math.min(1, Math.max(0, Number(p.roughness ?? 0.5)))), oct = Math.min(10, Math.max(1, Math.round(Number(p.detail) || 4)));
          L.push(`vec3 ${X}_q = ${V()} * ${sc};`);
          if (dist) L.push(`${X}_q = ${X}_q + ${glf(dist)} * vec3(perlin(${X}_q + vec3(5.2, 0.0, 0.0)), perlin(${X}_q + vec3(0.0, 1.3, 0.0)), perlin(${X}_q + vec3(0.0, 0.0, 7.7)));`);
          L.push(`float ${X}_fac = fbm(${X}_q, ${oct}, ${rough});`,
            `vec3 ${X}_color = vec3(${X}_fac, fbm(${X}_q + vec3(31.4, 0.0, 0.0), ${oct}, ${rough}), fbm(${X}_q + vec3(0.0, 47.1, 0.0), ${oct}, ${rough}));`);
          break;
        }
        case "voronoi":
          L.push(`float ${X}_distance; vec3 ${X}_color; voronoiN(${V()} * ${glf(1 / Math.max(1e-6, Number(p.size) || 15))}, ${X}_distance, ${X}_color);`);
          break;
        case "wave": {
          const sc = glf(1 / Math.max(1e-6, Number(p.size) || 8)), ax = { x: 0, y: 1, z: 2 }[p.axis] ?? 0, c = "xyz", dist = Number(p.distortion) || 0;
          L.push(`vec3 ${X}_q = ${V()} * ${sc};`,
            `float ${X}_t = ${p.kind === "rings" ? `length(vec2(${X}_q.${c[(ax + 1) % 3]}, ${X}_q.${c[(ax + 2) % 3]}))` : `${X}_q.${c[ax]}`};`);
          if (dist) L.push(`${X}_t += ${glf(dist)} * (fbm(${X}_q * 0.5, 3, 0.5) - 0.5) * 4.0;`);
          L.push(`float ${X}_fac = 0.5 + 0.5 * sin(${X}_t * 6.283185307179586);`);
          break;
        }
        case "gradient": {
          const ax = "xyz"[{ x: 0, y: 1, z: 2 }[p.axis] ?? 1], a = Number(p.from) || 0, b = Number(p.to ?? 100);
          L.push(`float ${X}_fac = clamp((${V()}.${ax} - ${glf(a)}) / ${glf((b - a) || 1)}, 0.0, 1.0);`);
          break;
        }
        case "image": {
          const closest = p.interpolation === "closest", clip = p.extension === "clip", decode = p.colorSpace !== "linear";
          const slot = hash => { if (!hash || !images.textures[hash]) return null; if (!images.slots.has(hash)) images.add(hash); return images.slots.get(hash); };
          const sampleExpr = (sl, u, v) => sl ? `sampleImg(${sl.off}, ${sl.w}, ${sl.h}, ${u}, ${v}, ${closest}, ${clip})` : null;
          const dec = e => decode ? `vec4(srgbDecode(${e}.r), srgbDecode(${e}.g), srgbDecode(${e}.b), ${e}.a)` : e;
          const fn = `${X}_fetch`, body = [];
          if (p.udim && typeof p.udim === "object") {
            body.push(`int tile = 1001 + int(floor(u)) + 10 * int(floor(v)); float fu = fract(u), fv = fract(v); vec4 c;`);
            const tiles = Object.entries(p.udim).map(([t, h]) => [Number(t), slot(h)]).filter(([, sl]) => sl);
            if (!tiles.length) body.push("return vec4(0.0);");
            tiles.forEach(([t, sl], k) => body.push(`${k ? "else " : ""}if (tile == ${t}) { c = ${sampleExpr(sl, "fu", "fv")}; return ${dec("c")}; }`));
            if (tiles.length) body.push("return vec4(0.0);");
          } else {
            const sl = slot(p.image);
            body.push(sl ? `vec4 c = ${sampleExpr(sl, "u", "v")}; return ${dec("c")};` : "return vec4(1.0, 0.0, 1.0, 1.0);");
          }
          helpers.push(`vec4 ${fn}(float u, float v) { ${body.join(" ")} }`);
          const vin = input(id, "vector", "vector");
          if (p.projection === "box") {
            const size = glf(Math.max(1e-6, Number(p.boxSize) || 50)), ex = glf(1 + 8 * (1 - Math.min(1, Math.max(0, Number(p.blend ?? 0.2)))));
            L.push(`vec3 ${X}_q = ${vin.linked ? vin.expr : "C.object"};`,
              `vec3 ${X}_w = pow(abs(C.objectNormal), vec3(${ex})); float ${X}_ws = ${X}_w.x + ${X}_w.y + ${X}_w.z; ${X}_w /= (${X}_ws > 0.0 ? ${X}_ws : 1.0);`,
              `vec4 ${X}_c = ${fn}(${X}_q.z / ${size}, ${X}_q.y / ${size}) * ${X}_w.x + ${fn}(${X}_q.x / ${size}, ${X}_q.z / ${size}) * ${X}_w.y + ${fn}(${X}_q.x / ${size}, ${X}_q.y / ${size}) * ${X}_w.z;`);
          } else {
            L.push(`vec3 ${X}_uvw = ${vin.linked ? vin.expr : "vec3(C.uv, 0.0)"};`, `vec4 ${X}_c = ${fn}(${X}_uvw.x, ${X}_uvw.y);`);
          }
          L.push(`vec3 ${X}_color = ${X}_c.rgb; float ${X}_alpha = ${X}_c.a;`);
          break;
        }
        case "colorRamp": {
          const stops = (p.stops || []).map(st => ({ pos: Math.min(1, Math.max(0, Number(st.pos) || 0)), color: hexOrArray(st.color, [0, 0, 0]) })).sort((a, b) => a.pos - b.pos);
          L.push(`vec3 ${X}_color; float ${X}_alpha = 1.0;`);
          if (!stops.length) { L.push(`${X}_color = vec3(0.0);`); break; }
          L.push(`{ float f = clamp(${input(id, "fac", "value").expr}, 0.0, 1.0);`);
          L.push(`if (f <= ${glf(stops[0].pos)}) ${X}_color = ${v3(stops[0].color)};`);
          for (let k = 1; k < stops.length; k++) {
            const a = stops[k - 1], b = stops[k];
            const body = p.interpolation === "constant" ? v3(a.color) : `mix(${v3(a.color)}, ${v3(b.color)}, (f - ${glf(a.pos)}) / ${glf((b.pos - a.pos) || 1)})`;
            L.push(`else if (f <= ${glf(b.pos)}) ${X}_color = ${body};`);
          }
          L.push(`else ${X}_color = ${v3(stops[stops.length - 1].color)}; }`);
          break;
        }
        case "mix": {
          const a = `${X}_a`, b = `${X}_b`;
          const OPS = { mix: b, multiply: `${a} * ${b}`, add: `${a} + ${b}`, subtract: `${a} - ${b}`, screen: `1.0 - (1.0 - ${a}) * (1.0 - ${b})`,
            overlay: `mix(1.0 - 2.0 * (1.0 - ${a}) * (1.0 - ${b}), 2.0 * ${a} * ${b}, vec3(lessThan(${a}, vec3(0.5))))`, darken: `min(${a}, ${b})`, lighten: `max(${a}, ${b})`, difference: `abs(${a} - ${b})` };
          L.push(`vec3 ${a} = ${input(id, "a", "color").expr}; vec3 ${b} = ${input(id, "b", "color").expr};`,
            `vec3 ${X}_color = mix(${a}, ${OPS[p.blend] || OPS.mix}, clamp(${input(id, "fac", "value").expr}, 0.0, 1.0));`);
          if (p.clamp !== false) L.push(`${X}_color = clamp(${X}_color, 0.0, 1e6);`);
          break;
        }
        case "math": {
          const a = `${X}_a`, b = `${X}_b`;
          const OPS = { add: `${a} + ${b}`, subtract: `${a} - ${b}`, multiply: `${a} * ${b}`, divide: `(${b} != 0.0 ? ${a} / ${b} : 0.0)`, power: `pow(abs(${a}), ${b})`, minimum: `min(${a}, ${b})`, maximum: `max(${a}, ${b})`,
            sine: `sin(${a})`, absolute: `abs(${a})`, greater: `(${a} > ${b} ? 1.0 : 0.0)`, less: `(${a} < ${b} ? 1.0 : 0.0)`, modulo: `(${b} != 0.0 ? ${a} - ${b} * floor(${a} / ${b}) : 0.0)` };
          L.push(`float ${a} = ${input(id, "a", "value").expr}; float ${b} = ${input(id, "b", "value").expr};`,
            `float ${X}_value = ${OPS[p.op] || OPS.multiply};`);
          if (p.clamp) L.push(`${X}_value = clamp(${X}_value, 0.0, 1.0);`);
          break;
        }
        case "invert": {
          const c = input(id, "color", "color").expr;
          L.push(`vec3 ${X}_ic = ${c}; vec3 ${X}_color = mix(${X}_ic, 1.0 - ${X}_ic, clamp(${input(id, "fac", "value").expr}, 0.0, 1.0));`);
          break;
        }
        case "bump": L.push(`vec3 ${X}_normal = vec3(0.0);`); break;
        default: break;
      }
      return L;
    }

    // Output sockets: linked, typed on the output node, or left to the material.
    const OUTS = [["baseColor", "color", 1], ["roughness", "value", 2], ["metalness", "value", 4], ["emission", "value", 8], ["alpha", "value", 16]];
    const usedFrom = OUTS.map(([name]) => linkTo.get(`${outId}:${name}`)).filter(Boolean).map(f => f[0]);
    const body = emit(usedFrom);
    const set = [];
    let mask = 0;
    const field = { baseColor: "base", roughness: "rough", metalness: "metal", emission: "emission", alpha: "alpha" };
    for (const [name, kind, bit] of OUTS) {
      const from = linkTo.get(`${outId}:${name}`);
      let expr = null;
      if (from) expr = convert(`${nm(from[0])}_${from[1]}`, OUT_KIND[nodes[from[0]].type]?.[from[1]] || "v", kind);
      else {
        const typed = (nodes[outId].params || {})[name];
        if (typed != null) expr = kind === "value" ? glf(Number(typed) || 0) : (hexOrArray(typed, null) ? v3(hexOrArray(typed, null)) : null);
      }
      if (expr == null) continue;
      mask |= bit;
      set.push(`o.${field[name]} = ${expr};`);
    }
    // Bump: height evaluated here and at two nudged points.
    const bumpFrom = linkTo.get(`${outId}:normal`);
    const bumpNode = bumpFrom && nodes[bumpFrom[0]]?.type === "bump" ? bumpFrom[0] : null;
    const heightFrom = bumpNode ? linkTo.get(`${bumpNode}:height`) : null;
    let heightFn = "";
    if (heightFrom) {
      const bp = nodes[bumpNode].params || {}, h = Math.max(1e-4, Number(bp.distance) || 0.5), k = Number(bp.strength ?? 1) / h;
      const hlines = emit([heightFrom[0]]);
      heightFn = `float g${gi}_height(Ctx C) { ${hlines.join("\n  ")}\n  return ${convert(`${nm(heightFrom[0])}_${heightFrom[1]}`, OUT_KIND[nodes[heightFrom[0]].type]?.[heightFrom[1]] || "v", "value")}; }`;
      mask |= 32;
      set.push(`{ float h0 = g${gi}_height(C), ht = g${gi}_height(nudgeCtx(C, 0, ${glf(h)})), hb = g${gi}_height(nudgeCtx(C, 1, ${glf(h)})); o.bump = vec2(-(ht - h0) * ${glf(k)}, -(hb - h0) * ${glf(k)}); }`);
    }
    return `${helpers.join("\n")}
${heightFn}
GOut graph${gi}(Ctx C) {
  GOut o; o.base = vec3(0.0); o.rough = 0.0; o.metal = 0.0; o.emission = 0.0; o.alpha = 1.0; o.bump = vec2(0.0); o.mask = ${mask};
  ${body.join("\n  ")}
  ${set.join("\n  ")}
  return o;
}`;
  }

  // GLSL for every graph in a compiled scene plus the image atlas they read.
  function graphProgramParts(compiled) {
    const list = [], index = new Map(), bySource = new Map();
    const atlas = { textures: compiled.textures || {}, slots: new Map(), size: 0, order: [] };
    atlas.add = hash => { const t = atlas.textures[hash]; atlas.slots.set(hash, { off: atlas.size, w: t.width, h: t.height }); atlas.order.push(hash); atlas.size += t.width * t.height; };
    for (const m of compiled.materials) {
      if (!m.graph) continue;
      const key = JSON.stringify(m.graph);
      if (!bySource.has(key)) { bySource.set(key, list.length); list.push(m.graph); }
      index.set(m, bySource.get(key));
    }
    if (!list.length) return { count: 0, index, code: "", apply: "", atlas };
    const fns = list.map((g, i) => graphGlsl(g, i, atlas));
    const dispatch = `GOut runGraph(int id, Ctx C) {\n${list.map((_, i) => `  if (id == ${i}) return graph${i}(C);`).join("\n")}\n  GOut o; o.mask = 0; return o;\n}`;
    const code = NOISE_GLSL + fns.join("\n") + "\n" + dispatch;
    // Applied right after the material is read (mirrors the kernel's shadeMaterial).
    const apply = `if (m.graph >= 0) {
      Ctx C = makeCtx(tri, hu, hv, p, ns, fetch(uTri, tri * 7 + 3).xyz);
      GOut g = runGraph(m.graph, C);
      if ((g.mask & 1) != 0) m.base = max(g.base, vec3(0.0));
      if ((g.mask & 2) != 0) m.rough = clamp(g.rough, 0.02, 1.0);
      if ((g.mask & 4) != 0) m.metal = clamp(g.metal, 0.0, 1.0);
      m.alpha2 = max(1e-4, m.rough * m.rough);
      float es = (g.mask & 8) != 0 ? max(g.emission, 0.0) : m.emissionStrength;
      if ((g.mask & 16) != 0) m.transmission = (1.0 - clamp(g.alpha, 0.0, 1.0)) * (1.0 - m.metal);
      m.emission = es > 0.0 ? m.base * (es * 4.0) : vec3(0.0);
      if ((g.mask & 32) != 0) { vec3 n2 = normalize(ns + C.tangent * g.bump.x + C.bitangent * g.bump.y); if (dot(n2, ng) >= 0.02) ns = n2; }
    }`;
    return { count: list.length, index, code, apply, atlas };
  }

  // ---------- context ----------
  let cached = null;
  function context() {
    if (cached !== null) return cached;
    cached = false;
    try {
      const canvas = typeof OffscreenCanvas !== "undefined" ? new OffscreenCanvas(1, 1) : root.document?.createElement("canvas");
      const gl = canvas?.getContext("webgl2", { antialias: false, depth: false, stencil: false, preserveDrawingBuffer: false, powerPreference: "high-performance" });
      if (!gl || !gl.getExtension("EXT_color_buffer_float")) return cached;
      const program = link(gl, FRAG);
      if (!program) return cached;
      const info = gl.getExtension("WEBGL_debug_renderer_info");
      const renderer = String(info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER) || "WebGL2");
      cached = { gl, canvas, program, programs: new Map([["", program]]), renderer, software: /swiftshader|llvmpipe|software|basic render/i.test(renderer), maxTexture: gl.getParameter(gl.MAX_TEXTURE_SIZE) };
      cached.quad = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, cached.quad);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
      canvas.addEventListener?.("webglcontextlost", () => { cached = null; });
    } catch (error) {
      cached = false;
    }
    return cached;
  }
  function compile(gl, type, source) {
    const s = gl.createShader(type);
    gl.shaderSource(s, source);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) { console.warn("GPU renderer shader:", gl.getShaderInfoLog(s)); return null; }
    return s;
  }
  // The shader with a scene's graphs compiled in (cached by their code).
  function fragmentFor(parts) { return parts.count ? FRAG.replace("/*GRAPH_CODE*/", parts.code).replace("/*GRAPH_APPLY*/", parts.apply) : FRAG; }
  function programFor(ctx, parts) {
    const key = parts.count ? parts.code : "";
    if (!ctx.programs.has(key)) {
      const program = link(ctx.gl, fragmentFor(parts));
      if (!program) throw new Error("This graphics card could not compile the scene's shader graphs.");
      if (ctx.programs.size > 12) { const [oldKey, old] = [...ctx.programs].find(([k]) => k !== ""); ctx.gl.deleteProgram(old); ctx.programs.delete(oldKey); }
      ctx.programs.set(key, program);
    }
    return ctx.programs.get(key);
  }
  function link(gl, fragSource) {
    const vs = compile(gl, gl.VERTEX_SHADER, VERT), fs = compile(gl, gl.FRAGMENT_SHADER, fragSource);
    if (!vs || !fs) return null;
    const p = gl.createProgram();
    gl.attachShader(p, vs); gl.attachShader(p, fs);
    gl.bindAttribLocation(p, 0, "aPos");
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) { console.warn("GPU renderer link:", gl.getProgramInfoLog(p)); return null; }
    return p;
  }

  function available() { const c = context(); return c ? { ok: true, renderer: c.renderer, software: c.software } : { ok: false, reason: "This browser has no WebGL2 with float render targets." }; }

  // What the GPU path cannot do yet: shader-graph materials (their nodes run on the CPU).
  function supports(compiled) {
    if (!context()) return { ok: false, reason: "No WebGL2 with float render targets." };
    const texels = compiled.triangleCount * 7;
    if (Math.ceil(texels / TEX_W) > context().maxTexture) return { ok: false, reason: "The scene is larger than this graphics card's textures." };
    const images = graphProgramParts(compiled).atlas.size;
    if (Math.ceil(images / IMG_W) > context().maxTexture) return { ok: false, reason: "The scene's images are larger than this graphics card's textures." };
    return { ok: true };
  }

  // ---------- packing ----------
  function dataTexture(gl, floats, texels) {
    const rows = Math.max(1, Math.ceil(texels / TEX_W));
    const data = new Float32Array(TEX_W * rows * 4);
    data.set(floats.subarray ? floats.subarray(0, Math.min(floats.length, data.length)) : floats);
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, TEX_W, rows, 0, gl.RGBA, gl.FLOAT, data);
    return tex;
  }
  // Every image the graphs read, one after another in an RGBA8 texture (the stored 8-bit values).
  function imageAtlas(gl, atlas) {
    const rows = Math.max(1, Math.ceil(atlas.size / IMG_W));
    const bytes = new Uint8Array(IMG_W * rows * 4);
    for (const hash of atlas.order) {
      const t = atlas.textures[hash], slot = atlas.slots.get(hash), d = t.data;
      for (let i = 0, o = slot.off * 4; i < t.width * t.height * 4; i++) bytes[o + i] = Math.round(Math.min(1, Math.max(0, d[i])) * 255);
    }
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, IMG_W, rows, 0, gl.RGBA, gl.UNSIGNED_BYTE, bytes);
    return tex;
  }
  function packScene(compiled, settings, graphs) {
    const n = compiled.triangleCount, T = compiled.tri, I = compiled.triInfo;
    const tri = new Float32Array(Math.max(1, n * 7) * 4);
    for (let k = 0; k < n; k++) {
      const o = k * 21, t = k * 28;
      for (let j = 0; j < 7; j++) { tri[t + j * 4] = T[o + j * 3]; tri[t + j * 4 + 1] = T[o + j * 3 + 1]; tri[t + j * 4 + 2] = T[o + j * 3 + 2]; }
      tri[t + 3] = I[k * 3]; tri[t + 7] = I[k * 3 + 1]; tri[t + 11] = I[k * 3 + 2];
    }
    const nodes = new Float32Array(Math.max(1, compiled.nodeCount * 2) * 4);
    for (let i = 0; i < compiled.nodeCount; i++) {
      const b = compiled.nodeBounds, d = compiled.nodeData, o = i * 8;
      nodes[o] = b[i * 6]; nodes[o + 1] = b[i * 6 + 1]; nodes[o + 2] = b[i * 6 + 2]; nodes[o + 3] = d[i * 2];
      nodes[o + 4] = b[i * 6 + 3]; nodes[o + 5] = b[i * 6 + 4]; nodes[o + 6] = b[i * 6 + 5]; nodes[o + 7] = d[i * 2 + 1];
    }
    const mats = new Float32Array(Math.max(1, compiled.materials.length * 4) * 4);
    compiled.materials.forEach((m, i) => {
      const e = m.emission || [0, 0, 0];
      mats.set([m.base[0], m.base[1], m.base[2], m.metal, m.rough, m.alpha2, m.transmission, m.ior, m.f0d, e[0], e[1], e[2], m.emissionStrength || 0, graphs.index.get(m) ?? -1, 0, 0], i * 16);
    });
    // Per-triangle UVs and object-space positions for shader graphs: 4 texels each.
    let attr = new Float32Array(4), attrTexels = 1;
    if (graphs.count && compiled.triAttr) {
      attr = new Float32Array(Math.max(1, n * 4) * 4); attrTexels = Math.max(1, n * 4);
      const A = compiled.triAttr;
      for (let k = 0; k < n; k++) attr.set(A.subarray(k * 15, k * 15 + 15), k * 16);
    }
    const objs = new Float32Array(Math.max(1, compiled.objects.length) * 4);
    compiled.objects.forEach((o, i) => objs.set([o.idColor[0], o.idColor[1], o.idColor[2], 1], i * 4));
    const useStudio = settings.lighting === "studio" || (settings.lighting !== "scene" && compiled.lights.length === 0);
    const lights = useStudio ? K._internal.studioLights(compiled.sceneBounds) : compiled.lights;
    const lt = new Float32Array(Math.max(1, lights.length * 4) * 4);
    const TYPE = { point: 0, spot: 1, directional: 2 };
    lights.forEach((l, i) => lt.set([TYPE[l.type] ?? 0, l.position[0], l.position[1], l.position[2], l.direction[0], l.direction[1], l.direction[2], l.radius, l.radiance[0], l.radiance[1], l.radiance[2], l.power, l.cosAngle, l.cosOuter, l.cosInner, 0], i * 16));
    return { tri, triTexels: Math.max(1, n * 7), nodes, nodeTexels: Math.max(1, compiled.nodeCount * 2), mats, matTexels: Math.max(1, compiled.materials.length * 4), attr, attrTexels, objs, objTexels: Math.max(1, compiled.objects.length), lt, ltTexels: Math.max(1, lights.length * 4), lightCount: lights.length, totalPower: lights.reduce((s, l) => s + l.power, 0) };
  }

  const srgbToLinear = v => { v = Math.min(1, Math.max(0, Number(v) || 0)); return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const norm = a => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };

  // ---------- tracer ----------
  // A tracer holds one compiled scene on the GPU and accumulates samples into it.
  function createTracer(compiled, renderSettings) {
    const ctx = context();
    if (!ctx) throw new Error("The GPU renderer is not available in this browser.");
    const { gl, canvas } = ctx;
    const s = renderSettings;
    const width = Math.max(1, s.width | 0), height = Math.max(1, s.height | 0);
    if (canvas.width !== width || canvas.height !== height) { canvas.width = width; canvas.height = height; }
    const graphs = graphProgramParts(compiled);
    const program = programFor(ctx, graphs);
    const packed = packScene(compiled, s, graphs);
    const textures = {
      tri: dataTexture(gl, packed.tri, packed.triTexels), node: dataTexture(gl, packed.nodes, packed.nodeTexels),
      mat: dataTexture(gl, packed.mats, packed.matTexels), obj: dataTexture(gl, packed.objs, packed.objTexels), light: dataTexture(gl, packed.lt, packed.ltTexels),
      attr: dataTexture(gl, packed.attr, packed.attrTexels), img: imageAtlas(gl, graphs.atlas)
    };
    // Two sets of four accumulation targets, swapped every pass.
    const targets = [0, 1].map(() => {
      const texs = [0, 1, 2, 3].map(() => {
        const t = gl.createTexture();
        gl.bindTexture(gl.TEXTURE_2D, t);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
        gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA32F, width, height);
        return t;
      });
      const fb = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
      texs.forEach((t, i) => gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0 + i, gl.TEXTURE_2D, t, 0));
      gl.drawBuffers([gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1, gl.COLOR_ATTACHMENT2, gl.COLOR_ATTACHMENT3]);
      if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) throw new Error("This graphics card cannot render into float buffers.");
      gl.clearBufferfv(gl.COLOR, 0, [0, 0, 0, 0]); gl.clearBufferfv(gl.COLOR, 1, [0, 0, 0, 0]); gl.clearBufferfv(gl.COLOR, 2, [0, 0, 0, 0]); gl.clearBufferfv(gl.COLOR, 3, [0, 0, 0, 0]);
      return { texs, fb };
    });
    let current = 0, passes = 0, disposed = false;
    const stripRows = Math.max(1, Math.floor(524288 / width));

    // Camera, as the kernel's cameraRay builds it.
    const cam = Object.assign({}, compiled.camera, s.camera || {});
    const forward = norm(sub(cam.target, cam.eye)), right = norm(cross(forward, cam.up || [0, 1, 0])), up = cross(right, forward);
    const fov = Number(cam.fov) || Math.PI / 4, tanH = Math.tan(fov / 2);
    const fStop = Number(cam.fStop) || 0;
    const lensRadius = fStop > 0 ? (12 / tanH) / (2 * fStop) : 0;
    const focusDistance = Number(cam.focusDistance) > 0 ? Number(cam.focusDistance) : Math.hypot(...sub(cam.target, cam.eye));
    const env = compiled.environment;
    const ENV = { none: 0, color: 1, sky: 2, studio: 3 };

    gl.useProgram(program);
    const U = name => gl.getUniformLocation(program, name);
    const units = [["uTri", textures.tri], ["uNode", textures.node], ["uMat", textures.mat], ["uObj", textures.obj], ["uLight", textures.light], ["uAttr", textures.attr], ["uImg", textures.img]];
    gl.uniform1i(U("uTexW"), TEX_W);
    gl.uniform1i(U("uNodeCount"), compiled.nodeCount);
    gl.uniform1i(U("uLightCount"), packed.lightCount);
    gl.uniform1f(U("uTotalPower"), packed.totalPower || 1);
    gl.uniform1i(U("uSeed"), s.seed | 0);
    gl.uniform1i(U("uMaxBounces"), Math.max(1, Math.min(32, s.maxBounces | 0)));
    gl.uniform1i(U("uEnvMode"), ENV[env.mode] ?? 3);
    gl.uniform3fv(U("uEnvColor"), (env.color || [0.5, 0.5, 0.5]).slice(0, 3).map(srgbToLinear));
    gl.uniform1f(U("uEnvIntensity"), Number(env.intensity ?? 1));
    gl.uniform1i(U("uTransparent"), s.transparentBackground ? 1 : 0);
    gl.uniform1f(U("uClamp"), Number(s.clampIndirect) || 0);
    gl.uniform1f(U("uRayEps"), 1e-3);
    gl.uniform2f(U("uRes"), width, height);
    gl.uniform3fv(U("uEye"), cam.eye); gl.uniform3fv(U("uForward"), forward); gl.uniform3fv(U("uRight"), right); gl.uniform3fv(U("uUp"), up);
    gl.uniform1f(U("uTanH"), tanH); gl.uniform1f(U("uAspect"), width / height);
    gl.uniform1f(U("uLensRadius"), lensRadius); gl.uniform1f(U("uFocusDistance"), focusDistance);
    const uSample = U("uSample");
    const prevLoc = [0, 1, 2, 3].map(i => U(`uPrev${i}`));

    function bindAll() {
      gl.useProgram(program);
      units.forEach(([name, tex], i) => { gl.activeTexture(gl.TEXTURE0 + i); gl.bindTexture(gl.TEXTURE_2D, tex); gl.uniform1i(U(name), i); });
      gl.bindBuffer(gl.ARRAY_BUFFER, ctx.quad);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
      gl.viewport(0, 0, width, height);
      gl.disable(gl.BLEND);
    }

    // Trace `count` samples per pixel (one draw each).
    function pass(count = 1, sampleStart = passes) {
      if (disposed) return passes;
      bindAll();
      for (let i = 0; i < count; i++) {
        const src = targets[current], dst = targets[1 - current];
        src.texs.forEach((t, k) => { gl.activeTexture(gl.TEXTURE7 + k); gl.bindTexture(gl.TEXTURE_2D, t); gl.uniform1i(prevLoc[k], 7 + k); });
        gl.bindFramebuffer(gl.FRAMEBUFFER, dst.fb);
        gl.uniform1i(uSample, sampleStart + i);
        // Large images go in strips of about half a million pixels, so no single draw runs
        // long enough to trip the graphics driver's watchdog.
        if (stripRows >= height) gl.drawArrays(gl.TRIANGLES, 0, 3);
        else {
          gl.enable(gl.SCISSOR_TEST);
          for (let y = 0; y < height; y += stripRows) { gl.scissor(0, y, width, Math.min(stripRows, height - y)); gl.drawArrays(gl.TRIANGLES, 0, 3); }
          gl.disable(gl.SCISSOR_TEST);
        }
        current = 1 - current;
        passes += 1;
      }
      return passes;
    }
    // Wait for queued GPU work so timings are honest (reads one pixel).
    function finish() { gl.bindFramebuffer(gl.FRAMEBUFFER, targets[current].fb); gl.readBuffer(gl.COLOR_ATTACHMENT3); const px = new Float32Array(4); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.FLOAT, px); return px[3]; }

    // Copy the sums into a kernel frame (replacing what it held).
    function read(frame) {
      const n = width * height, buf = new Float32Array(n * 4);
      gl.bindFramebuffer(gl.FRAMEBUFFER, targets[current].fb);
      const grab = i => { gl.readBuffer(gl.COLOR_ATTACHMENT0 + i); gl.readPixels(0, 0, width, height, gl.RGBA, gl.FLOAT, buf); return buf; };
      frame.beauty.set(grab(0));
      const b1 = grab(1);
      for (let i = 0; i < n; i++) { frame.lumSq[i] = b1[i * 4 + 3]; if (frame.albedo) { frame.albedo[i * 3] = b1[i * 4]; frame.albedo[i * 3 + 1] = b1[i * 4 + 1]; frame.albedo[i * 3 + 2] = b1[i * 4 + 2]; } }
      const b2 = grab(2);
      for (let i = 0; i < n; i++) { if (frame.normal) { frame.normal[i * 3] = b2[i * 4]; frame.normal[i * 3 + 1] = b2[i * 4 + 1]; frame.normal[i * 3 + 2] = b2[i * 4 + 2]; } if (frame.depth) frame.depth[i] = b2[i * 4 + 3]; }
      const b3 = grab(3);
      for (let i = 0; i < n; i++) { if (frame.objectId) { frame.objectId[i * 3] = b3[i * 4]; frame.objectId[i * 3 + 1] = b3[i * 4 + 1]; frame.objectId[i * 3 + 2] = b3[i * 4 + 2]; } frame.samples[i] = Math.round(b3[i * 4 + 3]); }
      return frame;
    }

    function dispose() {
      if (disposed) return;
      disposed = true;
      for (const t of Object.values(textures)) gl.deleteTexture(t);
      for (const target of targets) { target.texs.forEach(t => gl.deleteTexture(t)); gl.deleteFramebuffer(target.fb); }
    }
    return { pass, read, finish, dispose, width, height, get passes() { return passes; }, renderer: ctx.renderer, software: ctx.software };
  }

  // Render a whole frame on the GPU (used by tests and scripts): returns a kernel frame.
  function renderFrame(compiled, settings) {
    const tracer = createTracer(compiled, settings);
    try {
      tracer.pass(Math.max(1, settings.samples | 0));
      return tracer.read(K.createFrame(tracer.width, tracer.height, settings.aovs || {}));
    } finally { tracer.dispose(); }
  }

  const API = { available, supports, createTracer, renderFrame, FRAG, TEX_W, graphProgramParts, fragmentFor };
  root.ContinuumRenderGPU = API;
  if (typeof module === "object" && module.exports) module.exports = API;
})(typeof window !== "undefined" ? window : globalThis);
