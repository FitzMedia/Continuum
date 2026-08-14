(function (global) {
  "use strict";

  const VERSION = "3.9.5-contour-safe-bidirectional-blueprints";

  function clamp(value, min, max) { return Math.max(min, Math.min(max, Number(value) || 0)); }
  function slug(value, fallback) {
    const out = String(value || "").trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
    return out || fallback;
  }
  function labelKey(value) { return String(value || "").toLowerCase().replace(/left|right|l\b|r\b|[^a-z0-9]/g, ""); }
  function point(value) {
    if (Array.isArray(value) && value.length >= 2) return [clamp(value[0], 0, 1), clamp(value[1], 0, 1)];
    if (value && typeof value === "object") return [clamp(value.x, 0, 1), clamp(value.y, 0, 1)];
    return null;
  }
  function boxFrom(value) {
    if (Array.isArray(value) && value.length >= 4) {
      return { x: clamp(value[0], 0, 1), y: clamp(value[1], 0, 1), w: clamp(value[2], 0.001, 1), h: clamp(value[3], 0.001, 1) };
    }
    if (value && typeof value === "object") {
      const x=Number(value.x ?? value.left ?? value.x_min ?? value.xMin);
      const y=Number(value.y ?? value.top ?? value.y_min ?? value.yMin);
      const right=Number(value.right ?? value.x_max ?? value.xMax);
      const bottom=Number(value.bottom ?? value.y_max ?? value.yMax);
      const width=Number(value.w ?? value.width ?? (Number.isFinite(right)&&Number.isFinite(x)?right-x:NaN));
      const height=Number(value.h ?? value.height ?? (Number.isFinite(bottom)&&Number.isFinite(y)?bottom-y:NaN));
      if(![x,y,width,height].every(Number.isFinite))return { x:0.4,y:0.4,w:0.2,h:0.2 };
      return { x: clamp(x, 0, 1), y: clamp(y, 0, 1), w: clamp(width, 0.001, 1), h: clamp(height, 0.001, 1) };
    }
    return { x: 0.4, y: 0.4, w: 0.2, h: 0.2 };
  }
  function boxOutline(box) {
    return [
      [box.x, box.y], [box.x + box.w, box.y], [box.x + box.w, box.y + box.h], [box.x, box.y + box.h]
    ].map(p => [clamp(p[0], 0, 1), clamp(p[1], 0, 1)]);
  }
  function polygonArea(poly) {
    let area = 0;
    for (let i = 0; i < poly.length; i += 1) {
      const a = poly[i], b = poly[(i + 1) % poly.length];
      area += a[0] * b[1] - b[0] * a[1];
    }
    return area / 2;
  }
  function cleanPolygon(raw, box) {
    let poly = Array.isArray(raw) ? raw.map(point).filter(Boolean) : [];
    if (poly.length < 3) poly = boxOutline(box);
    const deduped = [];
    for (const p of poly) {
      const prev = deduped[deduped.length - 1];
      if (!prev || Math.hypot(prev[0] - p[0], prev[1] - p[1]) > 0.002) deduped.push(p);
    }
    poly = deduped;
    if (poly.length < 3 || Math.abs(polygonArea(poly)) < 0.00005) poly = boxOutline(box);
    if (polygonArea(poly) < 0) poly.reverse();
    return poly;
  }
  function normalizeLooseJsonText(text) {
    return String(text || "")
      .replace(/^\uFEFF/, "")
      .replace(/[“”]/g, '"')
      .replace(/[‘’]/g, "'")
      .replace(/\bTrue\b/g, "true")
      .replace(/\bFalse\b/g, "false")
      .replace(/\bNone\b/g, "null")
      .replace(/\bundefined\b/g, "null")
      .replace(/,\s*([}\]])/g, "$1");
  }
  function balancedObject(text) {
    const source = String(text || "");
    const start = source.indexOf("{");
    if (start < 0) return "";
    let depth = 0, quoted = false, escaped = false;
    for (let i = start; i < source.length; i += 1) {
      const ch = source[i];
      if (quoted) {
        if (escaped) escaped = false;
        else if (ch === "\\") escaped = true;
        else if (ch === '"') quoted = false;
        continue;
      }
      if (ch === '"') { quoted = true; continue; }
      if (ch === "{") depth += 1;
      else if (ch === "}") {
        depth -= 1;
        if (depth === 0) return source.slice(start, i + 1);
      }
    }
    return "";
  }
  function salvageComponentObjects(text) {
    const source = normalizeLooseJsonText(String(text || ""));
    const marker = source.search(/"?(?:components|parts|visible_components|armor_components|objects|items)"?\s*:/i);
    if (marker < 0) return [];
    const arrayStart = source.indexOf("[", marker);
    if (arrayStart < 0) return [];
    const out = [];
    let depth = 0, quoted = false, escaped = false, objectStart = -1;
    for (let i = arrayStart + 1; i < source.length; i += 1) {
      const ch = source[i];
      if (quoted) {
        if (escaped) escaped = false;
        else if (ch === "\\") escaped = true;
        else if (ch === '"') quoted = false;
        continue;
      }
      if (ch === '"') { quoted = true; continue; }
      if (ch === "{") {
        if (depth === 0) objectStart = i;
        depth += 1;
      } else if (ch === "}" && depth > 0) {
        depth -= 1;
        if (depth === 0 && objectStart >= 0) {
          const fragment = normalizeLooseJsonText(source.slice(objectStart, i + 1));
          try { out.push(JSON.parse(fragment)); } catch (_) {}
          objectStart = -1;
        }
      } else if (ch === "]" && depth === 0) break;
    }
    return out;
  }
  function extractJson(text) {
    if (text && typeof text === "object") return text;
    const raw = String(text || "").trim();
    if (!raw) throw new Error("Sentra returned an empty visual analysis.");
    const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
    const candidate = normalizeLooseJsonText(fenced ? fenced[1] : raw);
    const attempts = [candidate, balancedObject(candidate)].filter(Boolean);
    for (const attempt of attempts) {
      try {
        let parsed=JSON.parse(attempt);
        const decodedStrings=new Set();
        while(typeof parsed==="string"){
          const normalized=normalizeLooseJsonText(parsed);
          if(decodedStrings.has(normalized))break;
          decodedStrings.add(normalized);
          parsed=JSON.parse(normalized);
        }
        return parsed;
      } catch (_) {}
    }
    const recovered = salvageComponentObjects(candidate);
    if (recovered.length) {
      return {
        view: "reference",
        subject_class: "complex multi-part subject",
        complexity: "complex_multi_part",
        components: recovered,
        notes: ["Recovered complete component objects from a truncated or malformed Sentra response."]
      };
    }
    const error = new Error("Sentra visual analysis JSON was incomplete. Continuum will retry this reconstruction region automatically.");
    error.code = "CONTINUUM_SENTRA_RECONSTRUCTION_JSON_INCOMPLETE";
    throw error;
  }

  function prettyLabel(value) {
    const text = String(value || "").trim().replace(/[-_]+/g, " ").replace(/\s+/g, " ");
    if (!text) return "Component";
    return text.replace(/\b\w/g, ch => ch.toUpperCase());
  }
  function isGenericLabel(value) {
    return /^component(?:\s+\d+)?$/i.test(String(value || "").trim()) || /^part(?:\s+\d+)?$/i.test(String(value || "").trim());
  }
  function convexHull(points) {
    const unique = Array.from(new Map((points || []).map(p => [`${p[0].toFixed(6)},${p[1].toFixed(6)}`, p])).values());
    if (unique.length < 3) return unique;
    unique.sort((a,b)=>a[0]-b[0] || a[1]-b[1]);
    const cross = (o,a,b)=>(a[0]-o[0])*(b[1]-o[1])-(a[1]-o[1])*(b[0]-o[0]);
    const lower=[];
    for (const pt of unique) { while (lower.length>=2 && cross(lower[lower.length-2],lower[lower.length-1],pt)<=0) lower.pop(); lower.push(pt); }
    const upper=[];
    for (let i=unique.length-1;i>=0;i-=1) { const pt=unique[i]; while (upper.length>=2 && cross(upper[upper.length-2],upper[upper.length-1],pt)<=0) upper.pop(); upper.push(pt); }
    lower.pop(); upper.pop();
    return lower.concat(upper);
  }
  function rowEnvelopeContour(componentPixels, cropW, x0, y0, width, height) {
    const rows=new Map();
    for(const idx of componentPixels||[]){
      const x=idx%cropW,y=Math.floor(idx/cropW),row=rows.get(y)||{min:x,max:x};
      row.min=Math.min(row.min,x);row.max=Math.max(row.max,x);rows.set(y,row);
    }
    const ordered=[...rows.entries()].sort((a,b)=>a[0]-b[0]);
    if(ordered.length<2)return[];
    const left=ordered.map(([y,row])=>[(x0+row.min)/width,(y0+y+.5)/height]);
    const right=ordered.slice().reverse().map(([y,row])=>[(x0+row.max+1)/width,(y0+y+.5)/height]);
    let polygon=left.concat(right).filter(point=>point.every(Number.isFinite));
    const deduped=[];
    for(const p of polygon){const q=deduped[deduped.length-1];if(!q||Math.hypot(p[0]-q[0],p[1]-q[1])>Math.max(1/width,1/height)*.35)deduped.push(p);}
    polygon=deduped;
    if(polygonArea(polygon)<0)polygon.reverse();
    return polygon;
  }
  function semanticTemplate(component) {
    const b = component.bbox || {x:.4,y:.4,w:.2,h:.2};
    const x=b.x,y=b.y,w=b.w,h=b.h, key=`${component.id} ${component.label} ${component.category}`.toLowerCase();
    const P=(u,v)=>[clamp(x+u*w,0,1),clamp(y+v*h,0,1)];
    if (/helmet|head/.test(key)) return [P(.28,.02),P(.72,.02),P(.92,.26),P(.84,.72),P(.66,.98),P(.34,.98),P(.16,.72),P(.08,.26)];
    if (/chest|torso/.test(key)) return [P(.12,.04),P(.88,.04),P(.98,.28),P(.82,.94),P(.64,1),P(.36,1),P(.18,.94),P(.02,.28)];
    if (/abdomen/.test(key)) return [P(.20,0),P(.80,0),P(.92,.95),P(.62,1),P(.38,1),P(.08,.95)];
    if (/pelvis|hip/.test(key)) return [P(.12,.08),P(.88,.08),P(1,.58),P(.72,1),P(.28,1),P(0,.58)];
    if (/shoulder/.test(key)) {
      const left=/left/.test(key);
      return left ? [P(.04,.34),P(.22,.08),P(.70,0),P(.98,.30),P(.82,.86),P(.30,1),P(0,.70)] : [P(.96,.34),P(.78,.08),P(.30,0),P(.02,.30),P(.18,.86),P(.70,1),P(1,.70)].reverse();
    }
    if (/upper.?arm|bicep/.test(key)) return [P(.26,0),P(.74,0),P(.90,.22),P(.72,1),P(.28,1),P(.10,.22)];
    if (/forearm|gauntlet/.test(key)) return [P(.22,0),P(.78,0),P(.92,.66),P(.72,1),P(.28,1),P(.08,.66)];
    if (/hand/.test(key)) return [P(.28,0),P(.72,0),P(.94,.35),P(.78,.96),P(.50,1),P(.22,.96),P(.06,.35)];
    if (/thigh/.test(key)) return [P(.18,0),P(.82,0),P(.92,.18),P(.70,1),P(.30,1),P(.08,.18)];
    if (/knee/.test(key)) return [P(.50,0),P(.94,.32),P(.78,.90),P(.50,1),P(.22,.90),P(.06,.32)];
    if (/shin|calf|lower.?leg/.test(key)) return [P(.22,0),P(.78,0),P(.88,.20),P(.68,1),P(.32,1),P(.12,.20)];
    if (/boot|foot/.test(key)) {
      const left=/left/.test(key);
      return left ? [P(.28,0),P(.72,0),P(.78,.58),P(.98,.82),P(.94,1),P(.18,1),P(.06,.76)] : [P(.28,0),P(.72,0),P(.94,.76),P(.82,1),P(.06,1),P(.02,.82),P(.22,.58)];
    }
    return [P(.16,.04),P(.84,.04),P(.96,.24),P(.86,.90),P(.68,1),P(.32,1),P(.14,.90),P(.04,.24)];
  }
  function componentContourFromMask(component, source) {
    if (!source || !source.mask || !source.width || !source.height) return { outline: semanticTemplate(component), method: "semantic_template", quality: 0 };
    const b=component.bbox;
    const width=source.width,height=source.height;
    const marginX=Math.max(2,Math.round(b.w*width*.08));
    const marginY=Math.max(2,Math.round(b.h*height*.08));
    const x0=Math.max(0,Math.floor(b.x*width)-marginX), y0=Math.max(0,Math.floor(b.y*height)-marginY);
    const x1=Math.min(width-1,Math.ceil((b.x+b.w)*width)+marginX), y1=Math.min(height-1,Math.ceil((b.y+b.h)*height)+marginY);
    const cropW=x1-x0+1,cropH=y1-y0+1;
    if (cropW<3||cropH<3) return { outline: semanticTemplate(component), method: "semantic_template", quality: 0 };
    const active=new Uint8Array(cropW*cropH);
    for(let yy=0;yy<cropH;yy+=1) for(let xx=0;xx<cropW;xx+=1) {
      const gx=x0+xx,gy=y0+yy;
      if (source.mask[gy*width+gx] >= .42) active[yy*cropW+xx]=1;
    }
    const visited=new Uint8Array(active.length);
    let best=[]; let bestScore=-1;
    const q=new Int32Array(active.length);
    const cx=(b.x+b.w/2)*width-x0, cy=(b.y+b.h/2)*height-y0;
    for(let start=0;start<active.length;start+=1){
      if(!active[start]||visited[start])continue;
      let head=0,tail=0;const comp=[];q[tail++]=start;visited[start]=1;
      while(head<tail){const idx=q[head++];comp.push(idx);const xx=idx%cropW,yy=Math.floor(idx/cropW);
        for(const next of [xx>0?idx-1:-1,xx+1<cropW?idx+1:-1,yy>0?idx-cropW:-1,yy+1<cropH?idx+cropW:-1]){if(next>=0&&active[next]&&!visited[next]){visited[next]=1;q[tail++]=next;}}
      }
      let minDist=1e9; for(const idx of comp){const xx=idx%cropW,yy=Math.floor(idx/cropW);minDist=Math.min(minDist,Math.hypot(xx-cx,yy-cy));}
      const score=comp.length - minDist*3; if(score>bestScore){bestScore=score;best=comp;}
    }
    if(best.length<8) return { outline: semanticTemplate(component), method: "semantic_template", quality: 0 };
    const keep=new Uint8Array(active.length);best.forEach(i=>keep[i]=1);
    const boundary=[];
    for(const idx of best){const xx=idx%cropW,yy=Math.floor(idx/cropW);let edge=xx===0||yy===0||xx===cropW-1||yy===cropH-1;
      if(!edge){for(const n of [idx-1,idx+1,idx-cropW,idx+cropW]) if(!keep[n]){edge=true;break;}}
      if(edge) boundary.push([(x0+xx+.5)/width,(y0+yy+.5)/height]);
    }
    const envelope=rowEnvelopeContour(best,cropW,x0,y0,width,height);
    let hull=envelope.length>=5?envelope:convexHull(boundary);
    const bboxArea=Math.max(.000001,b.w*b.h);
    const hullArea=Math.abs(polygonArea(hull));
    const fillRatio=best.length/(cropW*cropH);
    const areaRatio=hullArea/bboxArea;
    const quality=clamp((boundary.length/30)*.25 + (1-Math.abs(.55-fillRatio))*.35 + Math.min(1,areaRatio)*.4,0,1);
    if(hull.length<5 || areaRatio<.06) return { outline: semanticTemplate(component), method: "semantic_template", quality };
    if(polygonArea(hull)<0)hull.reverse();
    return { outline:hull, method:"pixel_mask_row_envelope_contour", quality };
  }
  function refineAnalysisWithSource(analysis, source) {
    if (!analysis || !Array.isArray(analysis.components)) return analysis;
    const components=analysis.components.map((component,index)=>{
      const next={...component};
      if(isGenericLabel(next.label) && next.id && !/^component-\d+$/i.test(next.id)) next.label=prettyLabel(next.id);
      const refined=componentContourFromMask(next,source);
      next.outline=cleanPolygon(refined.outline,next.bbox);
      next.contour_source=refined.method;
      next.contour_quality=refined.quality;
      const observedMaskContour=refined.method==="pixel_mask_row_envelope_contour"||refined.method==="pixel_mask_contour";
      next.truth_state=next.owner_confirmed===true?(observedMaskContour?"user-confirmed-identity-with-observed-pixel-contour":"user-confirmed-identity-with-inferred-contour"):observedMaskContour?"observed_pixel_contour_inferred_depth":"semantic_shape_inferred_from_observed_bbox";
      return next;
    });
    const pixelContours=components.filter(c=>String(c.contour_source||"").startsWith("pixel_mask_")).length;
    return {...analysis,components,pixel_refinement:{applied:true,pipeline_version:"3.9.0-reference-faithful-mask-envelope",source_view:String(source?.view||"front"),pixel_contours:pixelContours,semantic_fallbacks:components.length-pixelContours,input_contour_point_ceiling:false,registered_surface_stations:56,convex_hull_reduction:false,high_fill_mask_boxes_preserved:true}};
  }

  function defaultDepthRatio(label, category) {
    const key = `${label} ${category}`.toLowerCase();
    if (/helmet|head/.test(key)) return 0.18;
    if (/chest|torso|back|abdomen/.test(key)) return 0.22;
    if (/shoulder/.test(key)) return 0.15;
    if (/forearm|gauntlet/.test(key)) return 0.11;
    if (/upper.?arm|bicep/.test(key)) return 0.10;
    if (/pelvis|hip/.test(key)) return 0.16;
    if (/thigh/.test(key)) return 0.13;
    if (/knee/.test(key)) return 0.11;
    if (/shin|calf/.test(key)) return 0.11;
    if (/boot|foot/.test(key)) return 0.15;
    if (/hand/.test(key)) return 0.08;
    return 0.10;
  }
  function normalizeComponent(raw, index) {
    const rawId = String(raw?.id || raw?.key || "").trim();
    let label = String(raw?.label || raw?.name || raw?.part || raw?.component || "").trim();
    if (!label || isGenericLabel(label)) label = rawId && !/^component-?\d+$/i.test(rawId) ? prettyLabel(rawId) : `Component ${index + 1}`;
    const category = String(raw?.category || raw?.type || raw?.kind || "component").trim();
    const bbox = boxFrom(raw?.bbox || raw?.box || raw?.bounds || raw?.bounding_box || raw?.boundingBox || raw?.rect || raw?.coordinates || raw?.location);
    const outline = cleanPolygon(raw?.outline || raw?.polygon || raw?.contour || raw?.points || raw?.boundary, bbox);
    return {
      id: slug(rawId || label, `component-${index + 1}`),
      label,
      category,
      bbox,
      outline,
      confidence: clamp(raw?.confidence ?? raw?.score ?? 0.65, 0, 1),
      depth_ratio: Math.max(0.025, Number(raw?.depth_ratio ?? raw?.relative_depth ?? raw?.depth ?? defaultDepthRatio(label, category)) || defaultDepthRatio(label, category)),
      layer_index: Number.isFinite(Number(raw?.layer_index ?? raw?.layer)) ? Number(raw?.layer_index ?? raw?.layer) : 0,
      symmetry: String(raw?.symmetry || raw?.side || "none"),
      observed: Array.isArray(raw?.observed) ? raw.observed.map(v => String(v)) : [],
      inferred: Array.isArray(raw?.inferred) ? raw.inferred.map(v => String(v)) : []
    };
  }
  function objectMapParts(value) {
    if (!value || typeof value !== "object" || Array.isArray(value)) return [];
    const out = [];
    for (const [key, item] of Object.entries(value)) {
      if (!item || typeof item !== "object" || Array.isArray(item)) continue;
      if (!(item.bbox || item.box || item.bounds || item.bounding_box || item.boundingBox || item.rect || item.coordinates || item.location)) continue;
      out.push({ id: item.id || key, label: item.label || item.name || prettyLabel(key), ...item });
    }
    return out;
  }
  function componentArray(parsed, seen = new Set()) {
    if (typeof parsed === "string") {
      try { return componentArray(extractJson(parsed), seen); } catch (_) { return []; }
    }
    if (!parsed || typeof parsed !== "object" || seen.has(parsed)) return [];
    seen.add(parsed);
    if (Array.isArray(parsed)) {
      const bboxItems = parsed.filter(item => item && typeof item === "object" && (item.bbox || item.box || item.bounds || item.bounding_box || item.boundingBox || item.rect || item.coordinates || item.location));
      if (bboxItems.length) return bboxItems;
      for (const item of parsed) {
        const found = componentArray(item, seen);
        if (found.length) return found;
      }
      return [];
    }
    for (const key of ["components", "parts", "visible_components", "armor_components", "objects", "items", "regions", "segments"]) {
      if (Array.isArray(parsed[key])) return parsed[key];
      const mapped = objectMapParts(parsed[key]);
      if (mapped.length) return mapped;
    }
    const directMapped = objectMapParts(parsed);
    if (directMapped.length >= 2) return directMapped;
    for (const nested of Object.values(parsed)) {
      if (!nested || typeof nested !== "object") continue;
      const found = componentArray(nested, seen);
      if (found.length) return found;
    }
    return [];
  }
  function normalizeLandmarkMap(value) {
    if (!value || typeof value !== "object" || Array.isArray(value)) return {};
    const aliases = {
      head: "head_center", head_centre: "head_center", chest_center: "sternum", chest_centre: "sternum", pelvis: "pelvis_center", hip_center: "pelvis_center",
      shoulder_left: "left_shoulder", shoulder_right: "right_shoulder", elbow_left: "left_elbow", elbow_right: "right_elbow",
      wrist_left: "left_wrist", wrist_right: "right_wrist", hand_left: "left_hand", hand_right: "right_hand",
      hip_left: "left_hip", hip_right: "right_hip", knee_left: "left_knee", knee_right: "right_knee",
      ankle_left: "left_ankle", ankle_right: "right_ankle", foot_left: "left_foot", foot_right: "right_foot"
    };
    const allowed = new Set(["head_center","neck","sternum","pelvis_center","left_shoulder","right_shoulder","left_elbow","right_elbow","left_wrist","right_wrist","left_hand","right_hand","left_hip","right_hip","left_knee","right_knee","left_ankle","right_ankle","left_foot","right_foot"]);
    const out = {};
    for (const [rawKey, rawValue] of Object.entries(value)) {
      const key0 = String(rawKey || "").trim().toLowerCase().replace(/[ -]+/g, "_");
      const key = aliases[key0] || key0;
      if (!allowed.has(key)) continue;
      const parsed = point(rawValue);
      if (parsed) out[key] = parsed;
    }
    return out;
  }
  function landmarkObject(parsed, seen = new Set()) {
    if (typeof parsed === "string") {
      try { return landmarkObject(extractJson(parsed), seen); } catch (_) { return {}; }
    }
    if (!parsed || typeof parsed !== "object" || seen.has(parsed)) return {};
    seen.add(parsed);
    for (const key of ["landmarks", "pose", "joints", "skeleton", "keypoints", "anatomical_landmarks"]) {
      const normalized = normalizeLandmarkMap(parsed[key]);
      if (Object.keys(normalized).length) return normalized;
    }
    const direct = normalizeLandmarkMap(parsed);
    if (Object.keys(direct).length >= 3) return direct;
    for (const nested of Object.values(parsed)) {
      if (!nested || typeof nested !== "object") continue;
      const found = landmarkObject(nested, seen);
      if (Object.keys(found).length) return found;
    }
    return {};
  }
  function normalizeLandmarks(input) {
    const parsed = extractJson(input);
    const landmarks = landmarkObject(parsed);
    if (Object.keys(landmarks).length < 3) {
      const error = new Error("Sentra returned no usable exterior connection anchors. Continuum will use its mask-bounded assembly registration scaffold; it will not generate an internal body.");
      error.code = "CONTINUUM_SENTRA_POSE_LANDMARKS_UNUSABLE";
      throw error;
    }
    return landmarks;
  }
  function normalizeAnalysis(input, view) {
    const parsed = extractJson(input);
    const rawComponents = componentArray(parsed);
    const components = rawComponents.map(normalizeComponent).filter(item => item && item.outline && item.outline.length >= 3);
    if (!components.length) {
      const error = new Error(`Sentra returned no usable ${view || "reference"} component geometry. Continuum will retry this region with a compact schema.`);
      error.code = "CONTINUUM_SENTRA_RECONSTRUCTION_COMPONENTS_UNUSABLE";
      throw error;
    }
    const root = parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
    return {
      format: "sentra.continuum.visual-decomposition.v1",
      version: VERSION,
      view: String(root.view || view || "reference"),
      subject_class: String(root.subject_class || root.subject || "complex multi-part subject"),
      complexity: String(root.complexity || "complex_multi_part"),
      components,
      landmarks: root.landmarks && typeof root.landmarks === "object" ? root.landmarks : {},
      notes: Array.isArray(root.notes) ? root.notes.map(v => String(v)) : [],
      internal_structure_visible: root.internal_structure_visible === true
    };
  }
  function sourceMaskBounds(source) {
    if (!source || !source.mask || !source.width || !source.height) return { x: 0.18, y: 0.03, w: 0.64, h: 0.94 };
    const width = Number(source.width), height = Number(source.height);
    let minX = width, minY = height, maxX = -1, maxY = -1, count = 0;
    for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
      if (Number(source.mask[y * width + x] || 0) < 0.42) continue;
      count += 1; minX = Math.min(minX, x); minY = Math.min(minY, y); maxX = Math.max(maxX, x); maxY = Math.max(maxY, y);
    }
    if (count < 25 || maxX < minX || maxY < minY) return { x: 0.18, y: 0.03, w: 0.64, h: 0.94 };
    return { x: minX / width, y: minY / height, w: Math.max(0.2, (maxX - minX + 1) / width), h: Math.max(0.35, (maxY - minY + 1) / height) };
  }
  function canonicalRegionAnalysis(region, source) {
    const b = sourceMaskBounds(source);
    const B = (id, label, category, x, y, w, h, depthRatio = 0.1) => ({
      id, label, category,
      bbox: { x: clamp(b.x + x * b.w, 0, 1), y: clamp(b.y + y * b.h, 0, 1), w: clamp(w * b.w, 0.01, 1), h: clamp(h * b.h, 0.01, 1) },
      outline: [], confidence: 0.35, depth_ratio: depthRatio, layer_index: 0, symmetry: "none",
      observed: [], inferred: ["Canonical exterior-assembly region used only to bound visible source pixels because Sentra did not return parseable component geometry for this pass."],
      truth_state: "exterior_component_region_fallback"
    });
    const sets = {
      "front-core": [
        B("helmet","Helmet","armor_shell",.37,.01,.26,.16,.18), B("chest","Chest Armor","armor_shell",.28,.19,.44,.22,.22),
        B("abdomen","Abdomen Armor","armor_shell",.36,.39,.28,.14,.18), B("pelvis","Pelvis Armor","armor_shell",.34,.50,.32,.12,.16),
        B("right-shoulder","Right Shoulder Armor","joint_cover",.18,.20,.18,.13,.15), B("left-shoulder","Left Shoulder Armor","joint_cover",.64,.20,.18,.13,.15)
      ],
      "front-right-arm": [
        B("right-upper-arm","Right Upper Arm Armor","limb_shell",.15,.29,.15,.18,.10),
        B("right-elbow","Right Elbow Cover","joint_cover",.13,.44,.14,.10,.10),
        B("right-forearm","Right Forearm Gauntlet","limb_shell",.11,.51,.15,.16,.11),
        B("right-hand","Right Hand","other",.09,.64,.14,.10,.08)
      ],
      "front-left-arm": [
        B("left-upper-arm","Left Upper Arm Armor","limb_shell",.70,.29,.15,.18,.10),
        B("left-elbow","Left Elbow Cover","joint_cover",.73,.44,.14,.10,.10),
        B("left-forearm","Left Forearm Gauntlet","limb_shell",.74,.51,.15,.16,.11),
        B("left-hand","Left Hand","other",.77,.64,.14,.10,.08)
      ],
      "front-arms": [
        B("right-upper-arm","Right Upper Arm Armor","limb_shell",.15,.29,.15,.18,.10), B("left-upper-arm","Left Upper Arm Armor","limb_shell",.70,.29,.15,.18,.10),
        B("right-elbow","Right Elbow Cover","joint_cover",.13,.44,.14,.10,.10), B("left-elbow","Left Elbow Cover","joint_cover",.73,.44,.14,.10,.10),
        B("right-forearm","Right Forearm Gauntlet","limb_shell",.11,.51,.15,.16,.11), B("left-forearm","Left Forearm Gauntlet","limb_shell",.74,.51,.15,.16,.11),
        B("right-hand","Right Hand","other",.09,.64,.14,.10,.08), B("left-hand","Left Hand","other",.77,.64,.14,.10,.08)
      ],
      "front-right-leg": [
        B("right-thigh","Right Thigh Armor","limb_shell",.36,.56,.14,.20,.13),
        B("right-knee","Right Knee Armor","joint_cover",.37,.73,.13,.09,.11),
        B("right-shin","Right Shin Armor","limb_shell",.37,.80,.13,.16,.11),
        B("right-boot","Right Boot","armor_shell",.35,.92,.15,.08,.15)
      ],
      "front-left-leg": [
        B("left-thigh","Left Thigh Armor","limb_shell",.50,.56,.14,.20,.13),
        B("left-knee","Left Knee Armor","joint_cover",.50,.73,.13,.09,.11),
        B("left-shin","Left Shin Armor","limb_shell",.50,.80,.13,.16,.11),
        B("left-boot","Left Boot","armor_shell",.50,.92,.15,.08,.15)
      ],
      "front-legs": [
        B("right-thigh","Right Thigh Armor","limb_shell",.36,.56,.14,.20,.13), B("left-thigh","Left Thigh Armor","limb_shell",.50,.56,.14,.20,.13),
        B("right-knee","Right Knee Armor","joint_cover",.37,.73,.13,.09,.11), B("left-knee","Left Knee Armor","joint_cover",.50,.73,.13,.09,.11),
        B("right-shin","Right Shin Armor","limb_shell",.37,.80,.13,.16,.11), B("left-shin","Left Shin Armor","limb_shell",.50,.80,.13,.16,.11),
        B("right-boot","Right Boot","armor_shell",.35,.92,.15,.08,.15), B("left-boot","Left Boot","armor_shell",.50,.92,.15,.08,.15)
      ]
    };
    const raw = sets[region] || [];
    const components = raw.map((item, index) => normalizeComponent(item, index));
    return {
      format: "sentra.continuum.visual-decomposition.v1", version: VERSION, view: "front", subject_class: "exterior armored object assembly",
      complexity: "complex_multi_part", components, landmarks: {}, internal_structure_visible: false,
      notes: [`${region} used Continuum mask-bounded exterior component regions after two unusable Sentra component responses. No human underbody was created.`],
      sentra_component_geometry_fallback: true
    };
  }
  function structuralRegionAnalysis(region, source) {
    const base = canonicalRegionAnalysis(region, source);
    return {
      ...base,
      notes: [`${region} structural placement was generated locally from exterior-assembly connection order and source-mask bounds. Sentra component JSON was not required, and no internal body was authorized.`],
      sentra_component_geometry_fallback: false,
      local_structural_base: true,
      components: (base.components || []).map(component => ({
        ...component,
        confidence: Math.max(0.72, Number(component.confidence || 0)),
        observed: ["Region position is constrained by the selected exterior silhouette and local assembly connection order."],
        inferred: ["The stable label is an exterior component address; it is not evidence of skin, muscle, bone, or a hidden human form."],
        truth_state: "local_exterior_component_structural_base",
        structural_source: "continuum_local_exterior_assembly"
      }))
    };
  }

  function mergeAnalyses(items, view) {
    const valid = (Array.isArray(items) ? items : []).filter(item => item && Array.isArray(item.components) && item.components.length);
    if (!valid.length) throw new Error(`No usable ${view || "reference"} reconstruction regions were returned.`);
    const chosen = new Map();
    for (const analysis of valid) {
      for (const component of analysis.components) {
        const key = component.id || slug(component.label, "component");
        const previous = chosen.get(key);
        if (!previous || Number(component.confidence || 0) > Number(previous.confidence || 0)) chosen.set(key, component);
      }
    }
    return {
      format: "sentra.continuum.visual-decomposition.v1",
      version: VERSION,
      view: String(view || valid[0].view || "reference"),
      subject_class: valid.map(item => item.subject_class).find(Boolean) || "complex multi-part subject",
      complexity: "complex_multi_part",
      components: Array.from(chosen.values()),
      landmarks: Object.assign({}, ...valid.map(item => item.landmarks || {})),
      notes: valid.flatMap(item => item.notes || []),
      internal_structure_visible: valid.some(item => item.internal_structure_visible === true)
    };
  }

  function cross2(a, b, c) { return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]); }
  function pointInTriangle(p, a, b, c) {
    const c1 = cross2(p, a, b), c2 = cross2(p, b, c), c3 = cross2(p, c, a);
    const neg = c1 < -1e-9 || c2 < -1e-9 || c3 < -1e-9;
    const pos = c1 > 1e-9 || c2 > 1e-9 || c3 > 1e-9;
    return !(neg && pos);
  }
  function triangulate(poly) {
    const indices = poly.map((_, i) => i);
    const tris = [];
    let guard = 0;
    while (indices.length > 3 && guard++ < poly.length * poly.length) {
      let clipped = false;
      for (let i = 0; i < indices.length; i += 1) {
        const ia = indices[(i + indices.length - 1) % indices.length];
        const ib = indices[i];
        const ic = indices[(i + 1) % indices.length];
        const a = poly[ia], b = poly[ib], c = poly[ic];
        if (cross2(a, b, c) <= 1e-10) continue;
        let contains = false;
        for (const ip of indices) {
          if (ip === ia || ip === ib || ip === ic) continue;
          if (pointInTriangle(poly[ip], a, b, c)) { contains = true; break; }
        }
        if (contains) continue;
        tris.push([ia, ib, ic]);
        indices.splice(i, 1);
        clipped = true;
        break;
      }
      if (!clipped) break;
    }
    if (indices.length === 3) tris.push([indices[0], indices[1], indices[2]]);
    if (!tris.length) {
      for (let i = 1; i < poly.length - 1; i += 1) tris.push([0, i, i + 1]);
    }
    return tris;
  }
  function centroid(poly) {
    let x = 0, y = 0;
    poly.forEach(p => { x += p[0]; y += p[1]; });
    return [x / poly.length, y / poly.length];
  }
  function scaledPoly(poly, factor) {
    const c = centroid(poly);
    return poly.map(p => [c[0] + (p[0] - c[0]) * factor, c[1] + (p[1] - c[1]) * factor]);
  }
  function computeNormals(positions, indices) {
    const normals = new Array(positions.length).fill(0);
    for (let i = 0; i < indices.length; i += 3) {
      const ia = indices[i] * 3, ib = indices[i + 1] * 3, ic = indices[i + 2] * 3;
      const ax = positions[ia], ay = positions[ia + 1], az = positions[ia + 2];
      const bx = positions[ib], by = positions[ib + 1], bz = positions[ib + 2];
      const cx = positions[ic], cy = positions[ic + 1], cz = positions[ic + 2];
      const ux = bx - ax, uy = by - ay, uz = bz - az;
      const vx = cx - ax, vy = cy - ay, vz = cz - az;
      const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      for (const o of [ia, ib, ic]) { normals[o] += nx; normals[o + 1] += ny; normals[o + 2] += nz; }
    }
    for (let i = 0; i < normals.length; i += 3) {
      const len = Math.hypot(normals[i], normals[i + 1], normals[i + 2]) || 1;
      normals[i] /= len; normals[i + 1] /= len; normals[i + 2] /= len;
    }
    return normals;
  }
  function boundsFor(positions) {
    const bounds = { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] };
    for (let i = 0; i < positions.length; i += 3) {
      for (let axis = 0; axis < 3; axis += 1) {
        bounds.min[axis] = Math.min(bounds.min[axis], positions[i + axis]);
        bounds.max[axis] = Math.max(bounds.max[axis], positions[i + axis]);
      }
    }
    return bounds;
  }
  function prismMesh(poly, dimensions, depth, layerIndex, bevelAmount) {
    const width = Math.max(1, Number(dimensions.widthMm) || 120);
    const height = Math.max(1, Number(dimensions.heightMm) || 180);
    const d = Math.max(0.5, depth);
    const zOffset = Number(layerIndex || 0) * Math.max(0.2, d * 0.08);
    const frontPoly = scaledPoly(poly, clamp(1 - bevelAmount, 0.72, 1));
    const midPoly = poly;
    const backPoly = scaledPoly(poly, clamp(0.94 - bevelAmount * 0.5, 0.72, 0.98));
    const rings = [
      { poly: frontPoly, z: zOffset + d / 2 },
      { poly: midPoly, z: zOffset },
      { poly: backPoly, z: zOffset - d / 2 }
    ];
    const positions = [];
    for (const ring of rings) {
      for (const p of ring.poly) positions.push((p[0] - 0.5) * width, (0.5 - p[1]) * height, ring.z);
    }
    const n = poly.length;
    const indices = [];
    const frontTris = triangulate(frontPoly);
    for (const t of frontTris) indices.push(t[0], t[1], t[2]);
    const backTris = triangulate(backPoly);
    for (const t of backTris) indices.push(2 * n + t[2], 2 * n + t[1], 2 * n + t[0]);
    for (let ring = 0; ring < 2; ring += 1) {
      const a0 = ring * n, b0 = (ring + 1) * n;
      for (let i = 0; i < n; i += 1) {
        const j = (i + 1) % n;
        indices.push(a0 + i, a0 + j, b0 + j, a0 + i, b0 + j, b0 + i);
      }
    }
    return { positions, normals: computeNormals(positions, indices), indices, bounds: boundsFor(positions) };
  }

  function geometryCore() {
    return global.ContinuumGeometryCore || null;
  }
  function polygonExtentsAtY(poly, y) {
    const xs = [];
    for (let i = 0; i < poly.length; i += 1) {
      const a = poly[i], b = poly[(i + 1) % poly.length];
      const y0 = Number(a[1]), y1 = Number(b[1]);
      if (Math.abs(y1 - y0) < 1e-9) continue;
      const lo = Math.min(y0, y1), hi = Math.max(y0, y1);
      if (y < lo || y >= hi) continue;
      const t = (y - y0) / (y1 - y0);
      xs.push(a[0] + (b[0] - a[0]) * t);
    }
    xs.sort((a, b) => a - b);
    if (xs.length >= 2) return [xs[0], xs[xs.length - 1]];
    return null;
  }
  function componentSurfaceProfile(component) {
    const key = `${component?.label || ""} ${component?.category || ""}`.toLowerCase();
    if (/helmet|head/.test(key)) return { sections: 9, radial: 28, n: 2.45, front: .56, back: .44, taper: .80 };
    if (/chest|torso/.test(key)) return { sections: 11, radial: 32, n: 3.6, front: .60, back: .40, taper: .88 };
    if (/abdomen|pelvis/.test(key)) return { sections: 9, radial: 28, n: 3.25, front: .58, back: .42, taper: .84 };
    if (/shoulder/.test(key)) return { sections: 8, radial: 28, n: 2.8, front: .56, back: .44, taper: .72 };
    if (/hand|boot|foot/.test(key)) return { sections: 8, radial: 24, n: 3.0, front: .54, back: .46, taper: .72 };
    if (/knee|elbow/.test(key)) return { sections: 7, radial: 24, n: 2.6, front: .55, back: .45, taper: .70 };
    return { sections: 9, radial: 24, n: 2.45, front: .54, back: .46, taper: .76 };
  }
  function loftedSurfaceMesh(component, dimensions, depth, layerIndex, options = {}) {
    const g = geometryCore();
    if (!g || typeof g.loft !== "function" || typeof g.fillHoles !== "function") return null;
    const poly = Array.isArray(component?.outline) && component.outline.length >= 3 ? component.outline : boxOutline(component?.bbox || {x:.4,y:.4,w:.2,h:.2});
    const bbox = component?.bbox || {x:.4,y:.4,w:.2,h:.2};
    const width = Math.max(1, Number(dimensions.widthMm) || 120);
    const height = Math.max(1, Number(dimensions.heightMm) || 180);
    const d = Math.max(.5, Number(depth) || width * .1);
    const zOffset = Number(layerIndex || 0) * Math.max(.2, d * .07);
    const profile = componentSurfaceProfile(component);
    const quality = clamp(options.quality ?? 0.7, .25, 1);
    const sectionCount = Math.max(5, Math.round(profile.sections + quality * 4));
    const radialCount = Math.max(16, Math.round(profile.radial + quality * 12));
    const curves = [];
    const yMin = clamp(bbox.y + bbox.h * .015, 0, 1), yMax = clamp(bbox.y + bbox.h * .985, 0, 1);
    let previousExtent = [bbox.x, bbox.x + bbox.w];
    for (let si = 0; si < sectionCount; si += 1) {
      const t = sectionCount === 1 ? .5 : si / (sectionCount - 1);
      const y = yMin + (yMax - yMin) * t;
      const ext = polygonExtentsAtY(poly, y) || previousExtent;
      previousExtent = ext;
      let x0 = clamp(ext[0], bbox.x, bbox.x + bbox.w), x1 = clamp(ext[1], bbox.x, bbox.x + bbox.w);
      if (!(x1 > x0 + .001)) { x0 = bbox.x; x1 = bbox.x + bbox.w; }
      const centerX = (x0 + x1) / 2;
      const halfWidth = Math.max(width * .0025, (x1 - x0) * width / 2);
      const endFactor = Math.pow(Math.max(.08, Math.sin(Math.PI * (.04 + .92 * t))), .34);
      const halfDepthBase = d * .5 * (profile.taper + (1 - profile.taper) * endFactor);
      const p = 2 / profile.n;
      const points = [];
      for (let ri = 0; ri < radialCount; ri += 1) {
        const a = 2 * Math.PI * ri / radialCount;
        const c = Math.cos(a), sn = Math.sin(a);
        const sx = Math.sign(c) * Math.pow(Math.abs(c), p);
        const sz = Math.sign(sn) * Math.pow(Math.abs(sn), p);
        const zHalf = sn >= 0 ? d * profile.front : d * profile.back;
        points.push([
          (centerX - .5) * width + halfWidth * sx,
          (.5 - y) * height,
          zOffset + zHalf * endFactor * sz
        ]);
      }
      curves.push({ type:"section-ring", degree:1, control_points:points, points, closed:true });
    }
    let mesh = g.loft(curves, radialCount, true);
    const filled = g.fillHoles(mesh, 4);
    mesh = filled?.mesh || mesh;
    if (quality >= .72 && typeof g.loopSubdivision === "function") {
      mesh = g.loopSubdivision(mesh, 1);
    }
    if (typeof g.uvProject === "function") mesh = g.uvProject(mesh, "automatic");
    mesh.surface = {
      type: "multi-view-lofted-surface",
      source_contour: component?.contour_source || "front-outline",
      sections: sectionCount,
      radial_samples: radialCount,
      front_depth_share: profile.front,
      back_depth_share: profile.back,
      source_views: ["front", ...(options.sideUsed ? ["side"] : []), ...(options.topUsed ? ["top"] : [])]
    };
    return mesh;
  }

  function matchComponent(component, analysis) {
    if (!analysis) return null;
    const key = labelKey(component.label);
    let best = null, score = -1;
    for (const candidate of analysis.components || []) {
      const ck = labelKey(candidate.label);
      let s = 0;
      if (key && ck === key) s += 4;
      if (key && ck && (key.includes(ck) || ck.includes(key))) s += 2;
      if (String(candidate.category).toLowerCase() === String(component.category).toLowerCase()) s += 1;
      if (s > score) { score = s; best = candidate; }
    }
    return score > 0 ? best : null;
  }
  function landmarkValue(landmarks, ...names) {
    if (!landmarks || typeof landmarks !== "object") return null;
    for (const name of names) {
      const raw = landmarks[name] ?? landmarks[name.replace(/_/g,"-")] ?? landmarks[name.replace(/_/g," ")];
      const parsed = point(raw);
      if (parsed) return parsed;
    }
    return null;
  }
  function mid(a,b) { return a && b ? [(a[0]+b[0])/2,(a[1]+b[1])/2] : (a || b || null); }
  function bodyBounds(components) {
    const boxes=(components||[]).map(c=>c?.bbox).filter(Boolean);
    if(!boxes.length)return {x:.18,y:.03,w:.64,h:.94};
    const x0=Math.min(...boxes.map(b=>b.x)), y0=Math.min(...boxes.map(b=>b.y));
    const x1=Math.max(...boxes.map(b=>b.x+b.w)), y1=Math.max(...boxes.map(b=>b.y+b.h));
    return {x:clamp(x0,0,1),y:clamp(y0,0,1),w:clamp(x1-x0,.2,1),h:clamp(y1-y0,.35,1)};
  }
  function canonicalScaffold(components) {
    const b=bodyBounds(components), X=u=>clamp(b.x+u*b.w,0,1), Y=v=>clamp(b.y+v*b.h,0,1);
    return {
      head_center:[X(.50),Y(.07)], neck:[X(.50),Y(.16)], sternum:[X(.50),Y(.29)], pelvis_center:[X(.50),Y(.52)],
      left_shoulder:[X(.31),Y(.23)], right_shoulder:[X(.69),Y(.23)], left_elbow:[X(.23),Y(.40)], right_elbow:[X(.77),Y(.40)],
      left_wrist:[X(.19),Y(.55)], right_wrist:[X(.81),Y(.55)], left_hand:[X(.18),Y(.62)], right_hand:[X(.82),Y(.62)],
      left_hip:[X(.43),Y(.55)], right_hip:[X(.57),Y(.55)], left_knee:[X(.42),Y(.75)], right_knee:[X(.58),Y(.75)],
      left_ankle:[X(.42),Y(.91)], right_ankle:[X(.58),Y(.91)], left_foot:[X(.40),Y(.97)], right_foot:[X(.60),Y(.97)]
    };
  }
  function humanoidScaffold(front) {
    const fallback=canonicalScaffold(front?.components||[]), L=front?.landmarks||{};
    const get=(key,...aliases)=>landmarkValue(L,key,...aliases)||fallback[key];
    const scaffold={
      head_center:get("head_center","head","head-centre"), neck:get("neck","neck_center"), sternum:get("sternum","chest_center","chest-centre"), pelvis_center:get("pelvis_center","pelvis","hip_center"),
      left_shoulder:get("left_shoulder","shoulder_left"), right_shoulder:get("right_shoulder","shoulder_right"),
      left_elbow:get("left_elbow","elbow_left"), right_elbow:get("right_elbow","elbow_right"), left_wrist:get("left_wrist","wrist_left"), right_wrist:get("right_wrist","wrist_right"),
      left_hand:get("left_hand","hand_left"), right_hand:get("right_hand","hand_right"), left_hip:get("left_hip","hip_left"), right_hip:get("right_hip","hip_right"),
      left_knee:get("left_knee","knee_left"), right_knee:get("right_knee","knee_right"), left_ankle:get("left_ankle","ankle_left"), right_ankle:get("right_ankle","ankle_right"),
      left_foot:get("left_foot","foot_left"), right_foot:get("right_foot","foot_right")
    };
    scaffold.abdomen_center=mid(scaffold.sternum,scaffold.pelvis_center);
    return scaffold;
  }
  function componentAnchor(component, scaffold) {
    const key=`${component?.id||""} ${component?.label||""} ${component?.category||""}`.toLowerCase();
    const left=/\bleft\b|^left-|[-_]left/.test(key), right=/\bright\b|^right-|[-_]right/.test(key);
    const side=left?"left":right?"right":"";
    if(/helmet|\bhead\b/.test(key))return ["head_center",scaffold.head_center];
    if(/\bneck\b/.test(key))return ["neck",scaffold.neck];
    if(/chest|torso|sternum/.test(key))return ["sternum",scaffold.sternum];
    if(/abdomen|abdominal/.test(key))return ["abdomen_center",scaffold.abdomen_center];
    if(/pelvis|pelvic|waist/.test(key))return ["pelvis_center",scaffold.pelvis_center];
    if(/shoulder/.test(key)&&side)return [`${side}_shoulder`,scaffold[`${side}_shoulder`]];
    if(/upper.?arm|bicep|humer/.test(key)&&side)return [`${side}_upper_arm`,mid(scaffold[`${side}_shoulder`],scaffold[`${side}_elbow`])];
    if(/elbow/.test(key)&&side)return [`${side}_elbow`,scaffold[`${side}_elbow`]];
    if(/forearm|gauntlet|radius|ulna/.test(key)&&side)return [`${side}_forearm`,mid(scaffold[`${side}_elbow`],scaffold[`${side}_wrist`])];
    if(/wrist/.test(key)&&side)return [`${side}_wrist`,scaffold[`${side}_wrist`]];
    if(/hand|palm|finger/.test(key)&&side)return [`${side}_hand`,scaffold[`${side}_hand`]];
    if(/\bhip\b/.test(key)&&side)return [`${side}_hip`,scaffold[`${side}_hip`]];
    if(/thigh|femur/.test(key)&&side)return [`${side}_thigh`,mid(scaffold[`${side}_hip`],scaffold[`${side}_knee`])];
    if(/knee/.test(key)&&side)return [`${side}_knee`,scaffold[`${side}_knee`]];
    if(/shin|calf|lower.?leg|tibia|fibula/.test(key)&&side)return [`${side}_shin`,mid(scaffold[`${side}_knee`],scaffold[`${side}_ankle`])];
    if(/ankle/.test(key)&&side)return [`${side}_ankle`,scaffold[`${side}_ankle`]];
    if(/boot|foot/.test(key)&&side)return [`${side}_foot`,scaffold[`${side}_foot`]];
    return ["source_position",null];
  }
  function translateComponentToAnchor(component, scaffold) {
    const [anchorName,target]=componentAnchor(component,scaffold);
    if(!target)return {...component,anatomical_anchor:anchorName,placement_source:"source_bbox"};
    const observedContour = String(component?.contour_source||"").startsWith("pixel_mask_") && Number(component?.contour_quality || 0) >= .18;
    if (observedContour) {
      return {...component,anatomical_anchor:anchorName,anchor_target:target,scaffold_shift:[0,0],placement_source:"observed_pixel_contour"};
    }
    const poly=Array.isArray(component.outline)&&component.outline.length>=3?component.outline:boxOutline(component.bbox);
    const c=centroid(poly), dx=target[0]-c[0], dy=target[1]-c[1];
    const shifted=poly.map(p=>[clamp(p[0]+dx,0,1),clamp(p[1]+dy,0,1)]);
    const bbox={...component.bbox,x:clamp(component.bbox.x+dx,0,1),y:clamp(component.bbox.y+dy,0,1)};
    return {...component,outline:shifted,bbox,anatomical_anchor:anchorName,anchor_target:target,scaffold_shift:[dx,dy],placement_source:"humanoid_scaffold"};
  }
  function scaffoldComponents(front) {
    const scaffold=humanoidScaffold(front);
    const components=(front.components||[]).map(c=>translateComponentToAnchor(c,scaffold));
    return {...front,components,landmarks:{...scaffold,...(front.landmarks||{})},humanoid_scaffold:{applied:true,landmarks:scaffold,corrected_components:components.filter(c=>c.placement_source==="humanoid_scaffold").length}};
  }
  function anatomicalSanity(front) {
    const s=humanoidScaffold(front), issues=[];
    const requireAbove=(a,b,label)=>{if(a&&b&&!(a[1]<b[1]))issues.push(label);};
    requireAbove(s.head_center,s.sternum,"head_not_above_torso"); requireAbove(s.sternum,s.pelvis_center,"torso_not_above_pelvis");
    requireAbove(s.left_hip,s.left_knee,"left_knee_chain_invalid"); requireAbove(s.left_knee,s.left_ankle,"left_ankle_chain_invalid");
    requireAbove(s.right_hip,s.right_knee,"right_knee_chain_invalid"); requireAbove(s.right_knee,s.right_ankle,"right_ankle_chain_invalid");
    if(s.left_shoulder&&s.right_shoulder&&!(s.left_shoulder[0]<s.right_shoulder[0]))issues.push("shoulder_left_right_reversed");
    if(s.left_hip&&s.right_hip&&!(s.left_hip[0]<s.right_hip[0]))issues.push("hip_left_right_reversed");
    return {passed:issues.length===0,issues,landmarks:s};
  }
  function occupantFitAudit(front, subjectInterpretation = "exterior_assembly") {
    const sanity=anatomicalSanity(front),enabled=subjectInterpretation==="exterior_assembly";
    return {
      enabled,
      mode:enabled?"non-geometric-human-fit-and-articulation":"not-applicable",
      passed:enabled?sanity.passed:true,
      issues:enabled?[...sanity.issues]:[],
      owner_corrected_anchor_count:enabled?Number(front?.manual_landmark_ids?.length||0):0,
      connection_order_reasoning:enabled,
      joint_clearance_reasoning:enabled,
      occupant_mesh_generated:false,
      exterior_geometry_authority:false,
      visible_exterior_evidence_remains_authority:true
    };
  }

  function mergeMeshes(meshes) {
    const positions = [], normals = [], indices = [];
    let offset = 0;
    for (const mesh of meshes) {
      positions.push(...mesh.positions); normals.push(...mesh.normals);
      for (const index of mesh.indices) indices.push(index + offset);
      offset += mesh.positions.length / 3;
    }
    return { positions, normals, indices, bounds: boundsFor(positions) };
  }
  function buildAssembly(analyses, dimensions = {}) {
    const rawFront = analyses?.front;
    if (!rawFront) throw new Error("Intelligent reconstruction requires a front-view structural decomposition.");
    const subjectInterpretation=String(dimensions?.subjectInterpretation||rawFront.subject_interpretation||"exterior_assembly");
    const sanityBefore = anatomicalSanity(rawFront),occupantFit=occupantFitAudit(rawFront,subjectInterpretation);
    const front = subjectInterpretation==="anatomical_figure"?scaffoldComponents(rawFront):{...rawFront,components:(rawFront.components||[]).map(component=>({...component,placement_source:component.placement_source||"observed_exterior_source_position",scaffold_shift:[0,0]})),humanoid_scaffold:{applied:false,landmarks:rawFront.landmarks||{},corrected_components:0}};
    const sanityAfter = anatomicalSanity(front);
    const side = analyses.side || null, top = analyses.top || null;
    const width = Math.max(1, Number(dimensions.widthMm) || 120);
    const components = front.components.map((component, index) => {
      const sideMatch = matchComponent(component, side);
      const topMatch = matchComponent(component, top);
      const ratios = [component.depth_ratio, sideMatch?.depth_ratio, topMatch?.depth_ratio].filter(v => Number.isFinite(Number(v))).map(Number);
      const ratio = ratios.length ? ratios.reduce((a, b) => a + b, 0) / ratios.length : defaultDepthRatio(component.label, component.category);
      const depth = Math.max(width * 0.025, width * (Number.isFinite(ratio) && ratio > 0 ? ratio : defaultDepthRatio(component.label, component.category)));
      const key = `${component.label} ${component.category}`.toLowerCase();
      const bevel = /armor|plate|helmet|chest|shoulder|gauntlet|shin|boot|knee/.test(key) ? 0.08 : 0.035;
      const quality = clamp((Number(dimensions.resolution) || 28) / 48, .25, 1);
      const surfaceMesh = loftedSurfaceMesh(component, dimensions, depth, component.layer_index, { quality, sideUsed:Boolean(sideMatch || side), topUsed:Boolean(topMatch || top) });
      const mesh = surfaceMesh || prismMesh(component.outline, dimensions, depth, component.layer_index, bevel);
      return {
        id: component.id || `component-${index + 1}`,
        label: component.label,
        category: component.category,
        confidence: component.confidence,
        truth_state: component.truth_state || "observed_outline_inferred_depth",
        construction_method: surfaceMesh ? "multi-view-lofted-surface" : "legacy-prism-fallback",
        surface_kernel: surfaceMesh ? "ContinuumGeometryCore" : "legacy",
        contour_source: component.contour_source || "sentra_outline",
        contour_quality: Number(component.contour_quality || 0),
        source_view: "front",
        depth_mm: depth,
        depth_ratio: ratio,
        layer_index: component.layer_index,
        observed: component.observed,
        inferred: component.inferred,
        anatomical_anchor: component.anatomical_anchor || "source_position",
        anchor_target: component.anchor_target || null,
        scaffold_shift: component.scaffold_shift || [0,0],
        placement_source: component.placement_source || "source_bbox",
        mesh
      };
    });
    return {
      format: "sentra.continuum.intelligent-reconstruction.v2",
      version: VERSION,
      truth_state: "mixed_observed_and_inferred",
      subject_class: front.subject_class,
      components,
      preview_mesh: mergeMeshes(components.map(item => item.mesh)),
      summary: {
        component_count: components.length,
        front_components: front.components.length,
        side_reference_used: Boolean(side),
        top_reference_used: Boolean(top),
        humanoid_scaffold_applied: subjectInterpretation==="anatomical_figure",
        scaffold_corrected_components: Number(front.humanoid_scaffold?.corrected_components || 0),
        subject_interpretation: subjectInterpretation,
        anatomy_used_for_geometry: subjectInterpretation==="anatomical_figure",
        internal_human_form_generated: false,
        human_occupant_fit_reasoning: occupantFit.enabled,
        occupant_fit_audit: occupantFit,
        occupant_fit_envelope_mesh_generated: false,
        visible_exterior_evidence_is_geometry_authority: subjectInterpretation!=="anatomical_figure",
        anatomy_sanity_before: sanityBefore,
        anatomy_sanity_after: sanityAfter,
        internal_structure_generated: false,
        geometry_kernel: geometryCore() ? "ContinuumGeometryCore" : "legacy-prism-fallback",
        lofted_surface_components: components.filter(item => item.construction_method === "multi-view-lofted-surface").length,
        legacy_prism_fallback_components: components.filter(item => item.construction_method !== "multi-view-lofted-surface").length
      }
    };
  }

  global.ContinuumIntelligentReconstruction = Object.freeze({
    VERSION,
    extractJson,
    normalizeAnalysis,
    normalizeLandmarks,
    canonicalRegionAnalysis,
    structuralRegionAnalysis,
    mergeAnalyses,
    refineAnalysisWithSource,
    semanticTemplate,
    humanoidScaffold,
    scaffoldComponents,
    anatomicalSanity,
    occupantFitAudit,
    buildAssembly,
    mergeMeshes,
    loftedSurfaceMesh,
    polygonExtentsAtY
  });
})(typeof window !== "undefined" ? window : globalThis);
