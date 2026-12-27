(function (global) {
  "use strict";
  // Image Forge analysis helpers: image measurement, masks, registration and reconstruction maths.
  // Split out of image-forge.js; no DOM state beyond creating scratch canvases.

  const VERSION = "3.9.6-component-local-four-view-fusion";
  const VIEW_KEYS = ["front", "back", "side", "top"];
  const OWNER_EVIDENCE_COMPONENTS = [
    ["whole-object","Whole object envelope"],["helmet","Helmet"],["chest","Chest armor"],["abdomen","Abdomen armor"],["pelvis","Pelvis armor"],
    ["right-shoulder","Right shoulder armor"],["left-shoulder","Left shoulder armor"],["right-upper-arm","Right upper-arm armor"],["left-upper-arm","Left upper-arm armor"],
    ["right-elbow","Right elbow cover"],["left-elbow","Left elbow cover"],["right-forearm","Right forearm / gauntlet"],["left-forearm","Left forearm / gauntlet"],
    ["right-hand","Right hand"],["left-hand","Left hand"],["right-thigh","Right thigh armor"],["left-thigh","Left thigh armor"],["right-knee","Right knee armor"],
    ["left-knee","Left knee armor"],["right-shin","Right shin armor"],["left-shin","Left shin armor"],["right-boot","Right boot"],["left-boot","Left boot"],["custom","Custom labeled component"]
  ];
  const OWNER_EVIDENCE_ROLES = new Set(["center","x_min","x_max","y_min","y_max"]);
  const clamp = (value, min, max) => Math.max(min, Math.min(max, Number(value)));
  const byId = id => document.getElementById(id);
  const esc = value => String(value == null ? "" : value).replace(/[&<>"']/g, ch => ({"&":"&amp;","<":"&lt;",">":"&gt;","\"":"&quot;","'":"&#39;"}[ch]));
  const structuralEngine = () => global.ContinuumImageForgeStructuralEngine || null;
  const FORGE_WINDOW_STORAGE_KEY = "sentra.continuum.image-forge-window.v1";

  function cleanEvidenceId(value, fallback = "custom") {
    const clean=String(value||"").trim().toLowerCase().replace(/[^a-z0-9]+/g,"-").replace(/^-+|-+$/g,"");
    return clean||fallback;
  }

  function cleanManualEvidencePoints(value, view = "") {
    const expectedView=VIEW_KEYS.includes(view)?view:"";
    return (Array.isArray(value)?value:[]).map((raw,index)=>{
      const point=Array.isArray(raw?.point)?raw.point:null;
      const role=OWNER_EVIDENCE_ROLES.has(String(raw?.role||""))?String(raw.role):"center";
      const componentId=cleanEvidenceId(raw?.component_id||raw?.componentId);
      if(!point||!Number.isFinite(Number(point[0]))||!Number.isFinite(Number(point[1])))return null;
      return {
        id:cleanEvidenceId(raw?.id,`owner-point-${index+1}`),
        view:(expectedView||VIEW_KEYS.includes(raw?.view))?(expectedView||raw.view):"front",
        component_id:componentId,
        label:String(raw?.label||OWNER_EVIDENCE_COMPONENTS.find(row=>row[0]===componentId)?.[1]||componentId.replace(/-/g," ")).trim(),
        role,
        point:[clamp(point[0],0,1),clamp(point[1],0,1)],
        owner_confirmed:true,
        truth_state:"user-confirmed-correction-evidence"
      };
    }).filter(Boolean);
  }

  function evidenceAxisLabels(view) {
    if(view==="side")return{x:"DEPTH Z · image left/right edges",y:"HEIGHT Y · image top/bottom edges"};
    if(view==="top")return{x:"WIDTH X · image left/right edges",y:"DEPTH Z · image top/bottom edges"};
    return{x:"WIDTH X · image left/right edges",y:"HEIGHT Y · image top/bottom edges"};
  }

  function normalizeForgeWindowLayout(value = {}, viewport = {}) {
    const viewportWidth = Math.max(320, Number(viewport.width || global.innerWidth || 1440));
    const viewportHeight = Math.max(320, Number(viewport.height || global.innerHeight || 900));
    if (viewportWidth <= 760) return { left:4, top:52, width:Math.max(312,viewportWidth-8), height:Math.max(264,viewportHeight-56) };
    const width = clamp(value.width || Math.min(1320, viewportWidth - 112), 620, viewportWidth - 16);
    const height = clamp(value.height || Math.min(780, viewportHeight - 96), 360, viewportHeight - 72);
    const left = clamp(value.left == null ? Math.max(8,(viewportWidth-width)/2) : value.left, 8, Math.max(8,viewportWidth-width-8));
    const top = clamp(value.top == null ? Math.max(54,(viewportHeight-height)/2) : value.top, 54, Math.max(54,viewportHeight-height-8));
    return { left, top, width, height };
  }

  function projectSourceViewRole(value) {
    const role=String(value||"").toLowerCase();
    if(["front","front_reference"].includes(role))return "front";
    if(["back","rear","back_reference","rear_reference"].includes(role))return "back";
    if(["side","left","right","side_reference"].includes(role))return "side";
    if(["top","top_reference"].includes(role))return "top";
    return null;
  }

  function sourceCorrectionSignature(source) {
    if (!source) return "";
    const hashes=[2166136261,2246822507,3266489909,668265263].map(value=>value>>>0);
    const mix=value=>{const byte=Number(value)&255;for(let index=0;index<hashes.length;index+=1){hashes[index]^=(byte+index*41)&255;hashes[index]=Math.imul(hashes[index],index%2?2246822519:16777619)>>>0;}};
    const pixels=source.pixels;
    if(pixels&&Number(pixels.length)>0){const stride=Math.max(4,Math.floor(pixels.length/4096/4)*4);for(let index=0;index<pixels.length;index+=stride){mix(pixels[index]);mix(pixels[index+1]||0);mix(pixels[index+2]||0);mix(pixels[index+3]||0);}}
    else for(const ch of String(source.name||""))mix(ch.charCodeAt(0));
    const width=Math.max(0,Math.round(Number(source.originalWidth||source.width)||0)),height=Math.max(0,Math.round(Number(source.originalHeight||source.height)||0));
    for(const ch of `${width}x${height}`)mix(ch.charCodeAt(0));
    return `evidence-v1-${hashes.map(value=>value.toString(16).padStart(8,"0")).join("")}-${width}x${height}`;
  }

  function sourceLearningContext(source, view) {
    const width=Math.max(1,Number(source?.originalWidth||source?.width)||1),height=Math.max(1,Number(source?.originalHeight||source?.height)||1);
    const aspectBucket=Math.round(Math.log2(width/height)*4);
    const clean=value=>String(value||"unknown").toLowerCase().replace(/[^a-z0-9._-]+/g,"-");
    return `${clean(view||source?.view)}:${clean(source?.scope||"full")}:${clean(source?.region||"whole")}:${clean(source?.projection)}:a${aspectBucket}`;
  }

  function readFileAsDataUrl(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ""));
      reader.onerror = () => reject(reader.error || new Error("The image could not be read."));
      reader.readAsDataURL(file);
    });
  }

  function decodeImage(dataUrl) {
    return new Promise((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error("The selected file is not a readable image."));
      image.src = dataUrl;
    });
  }

  function createSourceCanvas(image, maxDimension = 1600) {
    const scale = Math.min(1, maxDimension / Math.max(image.naturalWidth || image.width, image.naturalHeight || image.height));
    const width = Math.max(2, Math.round((image.naturalWidth || image.width) * scale));
    const height = Math.max(2, Math.round((image.naturalHeight || image.height) * scale));
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    ctx.drawImage(image, 0, 0, width, height);
    return { canvas, ctx, imageData: ctx.getImageData(0, 0, width, height), width, height };
  }

  function blueprintVectorSource(view, analysis, name) {
    const width=512,height=512,canvas=document.createElement("canvas");canvas.width=width;canvas.height=height;const ctx=canvas.getContext("2d",{willReadFrequently:true});ctx.fillStyle="#061019";ctx.fillRect(0,0,width,height);ctx.fillStyle="#dff8ff";ctx.strokeStyle="#55d8ca";ctx.lineWidth=2;
    for(const component of analysis?.components||[]){const outline=Array.isArray(component.outline)&&component.outline.length>=3?component.outline:null;if(!outline)continue;ctx.beginPath();outline.forEach((point,index)=>{const x=clamp(point[0],0,1)*width,y=clamp(point[1],0,1)*height;index?ctx.lineTo(x,y):ctx.moveTo(x,y);});ctx.closePath();ctx.fill();ctx.stroke();}
    const imageData=ctx.getImageData(0,0,width,height),pixels=new Uint8ClampedArray(imageData.data),luminance=luminanceFromPixels(pixels),mask=new Float32Array(width*height);for(let i=0;i<mask.length;i++)mask[i]=luminance[i]>.45?1:0;const objectBounds=maskBounds(mask,width,height);return{view,name:`${name||"Blueprint"} · ${view.toUpperCase()}`,mime:"application/x-continuum-blueprint-vector",originalWidth:width,originalHeight:height,originalDataUrl:canvas.toDataURL("image/png"),width,height,pixels,luminance,edges:sobel(luminance,width,height),overrides:new Int8Array(width*height),automaticMask:new Float32Array(mask),mask,objectBounds,maskSettings:{threshold:24,smoothing:0,invertMask:false,keepLargest:false},scope:"full",region:"whole",projection:"orthographic",viewState:{zoom:1},referenceTransform:structuralEngine()?.sanitizeTransform({})||{translateX:0,translateY:0,scaleX:1,scaleY:1,rotateDeg:0,flipX:false,lockAspect:true},referenceHistory:structuralEngine()?.createEditorHistory({})||{entries:[{translateX:0,translateY:0,scaleX:1,scaleY:1,rotateDeg:0,flipX:false,lockAspect:true}],index:0},manualLandmarks:{},manualEvidencePoints:[],guidanceLearnedAt:null,guidanceDirty:false,thumbnail:canvas.toDataURL("image/png"),blueprint_vector_authority:true};
  }

  function luminanceFromPixels(pixels) {
    const out = new Float32Array(pixels.length / 4);
    for (let i = 0, p = 0; i < pixels.length; i += 4, p += 1) {
      out[p] = (pixels[i] * 0.2126 + pixels[i + 1] * 0.7152 + pixels[i + 2] * 0.0722) / 255;
    }
    return out;
  }

  function sampleBackground(pixels, width, height) {
    const points = [];
    const marginX = Math.max(1, Math.floor(width * 0.06));
    const marginY = Math.max(1, Math.floor(height * 0.06));
    const boxes = [
      [0, 0, marginX, marginY],
      [width - marginX, 0, width, marginY],
      [0, height - marginY, marginX, height],
      [width - marginX, height - marginY, width, height]
    ];
    for (const [x0, y0, x1, y1] of boxes) {
      for (let y = y0; y < y1; y += 1) {
        for (let x = x0; x < x1; x += 1) {
          const i = (y * width + x) * 4;
          if (pixels[i + 3] < 16) continue;
          points.push([pixels[i], pixels[i + 1], pixels[i + 2]]);
        }
      }
    }
    if (!points.length) return [255, 255, 255];
    const sum = points.reduce((acc, point) => [acc[0] + point[0], acc[1] + point[1], acc[2] + point[2]], [0, 0, 0]);
    return sum.map(value => value / points.length);
  }

  function boxBlur(values, width, height, passes) {
    let source = new Float32Array(values);
    const work = new Float32Array(values.length);
    const count = Math.max(0, Math.round(Number(passes) || 0));
    for (let pass = 0; pass < count; pass += 1) {
      for (let y = 0; y < height; y += 1) {
        for (let x = 0; x < width; x += 1) {
          let total = 0;
          let samples = 0;
          for (let oy = -1; oy <= 1; oy += 1) {
            const yy = y + oy;
            if (yy < 0 || yy >= height) continue;
            for (let ox = -1; ox <= 1; ox += 1) {
              const xx = x + ox;
              if (xx < 0 || xx >= width) continue;
              total += source[yy * width + xx];
              samples += 1;
            }
          }
          work[y * width + x] = samples ? total / samples : source[y * width + x];
        }
      }
      source = new Float32Array(work);
    }
    return source;
  }

  function retainLargestComponent(values, width, height, threshold = 0.5) {
    const visited = new Uint8Array(values.length);
    let best = [];
    const queue = new Int32Array(values.length);
    for (let start = 0; start < values.length; start += 1) {
      if (visited[start] || values[start] < threshold) continue;
      let head = 0;
      let tail = 0;
      const component = [];
      queue[tail++] = start;
      visited[start] = 1;
      while (head < tail) {
        const index = queue[head++];
        component.push(index);
        const x = index % width;
        const y = Math.floor(index / width);
        const neighbors = [
          x > 0 ? index - 1 : -1,
          x + 1 < width ? index + 1 : -1,
          y > 0 ? index - width : -1,
          y + 1 < height ? index + width : -1
        ];
        for (const next of neighbors) {
          if (next < 0 || visited[next] || values[next] < threshold) continue;
          visited[next] = 1;
          queue[tail++] = next;
        }
      }
      if (component.length > best.length) best = component;
    }
    if (!best.length) return values;
    const keep = new Uint8Array(values.length);
    best.forEach(index => { keep[index] = 1; });
    const out = new Float32Array(values.length);
    for (let i = 0; i < values.length; i += 1) out[i] = keep[i] ? values[i] : 0;
    return out;
  }

  function sobel(luminance, width, height) {
    const out = new Float32Array(luminance.length);
    let maxValue = 0.0001;
    for (let y = 1; y < height - 1; y += 1) {
      for (let x = 1; x < width - 1; x += 1) {
        const a = luminance[(y - 1) * width + x - 1];
        const b = luminance[(y - 1) * width + x];
        const c = luminance[(y - 1) * width + x + 1];
        const d = luminance[y * width + x - 1];
        const f = luminance[y * width + x + 1];
        const g = luminance[(y + 1) * width + x - 1];
        const h = luminance[(y + 1) * width + x];
        const i = luminance[(y + 1) * width + x + 1];
        const gx = -a - 2 * d - g + c + 2 * f + i;
        const gy = -a - 2 * b - c + g + 2 * h + i;
        const value = Math.sqrt(gx * gx + gy * gy);
        out[y * width + x] = value;
        maxValue = Math.max(maxValue, value);
      }
    }
    for (let index = 0; index < out.length; index += 1) out[index] = clamp(out[index] / maxValue, 0, 1);
    return out;
  }

  function maskBounds(mask, width, height, threshold = 0.42) {
    if (!mask || !width || !height) return { x:0, y:0, w:1, h:1, pixels:0 };
    let minX=width, minY=height, maxX=-1, maxY=-1, pixels=0;
    for (let y=0; y<height; y+=1) for (let x=0; x<width; x+=1) {
      if (mask[y*width+x] < threshold) continue;
      pixels += 1; minX=Math.min(minX,x); minY=Math.min(minY,y); maxX=Math.max(maxX,x); maxY=Math.max(maxY,y);
    }
    if (maxX < minX || maxY < minY) return { x:0, y:0, w:1, h:1, pixels:0 };
    return { x:minX/width, y:minY/height, w:(maxX-minX+1)/width, h:(maxY-minY+1)/height, pixels };
  }

  function regionCrop(region) {
    const map = {
      "front-core": { x:.18, y:0, w:.64, h:.60 },
      "front-right-arm": { x:0, y:.12, w:.40, h:.52 },
      "front-left-arm": { x:.60, y:.12, w:.40, h:.52 },
      "front-right-leg": { x:.16, y:.46, w:.39, h:.54 },
      "front-left-leg": { x:.45, y:.46, w:.39, h:.54 },
      // retained for compatibility with older saved analysis requests
      "front-arms": { x:0, y:.08, w:1, h:.58 },
      "front-legs": { x:.10, y:.40, w:.80, h:.60 },
      "depth-map": { x:0, y:0, w:1, h:1 },
      "pose": { x:0, y:0, w:1, h:1 },
      full: { x:0, y:0, w:1, h:1 }
    };
    return map[region] || map.full;
  }

  function mapPointFromCrop(point, crop) {
    if (!Array.isArray(point) || point.length < 2) return point;
    return [clamp(crop.x + Number(point[0])*crop.w,0,1), clamp(crop.y + Number(point[1])*crop.h,0,1)];
  }

  function remapAnalysisFromCrop(analysis, crop) {
    if (!analysis || !crop || (crop.x===0 && crop.y===0 && crop.w===1 && crop.h===1)) return analysis;
    const out = JSON.parse(JSON.stringify(analysis));
    for (const part of out.components || out.parts || []) {
      const b=part.bbox;
      if (b && typeof b === "object" && !Array.isArray(b)) part.bbox={ x:crop.x+b.x*crop.w, y:crop.y+b.y*crop.h, w:b.w*crop.w, h:b.h*crop.h };
      else if (Array.isArray(b) && b.length>=4) part.bbox=[crop.x+b[0]*crop.w,crop.y+b[1]*crop.h,b[2]*crop.w,b[3]*crop.h];
      if (Array.isArray(part.outline)) part.outline=part.outline.map(pt=>mapPointFromCrop(pt,crop));
    }
    if (out.landmarks && typeof out.landmarks === "object") for (const [key,value] of Object.entries(out.landmarks)) out.landmarks[key]=mapPointFromCrop(value,crop);
    return out;
  }

  function mapPointToObject(point, bounds) {
    if (!Array.isArray(point) || point.length < 2) return point;
    const w=Math.max(.000001,bounds.w), h=Math.max(.000001,bounds.h);
    return [clamp((point[0]-bounds.x)/w,0,1), clamp((point[1]-bounds.y)/h,0,1)];
  }

  function analysisToObjectSpace(analysis, source) {
    if (!analysis || !source) return analysis;
    const bounds = source.objectBounds || maskBounds(source.mask, source.width, source.height);
    source.objectBounds = bounds;
    const out=JSON.parse(JSON.stringify(analysis));
    for (const part of out.components || []) {
      const b=part.bbox || {x:0,y:0,w:1,h:1};
      part.image_bbox={x:b.x,y:b.y,w:b.w,h:b.h};
      part.bbox={ x:clamp((b.x-bounds.x)/Math.max(.000001,bounds.w),0,1), y:clamp((b.y-bounds.y)/Math.max(.000001,bounds.h),0,1), w:clamp(b.w/Math.max(.000001,bounds.w),.001,1), h:clamp(b.h/Math.max(.000001,bounds.h),.001,1) };
      if (Array.isArray(part.outline)) { part.image_outline=part.outline.map(pt=>pt.slice()); part.outline=part.outline.map(pt=>mapPointToObject(pt,bounds)); }
      if (Array.isArray(part.detail_curves)) {
        part.image_detail_curves=part.detail_curves.map(curve=>(Array.isArray(curve)?curve:curve?.points||[]).map(pt=>pt.slice()));
        part.detail_curves=part.detail_curves.map(curve=>(Array.isArray(curve)?curve:curve?.points||[]).map(pt=>mapPointToObject(pt,bounds))).filter(curve=>curve.length>=2);
      }
    }
    if (out.landmarks && typeof out.landmarks === "object") {
      out.image_landmarks=JSON.parse(JSON.stringify(out.landmarks));
      for (const [key,value] of Object.entries(out.landmarks)) out.landmarks[key]=mapPointToObject(value,bounds);
    }
    out.object_bounds={...bounds};
    out.coordinate_space="object-normalized";
    return out;
  }

  const REFERENCE_SCOPE_OPTIONS = ["full", "region", "detail", "supporting"];
  const REFERENCE_REGION_OPTIONS = ["whole", "upper-body", "head", "torso", "shoulders", "left-arm", "right-arm", "pelvis", "legs", "left-leg", "right-leg", "custom"];
  const REFERENCE_PROJECTION_OPTIONS = ["orthographic", "near-orthographic", "perspective", "unknown"];

  function normalizeReferenceMeta(source, view) {
    if (!source) return null;
    source.scope = REFERENCE_SCOPE_OPTIONS.includes(source.scope) ? source.scope : "full";
    source.region = REFERENCE_REGION_OPTIONS.includes(source.region) ? source.region : "whole";
    source.projection = REFERENCE_PROJECTION_OPTIONS.includes(source.projection) ? source.projection : "near-orthographic";
    return source;
  }

  function broadRegionForPart(part) {
    const text = `${part?.id || ""} ${part?.label || ""} ${part?.category || ""}`.toLowerCase();
    if (/helmet|head|face|neck/.test(text)) return "head";
    if (/pelvis|hip|waist|codpiece/.test(text)) return "pelvis";
    if (/thigh|knee|shin|calf|ankle|boot|foot|leg/.test(text)) return "legs";
    if (/upper.?arm|forearm|gauntlet|elbow|hand|wrist|arm/.test(text)) return "arms";
    if (/shoulder|chest|torso|sternum|abdomen|abdominal|rib|back/.test(text)) return "torso";
    return "other";
  }


  function semanticSideForPart(part) {
    const text = `${part?.id || ""} ${part?.label || ""}`.toLowerCase();
    if (/\bleft\b|^left-|[-_]left\b/.test(text)) return "left";
    if (/\bright\b|^right-|[-_]right\b/.test(text)) return "right";
    return "center";
  }

  function partCenter(part) {
    const b = part?.bbox;
    if (!b || typeof b !== "object") return null;
    const x = Number(b.x), y = Number(b.y), w = Number(b.w), h = Number(b.h);
    if (![x,y,w,h].every(Number.isFinite)) return null;
    return [clamp(x + w/2,0,1), clamp(y + h/2,0,1)];
  }

  function averagePoint(a,b,fallback) {
    if (Array.isArray(a) && Array.isArray(b)) return [(Number(a[0])+Number(b[0]))/2,(Number(a[1])+Number(b[1]))/2];
    if (Array.isArray(a)) return [Number(a[0]),Number(a[1])];
    if (Array.isArray(b)) return [Number(b[0]),Number(b[1])];
    return fallback.slice();
  }

  function expectedAnchorForPart(part, landmarks) {
    const text = `${part?.id || ""} ${part?.label || ""}`.toLowerCase();
    const side = semanticSideForPart(part);
    const lm = landmarks || {};
    const sideKey = key => side === "left" ? `left_${key}` : side === "right" ? `right_${key}` : key;
    if (/hand/.test(text)) return lm[sideKey("hand")] || lm[sideKey("wrist")] || null;
    if (/wrist/.test(text)) return lm[sideKey("wrist")] || null;
    if (/forearm|gauntlet/.test(text)) return averagePoint(lm[sideKey("elbow")],lm[sideKey("wrist")],[side==="left"?.76:.24,.46]);
    if (/elbow/.test(text)) return lm[sideKey("elbow")] || null;
    if (/upper.?arm|bicep/.test(text)) return averagePoint(lm[sideKey("shoulder")],lm[sideKey("elbow")],[side==="left"?.72:.28,.33]);
    if (/shoulder/.test(text)) return lm[sideKey("shoulder")] || null;
    if (/boot|foot/.test(text)) return lm[sideKey("foot")] || lm[sideKey("ankle")] || null;
    if (/ankle/.test(text)) return lm[sideKey("ankle")] || null;
    if (/shin|calf|lower.?leg/.test(text)) return averagePoint(lm[sideKey("knee")],lm[sideKey("ankle")],[side==="left"?.56:.44,.83]);
    if (/knee/.test(text)) return lm[sideKey("knee")] || null;
    if (/thigh|upper.?leg/.test(text)) return averagePoint(lm[sideKey("hip")],lm[sideKey("knee")],[side==="left"?.56:.44,.67]);
    if (/helmet|head|face/.test(text)) return lm.head_center || null;
    if (/neck/.test(text)) return lm.neck || null;
    if (/chest|sternum/.test(text)) return lm.sternum || null;
    if (/pelvis|hip|waist|codpiece/.test(text) && side==="center") return lm.pelvis_center || null;
    return null;
  }

  function semanticPlacementCheck(part, landmarks, view = "front") {
    const center = partCenter(part);
    if (!center) return { valid:false, reason:"missing or invalid component bounding box" };
    const [x,y] = center;
    const lm = landmarks || {};
    const mid = averagePoint(lm.left_shoulder,lm.right_shoulder,[.5,.25])[0];
    const shouldersY = averagePoint(lm.left_shoulder,lm.right_shoulder,[.5,.24])[1];
    const pelvisY = Array.isArray(lm.pelvis_center) ? Number(lm.pelvis_center[1]) : .54;
    const side = semanticSideForPart(part);
    const broad = broadRegionForPart(part);
    const text = `${part?.id || ""} ${part?.label || ""}`.toLowerCase();

    if (/\b(left|right)[ _-]?leg\b/.test(text) && !/thigh|knee|shin|calf|lower.?leg|ankle|boot|foot/.test(text)) {
      return { valid:false, reason:"broad leg label is not a valid high-detail armor component; thigh/knee/shin/boot separation is required" };
    }
    if (/\b(left|right)[ _-]?arm\b/.test(text) && !/upper.?arm|bicep|elbow|forearm|gauntlet|wrist|hand/.test(text)) {
      return { valid:false, reason:"broad arm label is not a valid high-detail armor component; upper-arm/elbow/forearm/hand separation is required" };
    }

    if (broad === "legs" && y < pelvisY - .035) return { valid:false, reason:"leg component is above the pelvis" };
    if (/hand|wrist/.test(text) && y < shouldersY + .10) return { valid:false, reason:"hand/wrist component is inside the upper-torso height band" };
    if (/helmet|head|face/.test(text) && y > shouldersY + .02) return { valid:false, reason:"head component is below the shoulder line" };

    // Anatomical left/right are the subject's left/right. In a front orthographic view,
    // subject-right appears on the viewer's left and subject-left on the viewer's right.
    const backView = view === "back";
    if (side === "right" && (backView ? x < mid - .035 : x > mid + .035) && broad !== "torso") return { valid:false, reason:"subject-right exterior component crossed the assembly centerline" };
    if (side === "left" && (backView ? x > mid + .035 : x < mid - .035) && broad !== "torso") return { valid:false, reason:"subject-left exterior component crossed the assembly centerline" };

    const anchor = expectedAnchorForPart(part,lm);
    if (anchor) {
      const distance = Math.hypot(x-Number(anchor[0]), y-Number(anchor[1]));
      // The canonical hand/foot boxes are centered up to .195 from their joint anchors.
      // Keep the gate strict while allowing the engine's own fallback scaffold to pass.
      const limit = /hand|wrist|elbow|knee|ankle|boot|foot/.test(text) ? .21 : /forearm|gauntlet|upper.?arm|thigh|shin|calf/.test(text) ? .23 : .28;
      if (distance > limit) return { valid:false, reason:`component is ${distance.toFixed(3)} normalized units from its exterior connection anchor` };
    }
    return { valid:true, reason:"exterior assembly placement is plausible" };
  }

  function passAllowsPart(region, part) {
    const text = `${part?.id || ""} ${part?.label || ""}`.toLowerCase();
    if (/\barm\b/.test(text) && /\bleg|thigh|knee|shin|calf|boot|foot\b/.test(text)) return false;
    if (region === "front-core") return /helmet|head|face|neck|shoulder|chest|torso|sternum|abdomen|abdominal|rib|pelvis|waist|codpiece/.test(text) && !/forearm|gauntlet|hand|wrist|thigh|knee|shin|calf|boot|foot|\bleg\b|\barm\b/.test(text);
    if (region === "front-right-arm") return semanticSideForPart(part)==="right" && /upper.?arm|bicep|elbow|forearm|gauntlet|wrist|hand/.test(text);
    if (region === "front-left-arm") return semanticSideForPart(part)==="left" && /upper.?arm|bicep|elbow|forearm|gauntlet|wrist|hand/.test(text);
    if (region === "front-right-leg") return semanticSideForPart(part)==="right" && /thigh|knee|shin|calf|lower.?leg|ankle|boot|foot/.test(text);
    if (region === "front-left-leg") return semanticSideForPart(part)==="left" && /thigh|knee|shin|calf|lower.?leg|ankle|boot|foot/.test(text);
    return true;
  }

  function tagAnalysisPass(analysis, region) {
    const out = JSON.parse(JSON.stringify(analysis || {}));
    if (Array.isArray(out.components)) for (const part of out.components) part.analysis_pass = region;
    return out;
  }

  function localStructuralRegionAnalysis(engine, source, region, landmarks) {
    if (!engine || typeof engine.structuralRegionAnalysis !== "function") throw new Error("Continuum local structural segmentation engine is unavailable.");
    const tagged = tagAnalysisPass(engine.structuralRegionAnalysis(region, source), region);
    const checked = semanticPlacementIntegrity(tagged, landmarks || {}, "front");
    if (checked?.semantic_integrity?.rejected) {
      const reasons = (checked.rejected_components || []).map(part => `${part.label || part.id}: ${part.rejection_reason}`).join("; ");
      throw new Error(`Local structural segmentation failed ${region}: ${reasons}`);
    }
    return checked;
  }

  const STRUCTURAL_REGION_IDS = Object.freeze({
    "front-core":["helmet","chest","abdomen","pelvis","right-shoulder","left-shoulder"],
    "front-right-arm":["right-upper-arm","right-elbow","right-forearm","right-hand"],
    "front-left-arm":["left-upper-arm","left-elbow","left-forearm","left-hand"],
    "front-right-leg":["right-thigh","right-knee","right-shin","right-boot"],
    "front-left-leg":["left-thigh","left-knee","left-shin","left-boot"]
  });

  function thresholdMask(mask, threshold) {
    const out=new Float32Array(mask?.length||0);for(let i=0;i<out.length;i+=1)out[i]=Number(mask[i]||0)>=threshold?1:0;return out;
  }

  function mirrorAnalysisWithinBounds(analysis, bounds) {
    const out=JSON.parse(JSON.stringify(analysis||{})),b=bounds||{x:0,y:0,w:1,h:1};
    for(const part of out.components||[]){
      const box=componentBox(part);if(box)part.bbox={x:b.x+b.w-(box.x-b.x)-box.w,y:box.y,w:box.w,h:box.h};
      if(Array.isArray(part.outline))part.outline=part.outline.map(point=>[b.x+b.w-(Number(point[0])-b.x),Number(point[1])]).reverse();
    }
    return out;
  }

  function recoveryAnchorDefinition(part) {
    const id=canonicalPartId(part),side=id.startsWith("right-")?"right":id.startsWith("left-")?"left":"";
    if(!side)return null;
    const key=name=>`${side}_${name}`;
    if(id.endsWith("upper-arm"))return{start:key("shoulder"),end:key("elbow"),kind:"segment"};
    if(id.endsWith("elbow"))return{start:key("elbow"),end:key("elbow"),kind:"joint"};
    if(id.endsWith("forearm"))return{start:key("elbow"),end:key("wrist"),kind:"segment"};
    if(id.endsWith("hand"))return{start:key("wrist"),end:key("hand"),kind:"segment"};
    if(id.endsWith("thigh"))return{start:key("hip"),end:key("knee"),kind:"segment"};
    if(id.endsWith("knee"))return{start:key("knee"),end:key("knee"),kind:"joint"};
    if(id.endsWith("shin"))return{start:key("knee"),end:key("ankle"),kind:"segment"};
    if(id.endsWith("boot"))return{start:key("ankle"),end:key("foot"),kind:"segment"};
    return null;
  }

  function pointSegmentDistance(point,a,b) {
    const dx=b[0]-a[0],dy=b[1]-a[1],length2=dx*dx+dy*dy;
    if(length2<1e-10)return Math.hypot(point[0]-a[0],point[1]-a[1]);
    const t=clamp(((point[0]-a[0])*dx+(point[1]-a[1])*dy)/length2,0,1);
    return Math.hypot(point[0]-(a[0]+t*dx),point[1]-(a[1]+t*dy));
  }

  function maskBoundsAlongAnchors(source,start,end,radius) {
    if(!source?.mask||!source.width||!source.height)return null;
    const width=Number(source.width),height=Number(source.height),length=Math.hypot(end[0]-start[0],end[1]-start[1]);
    const alongPad=Math.max(radius*.65,length*.09),x0=clamp(Math.min(start[0],end[0])-radius-alongPad,0,1),x1=clamp(Math.max(start[0],end[0])+radius+alongPad,0,1),y0=clamp(Math.min(start[1],end[1])-radius-alongPad,0,1),y1=clamp(Math.max(start[1],end[1])+radius+alongPad,0,1);
    let minX=width,minY=height,maxX=-1,maxY=-1,count=0;
    const px0=Math.max(0,Math.floor(x0*width)),px1=Math.min(width-1,Math.ceil(x1*width)),py0=Math.max(0,Math.floor(y0*height)),py1=Math.min(height-1,Math.ceil(y1*height));
    for(let y=py0;y<=py1;y+=1)for(let x=px0;x<=px1;x+=1){
      if(Number(source.mask[y*width+x]||0)<.42)continue;
      const point=[(x+.5)/width,(y+.5)/height];
      if(pointSegmentDistance(point,start,end)>radius)continue;
      count+=1;minX=Math.min(minX,x);maxX=Math.max(maxX,x);minY=Math.min(minY,y);maxY=Math.max(maxY,y);
    }
    if(count<8||maxX<minX||maxY<minY)return null;
    return{x:minX/width,y:minY/height,w:Math.max(2,(maxX-minX+1))/width,h:Math.max(2,(maxY-minY+1))/height,mask_pixels:count};
  }

  function anchorBoundedRecoveryAnalysis(analysis,source,landmarks,view) {
    const components=[],rejected=[...(analysis?.rejected_components||[])],manual=source?.manualLandmarks||{},objectBounds=source?.objectBounds||maskBounds(source?.mask,source?.width,source?.height);
    for(const part of analysis?.components||[]){
      const definition=recoveryAnchorDefinition(part);
      if(!definition){components.push(part);continue;}
      const start=landmarks?.[definition.start],end=landmarks?.[definition.end],box=componentBox(part);
      if(!Array.isArray(start)||!Array.isArray(end)||!box){rejected.push({...part,rejection_reason:`Anchor-bounded recovery needs ${definition.start} and ${definition.end}.`});continue;}
      const baseCross=Math.min(Math.max(.006,Number(box.w||0)),Math.max(.006,Number(box.h||0)));
      const radius=clamp(Math.max(baseCross*.72,Number(objectBounds?.w||.5)*.022),.008,.085);
      const bounded=maskBoundsAlongAnchors(source,start,end,radius);
      if(!bounded){rejected.push({...part,rejection_reason:`No threshold-confirmed exterior mask pixels were found between ${definition.start} and ${definition.end}.`});continue;}
      const ownerKeys=[definition.start,definition.end].filter((key,index,rows)=>rows.indexOf(key)===index&&Array.isArray(manual[key]));
      const ownerComplete=ownerKeys.length===new Set([definition.start,definition.end]).size;
      components.push({...part,bbox:{x:bounded.x,y:bounded.y,w:bounded.w,h:bounded.h},outline:[[bounded.x,bounded.y],[bounded.x+bounded.w,bounded.y],[bounded.x+bounded.w,bounded.y+bounded.h],[bounded.x,bounded.y+bounded.h]],anchor_bounded_recovery:true,anchor_start:definition.start,anchor_end:definition.end,anchor_source:ownerComplete?"owner-confirmed-fit-articulation-points":ownerKeys.length?"owner-plus-calculated-fit-articulation-points":"calculated-fit-articulation-points",owner_anchor_keys:ownerKeys,mask_support_pixels:bounded.mask_pixels,source_view:view,observed:[...(part.observed||[]),`${bounded.mask_pixels} exterior mask pixels bounded this component between ${definition.start} and ${definition.end}.`],inferred:[...(part.inferred||[]),"Human-fit anchors constrained the search region but did not create or reshape pixels outside the visible exterior mask."]});
    }
    return{...(analysis||{}),components,rejected_components:rejected,anchor_bounded_recovery:{applied:true,view,adapted_components:components.filter(part=>part.anchor_bounded_recovery===true).length,rejected_anchor_components:rejected.filter(part=>/Anchor-bounded recovery|threshold-confirmed exterior mask pixels/.test(String(part.rejection_reason||""))).length,owner_anchor_components:components.filter(part=>part.anchor_source==="owner-confirmed-fit-articulation-points").length,geometry_authority:"visible-exterior-mask"}};
  }

  function localRecoveryPass(engine, source, region, landmarks, view, threshold) {
    if(!source?.mask||!engine||typeof engine.structuralRegionAnalysis!=="function")return null;
    const localMask=thresholdMask(source.mask,threshold),localSource={...source,mask:localMask,objectBounds:null};
    const bounds=maskBounds(localMask,source.width,source.height,.42);
    let analysis=tagAnalysisPass(engine.structuralRegionAnalysis(region,localSource),region);
    if(view==="back")analysis=mirrorAnalysisWithinBounds(analysis,bounds);
    analysis=anchorBoundedRecoveryAnalysis(analysis,localSource,landmarks||{},view);
    const checked=semanticPlacementIntegrity(analysis,landmarks||{},view);
    return {...checked,local_threshold:threshold,local_bounds:bounds,anchor_bounded_recovery:analysis.anchor_bounded_recovery};
  }

  function recoveredStructuralRegion(engine, source, region, landmarks, view) {
    if(source?.scope!=="full"||source?.region!=="whole"||!["orthographic","near-orthographic"].includes(source?.projection))return null;
    const first=localRecoveryPass(engine,source,region,landmarks,view,.34),second=localRecoveryPass(engine,source,region,landmarks,view,.54);
    if(!first||!second)return null;
    const consensus=consensusAnalysis(first,second,view),required=new Set(STRUCTURAL_REGION_IDS[region]||[]);
    const components=(consensus.components||[]).filter(part=>required.has(canonicalPartId(part))).map(part=>({
      ...part,
      identity_confirmed:false,
      structural_hypothesis_confirmed:true,
      visibility_state:"calculated",
      evidence_pass_count:2,
      evidence_mode:"dual-threshold-anchor-bounded-exterior-mask-recovery",
      source_view:view,
      truth_state:"calculated_exterior_component_hypothesis_bounded_by_reference_mask",
      observed:["Two threshold-independent silhouette passes bounded this component region in the selected reference."],
      inferred:["The component name supplies exterior assembly order and non-geometric human-fit context because Sentra did not return repeatable component JSON; it does not authorize an internal human form or alter the visible armor contour."]
    }));
    return {...consensus,view,components,structural_recovery:true,evidence_summary:{...(consensus.evidence_summary||{}),independent_passes:2,confirmed_components:components.length,recovery_mode:"dual-threshold-anchor-bounded-exterior-mask-recovery",anchor_bounded_components:components.filter(part=>part.anchor_bounded_recovery===true).length,owner_anchor_bounded_components:components.filter(part=>part.anchor_source==="owner-confirmed-fit-articulation-points").length,sentra_identity_claimed:false,human_occupant_fit_reasoning:true,visible_exterior_evidence_is_geometry_authority:true,internal_human_form_generated:false},notes:[...(consensus.notes||[]),"Sentra component JSON was incomplete; Continuum searched between the fit/articulation anchors and accepted only exterior pixels repeated by two mask thresholds. Owner anchors constrain where to look; they do not manufacture an occupant or reshape armor."]};
  }

  function mergeObservedAndRecovered(observed, recovered, view) {
    const chosen=new Map();
    for(const part of recovered?.components||[]){const id=canonicalPartId(part);if(id)chosen.set(id,part);}
    for(const part of observed?.components||[]){const id=canonicalPartId(part);if(id)chosen.set(id,part);}
    const recoveredCount=[...chosen.values()].filter(part=>part.structural_hypothesis_confirmed===true).length;
    return {
      ...(recovered||{}),...(observed||{}),view,components:[...chosen.values()],
      rejected_components:[...(observed?.rejected_components||[]),...(recovered?.rejected_components||[])],
      evidence_summary:{...(recovered?.evidence_summary||{}),...(observed?.evidence_summary||{}),independent_passes:2,confirmed_components:chosen.size,recovered_components:recoveredCount,sentra_confirmed_components:chosen.size-recoveredCount,occlusion_policy:"unknown-not-fabricated"},
      notes:[...(observed?.notes||[]),...(recovered?.notes||[])]
    };
  }

  function semanticPlacementIntegrity(analysis, landmarks, view = "front") {
    if (!analysis || !Array.isArray(analysis.components)) return analysis;
    const accepted=[], rejected=[];
    for (const part of analysis.components) {
      const pass = String(part.analysis_pass || "");
      if (pass && !passAllowsPart(pass,part)) {
        rejected.push({...part,rejection_reason:`${part.label||part.id} is not allowed in ${pass}`});
        continue;
      }
      const check=semanticPlacementCheck(part,landmarks,view);
      if (!check.valid) rejected.push({...part,rejection_reason:check.reason});
      else accepted.push(part);
    }
    return {
      ...analysis,
      components:accepted,
      rejected_components:rejected,
      semantic_integrity:{
        passed:rejected.length===0,
        accepted:accepted.length,
        rejected:rejected.length,
        reasons:rejected.map(p=>`${p.label||p.id}: ${p.rejection_reason}`)
      }
    };
  }

  function sourceSupportsRegion(source, region) {
    if (!source) return false;
    normalizeReferenceMeta(source, source.view || "front");
    if (source.scope === "full" || source.region === "whole") return true;
    const map = {
      "upper-body": new Set(["head","torso","arms","pelvis"]),
      head: new Set(["head"]), torso: new Set(["torso"]), shoulders: new Set(["torso","arms"]),
      "left-arm": new Set(["arms"]), "right-arm": new Set(["arms"]), pelvis: new Set(["pelvis"]),
      legs: new Set(["legs"]), "left-leg": new Set(["legs"]), "right-leg": new Set(["legs"]), custom: new Set(["other"])
    };
    return Boolean(map[source.region]?.has(region));
  }

  function sourceRegistrationReadiness(source, view) {
    normalizeReferenceMeta(source, view);
    const b = source.objectBounds || maskBounds(source.mask, source.width, source.height); source.objectBounds = b;
    const canvasArea = Math.max(1, source.width * source.height);
    const objectArea = Math.max(0, b.w * source.width * b.h * source.height);
    const coverage = clamp(objectArea / canvasArea, 0, 1);
    const coverageScore = coverage < .03 ? .25 : coverage > .97 ? .78 : clamp(.58 + Math.min(.34, coverage * .72), .58, .94);
    const projectionWeight = source.projection === "orthographic" ? 1 : source.projection === "near-orthographic" ? .94 : source.projection === "perspective" ? .68 : .82;
    const scopeWeight = source.scope === "full" ? 1 : source.scope === "region" ? .96 : source.scope === "detail" ? .88 : .82;
    return clamp(coverageScore * projectionWeight * scopeWeight, 0, 1);
  }

  function fullViewAspect(source) {
    if (!source || source.scope !== "full" || source.region !== "whole") return null;
    const envelopePoints=cleanManualEvidencePoints(source.manualEvidencePoints,source.view).filter(point=>point.component_id==="whole-object"),byRole=Object.fromEntries(envelopePoints.map(point=>[point.role,point.point]));
    const hasOwnerEnvelope=byRole.x_min&&byRole.x_max&&byRole.y_min&&byRole.y_max;
    const b = hasOwnerEnvelope?{
      x:Math.min(byRole.x_min[0],byRole.x_max[0]),
      y:Math.min(byRole.y_min[1],byRole.y_max[1]),
      w:Math.abs(byRole.x_max[0]-byRole.x_min[0]),
      h:Math.abs(byRole.y_max[1]-byRole.y_min[1]),
      owner_confirmed:true
    }:(source.objectBounds || maskBounds(source.mask, source.width, source.height));
    if(!hasOwnerEnvelope)source.objectBounds = b;
    const transform=structuralEngine()?.sanitizeTransform(source.referenceTransform)||{scaleX:1,scaleY:1};
    const w = b.w * source.width * transform.scaleX, h = b.h * source.height * transform.scaleY;
    return w > 1 && h > 1 ? w / h : null;
  }

  function relativeShapeFromReferences(sources) {
    const frontAspect=fullViewAspect(sources.front),sideAspect=fullViewAspect(sources.side),topAspect=fullViewAspect(sources.top);
    const widthCandidates=[],depthCandidates=[];
    if(frontAspect)widthCandidates.push({value:frontAspect,source:"front-width/height"});
    if(sideAspect)depthCandidates.push({value:sideAspect,source:"side-depth/height"});
    if(frontAspect&&topAspect)depthCandidates.push({value:frontAspect/topAspect,source:"top-width/depth"});
    if(!frontAspect&&sideAspect&&topAspect)widthCandidates.push({value:sideAspect*topAspect,source:"side-depth/height+top-width/depth"});
    const weightedMean=rows=>rows.length?rows.reduce((sum,row)=>sum+row.value,0)/rows.length:null;
    const width=weightedMean(widthCandidates),depth=weightedMean(depthCandidates);
    const topWidthDepth=topAspect||((width&&depth)?width/depth:null);
    const disagreement=rows=>rows.length>1?Math.abs(rows[0].value-rows[1].value)/Math.max(.000001,(rows[0].value+rows[1].value)/2):0;
    const manualPointCount=VIEW_KEYS.reduce((sum,view)=>sum+cleanManualEvidencePoints(sources?.[view]?.manualEvidencePoints,view).length,0);
    return {
      width_to_height:width,
      depth_to_height:depth,
      width_to_depth:topWidthDepth,
      interpreted:Boolean(width&&depth),
      source_aspects:{front_width_height:frontAspect,side_depth_height:sideAspect,top_width_depth:topAspect},
      cross_view_disagreement:Math.max(disagreement(widthCandidates),disagreement(depthCandidates)),
      owner_labeled_point_count:manualPointCount,
      truth_state:"relative-image-proportion-not-millimeter-scale"
    };
  }

  function reconstructionDimensions(sources, settings) {
    const blueprint=settings?.blueprintDimensions;if(blueprint&&[blueprint.width,blueprint.height,blueprint.depth].every(value=>Number.isFinite(Number(value))&&Number(value)>0)){const grounded=(blueprint.units||settings?.blueprintDimensionUnits)==="mm";return{widthMm:Number(blueprint.width),heightMm:Number(blueprint.height),depthMm:Number(blueprint.depth),scale_state:grounded?"resolved":"relative",units:grounded?"mm":"relative",relative_shape:{width_to_height:Number(blueprint.width)/Number(blueprint.height),depth_to_height:Number(blueprint.depth)/Number(blueprint.height),width_to_depth:Number(blueprint.width)/Number(blueprint.depth),interpreted:true,truth_state:grounded?"registered-blueprint-dimensions":"registered-blueprint-relative-shape"}};}
    const scale=resolveScaleFromReferences(sources,settings),relative=relativeShapeFromReferences(sources);
    if(scale.complete)return{widthMm:scale.width,heightMm:scale.height,depthMm:scale.depth,scale_state:"resolved",units:"mm",relative_shape:relative};
    const height=100,width=relative.width_to_height?height*relative.width_to_height:Math.max(1,Number(settings?.widthMm)||50),depth=relative.depth_to_height?height*relative.depth_to_height:Math.max(1,Number(settings?.depthMm)||25);
    return{widthMm:width,heightMm:height,depthMm:depth,scale_state:"relative",units:"relative",relative_shape:relative};
  }

  function resolveScaleFromReferences(sources, settings) {
    const blueprint=settings?.blueprintDimensions;if(blueprint&&[blueprint.width,blueprint.height,blueprint.depth].every(value=>Number.isFinite(Number(value))&&Number(value)>0))return{width:Number(blueprint.width),height:Number(blueprint.height),depth:Number(blueprint.depth),axes:{width:"blueprint",height:"blueprint",depth:"blueprint"},state:"resolved",anchor_axis:"blueprint",anchor_mm:Number(blueprint.height),complete:true};
    const axis = ["width","height","depth"].includes(settings.scaleAxis) ? settings.scaleAxis : "height";
    const anchor = Number(settings.scaleValueMm);
    const resolved = { width:null, height:null, depth:null, axes:{}, state:"unresolved", anchor_axis:axis, anchor_mm:null };
    if (!settings.scaleKnown || !Number.isFinite(anchor) || anchor <= 0) return resolved;
    resolved[axis] = anchor; resolved.axes[axis] = "measured"; resolved.anchor_mm = anchor; resolved.state = "anchored";
    const frontAspect = fullViewAspect(sources.front); // width / height
    const sideAspect = fullViewAspect(sources.side);   // depth / height
    const topAspect = fullViewAspect(sources.top);     // width / depth; top vertical is depth, never body height
    for (let pass=0; pass<4; pass+=1) {
      if (frontAspect) {
        if (resolved.height && !resolved.width) { resolved.width = resolved.height * frontAspect; resolved.axes.width = "derived-front"; }
        if (resolved.width && !resolved.height) { resolved.height = resolved.width / frontAspect; resolved.axes.height = "derived-front"; }
      }
      if (sideAspect) {
        if (resolved.height && !resolved.depth) { resolved.depth = resolved.height * sideAspect; resolved.axes.depth = "derived-side"; }
        if (resolved.depth && !resolved.height) { resolved.height = resolved.depth / sideAspect; resolved.axes.height = "derived-side"; }
      }
      if (topAspect) {
        if (resolved.depth && !resolved.width) { resolved.width = resolved.depth * topAspect; resolved.axes.width = "derived-top"; }
        if (resolved.width && !resolved.depth) { resolved.depth = resolved.width / topAspect; resolved.axes.depth = "derived-top"; }
      }
    }
    resolved.complete = Boolean(resolved.width && resolved.height && resolved.depth);
    resolved.state = resolved.complete ? "resolved" : "partially-resolved";
    return resolved;
  }

  function canonicalPartId(part) {
    const engine=structuralEngine();
    return engine?.canonicalPartId ? engine.canonicalPartId(part) : String(part?.id || part?.label || "").toLowerCase().replace(/[^a-z0-9]+/g,"-").replace(/^-+|-+$/g,"");
  }

  function regionAgreement(analyses, sources) {
    const result = {};
    const frontParts = Array.isArray(analyses?.front?.components) ? analyses.front.components : [];
    for (const region of ["head","torso","arms","pelvis","legs"]) {
      const baseline = frontParts.filter(part => broadRegionForPart(part) === region);
      const baseIds = new Set(baseline.map(canonicalPartId).filter(Boolean));
      const supporting = [];
      for (const view of ["back","side","top"]) {
        const source = sources?.[view], analysis = analyses?.[view];
        if (!source || !analysis || !sourceSupportsRegion(source,region)) continue;
        const parts = Array.isArray(analysis.components) ? analysis.components : Array.isArray(analysis.parts) ? analysis.parts : [];
        const ids = new Set(parts.filter(part => (view === "back" || part.identity_confirmed === true) && (broadRegionForPart(part) === region || source.scope === "supporting")).map(canonicalPartId).filter(Boolean));
        if (!ids.size) continue;
        const intersection = [...baseIds].filter(id => ids.has(id)).length;
        const union = new Set([...baseIds,...ids]).size || 1;
        const score = baseIds.size ? intersection / union : 0;
        supporting.push({ view, score, matches:intersection, candidates:union });
      }
      if (!supporting.length) result[region] = { state:"front-only", score:null, views:["front"], parts:baseIds.size };
      else result[region] = { state:"cross-view", score:supporting.reduce((sum,row)=>sum+row.score,0)/supporting.length, views:["front",...supporting.map(row=>row.view)], parts:baseIds.size, comparisons:supporting };
    }
    return result;
  }

  function landmarkRegistration(analyses, sources) {
    const rows=[];
    const front=analyses?.front?.landmarks || {};
    for (const view of ["back","side","top"]) {
      const other=analyses?.[view]?.landmarks || {};
      const shared=Object.keys(front).filter(key=>Array.isArray(front[key])&&Array.isArray(other[key]));
      if (!shared.length) { rows.push({view,shared:0,score:null}); continue; }
      // Only compare physically shared axes without pretending that TOP vertical is body height.
      // FRONT/BACK and FRONT/SIDE share body height; FRONT/TOP share lateral width.
      const deltas=shared.map(key=>view==="side"||view==="back"?Math.abs(Number(front[key][1])-Number(other[key][1])):Math.abs(Number(front[key][0])-Number(other[key][0]))).filter(Number.isFinite);
      const mean=deltas.length?deltas.reduce((a,b)=>a+b,0)/deltas.length:1;
      rows.push({view,shared:deltas.length,score:clamp(Math.exp(-4*mean),0,1),mean_axis_delta:mean});
    }
    return rows;
  }

  function calibrationForSources(sources, settings, analyses = null) {
    const rows={}, scores=[];
    const scale=resolveScaleFromReferences(sources,settings);
    const expected = scale.complete ? { front:[scale.width,scale.height], back:[scale.width,scale.height], side:[scale.depth,scale.height], top:[scale.width,scale.depth] } : null;
    for (const view of VIEW_KEYS) {
      const source=sources[view]; if(!source) continue; normalizeReferenceMeta(source,view);
      const b=source.objectBounds || maskBounds(source.mask,source.width,source.height); source.objectBounds=b;
      const transform=structuralEngine()?.sanitizeTransform(source.referenceTransform)||{scaleX:1,scaleY:1};
      const baseAspect=(b.w*source.width)/Math.max(1,b.h*source.height),radians=Math.abs(Number(transform.rotateDeg||0))*Math.PI/180,cos=Math.abs(Math.cos(radians)),sin=Math.abs(Math.sin(radians)),scaledWidth=baseAspect*transform.scaleX,scaledHeight=transform.scaleY;
      const observed=(scaledWidth*cos+scaledHeight*sin)/Math.max(.000001,scaledWidth*sin+scaledHeight*cos);
      const readiness=sourceRegistrationReadiness(source,view);
      let dimensionalScore=null, exp=null, pxPerMm=null;
      if (expected && source.scope === "full" && source.region === "whole") {
        exp=expected[view][0]/expected[view][1];
        const error=Math.abs(Math.log(Math.max(.000001,observed)/Math.max(.000001,exp)));
        dimensionalScore=clamp(Math.exp(-1.45*error),0,1);
        pxPerMm=[(b.w*source.width)/expected[view][0],(b.h*source.height)/expected[view][1]];
      }
      const score=dimensionalScore==null?readiness:clamp(readiness*.45+dimensionalScore*.55,0,1); scores.push(score);
      rows[view]={ bounds:b, observed_aspect:observed, expected_aspect:exp, score, readiness_score:readiness, dimensional_score:dimensionalScore, pixels_per_mm:pxPerMm, working_pixels:[source.width,source.height], scope:source.scope, region:source.region, projection:source.projection };
    }
    const overall=scores.length?scores.reduce((a,b)=>a+b,0)/scores.length:0;
    return { views:rows, overall_score:overall, registration_score:overall, view_count:scores.length, scale, relative_shape:relativeShapeFromReferences(sources), region_agreement:analyses?regionAgreement(analyses,sources):{}, landmark_registration:analyses?landmarkRegistration(analyses,sources):[], calibrated_at:new Date().toISOString() };
  }

  function segmentationMetrics(analysis) {
    const parts=Array.isArray(analysis?.components)?analysis.components:[];
    if(!parts.length) return { parts:0, mean_confidence:0, pixel_contours:0, fallbacks:0 };
    const mean=parts.reduce((sum,p)=>sum+clamp(p.confidence ?? .5,0,1),0)/parts.length;
    const pixel=parts.filter(p=>String(p.contour_method||p.geometry_method||"").includes("pixel")).length;
    return { parts:parts.length, mean_confidence:mean, pixel_contours:pixel, fallbacks:Math.max(0,parts.length-pixel) };
  }

  function componentBox(part) {
    const value=part?.image_bbox||part?.bbox;
    if(Array.isArray(value)&&value.length>=4)return{x:Number(value[0]),y:Number(value[1]),w:Number(value[2]),h:Number(value[3])};
    if(value&&typeof value==="object")return{x:Number(value.x),y:Number(value.y),w:Number(value.w??value.width),h:Number(value.h??value.height)};
    return null;
  }

  function boxAgreement(a,b) {
    const A=componentBox(a),B=componentBox(b);if(!A||!B||![A.x,A.y,A.w,A.h,B.x,B.y,B.w,B.h].every(Number.isFinite))return{passed:false,iou:0,center_distance:Infinity};
    const x0=Math.max(A.x,B.x),y0=Math.max(A.y,B.y),x1=Math.min(A.x+A.w,B.x+B.w),y1=Math.min(A.y+A.h,B.y+B.h),intersection=Math.max(0,x1-x0)*Math.max(0,y1-y0),union=A.w*A.h+B.w*B.h-intersection;
    const centerDistance=Math.hypot(A.x+A.w/2-(B.x+B.w/2),A.y+A.h/2-(B.y+B.h/2));
    const widthRatio=Math.max(A.w,B.w)/Math.max(.000001,Math.min(A.w,B.w)),heightRatio=Math.max(A.h,B.h)/Math.max(.000001,Math.min(A.h,B.h));
    const iou=union>0?intersection/union:0;
    return{passed:(iou>=.08||centerDistance<=.09)&&widthRatio<=2.8&&heightRatio<=2.8,iou,center_distance:centerDistance};
  }

  function averageBox(a,b) {
    const A=componentBox(a),B=componentBox(b);return{x:(A.x+B.x)/2,y:(A.y+B.y)/2,w:(A.w+B.w)/2,h:(A.h+B.h)/2};
  }

  function consensusAnalysis(first,second,view,allowedIds=null) {
    const allowed=allowedIds instanceof Set?allowedIds:null,firstMap=new Map(),secondMap=new Map();
    for(const part of first?.components||[]){const id=canonicalPartId(part);if(id&&(!allowed||allowed.has(id))&&!firstMap.has(id))firstMap.set(id,part);}
    for(const part of second?.components||[]){const id=canonicalPartId(part);if(id&&(!allowed||allowed.has(id))&&!secondMap.has(id))secondMap.set(id,part);}
    const components=[],rejected=[];
    for(const id of new Set([...firstMap.keys(),...secondMap.keys()])){
      const a=firstMap.get(id),b=secondMap.get(id);
      if(!a||!b){rejected.push({...JSON.parse(JSON.stringify(a||b)),id,visibility_state:"unknown",identity_confirmed:false,evidence_pass_count:1,rejection_reason:"Component appeared in only one of two independent visibility scans."});continue;}
      const agreement=boxAgreement(a,b);
      if(!agreement.passed){rejected.push({...JSON.parse(JSON.stringify(Number(a.confidence||0)>=Number(b.confidence||0)?a:b)),id,visibility_state:"unknown",identity_confirmed:false,evidence_pass_count:2,rejection_reason:`Independent scans disagreed on placement (IoU ${agreement.iou.toFixed(2)}, center delta ${agreement.center_distance.toFixed(3)}).`});continue;}
      const preferred=Number(a.confidence||0)>=Number(b.confidence||0)?a:b;
      components.push({...JSON.parse(JSON.stringify(preferred)),id,bbox:averageBox(a,b),confidence:clamp((Number(a.confidence||0)+Number(b.confidence||0))/2,0,1),identity_confirmed:true,visibility_state:"observed",evidence_pass_count:2,evidence_mode:"independent-vision-consensus",source_view:view,scan_agreement:{iou:agreement.iou,center_distance:agreement.center_distance},observed:[...(a.observed||[]),...(b.observed||[]),"The component identity and placement were independently detected twice in this view."],inferred:[...(a.inferred||[]),...(b.inferred||[])]});
    }
    return{...(first||second||{}),view,components,rejected_components:rejected,evidence_summary:{independent_passes:2,candidates_first:firstMap.size,candidates_second:secondMap.size,confirmed_components:components.length,rejected_components:rejected.length,occlusion_policy:"missing identities remain unknown"},notes:[...(first?.notes||[]),...(second?.notes||[]),"Only component identities repeated by two independent view scans were accepted."]};
  }

  function landmarkConsensus(first, second, fallback = {}) {
    const landmarks={}, confirmed=[], rejected=[], calculated=[];
    const keys=new Set([...Object.keys(first||{}),...Object.keys(second||{}),...Object.keys(fallback||{})]);
    for(const key of keys){
      const a=first?.[key],b=second?.[key],local=fallback?.[key];
      if(Array.isArray(a)&&Array.isArray(b)&&a.length>=2&&b.length>=2){
        const distance=Math.hypot(Number(a[0])-Number(b[0]),Number(a[1])-Number(b[1]));
        if(Number.isFinite(distance)&&distance<=.12){landmarks[key]=[clamp((Number(a[0])+Number(b[0]))/2,0,1),clamp((Number(a[1])+Number(b[1]))/2,0,1)];confirmed.push(key);continue;}
        rejected.push({landmark:key,reason:`Independent pose scans disagreed by ${Number.isFinite(distance)?distance.toFixed(3):"an invalid distance"}.`});
      }
      if(Array.isArray(local)&&local.length>=2){landmarks[key]=[clamp(local[0],0,1),clamp(local[1],0,1)];calculated.push(key);}
    }
    return{landmarks,evidence_summary:{independent_passes:2,confirmed_landmarks:confirmed.length,calculated_fallback_landmarks:calculated.length,rejected_landmarks:rejected.length},confirmed,rejected,calculated};
  }

  function relativeComponentCenter(part, source) {
    const b=componentBox(part);if(!b||!source)return null;
    const bounds=source.objectBounds||maskBounds(source.mask,source.width,source.height);source.objectBounds=bounds;
    return [clamp((b.x+b.w/2-bounds.x)/Math.max(.000001,bounds.w),0,1),clamp((b.y+b.h/2-bounds.y)/Math.max(.000001,bounds.h),0,1)];
  }

  function secondaryPlacementAgreement(frontPart, candidate, view, frontSource, secondarySource) {
    const engine=structuralEngine(),a=relativeComponentCenter(frontPart,frontSource),b=relativeComponentCenter(candidate,secondarySource);
    if(!a||!b)return{passed:false,residual:Infinity,axis:view==="top"?"x":"y"};
    const at=engine?.applyReferenceTransform?engine.applyReferenceTransform(a,frontSource?.referenceTransform):a;
    const bt=engine?.applyReferenceTransform?engine.applyReferenceTransform(b,secondarySource?.referenceTransform):b;
    const axis=view==="top"?"x":"y",index=view==="top"?0:1,residual=Math.abs(Number(at[index])-Number(bt[index]));
    return{passed:Number.isFinite(residual)&&residual<=.14,residual,axis};
  }


  function maskedHorizontalSpanAt(source, imageY, clipBox = null, threshold = .42) {
    if (!source || !source.mask || !source.width || !source.height) return null;
    const yCenter=Math.round(clamp(imageY,0,1)*source.height);
    const radius=Math.max(2,Math.round(source.height*.008));
    const box=clipBox&&componentBox({bbox:clipBox});
    const minAllowedX=box?Math.max(0,Math.floor((box.x-.012)*source.width)):0,maxAllowedX=box?Math.min(source.width-1,Math.ceil((box.x+box.w+.012)*source.width)):source.width-1;
    const minAllowedY=box?Math.max(0,Math.floor((box.y-.012)*source.height)):0,maxAllowedY=box?Math.min(source.height-1,Math.ceil((box.y+box.h+.012)*source.height)):source.height-1;
    let minX=source.width,maxX=-1,hits=0;
    for(let y=Math.max(minAllowedY,yCenter-radius);y<=Math.min(maxAllowedY,yCenter+radius);y++){
      for(let x=minAllowedX;x<=maxAllowedX;x++){
        if(Number(source.mask[y*source.width+x]||0)<threshold)continue;
        minX=Math.min(minX,x);maxX=Math.max(maxX,x);hits++;
      }
    }
    if(!hits||maxX<minX)return null;
    return {pixels:maxX-minX+1,x0:minX/source.width,x1:(maxX+1)/source.width};
  }

  function maskedHorizontalSpan(source, bodyFraction, threshold = .42) {
    if (!source || !source.mask || !source.width || !source.height) return null;
    const bounds=source.objectBounds||maskBounds(source.mask,source.width,source.height); source.objectBounds=bounds;
    return maskedHorizontalSpanAt(source,bounds.y+clamp(bodyFraction,0,1)*bounds.h,null,threshold);
  }

  function maskedVerticalSpanAt(source, imageX, clipBox = null, threshold = .42) {
    if (!source || !source.mask || !source.width || !source.height) return null;
    const xCenter=Math.round(clamp(imageX,0,1)*source.width);
    const radius=Math.max(2,Math.round(source.width*.008));
    const box=clipBox&&componentBox({bbox:clipBox});
    const minAllowedX=box?Math.max(0,Math.floor((box.x-.012)*source.width)):0,maxAllowedX=box?Math.min(source.width-1,Math.ceil((box.x+box.w+.012)*source.width)):source.width-1;
    const minAllowedY=box?Math.max(0,Math.floor((box.y-.012)*source.height)):0,maxAllowedY=box?Math.min(source.height-1,Math.ceil((box.y+box.h+.012)*source.height)):source.height-1;
    let minY=source.height,maxY=-1,hits=0;
    for(let x=Math.max(minAllowedX,xCenter-radius);x<=Math.min(maxAllowedX,xCenter+radius);x++){
      for(let y=minAllowedY;y<=maxAllowedY;y++){
        if(Number(source.mask[y*source.width+x]||0)<threshold)continue;
        minY=Math.min(minY,y);maxY=Math.max(maxY,y);hits++;
      }
    }
    if(!hits||maxY<minY)return null;
    return {pixels:maxY-minY+1,y0:minY/source.height,y1:(maxY+1)/source.height};
  }

  function maskedVerticalSpan(source, lateralFraction, threshold = .42) {
    if (!source || !source.mask || !source.width || !source.height) return null;
    const bounds=source.objectBounds||maskBounds(source.mask,source.width,source.height); source.objectBounds=bounds;
    return maskedVerticalSpanAt(source,bounds.x+clamp(lateralFraction,0,1)*bounds.w,null,threshold);
  }

  function dualSpanConsensus(first, second, normalizer, centerOrigin, centerScale) {
    if(!first||!second)return null;
    const a=Number(first.pixels)/Math.max(.000001,normalizer),b=Number(second.pixels)/Math.max(.000001,normalizer);
    if(!Number.isFinite(a)||!Number.isFinite(b)||Math.max(a,b)/Math.max(.000001,Math.min(a,b))>1.65)return null;
    const a0=Number(first.x0??first.y0),a1=Number(first.x1??first.y1),b0=Number(second.x0??second.y0),b1=Number(second.x1??second.y1);
    const center=((a0+a1+b0+b1)/4-centerOrigin)/Math.max(.000001,centerScale);
    return {ratio:(a+b)/2,center_offset:Number.isFinite(center)?center:0,thresholds:[.34,.54],agreement:1-Math.abs(a-b)/Math.max(.000001,Math.max(a,b))};
  }

  function globalSideEnvelopeEvidence(frontSource, sideSource) {
    if(!frontSource||!sideSource||!sideSource.mask)return null;
    const fb=frontSource.objectBounds||maskBounds(frontSource.mask,frontSource.width,frontSource.height);frontSource.objectBounds=fb;
    const sb=sideSource.objectBounds||maskBounds(sideSource.mask,sideSource.width,sideSource.height);sideSource.objectBounds=sb;
    const frontWidthPx=Math.max(1,fb.w*frontSource.width),frontHeightPx=Math.max(1,fb.h*frontSource.height),sideHeightPx=Math.max(1,sb.h*sideSource.height);
    const widthToHeight=frontWidthPx/frontHeightPx,normalizer=sideHeightPx*Math.max(.000001,widthToHeight),rows=[];
    for(const t of [0,.05,.10,.16,.23,.31,.40,.50,.60,.70,.80,.90,.96,1]){
      const imageY=sb.y+sb.h*t,first=maskedHorizontalSpanAt(sideSource,imageY,null,.34),second=maskedHorizontalSpanAt(sideSource,imageY,null,.54);
      const consensus=dualSpanConsensus(first,second,normalizer,sb.x+sb.w*.5,sb.w);if(!consensus)continue;
      rows.push({t,image_y:imageY,depth_ratio:Math.max(.025,Number(consensus.ratio)||.025),center_offset:consensus.center_offset,threshold_agreement:consensus.agreement});
    }
    const bands=new Set(rows.map(row=>Math.min(3,Math.floor(row.t*4)))),objectDepthRatio=(sb.w*sideSource.width)/frontWidthPx;
    return {sections:rows,usable:rows.length>=8&&bands.size===4,independent_passes:2,evidence_mode:"dual-threshold-side-silhouette-consensus",object_depth_ratio:Number.isFinite(objectDepthRatio)?objectDepthRatio:null,front_reference_bounds:{...fb},source_reference_bounds:{...sb},axis_mapping:{source_horizontal:"depth-z",source_vertical:"height-y",front_parameter:"height-y"}};
  }

  function globalTopEnvelopeEvidence(frontSource, topSource) {
    if(!frontSource||!topSource||!topSource.mask)return null;
    const fb=frontSource.objectBounds||maskBounds(frontSource.mask,frontSource.width,frontSource.height);frontSource.objectBounds=fb;
    const tb=topSource.objectBounds||maskBounds(topSource.mask,topSource.width,topSource.height);topSource.objectBounds=tb;
    const frontWidthPx=Math.max(1,fb.w*frontSource.width),topWidthPx=Math.max(1,tb.w*topSource.width),rows=[];
    for(const t of [0,.05,.10,.16,.23,.31,.40,.50,.60,.69,.77,.84,.90,.95,1]){
      const imageX=tb.x+tb.w*t,first=maskedVerticalSpanAt(topSource,imageX,null,.34),second=maskedVerticalSpanAt(topSource,imageX,null,.54);
      const consensus=dualSpanConsensus(first,second,topWidthPx,tb.y+tb.h*.5,tb.h);if(!consensus)continue;
      rows.push({t,image_x:imageX,depth_ratio:Math.max(.025,Number(consensus.ratio)||.025),center_offset:consensus.center_offset,threshold_agreement:consensus.agreement});
    }
    const bands=new Set(rows.map(row=>Math.min(3,Math.floor(row.t*4)))),objectDepthRatio=(tb.h*topSource.height)/topWidthPx;
    return {sections:rows,usable:rows.length>=8&&bands.size===4,independent_passes:2,evidence_mode:"dual-threshold-top-envelope-consensus",object_depth_ratio:Number.isFinite(objectDepthRatio)?objectDepthRatio:null,front_reference_bounds:{...fb},source_reference_bounds:{...tb},axis_mapping:{source_horizontal:"width-x",source_vertical:"depth-z",front_parameter:"width-x"}};
  }

  function pointInPolygon2(point, polygon) {
    let inside=false; const x=point[0],y=point[1];
    for(let i=0,j=polygon.length-1;i<polygon.length;j=i++){
      const a=polygon[i],b=polygon[j];
      if(((a[1]>y)!==(b[1]>y)) && x < (b[0]-a[0])*(y-a[1])/(b[1]-a[1]+1e-12)+a[0]) inside=!inside;
    }
    return inside;
  }

  function segmentDistance2(p,a,b) {
    const vx=b[0]-a[0],vy=b[1]-a[1],wx=p[0]-a[0],wy=p[1]-a[1],den=vx*vx+vy*vy||1;
    const t=clamp((wx*vx+wy*vy)/den,0,1),dx=p[0]-(a[0]+vx*t),dy=p[1]-(a[1]+vy*t);
    return Math.hypot(dx,dy);
  }

  function polygonDistance2(p,poly) {
    let d=Infinity; for(let i=0,j=poly.length-1;i<poly.length;j=i++) d=Math.min(d,segmentDistance2(p,poly[j],poly[i])); return d;
  }

  function fitDetailPolyline(points) {
    if(!Array.isArray(points)||points.length<5)return null;
    const mean=points.reduce((a,p)=>[a[0]+p[0],a[1]+p[1]],[0,0]).map(v=>v/points.length);
    let xx=0,xy=0,yy=0;for(const p of points){const x=p[0]-mean[0],y=p[1]-mean[1];xx+=x*x;xy+=x*y;yy+=y*y;}
    const angle=.5*Math.atan2(2*xy,xx-yy),axis=[Math.cos(angle),Math.sin(angle)];
    const rows=points.map(p=>({p,t:(p[0]-mean[0])*axis[0]+(p[1]-mean[1])*axis[1]})).sort((a,b)=>a.t-b.t);
    const span=rows[rows.length-1].t-rows[0].t;if(span<.008)return null;
    const bins=Math.max(5,Math.round(Math.sqrt(points.length)/2)),out=[];
    for(let i=0;i<bins;i++){const lo=rows[0].t+span*i/bins,hi=rows[0].t+span*(i+1)/bins,chunk=rows.filter(r=>r.t>=lo&&(i===bins-1?r.t<=hi:r.t<hi));if(!chunk.length)continue;out.push([chunk.reduce((s,r)=>s+r.p[0],0)/chunk.length,chunk.reduce((s,r)=>s+r.p[1],0)/chunk.length]);}
    return out.length>=2?out:null;
  }

  function extractDetailCurves(source, part) {
    const poly=(Array.isArray(part?.outline)&&part.outline.length>=3?part.outline:null);const b=part?.bbox;
    if(!source||!poly||!b||!source.pixels||!source.edges)return[];
    const bg=sampleBackground(source.pixels,source.width,source.height),x0=Math.max(0,Math.floor(b.x*source.width)),y0=Math.max(0,Math.floor(b.y*source.height)),x1=Math.min(source.width-1,Math.ceil((b.x+b.w)*source.width)),y1=Math.min(source.height-1,Math.ceil((b.y+b.h)*source.height));
    const sw=Math.max(1,x1-x0+1),sh=Math.max(1,y1-y0+1),step=1,gw=sw,gh=sh,ink=new Uint8Array(gw*gh),coords=new Array(gw*gh),edgeGuard=Math.max(.0035,Math.min(b.w,b.h)*.024);
    for(let gy=0;gy<gh;gy++)for(let gx=0;gx<gw;gx++){
      const px=Math.min(source.width-1,x0+gx*step+Math.floor(step/2)),py=Math.min(source.height-1,y0+gy*step+Math.floor(step/2)),u=(px+.5)/source.width,v=(py+.5)/source.height,p=[u,v],idx=gy*gw+gx;
      coords[idx]=p;if(!pointInPolygon2(p,poly)||polygonDistance2(p,poly)<edgeGuard)continue;
      const pi=(py*source.width+px)*4,dr=source.pixels[pi]-bg[0],dg=source.pixels[pi+1]-bg[1],db=source.pixels[pi+2]-bg[2],color=Math.sqrt(dr*dr+dg*dg+db*db),edge=Number(source.edges[py*source.width+px]||0);
      if(color>13||edge>.085)ink[idx]=1;
    }
    const seen=new Uint8Array(ink.length),groups=[],dirs=[[-1,-1],[0,-1],[1,-1],[-1,0],[1,0],[-1,1],[0,1],[1,1]];
    for(let i=0;i<ink.length;i++)if(ink[i]&&!seen[i]){const q=[i],pts=[];seen[i]=1;while(q.length){const n=q.pop(),x=n%gw,y=Math.floor(n/gw);pts.push(coords[n]);for(const [dx,dy] of dirs){const nx=x+dx,ny=y+dy;if(nx<0||ny<0||nx>=gw||ny>=gh)continue;const ni=ny*gw+nx;if(ink[ni]&&!seen[ni]){seen[ni]=1;q.push(ni);}}}if(pts.length>=5)groups.push(pts);}
    const curves=[];for(const group of groups.sort((a,b)=>b.length-a.length)){const curve=fitDetailPolyline(group);if(!curve)continue;const len=Math.hypot(curve[curve.length-1][0]-curve[0][0],curve[curve.length-1][1]-curve[0][1]);if(len<Math.min(b.w,b.h)*.12)continue;curves.push(curve);}
    return curves;
  }

  function attachSurfaceDetailEvidence(analysis, source) {
    if(!analysis||!Array.isArray(analysis.components)||!source)return analysis;
    let count=0;for(const part of analysis.components){const curves=extractDetailCurves(source,part);part.detail_curves=curves;part.detail_evidence_mode=curves.length?"local-reference-linework":"none";count+=curves.length;}
    return {...analysis,surface_detail_evidence:{curve_count:count,mode:"local-reference-linework",truth_state:"observed-linework-projected-to-inferred-surface"}};
  }


  function localFrontLandmarks(source) {
    if (!source || !source.mask || !source.width || !source.height) return {};
    const b=source.objectBounds||maskBounds(source.mask,source.width,source.height); source.objectBounds=b;
    const xMid=b.x+b.w*.5, yAt=f=>clamp(b.y+b.h*f,0,1);
    const spanAt=f=>maskedHorizontalSpan(source,f);
    const pair=(f,inset=.08)=>{const span=spanAt(f);if(!span)return [[xMid-b.w*.18,yAt(f)],[xMid+b.w*.18,yAt(f)]];const w=span.x1-span.x0;return [[span.x0+w*inset,yAt(f)],[span.x1-w*inset,yAt(f)]];};
    const shoulders=pair(.205,.19), elbows=pair(.405,.08), wrists=pair(.545,.04), hands=pair(.565,.01);
    const hips=[[xMid-b.w*.085,yAt(.555)],[xMid+b.w*.085,yAt(.555)]];
    const knees=[[xMid-b.w*.080,yAt(.755)],[xMid+b.w*.080,yAt(.755)]];
    const ankles=[[xMid-b.w*.070,yAt(.925)],[xMid+b.w*.070,yAt(.925)]];
    const feet=[[xMid-b.w*.085,yAt(.975)],[xMid+b.w*.085,yAt(.975)]];
    const auto={
      head_center:[xMid,yAt(.075)], neck:[xMid,yAt(.150)], sternum:[xMid,yAt(.295)], pelvis_center:[xMid,yAt(.535)],
      right_shoulder:shoulders[0], left_shoulder:shoulders[1], right_elbow:elbows[0], left_elbow:elbows[1],
      right_wrist:wrists[0], left_wrist:wrists[1], right_hand:hands[0], left_hand:hands[1],
      right_hip:hips[0], left_hip:hips[1], right_knee:knees[0], left_knee:knees[1],
      right_ankle:ankles[0], left_ankle:ankles[1], right_foot:feet[0], left_foot:feet[1]
    };
    return {...auto,...(source.manualLandmarks||{})};
  }

  function localSideLandmarks(source) {
    if (!source || !source.mask || !source.width || !source.height) return {};
    const b=source.objectBounds||maskBounds(source.mask,source.width,source.height); source.objectBounds=b;
    const at=(f)=>{const span=maskedHorizontalSpan(source,f);return [span?(span.x0+span.x1)/2:b.x+b.w*.5, clamp(b.y+b.h*f,0,1)];};
    const auto={head_center:at(.075),neck:at(.150),sternum:at(.295),pelvis_center:at(.535)};
    return {...auto,...(source.manualLandmarks||{})};
  }

  function localBackLandmarks(source) {
    const frontLike=localFrontLandmarks(source), mirrored={},bounds=source?.objectBounds||maskBounds(source?.mask,source?.width,source?.height);
    for(const [key,point] of Object.entries(frontLike)){
      if(Array.isArray(point)&&point.length>=2)mirrored[key]=[clamp(bounds.x+bounds.w-(Number(point[0])-bounds.x),0,1),Number(point[1])];
    }
    return {...mirrored,...(source?.manualLandmarks||{})};
  }

  function localTopLandmarks(source) {
    if (!source || !source.mask || !source.width || !source.height) return {};
    const b=source.objectBounds||maskBounds(source.mask,source.width,source.height); source.objectBounds=b;
    const cy=b.y+b.h*.50, cx=b.x+b.w*.50;
    const auto={
      // A top view has no body-height axis, so it cannot honestly manufacture
      // head-to-foot or left/right anatomical joint identities from one mask.
      top_object_center:[cx,cy],top_left_extent:[b.x,cy],top_right_extent:[b.x+b.w,cy],
      top_front_extent:[cx,b.y],top_back_extent:[cx,b.y+b.h]
    };
    return {...auto,...(source.manualLandmarks||{})};
  }

  function landmarkAuthorityForView(view, source) {
    if (view === "front") return localFrontLandmarks(source);
    if (view === "back") return localBackLandmarks(source);
    if (view === "side") return localSideLandmarks(source);
    if (view === "top") return localTopLandmarks(source);
    return {};
  }

  function cropAroundPoints(points, source, fallback) {
    const valid=(points||[]).filter(pt=>Array.isArray(pt)&&Number.isFinite(Number(pt[0]))&&Number.isFinite(Number(pt[1])));
    if(!valid.length)return fallback;
    const xs=valid.map(p=>Number(p[0])),ys=valid.map(p=>Number(p[1]));
    const b=source?.objectBounds||{x:0,y:0,w:1,h:1};
    const mx=Math.max(.025,b.w*.07),my=Math.max(.018,b.h*.045);
    const x0=clamp(Math.min(...xs)-mx,0,1),x1=clamp(Math.max(...xs)+mx,0,1),y0=clamp(Math.min(...ys)-my,0,1),y1=clamp(Math.max(...ys)+my,0,1);
    return {x:x0,y:y0,w:Math.max(.04,x1-x0),h:Math.max(.04,y1-y0)};
  }

  function anatomicalRegionCrop(region, source, landmarks) {
    const L=landmarks||{}, b=source?.objectBounds||maskBounds(source?.mask,source?.width,source?.height);
    if(region==="front-core"){
      const shoulders=[L.right_shoulder,L.left_shoulder].filter(Boolean);const sx=shoulders.length?shoulders.map(p=>p[0]):[b.x+b.w*.22,b.x+b.w*.78];
      const x0=clamp(Math.min(...sx)-b.w*.12,0,1),x1=clamp(Math.max(...sx)+b.w*.12,0,1);return {x:x0,y:clamp(b.y,0,1),w:x1-x0,h:clamp((L.pelvis_center?.[1]??(b.y+b.h*.54))+b.h*.08-b.y,.1,1)};
    }
    const map={
      "front-right-arm":[L.right_shoulder,L.right_elbow,L.right_wrist,L.right_hand],
      "front-left-arm":[L.left_shoulder,L.left_elbow,L.left_wrist,L.left_hand],
      "front-right-leg":[L.right_hip,L.right_knee,L.right_ankle,L.right_foot],
      "front-left-leg":[L.left_hip,L.left_knee,L.left_ankle,L.left_foot]
    };
    const crop=cropAroundPoints(map[region],source,regionCrop(region));
    if(/-arm$/.test(region)){
      const distal=map[region]?.slice(-2).filter(point=>Array.isArray(point)&&Number.isFinite(Number(point[1]))).map(point=>Number(point[1]));
      if(distal?.length){
        const bottom=clamp(Math.max(crop.y+crop.h,Math.max(...distal)+b.h*.12),0,1);
        return {...crop,h:Math.max(.04,bottom-crop.y)};
      }
    }
    return crop;
  }

  function ownerEvidenceGroups(source, view) {
    const groups=new Map();
    for(const evidence of cleanManualEvidencePoints(source?.manualEvidencePoints,view)){
      if(!groups.has(evidence.component_id))groups.set(evidence.component_id,[]);
      groups.get(evidence.component_id).push(evidence);
    }
    return groups;
  }

  function ownerConfirmedComponentAnalysis(view, source, referenceAnalysis = null, referenceSource = null) {
    const groups=ownerEvidenceGroups(source,view),bounds=source?.objectBounds||maskBounds(source?.mask,source?.width,source?.height),referenceMap=new Map((referenceAnalysis?.components||[]).map(part=>[canonicalPartId(part),part])),components=[],rejected=[];
    if(!source)return{view,components,rejected_components:rejected,evidence_summary:{owner_confirmed_components:0,owner_labeled_points:0}};
    for(const [componentId,points] of groups){
      if(componentId==="whole-object")continue;
      const roles={};for(const point of points)roles[point.role]=point;
      const xs=points.map(item=>item.point[0]),ys=points.map(item=>item.point[1]);
      const xPair=roles.x_min&&roles.x_max?[Math.min(roles.x_min.point[0],roles.x_max.point[0]),Math.max(roles.x_min.point[0],roles.x_max.point[0])]:null;
      const yPair=roles.y_min&&roles.y_max?[Math.min(roles.y_min.point[1],roles.y_max.point[1]),Math.max(roles.y_min.point[1],roles.y_max.point[1])]:null;
      const referencePart=referenceMap.get(componentId)||null,referenceBox=componentBox(referencePart);
      const referenceBounds=referenceSource?.objectBounds||null;
      const referenceCenter=referencePart&&referenceSource?relativeComponentCenter(referencePart,referenceSource):null;
      let x0=null,x1=null,y0=null,y1=null,missing=[];
      if(view==="side"){
        if(!xPair||xPair[1]-xPair[0]<.004)missing.push("DEPTH Z edge pair");else[x0,x1]=xPair;
        if(yPair&&yPair[1]-yPair[0]>=.004)[y0,y1]=yPair;
        else{
          const relativeHeight=referenceBox&&referenceBounds?referenceBox.h/Math.max(.000001,referenceBounds.h):.08;
          const centerY=roles.center?.point?.[1]??(ys.length?ys.reduce((a,b)=>a+b,0)/ys.length:null)??(referenceCenter?bounds.y+referenceCenter[1]*bounds.h:null);
          if(centerY!=null){const h=Math.max(.012,relativeHeight*bounds.h);y0=clamp(centerY-h/2,0,1);y1=clamp(centerY+h/2,0,1);}else missing.push("HEIGHT Y placement");
        }
      }else if(view==="top"){
        if(!yPair||yPair[1]-yPair[0]<.004)missing.push("DEPTH Z edge pair");else[y0,y1]=yPair;
        if(xPair&&xPair[1]-xPair[0]>=.004)[x0,x1]=xPair;
        else{
          const relativeWidth=referenceBox&&referenceBounds?referenceBox.w/Math.max(.000001,referenceBounds.w):.08;
          const centerX=roles.center?.point?.[0]??(xs.length?xs.reduce((a,b)=>a+b,0)/xs.length:null)??(referenceCenter?bounds.x+referenceCenter[0]*bounds.w:null);
          if(centerX!=null){const w=Math.max(.012,relativeWidth*bounds.w);x0=clamp(centerX-w/2,0,1);x1=clamp(centerX+w/2,0,1);}else missing.push("WIDTH X placement");
        }
      }else{
        if(!xPair||xPair[1]-xPair[0]<.004)missing.push("WIDTH X edge pair");else[x0,x1]=xPair;
        if(!yPair||yPair[1]-yPair[0]<.004)missing.push("HEIGHT Y edge pair");else[y0,y1]=yPair;
      }
      if((view==="side"||view==="top")&&!referencePart)missing.push("matching Front component");
      if(missing.length){rejected.push({id:componentId,label:points[0]?.label||componentId,owner_confirmed:false,visibility_state:"owner-evidence-incomplete",owner_point_ids:points.map(item=>item.id),rejection_reason:`Owner label needs ${missing.join(" + ")} before it can constrain reconstruction.`});continue;}
      const bbox={x:clamp(x0,0,1),y:clamp(y0,0,1),w:clamp(x1-x0,.004,1),h:clamp(y1-y0,.004,1)};
      components.push({
        id:componentId,label:points[0]?.label||referencePart?.label||componentId.replace(/-/g," "),category:referencePart?.category||"owner_labeled_component",bbox,
        outline:[[bbox.x,bbox.y],[bbox.x+bbox.w,bbox.y],[bbox.x+bbox.w,bbox.y+bbox.h],[bbox.x,bbox.y+bbox.h]],confidence:1,
        identity_confirmed:true,owner_confirmed:true,visibility_state:"user-confirmed",evidence_pass_count:1,evidence_mode:"owner-labeled-component-extents",evidence_authority:"owner-confirmed",
        owner_point_ids:points.map(item=>item.id),owner_point_roles:points.map(item=>item.role),source_view:view,
        observed:[`The owner explicitly labeled ${componentId} and placed its visible axis extents in the ${view.toUpperCase()} reference.`],inferred:[]
      });
    }
    return{format:"sentra.continuum.owner-labeled-component-evidence.v1",version:VERSION,view,components,rejected_components:rejected,evidence_summary:{independent_passes:0,owner_confirmed_components:components.length,owner_labeled_points:[...groups.values()].reduce((sum,rows)=>sum+rows.length,0),truth_state:"user-confirmed-correction-evidence"}};
  }

  function mergeOwnerConfirmedComponents(base, owner) {
    const out=JSON.parse(JSON.stringify(base||{components:[],rejected_components:[],evidence_summary:{}})),byId=new Map((out.components||[]).map((part,index)=>[canonicalPartId(part),index]));
    for(const part of owner?.components||[]){const id=canonicalPartId(part);if(byId.has(id))out.components[byId.get(id)]={...(out.components[byId.get(id)]||{}),...part};else{byId.set(id,(out.components||[]).length);(out.components||(out.components=[])).push(part);}}
    out.rejected_components=[...(out.rejected_components||[]),...(owner?.rejected_components||[])];
    out.evidence_summary={...(out.evidence_summary||{}),owner_confirmed_components:Number(owner?.evidence_summary?.owner_confirmed_components||0),owner_labeled_points:Number(owner?.evidence_summary?.owner_labeled_points||0),owner_evidence_truth_state:"user-confirmed-correction-evidence"};
    return out;
  }

  function localSideDepthEvidence(frontAnalysis, frontSource, sideSource, visibleAnalysis) {
    if(!frontAnalysis||!Array.isArray(frontAnalysis.components)||!frontSource||!sideSource||!visibleAnalysis)return null;
    const fb=frontSource.objectBounds||maskBounds(frontSource.mask,frontSource.width,frontSource.height);frontSource.objectBounds=fb;
    const sb=sideSource.objectBounds||maskBounds(sideSource.mask,sideSource.width,sideSource.height);sideSource.objectBounds=sb;
    const frontWidthPx=Math.max(1,fb.w*frontSource.width),frontHeightPx=Math.max(1,fb.h*frontSource.height),frontWidthToHeight=frontWidthPx/frontHeightPx,sideHeightPx=Math.max(1,sb.h*sideSource.height),components=[],frontMap=new Map(frontAnalysis.components.map(part=>[canonicalPartId(part),part]));
    const levels=[0,.12,.25,.38,.5,.62,.75,.88,1];
    const placementRejected=[];
    for(const candidate of visibleAnalysis.components||[]){const id=canonicalPartId(candidate),part=frontMap.get(id),b=componentBox(candidate),owner=candidate.owner_confirmed===true;if(!part||!b||candidate.identity_confirmed!==true)continue;const placement=secondaryPlacementAgreement(part,candidate,"side",frontSource,sideSource);if(!placement.passed){placementRejected.push({...JSON.parse(JSON.stringify(candidate)),identity_confirmed:false,visibility_state:"unknown",rejection_reason:`Side identity did not agree with Front on shared body-height placement (residual ${Number.isFinite(placement.residual)?placement.residual.toFixed(3):"invalid"}).`});continue;}const sections=[];
      for(const t of levels){const imageY=clamp(b.y+b.h*t,0,1),span=maskedHorizontalSpanAt(sideSource,imageY,b);if(!span)continue;const depthToHeight=span.pixels/sideHeightPx,ratio=Math.max(.025,depthToHeight/Math.max(.000001,frontWidthToHeight)),center=((span.x0+span.x1)/2-(sb.x+sb.w*.5))/Math.max(.000001,sb.w);sections.push({t,image_y:imageY,depth_ratio:ratio,center_offset:Number.isFinite(center)?center:0});}
      if(sections.length<3&&owner){const depthToHeight=(b.w*sideSource.width)/sideHeightPx,ratio=Math.max(.025,depthToHeight/Math.max(.000001,frontWidthToHeight)),center=(b.x+b.w/2-(sb.x+sb.w*.5))/Math.max(.000001,sb.w);for(const t of [.2,.5,.8])sections.push({t,image_y:clamp(b.y+b.h*t,0,1),depth_ratio:ratio,center_offset:Number.isFinite(center)?center:0,section_basis:"owner-labeled-visible-extent"});}
      if(sections.length<3)continue;const depthRatio=sections.reduce((sum,row)=>sum+row.depth_ratio,0)/sections.length;
      components.push({...JSON.parse(JSON.stringify(candidate)),id,label:part.label||candidate.label,category:part.category||candidate.category,bbox:b,confidence:owner?1:Math.min(.96,Number(candidate.confidence||.75)),depth_ratio:depthRatio,depth_sections:sections,identity_confirmed:true,owner_confirmed:owner,visibility_state:owner?"user-confirmed":"observed",evidence_pass_count:owner?1:2,evidence_mode:owner?"owner-labeled-side-depth-extent-plus-local-mask-sections":"independent_side_identity_plus_local_mask_sections",observed:[...(candidate.observed||[]),`${sections.length} component-local depth sections were measured only inside the ${owner?"owner-labeled":"independently detected"} Side bounding box.`],inferred:[]});
    }
    const sectionCount=components.reduce((sum,part)=>sum+(part.depth_sections?.length||0),0),regions=new Set(components.map(broadRegionForPart)),frontIds=new Set(frontAnalysis.components.map(canonicalPartId)),visibleIds=new Set(components.map(canonicalPartId));
    return {format:"sentra.continuum.visibility-gated-depth-evidence.v3",version:VERSION,view:"side",subject_class:frontAnalysis.subject_class||"reference subject",complexity:"visible_components_multisection",components,rejected_components:[...(visibleAnalysis.rejected_components||[]),...placementRejected],landmarks:{},notes:["Side component identities came from two independent scans or explicit owner-labeled extents; these authorities remain separately labeled.","Mask sections were clipped to each confirmed Side component; overlapping or hidden bilateral parts were not copied from Front."],local_depth_evidence:true,occluded_part_ids:[...frontIds].filter(id=>!visibleIds.has(id)),evidence_summary:{...(visibleAnalysis.evidence_summary||{}),confirmed_components:components.length,owner_confirmed_components:components.filter(part=>part.owner_confirmed).length,placement_rejections:placementRejected.length,depth_sections:sectionCount,broad_regions:[...regions],usable_for_depth:components.length>=3&&regions.size>=3&&sectionCount>=12,occlusion_policy:"unknown-not-fabricated"}};
  }

  function localTopDepthEvidence(frontAnalysis, frontSource, topSource, visibleAnalysis) {
    if(!frontAnalysis||!Array.isArray(frontAnalysis.components)||!frontSource||!topSource||!visibleAnalysis)return null;
    const fb=frontSource.objectBounds||maskBounds(frontSource.mask,frontSource.width,frontSource.height);frontSource.objectBounds=fb;
    const tb=topSource.objectBounds||maskBounds(topSource.mask,topSource.width,topSource.height);topSource.objectBounds=tb;
    const topWidthPx=Math.max(1,tb.w*topSource.width),levels=[0,.12,.25,.38,.5,.62,.75,.88,1],components=[],frontMap=new Map(frontAnalysis.components.map(part=>[canonicalPartId(part),part]));
    const placementRejected=[];
    for(const candidate of visibleAnalysis.components||[]){const id=canonicalPartId(candidate),part=frontMap.get(id),b=componentBox(candidate),owner=candidate.owner_confirmed===true;if(!part||!b||candidate.identity_confirmed!==true)continue;const placement=secondaryPlacementAgreement(part,candidate,"top",frontSource,topSource);if(!placement.passed){placementRejected.push({...JSON.parse(JSON.stringify(candidate)),identity_confirmed:false,visibility_state:"unknown",rejection_reason:`Top identity did not agree with Front on shared lateral placement (residual ${Number.isFinite(placement.residual)?placement.residual.toFixed(3):"invalid"}).`});continue;}const sections=[];
      for(const t of levels){const imageX=clamp(b.x+b.w*t,0,1),span=maskedVerticalSpanAt(topSource,imageX,b);if(!span)continue;const ratio=Math.max(.025,span.pixels/topWidthPx),center=((span.y0+span.y1)/2-(tb.y+tb.h*.5))/Math.max(.000001,tb.h);sections.push({t,image_x:imageX,depth_ratio:ratio,center_offset:Number.isFinite(center)?center:0});}
      if(sections.length<3&&owner){const ratio=Math.max(.025,(b.h*topSource.height)/topWidthPx),center=(b.y+b.h/2-(tb.y+tb.h*.5))/Math.max(.000001,tb.h);for(const t of [.2,.5,.8])sections.push({t,image_x:clamp(b.x+b.w*t,0,1),depth_ratio:ratio,center_offset:Number.isFinite(center)?center:0,section_basis:"owner-labeled-visible-extent"});}
      if(sections.length<3)continue;const depthRatio=sections.reduce((sum,row)=>sum+row.depth_ratio,0)/sections.length;
      components.push({...JSON.parse(JSON.stringify(candidate)),id,label:part.label||candidate.label,category:part.category||candidate.category,bbox:b,confidence:owner?1:Math.min(.94,Number(candidate.confidence||.72)),depth_ratio:depthRatio,lateral_sections:sections,identity_confirmed:true,owner_confirmed:owner,visibility_state:owner?"user-confirmed":"observed",evidence_pass_count:owner?1:2,evidence_mode:owner?"owner-labeled-top-width-depth-extents-plus-local-mask-sections":"independent_top_identity_plus_component_local_sections",observed:[...(candidate.observed||[]),`${sections.length} Top width/depth sections were measured inside this component's own ${owner?"owner-labeled":"independently detected"} box.`],inferred:[]});
    }
    const sectionCount=components.reduce((sum,part)=>sum+(part.lateral_sections?.length||0),0),regions=new Set(components.map(broadRegionForPart)),frontIds=new Set(frontAnalysis.components.map(canonicalPartId)),visibleIds=new Set(components.map(canonicalPartId));
    return {format:"sentra.continuum.visibility-gated-top-evidence.v2",version:VERSION,view:"top",subject_class:frontAnalysis.subject_class||"reference subject",complexity:"visible_components_multisection",components,rejected_components:[...(visibleAnalysis.rejected_components||[]),...placementRejected],landmarks:{},notes:["Top component identities came from two independent scans or explicit owner-labeled extents; these authorities remain separately labeled.","The full Top silhouette is never reused as the depth of every Front component. Occluded legs, boots, and hidden surfaces remain unknown."],local_top_depth_evidence:true,occluded_part_ids:[...frontIds].filter(id=>!visibleIds.has(id)),coordinate_axes:{horizontal:"width-x",vertical:"depth-z",body_height_axis_present:false},evidence_summary:{...(visibleAnalysis.evidence_summary||{}),confirmed_components:components.length,owner_confirmed_components:components.filter(part=>part.owner_confirmed).length,placement_rejections:placementRejected.length,depth_sections:sectionCount,broad_regions:[...regions],usable_for_depth:components.length>=2&&regions.size>=2&&sectionCount>=8,occlusion_policy:"unknown-not-fabricated",full_silhouette_reuse:false}};
  }

  function landmarkOnlyAnalysis(view, landmarks) {
    return {
      format:"sentra.continuum.landmark-evidence.v1",version:VERSION,view,
      subject_class:"reference subject",complexity:"landmarks_only",components:[],
      landmarks:landmarks||{},notes:["This view contributes registration landmarks only; no component geometry was fabricated."],
      evidence_mode:"landmarks-only",evidence_summary:{independent_passes:0,confirmed_components:0,depth_sections:0,usable_for_depth:false,occlusion_policy:"unknown-not-fabricated"}
    };
  }

  // An outline drawing on plain paper selects only its lines. When what the
  // lines enclose is much bigger than the lines, select the inside as well.
  function fillOutline(mask, width, height) {
    const outside = new Uint8Array(mask.length), stack = [];
    const visit = p => { if (!outside[p] && mask[p] < .42) { outside[p] = 1; stack.push(p); } };
    for (let x = 0; x < width; x += 1) { visit(x); visit((height - 1) * width + x); }
    for (let y = 0; y < height; y += 1) { visit(y * width); visit(y * width + width - 1); }
    while (stack.length) { const p = stack.pop(), x = p % width; if (x) visit(p - 1); if (x < width - 1) visit(p + 1); if (p >= width) visit(p - width); if (p < mask.length - width) visit(p + width); }
    let lines = 0, inside = 0; for (let p = 0; p < mask.length; p += 1) if (mask[p] >= .42) lines += 1; else if (!outside[p]) inside += 1;
    if (inside < lines * .8) return mask;
    for (let p = 0; p < mask.length; p += 1) if (!outside[p]) mask[p] = Math.max(mask[p], 1);
    return mask;
  }

  function inferAutomaticMask(source, settings) {
    const { pixels, width, height, luminance } = source;
    const threshold = clamp(settings.threshold, 1, 99) / 100;
    const background = sampleBackground(pixels, width, height);
    let transparentPixels = 0;
    for (let i = 3; i < pixels.length; i += 4) if (pixels[i] < 245) transparentPixels += 1;
    const useAlpha = transparentPixels > pixels.length / 4 * 0.005;
    const mask = new Float32Array(width * height);
    for (let p = 0, i = 0; p < mask.length; p += 1, i += 4) {
      let score;
      if (useAlpha) {
        score = pixels[i + 3] / 255;
      } else if (settings.mode === "linework") {
        score = 1 - luminance[p];
      } else {
        const dr = pixels[i] - background[0];
        const dg = pixels[i + 1] - background[1];
        const db = pixels[i + 2] - background[2];
        score = Math.sqrt(dr * dr + dg * dg + db * db) / 441.673;
      }
      if (settings.invertMask) score = 1 - score;
      const soft = clamp((score - threshold * 0.60) / Math.max(0.05, threshold * 0.65), 0, 1);
      mask[p] = soft;
    }
    if (settings.mode === "form" && !useAlpha) fillOutline(mask, width, height);
    let processed = boxBlur(mask, width, height, settings.smoothing);
    if (settings.mode === "form" && settings.keepLargest) processed = retainLargestComponent(processed, width, height, 0.42);
    return processed;
  }

  function applyOverrides(source, automaticMask) {
    const out = new Float32Array(automaticMask);
    for (let i = 0; i < out.length; i += 1) {
      if (source.overrides[i] > 0) out[i] = 1;
      else if (source.overrides[i] < 0) out[i] = 0;
    }
    return out;
  }

  function sampleField(field, width, height, u, v) {
    const x = clamp(u, 0, 0.999999) * width;
    const y = clamp(v, 0, 0.999999) * height;
    const x0 = Math.floor(x), y0 = Math.floor(y);
    const x1 = Math.min(width - 1, x0 + 1), y1 = Math.min(height - 1, y0 + 1);
    const tx = x - x0, ty = y - y0;
    const a = field[y0 * width + x0];
    const b = field[y0 * width + x1];
    const c = field[y1 * width + x0];
    const d = field[y1 * width + x1];
    return a * (1 - tx) * (1 - ty) + b * tx * (1 - ty) + c * (1 - tx) * ty + d * tx * ty;
  }

  function resampleField(field, width, height, targetWidth, targetHeight) {
    const out = new Float32Array(targetWidth * targetHeight);
    for (let y = 0; y < targetHeight; y += 1) {
      for (let x = 0; x < targetWidth; x += 1) {
        out[y * targetWidth + x] = sampleField(field, width, height, (x + 0.5) / targetWidth, (y + 0.5) / targetHeight);
      }
    }
    return out;
  }

  function distanceTransform(mask, width, height) {
    const inf = 1e6;
    const distance = new Float32Array(mask.length);
    for (let i = 0; i < mask.length; i += 1) distance[i] = mask[i] >= 0.45 ? inf : 0;
    const diag = Math.SQRT2;
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const i = y * width + x;
        if (!distance[i]) continue;
        if (x > 0) distance[i] = Math.min(distance[i], distance[i - 1] + 1);
        if (y > 0) distance[i] = Math.min(distance[i], distance[i - width] + 1);
        if (x > 0 && y > 0) distance[i] = Math.min(distance[i], distance[i - width - 1] + diag);
        if (x + 1 < width && y > 0) distance[i] = Math.min(distance[i], distance[i - width + 1] + diag);
      }
    }
    for (let y = height - 1; y >= 0; y -= 1) {
      for (let x = width - 1; x >= 0; x -= 1) {
        const i = y * width + x;
        if (!distance[i]) continue;
        if (x + 1 < width) distance[i] = Math.min(distance[i], distance[i + 1] + 1);
        if (y + 1 < height) distance[i] = Math.min(distance[i], distance[i + width] + 1);
        if (x + 1 < width && y + 1 < height) distance[i] = Math.min(distance[i], distance[i + width + 1] + diag);
        if (x > 0 && y + 1 < height) distance[i] = Math.min(distance[i], distance[i + width - 1] + diag);
      }
    }
    let max = 0;
    for (const value of distance) if (value < inf) max = Math.max(max, value);
    if (max <= 0) return distance;
    for (let i = 0; i < distance.length; i += 1) distance[i] = distance[i] >= inf ? 1 : clamp(distance[i] / max, 0, 1);
    return distance;
  }

  function profileSpan(mask, width, height, axis, position) {
    if (axis === "row") {
      const y = clamp(Math.round(position * (height - 1)), 0, height - 1);
      let min = width, max = -1;
      for (let x = 0; x < width; x += 1) {
        if (mask[y * width + x] >= 0.45) { min = Math.min(min, x); max = Math.max(max, x); }
      }
      return max >= min ? (max - min + 1) / width : 0;
    }
    const x = clamp(Math.round(position * (width - 1)), 0, width - 1);
    let min = height, max = -1;
    for (let y = 0; y < height; y += 1) {
      if (mask[y * width + x] >= 0.45) { min = Math.min(min, y); max = Math.max(max, y); }
    }
    return max >= min ? (max - min + 1) / height : 0;
  }


  global.ContinuumImageForgeParts = Object.assign(global.ContinuumImageForgeParts || {}, {
    analysis: { VERSION, VIEW_KEYS, OWNER_EVIDENCE_COMPONENTS, OWNER_EVIDENCE_ROLES, clamp, byId, esc, structuralEngine, FORGE_WINDOW_STORAGE_KEY, cleanEvidenceId, cleanManualEvidencePoints, evidenceAxisLabels, normalizeForgeWindowLayout, projectSourceViewRole, sourceCorrectionSignature, sourceLearningContext, readFileAsDataUrl, decodeImage, createSourceCanvas, blueprintVectorSource, luminanceFromPixels, sampleBackground, boxBlur, retainLargestComponent, sobel, maskBounds, regionCrop, mapPointFromCrop, remapAnalysisFromCrop, mapPointToObject, analysisToObjectSpace, REFERENCE_SCOPE_OPTIONS, REFERENCE_REGION_OPTIONS, REFERENCE_PROJECTION_OPTIONS, normalizeReferenceMeta, broadRegionForPart, semanticSideForPart, partCenter, averagePoint, expectedAnchorForPart, semanticPlacementCheck, passAllowsPart, tagAnalysisPass, localStructuralRegionAnalysis, STRUCTURAL_REGION_IDS, thresholdMask, mirrorAnalysisWithinBounds, recoveryAnchorDefinition, pointSegmentDistance, maskBoundsAlongAnchors, anchorBoundedRecoveryAnalysis, localRecoveryPass, recoveredStructuralRegion, mergeObservedAndRecovered, semanticPlacementIntegrity, sourceSupportsRegion, sourceRegistrationReadiness, fullViewAspect, relativeShapeFromReferences, reconstructionDimensions, resolveScaleFromReferences, canonicalPartId, regionAgreement, landmarkRegistration, calibrationForSources, segmentationMetrics, componentBox, boxAgreement, averageBox, consensusAnalysis, landmarkConsensus, relativeComponentCenter, secondaryPlacementAgreement, maskedHorizontalSpanAt, maskedHorizontalSpan, maskedVerticalSpanAt, maskedVerticalSpan, dualSpanConsensus, globalSideEnvelopeEvidence, globalTopEnvelopeEvidence, pointInPolygon2, segmentDistance2, polygonDistance2, fitDetailPolyline, extractDetailCurves, attachSurfaceDetailEvidence, localFrontLandmarks, localSideLandmarks, localBackLandmarks, localTopLandmarks, landmarkAuthorityForView, cropAroundPoints, anatomicalRegionCrop, ownerEvidenceGroups, ownerConfirmedComponentAnalysis, mergeOwnerConfirmedComponents, localSideDepthEvidence, localTopDepthEvidence, landmarkOnlyAnalysis, inferAutomaticMask, applyOverrides, sampleField, resampleField, distanceTransform, profileSpan }
  });
})(window);
