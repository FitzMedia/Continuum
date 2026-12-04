(function (global) {
  "use strict";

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

  class MeshBuilder {
    constructor() {
      this.positions = [];
      this.normals = [];
      this.indices = [];
      this.bounds = { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] };
    }

    addVertex(position, normal) {
      const index = this.positions.length / 3;
      this.positions.push(position[0], position[1], position[2]);
      this.normals.push(normal[0], normal[1], normal[2]);
      for (let axis = 0; axis < 3; axis += 1) {
        this.bounds.min[axis] = Math.min(this.bounds.min[axis], position[axis]);
        this.bounds.max[axis] = Math.max(this.bounds.max[axis], position[axis]);
      }
      return index;
    }

    addQuad(a, b, c, d, normal) {
      const base = this.positions.length / 3;
      this.addVertex(a, normal);
      this.addVertex(b, normal);
      this.addVertex(c, normal);
      this.addVertex(d, normal);
      this.indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
    }

    addBox(cx, cy, cz, sx, sy, sz) {
      if (!(sx > 0 && sy > 0 && sz > 0)) return;
      const x0 = cx - sx / 2, x1 = cx + sx / 2;
      const y0 = cy - sy / 2, y1 = cy + sy / 2;
      const z0 = cz - sz / 2, z1 = cz + sz / 2;
      this.addQuad([x0,y0,z1],[x1,y0,z1],[x1,y1,z1],[x0,y1,z1],[0,0,1]);
      this.addQuad([x1,y0,z0],[x0,y0,z0],[x0,y1,z0],[x1,y1,z0],[0,0,-1]);
      this.addQuad([x0,y1,z1],[x1,y1,z1],[x1,y1,z0],[x0,y1,z0],[0,1,0]);
      this.addQuad([x0,y0,z0],[x1,y0,z0],[x1,y0,z1],[x0,y0,z1],[0,-1,0]);
      this.addQuad([x1,y0,z1],[x1,y0,z0],[x1,y1,z0],[x1,y1,z1],[1,0,0]);
      this.addQuad([x0,y0,z0],[x0,y0,z1],[x0,y1,z1],[x0,y1,z0],[-1,0,0]);
    }

    finish() {
      if (!this.indices.length) throw new Error("No usable foreground was found. Adjust the mask threshold or paint the object into the source view.");
      return {
        positions: this.positions,
        normals: this.normals,
        indices: this.indices,
        bounds: this.bounds
      };
    }
  }





  function resolveDiagonalPinches(active, cellDepth, confidence, nx, ny) {
    let repairs = 0;
    for (let pass = 0; pass < 2; pass += 1) {
      const snapshot = new Uint8Array(active);
      const fixes = [];
      for (let y = 0; y < ny - 1; y += 1) {
        for (let x = 0; x < nx - 1; x += 1) {
          const tl = y * nx + x, tr = tl + 1, bl = (y + 1) * nx + x, br = bl + 1;
          const a = snapshot[tl], b = snapshot[tr], c = snapshot[bl], d = snapshot[br];
          if (a && d && !b && !c) fixes.push({ target: confidence[tr] >= confidence[bl] ? tr : bl, left: tl, right: br });
          else if (b && c && !a && !d) fixes.push({ target: confidence[tl] >= confidence[br] ? tl : br, left: tr, right: bl });
        }
      }
      if (!fixes.length) break;
      for (const fix of fixes) {
        if (active[fix.target]) continue;
        active[fix.target] = 1;
        cellDepth[fix.target] = Math.max(0.001, (cellDepth[fix.left] + cellDepth[fix.right]) / 2);
        repairs += 1;
      }
    }
    return repairs;
  }

  function buildAdaptiveLayeredMesh(active, cellFront, cellBack, nx, ny, widthMm, heightMm) {
    const cornerWidth = nx + 1;
    const cornerCount = cornerWidth * (ny + 1);
    const frontSum = new Float32Array(cornerCount);
    const backSum = new Float32Array(cornerCount);
    const samples = new Uint16Array(cornerCount);
    for (let y = 0; y < ny; y += 1) {
      for (let x = 0; x < nx; x += 1) {
        const cell = y * nx + x;
        if (!active[cell]) continue;
        const frontValue = Number(cellFront[cell]) || 0;
        const backValue = Number(cellBack[cell]) || 0;
        for (const offset of [[0,0],[1,0],[1,1],[0,1]]) {
          const corner = (y + offset[1]) * cornerWidth + x + offset[0];
          frontSum[corner] += frontValue;
          backSum[corner] += backValue;
          samples[corner] += 1;
        }
      }
    }

    const positions = [];
    const normals = [];
    const indices = [];
    const bounds = { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] };
    const front = new Int32Array(cornerCount);
    const back = new Int32Array(cornerCount);
    front.fill(-1); back.fill(-1);
    const cellW = widthMm / nx;
    const cellH = heightMm / ny;

    function addVertex(point) {
      const index = positions.length / 3;
      positions.push(point[0], point[1], point[2]);
      normals.push(0, 0, 0);
      for (let axis = 0; axis < 3; axis += 1) {
        bounds.min[axis] = Math.min(bounds.min[axis], point[axis]);
        bounds.max[axis] = Math.max(bounds.max[axis], point[axis]);
      }
      return index;
    }

    function addTriangle(a, b, c) {
      indices.push(a, b, c);
      const pa = [positions[a*3],positions[a*3+1],positions[a*3+2]];
      const pb = [positions[b*3],positions[b*3+1],positions[b*3+2]];
      const pc = [positions[c*3],positions[c*3+1],positions[c*3+2]];
      const normal = normalForTriangle(pa, pb, pc);
      for (const index of [a,b,c]) {
        normals[index*3] += normal[0];
        normals[index*3+1] += normal[1];
        normals[index*3+2] += normal[2];
      }
    }

    function addSideQuad(points) {
      const ids = points.map(addVertex);
      addTriangle(ids[0], ids[1], ids[2]);
      addTriangle(ids[0], ids[2], ids[3]);
    }

    for (let y = 0; y <= ny; y += 1) {
      for (let x = 0; x <= nx; x += 1) {
        const corner = y * cornerWidth + x;
        if (!samples[corner]) continue;
        let frontZ = frontSum[corner] / samples[corner];
        let backZ = backSum[corner] / samples[corner];
        if (frontZ <= backZ) frontZ = backZ + 0.001;
        const px = -widthMm / 2 + x * cellW;
        const py = heightMm / 2 - y * cellH;
        front[corner] = addVertex([px, py, frontZ]);
        back[corner] = addVertex([px, py, backZ]);
      }
    }

    const isActive = (x, y) => x >= 0 && x < nx && y >= 0 && y < ny && Boolean(active[y * nx + x]);
    const point = index => [positions[index*3], positions[index*3+1], positions[index*3+2]];
    for (let y = 0; y < ny; y += 1) {
      for (let x = 0; x < nx; x += 1) {
        if (!isActive(x, y)) continue;
        const tl = y * cornerWidth + x;
        const tr = tl + 1;
        const bl = (y + 1) * cornerWidth + x;
        const br = bl + 1;
        addTriangle(front[tl], front[br], front[tr]);
        addTriangle(front[tl], front[bl], front[br]);
        addTriangle(back[tl], back[tr], back[br]);
        addTriangle(back[tl], back[br], back[bl]);
        if (!isActive(x, y - 1)) addSideQuad([point(front[tl]), point(front[tr]), point(back[tr]), point(back[tl])]);
        if (!isActive(x, y + 1)) addSideQuad([point(front[bl]), point(back[bl]), point(back[br]), point(front[br])]);
        if (!isActive(x - 1, y)) addSideQuad([point(front[tl]), point(back[tl]), point(back[bl]), point(front[bl])]);
        if (!isActive(x + 1, y)) addSideQuad([point(front[tr]), point(front[br]), point(back[br]), point(back[tr])]);
      }
    }

    if (!indices.length) throw new Error("No usable foreground was found. Adjust the mask threshold or paint the object into the source view.");
    for (let index = 0; index < normals.length; index += 3) {
      const magnitude = Math.hypot(normals[index], normals[index+1], normals[index+2]) || 1;
      normals[index] /= magnitude; normals[index+1] /= magnitude; normals[index+2] /= magnitude;
    }
    return { positions, normals, indices, bounds };
  }

  function buildAdaptiveSolidMesh(active, cellDepth, nx, ny, widthMm, heightMm) {
    const front = new Float32Array(cellDepth.length);
    const back = new Float32Array(cellDepth.length);
    for (let index = 0; index < cellDepth.length; index += 1) {
      const half = Math.max(0.001, Number(cellDepth[index]) || 0.001) / 2;
      front[index] = half;
      back[index] = -half;
    }
    return buildAdaptiveLayeredMesh(active, front, back, nx, ny, widthMm, heightMm);
  }

  function resolveLayerDiagonalPinches(active, cellFront, cellBack, confidence, nx, ny) {
    let repairs = 0;
    for (let pass = 0; pass < 2; pass += 1) {
      const snapshot = new Uint8Array(active);
      const fixes = [];
      for (let y = 0; y < ny - 1; y += 1) {
        for (let x = 0; x < nx - 1; x += 1) {
          const tl = y * nx + x, tr = tl + 1, bl = (y + 1) * nx + x, br = bl + 1;
          const a = snapshot[tl], b = snapshot[tr], c = snapshot[bl], d = snapshot[br];
          if (a && d && !b && !c) fixes.push({ target: confidence[tr] >= confidence[bl] ? tr : bl, left: tl, right: br });
          else if (b && c && !a && !d) fixes.push({ target: confidence[tl] >= confidence[br] ? tl : br, left: tr, right: bl });
        }
      }
      if (!fixes.length) break;
      for (const fix of fixes) {
        if (active[fix.target]) continue;
        active[fix.target] = 1;
        cellFront[fix.target] = (cellFront[fix.left] + cellFront[fix.right]) / 2;
        cellBack[fix.target] = (cellBack[fix.left] + cellBack[fix.right]) / 2;
        repairs += 1;
      }
    }
    return repairs;
  }

  function generateFormMesh(sources, settings) {
    const frontSource = sources.front;
    const nx = Math.round(settings.resolution);
    const ny = Math.max(8, Math.round(nx * frontSource.height / frontSource.width));
    const frontMask = resampleField(frontSource.mask, frontSource.width, frontSource.height, nx, ny);
    const distance = distanceTransform(frontMask, nx, ny);
    const side = sources.side;
    const top = sources.top;
    const profileSourceCount = Number(Boolean(side)) + Number(Boolean(top));
    const minimumDepth = Math.max(0.4, settings.baseMm);
    const roundness = clamp(settings.roundness, 0, 100) / 100;
    const active = new Uint8Array(nx * ny);
    const cellDepth = new Float32Array(nx * ny);
    let activeCells = 0;

    for (let y = 0; y < ny; y += 1) {
      for (let x = 0; x < nx; x += 1) {
        const index = y * nx + x;
        const occupancy = frontMask[index];
        if (occupancy < 0.44) continue;
        const u = (x + 0.5) / nx;
        const v = (y + 0.5) / ny;
        const organic = Math.pow(clamp(distance[index], 0.03, 1), 0.42 + roundness * 1.55);
        let profile = 1;
        let profileCount = 0;
        if (side) {
          profile = Math.min(profile, Math.max(0.04, profileSpan(side.mask, side.width, side.height, "row", v)));
          profileCount += 1;
        }
        if (top) {
          profile = Math.min(profile, Math.max(0.04, profileSpan(top.mask, top.width, top.height, "column", u)));
          profileCount += 1;
        }
        const inferred = profileCount ? profile * (0.58 + organic * 0.42) : (0.16 + organic * 0.84);
        active[index] = 1;
        cellDepth[index] = settings.assumption === "flat_extrusion"
          ? Math.max(minimumDepth, settings.depthMm)
          : Math.max(minimumDepth, settings.depthMm * inferred * clamp(occupancy, 0.3, 1));
        activeCells += 1;
      }
    }
    const topologyRepairs = resolveDiagonalPinches(active, cellDepth, frontMask, nx, ny);
    activeCells = active.reduce((sum, value) => sum + Number(Boolean(value)), 0);
    const method = settings.assumption === "flat_extrusion"
      ? "continuous constant-depth silhouette extrusion"
      : (profileSourceCount ? "continuous multi-view rounded-volume fusion" : "continuous single-view rounded-volume extrapolation");
    return {
      mesh: buildAdaptiveSolidMesh(active, cellDepth, nx, ny, settings.widthMm, settings.heightMm),
      stats: { nx, ny, activeCells, topologyRepairs, method, assumption: settings.assumption || "rounded_volume", surface: "adaptive continuous skin" }
    };
  }

  function generateRotationalMesh(sources, settings) {
    const front = sources.front;
    const nx = Math.round(settings.resolution);
    const ny = Math.max(10, Math.round(nx * front.height / front.width));
    const frontMask = resampleField(front.mask, front.width, front.height, nx, ny);
    const radii = new Float32Array(ny);
    const centers = new Float32Array(ny);
    let maxRadius = 0;
    for (let y = 0; y < ny; y += 1) {
      let min = nx, max = -1;
      for (let x = 0; x < nx; x += 1) {
        if (frontMask[y * nx + x] >= 0.44) { min = Math.min(min, x); max = Math.max(max, x); }
      }
      if (max >= min) {
        const span = (max - min + 1) / nx;
        radii[y] = Math.max(0.12, span * settings.widthMm / 2);
        centers[y] = 0;
        maxRadius = Math.max(maxRadius, radii[y]);
      }
    }
    if (maxRadius <= 0) throw new Error("No usable rotational profile was found. Adjust the mask or use rounded volume instead.");
    const smoothed = new Float32Array(radii);
    for (let pass = 0; pass < Math.max(1, Math.round(settings.smoothing)); pass += 1) {
      for (let y = 1; y < ny - 1; y += 1) {
        if (!radii[y]) continue;
        const neighbors = [radii[y - 1], radii[y], radii[y + 1]].filter(value => value > 0);
        smoothed[y] = neighbors.reduce((sum, value) => sum + value, 0) / neighbors.length;
      }
      radii.set(smoothed);
    }
    const radialSegments = Math.max(20, Math.round(nx * 1.5));
    const rowHeight = settings.heightMm / ny;
    const builder = new MeshBuilder();
    let activeRows = 0;
    let runStart = -1;

    function ringPoint(radius, y, angle, centerOffset) {
      return [centerOffset + radius * Math.cos(angle), y, radius * Math.sin(angle)];
    }
    function addCap(row, upward) {
      const radius = radii[row];
      if (!(radius > 0)) return;
      const y = settings.heightMm / 2 - (row + 0.5) * rowHeight;
      const center = [centers[row], y, 0];
      const normal = upward ? [0, 1, 0] : [0, -1, 0];
      for (let segment = 0; segment < radialSegments; segment += 1) {
        const a0 = segment / radialSegments * Math.PI * 2;
        const a1 = (segment + 1) / radialSegments * Math.PI * 2;
        const p0 = ringPoint(radius, y, a0, centers[row]);
        const p1 = ringPoint(radius, y, a1, centers[row]);
        const base = builder.positions.length / 3;
        builder.addVertex(center, normal);
        if (upward) { builder.addVertex(p1, normal); builder.addVertex(p0, normal); }
        else { builder.addVertex(p0, normal); builder.addVertex(p1, normal); }
        builder.indices.push(base, base + 1, base + 2);
      }
    }

    for (let y = 0; y < ny; y += 1) {
      if (radii[y] > 0) { activeRows += 1; if (runStart < 0) runStart = y; }
      const nextActive = y + 1 < ny && radii[y + 1] > 0;
      if (radii[y] > 0 && nextActive) {
        const y0 = settings.heightMm / 2 - (y + 0.5) * rowHeight;
        const y1 = settings.heightMm / 2 - (y + 1.5) * rowHeight;
        for (let segment = 0; segment < radialSegments; segment += 1) {
          const a0 = segment / radialSegments * Math.PI * 2;
          const a1 = (segment + 1) / radialSegments * Math.PI * 2;
          const a = ringPoint(radii[y], y0, a0, centers[y]);
          const b = ringPoint(radii[y], y0, a1, centers[y]);
          const c = ringPoint(radii[y + 1], y1, a1, centers[y + 1]);
          const d = ringPoint(radii[y + 1], y1, a0, centers[y + 1]);
          builder.addQuad(a, b, c, d, normalForTriangle(a, b, c));
        }
      }
      if (radii[y] > 0 && !nextActive) {
        addCap(runStart, true);
        addCap(y, false);
        runStart = -1;
      }
    }
    return {
      mesh: builder.finish(),
      stats: { nx, ny, activeRows, radialSegments, method: "vertical-axis rotational profile extrapolation", assumption: "rotational_form" }
    };
  }

  function generateReliefMesh(sources, settings) {
    const frontSource = sources.front;
    const nx = Math.round(settings.resolution);
    const ny = Math.max(8, Math.round(nx * frontSource.height / frontSource.width));
    let light = resampleField(frontSource.luminance, frontSource.width, frontSource.height, nx, ny);
    light = boxBlur(light, nx, ny, settings.smoothing);
    const mask = resampleField(frontSource.mask, frontSource.width, frontSource.height, nx, ny);
    const active = new Uint8Array(nx * ny);
    const cellFront = new Float32Array(nx * ny);
    const cellBack = new Float32Array(nx * ny);
    const base = Math.max(0.4, settings.baseMm);
    let activeCells = 0;
    for (let y = 0; y < ny; y += 1) {
      for (let x = 0; x < nx; x += 1) {
        const index = y * nx + x;
        const occupancy = settings.cropBackground ? mask[index] : 1;
        if (occupancy < 0.22) continue;
        let heightValue = 1 - light[index];
        if (settings.invertDepth) heightValue = 1 - heightValue;
        heightValue = clamp(heightValue, 0, 1) * clamp(occupancy, 0.1, 1);
        active[index] = 1;
        cellBack[index] = -base / 2;
        cellFront[index] = base / 2 + settings.depthMm * heightValue;
        activeCells += 1;
      }
    }
    const topologyRepairs = resolveLayerDiagonalPinches(active, cellFront, cellBack, mask, nx, ny);
    activeCells = active.reduce((sum, value) => sum + Number(Boolean(value)), 0);
    return {
      mesh: buildAdaptiveLayeredMesh(active, cellFront, cellBack, nx, ny, settings.widthMm, settings.heightMm),
      stats: { nx, ny, activeCells, topologyRepairs, method: "continuous single-image luminance depth field", surface: "adaptive continuous skin" }
    };
  }

  function generateLineworkMesh(sources, settings) {
    const frontSource = sources.front;
    const nx = Math.round(settings.resolution);
    const ny = Math.max(8, Math.round(nx * frontSource.height / frontSource.width));
    const edgesRaw = sobel(frontSource.luminance, frontSource.width, frontSource.height);
    const edges = resampleField(edgesRaw, frontSource.width, frontSource.height, nx, ny);
    const darkness = resampleField(frontSource.luminance, frontSource.width, frontSource.height, nx, ny);
    const active = new Uint8Array(nx * ny);
    const cellFront = new Float32Array(nx * ny);
    const cellBack = new Float32Array(nx * ny);
    const confidence = new Float32Array(nx * ny);
    const base = Math.max(0.4, settings.baseMm);
    const edgeThreshold = clamp(settings.threshold, 1, 99) / 100;
    let activeCells = 0;
    for (let y = 0; y < ny; y += 1) {
      for (let x = 0; x < nx; x += 1) {
        const index = y * nx + x;
        const lineScore = Math.max(edges[index], 1 - darkness[index]);
        const score = settings.invertMask ? 1 - lineScore : lineScore;
        confidence[index] = score;
        const raised = score >= edgeThreshold;
        if (!settings.keepPlate && !raised) continue;
        active[index] = 1;
        cellBack[index] = settings.keepPlate ? -base / 2 : 0;
        cellFront[index] = settings.keepPlate
          ? base / 2 + (raised ? settings.depthMm * clamp(score, 0.2, 1) : 0)
          : Math.max(0.6, settings.depthMm * clamp(score, 0.2, 1));
        activeCells += 1;
      }
    }
    const topologyRepairs = settings.keepPlate ? 0 : resolveLayerDiagonalPinches(active, cellFront, cellBack, confidence, nx, ny);
    activeCells = active.reduce((sum, value) => sum + Number(Boolean(value)), 0);
    return {
      mesh: buildAdaptiveLayeredMesh(active, cellFront, cellBack, nx, ny, settings.widthMm, settings.heightMm),
      stats: {
        nx, ny, activeCells, topologyRepairs,
        method: settings.keepPlate ? "continuous raised linework plate" : "continuous free linework extrusion",
        surface: "adaptive continuous skin"
      }
    };
  }

  function encodeMaskRle(mask) {
    if (!mask || !mask.length) return [];
    const out = [];
    let value = mask[0] >= 0.5 ? 1 : 0;
    let count = 1;
    for (let i = 1; i < mask.length; i += 1) {
      const next = mask[i] >= 0.5 ? 1 : 0;
      if (next === value && count < 65535) count += 1;
      else { out.push([value, count]); value = next; count = 1; }
    }
    out.push([value, count]);
    return out;
  }

  function normalForTriangle(a, b, c) {
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
    const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    const nx = uy * vz - uz * vy;
    const ny = uz * vx - ux * vz;
    const nz = ux * vy - uy * vx;
    const length = Math.hypot(nx, ny, nz) || 1;
    return [nx / length, ny / length, nz / length];
  }

  function stlBlob(mesh, name) {
    const triangleCount = Math.floor(mesh.indices.length / 3);
    const buffer = new ArrayBuffer(84 + triangleCount * 50);
    const view = new DataView(buffer);
    const header = new TextEncoder().encode(`SENTRA Continuum inferred draft · ${name}`.slice(0, 80));
    new Uint8Array(buffer, 0, header.length).set(header);
    view.setUint32(80, triangleCount, true);
    let offset = 84;
    for (let t = 0; t < triangleCount; t += 1) {
      const ids = [mesh.indices[t * 3], mesh.indices[t * 3 + 1], mesh.indices[t * 3 + 2]];
      const points = ids.map(id => [mesh.positions[id * 3], mesh.positions[id * 3 + 1], mesh.positions[id * 3 + 2]]);
      const normal = normalForTriangle(points[0], points[1], points[2]);
      for (const value of normal) { view.setFloat32(offset, value, true); offset += 4; }
      for (const point of points) for (const value of point) { view.setFloat32(offset, value, true); offset += 4; }
      view.setUint16(offset, 0, true); offset += 2;
    }
    return new Blob([buffer], { type: "model/stl" });
  }

  function downloadBlob(blob, filename) {
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  class ContinuumImageForge {
    constructor(options = {}) {
      this.viewport = options.viewport;
      this.notify = typeof options.notify === "function" ? options.notify : function () {};
      this.onModeChange = typeof options.onModeChange === "function" ? options.onModeChange : function () {};
      this.onReturn = typeof options.onReturn === "function" ? options.onReturn : function () {};
      this.onCommit = typeof options.onCommit === "function" ? options.onCommit : async function () { return false; };
      this.analyzeReference = typeof options.analyzeReference === "function" ? options.analyzeReference : async function () { throw new Error("Sentra reference vision is not connected."); };
      this.sources = { front: null, back: null, side: null, top: null };
      this.settings = {
        subjectInterpretation: "exterior_assembly",
        mode: "form",
        assumption: "rounded_volume",
        name: "Image-Derived Concept",
        widthMm: 120,
        heightMm: 247.5,
        depthMm: 58,
        scaleKnown: false,
        scaleAxis: "height",
        scaleValueMm: 0,
        baseMm: 1.8,
        resolution: 32,
        threshold: 24,
        smoothing: 1,
        roundness: 62,
        invertMask: false,
        invertDepth: false,
        cropBackground: true,
        keepLargest: true,
        keepPlate: true
      };
      this.active = false;
      this.generated = false;
      this.currentMesh = null;
      this.currentStats = null;
      this.reconstructionMode = "visual_hull";
      this.intelligentAnalyses = { front: null, back: null, side: null, top: null };
      this.rawIntelligentAnalyses = { front: null, back: null, side: null, top: null };
      this.intelligentAssembly = null;
      this.reviewComponentId = null;
      this.intelligentBusy = false;
      this.analysisReady = false;
      this.structuralAudit = null;
      this.analysisPasses = [];
      this.rescanAttempts = 0;
      this.maxStructuralRescans = 2;
      this.calibration = { views:{}, overall_score:0, view_count:0 };
      this.display = { mask:true, edges:false, guides:true, segments:true, labels:true };
      this.activeView = "front";
      this.brushMode = "add";
      this.brushSize = 24;
      this.interactionMode = "mask";
      this.referenceGesture = null;
      this.anchorGesture = null;
      this.evidencePointGesture = null;
      this.selectedEvidencePointId = null;
      this.connectionPointGesture = null;
      this.selectedConnectionId = null;
      this.projectId = String(options.projectId || global.CONTINUUM_BOOT?.projectId || "continuum-main");
      this.projectSourceMaterials = {};
      this.sourceRestorePromise = null;
      this.guidanceStorageKey = `sentra.continuum.image-forge-guidance.v1:${this.projectId}`;
      this.guidedCorrections = this.readGuidedCorrections();
      this.permanentLearning = { model_version:0, exact:{}, priors:{}, permanent_storage:false };
      this.learningRecordId = null;
      this.lastLearningRecordId = null;
      this.windowLayout = this.readWindowLayout();
      this.windowWasMaximized = false;
      this.windowResizeTimer = null;
      this.history = [];
      this.historyIndex = -1;
      this.renderTimer = null;
      this.dimensionHistoryTimer = null;
      this.strokeActive = false;
      this.bind();
      this.loadPermanentLearning();
    }

    isActive() { return this.active; }
    isShowingMesh() { return this.active && this.generated && this.viewport?.getSceneMode?.() === "image-interpretation"; }

    setProjectSources(materials = {}) {
      this.projectSourceMaterials = JSON.parse(JSON.stringify(materials || {}));
    }

    async restoreProjectSources() {
      const latestByView=new Map();
      for(const source of Object.values(this.projectSourceMaterials||{})){
        const view=projectSourceViewRole(source?.view_role);
        if(!view||!source?.artifact_hash||!/^image\//i.test(source?.mime||""))continue;
        const current=latestByView.get(view);
        if(!current||String(source.preserved_at||source.attached_at||"").localeCompare(String(current.preserved_at||current.attached_at||""))>0)latestByView.set(view,source);
      }
      let restored=0;
      for(const [view,source] of latestByView){
        if(this.sources[view]?.artifactHash===source.artifact_hash)continue;
        const response=await fetch(source.artifact_url||`/api/sentra/continuum/artifacts/${encodeURIComponent(source.artifact_hash)}`);
        if(!response.ok)throw new Error(`Could not restore ${source.name||view} from the local project artifact store.`);
        const blob=await response.blob();
        if(Number(source.size_bytes||0)>0&&blob.size!==Number(source.size_bytes))throw new Error(`Stored source size check failed for ${source.name||view}.`);
        const file=new File([blob],String(source.name||`${view}-reference`),{type:String(source.mime||blob.type||"image/png")});
        await this.loadSource(view,file,{quiet:true,rethrow:true,sourceId:source.id,artifactHash:source.artifact_hash});
        restored+=1;
      }
      if(restored)this.notify(`Restored ${restored} project reference${restored===1?"":"s"} into Image Forge from verified local artifacts.`);
      return restored;
    }

    readWindowLayout() {
      try { return normalizeForgeWindowLayout(JSON.parse(global.localStorage?.getItem(FORGE_WINDOW_STORAGE_KEY) || "{}")); }
      catch (_) { return normalizeForgeWindowLayout(); }
    }

    saveWindowLayout() {
      try { global.localStorage?.setItem(FORGE_WINDOW_STORAGE_KEY, JSON.stringify(this.windowLayout)); } catch (_) {}
    }

    applyWindowLayout() {
      const panel=byId("imageForgePanel");if(!panel)return;
      panel.classList.add("forgeWindowReady");
      if(panel.classList.contains("forgeWindowMinimized")||panel.classList.contains("forgeWindowMaximized"))return;
      this.windowLayout=normalizeForgeWindowLayout(this.windowLayout);
      panel.style.left=`${this.windowLayout.left}px`;panel.style.top=`${this.windowLayout.top}px`;
      panel.style.width=`${this.windowLayout.width}px`;panel.style.height=`${this.windowLayout.height}px`;
      panel.style.right="auto";panel.style.bottom="auto";
    }

    captureWindowLayout() {
      const panel=byId("imageForgePanel");
      if(!panel||panel.classList.contains("forgeWindowMinimized")||panel.classList.contains("forgeWindowMaximized"))return;
      // A closed window is parked off-screen by its slide-in transform. Measuring it
      // then (e.g. from the initial ResizeObserver callback) would persist an
      // off-screen position, so only capture an open, settled window and use
      // layout offsets, which ignore transforms.
      if(!panel.classList.contains("open"))return;
      const left=panel.offsetLeft,top=panel.offsetTop,width=panel.offsetWidth,height=panel.offsetHeight;
      if(!(width>0&&height>0))return;
      this.windowLayout=normalizeForgeWindowLayout({left,top,width,height});
      this.saveWindowLayout();
    }

    bindWindowFrame() {
      const panel=byId("imageForgePanel"),header=byId("imageForgeWindowHandle");if(!panel||!header)return;
      panel.classList.add("forgeWindowReady");this.applyWindowLayout();
      byId("imageForgeMinimize")?.addEventListener("click",event=>{event.stopPropagation();this.setWindowMinimized(!panel.classList.contains("forgeWindowMinimized"));});
      byId("imageForgeMaximize")?.addEventListener("click",event=>{event.stopPropagation();this.setWindowMaximized(!panel.classList.contains("forgeWindowMaximized"));});
      header.addEventListener("pointerdown",event=>this.startWindowDrag(event));
      if(typeof global.ResizeObserver==="function"){
        this.windowResizeObserver=new global.ResizeObserver(()=>{
          if(panel.classList.contains("forgeWindowMinimized")||panel.classList.contains("forgeWindowMaximized")||panel.classList.contains("forgeWindowDragging"))return;
          clearTimeout(this.windowResizeTimer);this.windowResizeTimer=setTimeout(()=>{this.captureWindowLayout();this.renderAll();},140);
        });
        this.windowResizeObserver.observe(panel);
      }
      if(typeof global.addEventListener==="function")global.addEventListener("resize",()=>{this.windowLayout=normalizeForgeWindowLayout(this.windowLayout);this.applyWindowLayout();this.renderAll();});
    }

    startWindowDrag(event) {
      const panel=byId("imageForgePanel");if(!panel||event.button!==0)return;
      if(event.target?.closest?.("button,input,select,a")||panel.classList.contains("forgeWindowMaximized")||panel.classList.contains("forgeWindowMinimized"))return;
      const rect=panel.getBoundingClientRect(),startX=event.clientX,startY=event.clientY;
      panel.classList.add("forgeWindowDragging");
      const move=moveEvent=>{
        const left=clamp(rect.left+moveEvent.clientX-startX,8,Math.max(8,global.innerWidth-rect.width-8));
        const top=clamp(rect.top+moveEvent.clientY-startY,54,Math.max(54,global.innerHeight-rect.height-8));
        panel.style.left=`${left}px`;panel.style.top=`${top}px`;panel.style.right="auto";panel.style.bottom="auto";
      };
      const up=()=>{global.removeEventListener?.("pointermove",move);panel.classList.remove("forgeWindowDragging");this.captureWindowLayout();};
      global.addEventListener?.("pointermove",move);global.addEventListener?.("pointerup",up,{once:true});event.preventDefault();
    }

    updateWindowButtons() {
      const panel=byId("imageForgePanel"),minimize=byId("imageForgeMinimize"),maximize=byId("imageForgeMaximize");if(!panel)return;
      const minimized=panel.classList.contains("forgeWindowMinimized"),maximized=panel.classList.contains("forgeWindowMaximized");
      if(minimize){minimize.textContent=minimized?"RESTORE":"MINIMIZE";minimize.title=minimized?"Restore Image Forge":"Minimize Image Forge and inspect the live 3D viewport";}
      if(maximize){maximize.textContent=maximized?"RESTORE":"MAXIMIZE";maximize.title=maximized?"Restore the saved Image Forge size":"Maximize Image Forge";}
    }

    setWindowMinimized(value,options={}) {
      const panel=byId("imageForgePanel");if(!panel)return;
      if(value){
        this.windowWasMaximized=panel.classList.contains("forgeWindowMaximized");
        if(!this.windowWasMaximized)this.captureWindowLayout();
        panel.classList.remove("forgeWindowMaximized");panel.classList.add("forgeWindowMinimized");
        panel.style.left=`${clamp(this.windowLayout?.left??76,8,Math.max(8,(global.innerWidth||1024)-330))}px`;
      }else{
        panel.classList.remove("forgeWindowMinimized");
        if(this.windowWasMaximized)panel.classList.add("forgeWindowMaximized");else this.applyWindowLayout();
        this.windowWasMaximized=false;setTimeout(()=>this.renderAll(),0);
      }
      this.updateWindowButtons();
      if(value&&options.announce!==false)this.notify("Image Forge minimized without closing the reconstruction. Inspect and orbit the live 3D model; choose RESTORE on the Forge bar to continue editing.");
    }

    setWindowMaximized(value) {
      const panel=byId("imageForgePanel");if(!panel)return;
      if(value){this.captureWindowLayout();panel.classList.remove("forgeWindowMinimized");panel.classList.add("forgeWindowMaximized");}
      else{panel.classList.remove("forgeWindowMaximized");this.applyWindowLayout();setTimeout(()=>this.renderAll(),0);}
      this.updateWindowButtons();
    }

    inspect3D() {
      if(!this.generated||!this.currentMesh)return this.notify("Build the 3D reconstruction before entering inspection mode.",true);
      this.setWindowMinimized(true);
    }

    readGuidedCorrections() {
      try {
        const value=JSON.parse(global.localStorage?.getItem(this.guidanceStorageKey)||"{}");
        return value&&typeof value==="object"?value:{};
      } catch (_) { return {}; }
    }

    learningEndpoint(suffix="") {
      return `/api/sentra/continuum/projects/${encodeURIComponent(this.projectId)}/image-forge/learning${suffix}`;
    }

    async learningRequest(suffix="",options={}) {
      if(typeof global.fetch!=="function")throw new Error("Permanent Image Forge learning is unavailable in this runtime.");
      const method=String(options.method||"GET").toUpperCase(),headers={Accept:"application/json"};
      if(method!=="GET"){headers["Content-Type"]="application/json";headers["X-Sentra-Continuum-CSRF"]=String(global.CONTINUUM_BOOT?.csrfToken||"");}
      const response=await global.fetch(this.learningEndpoint(suffix),{method,headers,body:method==="GET"?undefined:JSON.stringify(options.body||{})});
      const payload=await response.json().catch(()=>({}));if(!response.ok||payload?.ok===false)throw new Error(payload?.error||`Permanent Image Forge learning returned HTTP ${response.status}.`);return payload;
    }

    async loadPermanentLearning() {
      try {
        const payload=await this.learningRequest();this.permanentLearning=payload||{model_version:0,exact:{},priors:{}};this.lastLearningRecordId=payload?.latest_project_record?.id||this.lastLearningRecordId;
        for(const [signature,correction] of Object.entries(this.permanentLearning.exact||{})){
          this.guidedCorrections[signature]={view:correction.view,referenceTransform:correction.reference_transform,manualLandmarks:correction.manual_landmarks,manualEvidencePoints:correction.manual_evidence_points,learned_at:correction.learned_at,truth_state:"permanent-user-confirmed-correction-evidence",model_weight_training:false};
        }
        this.saveGuidedCorrections();
        for(const source of Object.values(this.sources)){if(source&&!source.guidanceDirty)this.restoreGuidanceForSource(source);}
        this.renderAll();
      } catch (error) {
        this.permanentLearning={model_version:0,exact:{},priors:{},permanent_storage:false,error:String(error?.message||error)};
      }
      return this.permanentLearning;
    }

    applyLearnedPriorsToLandmarks(view,landmarks,source) {
      const out=JSON.parse(JSON.stringify(landmarks||{})),exact=this.permanentLearning?.exact?.[sourceCorrectionSignature(source)];
      for(const [key,point] of Object.entries(exact?.manual_landmarks||source?.manualLandmarks||{}))if(Array.isArray(point))out[key]=[...point];
      const applied=[];
      for(const [key,point] of Object.entries(out)){
        if(!Array.isArray(point)||(exact?.manual_landmarks||source?.manualLandmarks||{})[key])continue;
        const prior=this.permanentLearning?.priors?.[`${sourceLearningContext(source,view)}:${key}`];
        if(!prior?.apply_automatically||Number(prior.confidence)<.55||Number(prior.sample_count)<2||!Array.isArray(prior.mean_delta))continue;
        out[key]=[clamp(Number(point[0])+Number(prior.mean_delta[0]||0),0,1),clamp(Number(point[1])+Number(prior.mean_delta[1]||0),0,1)];applied.push(key);
      }
      if(source)source.learnedPriorIds=applied;return out;
    }

    async persistPermanentLearning(counts) {
      const corrections=[];
      for(const view of VIEW_KEYS){const source=this.sources[view];if(!source)continue;const t=this.referenceTransform(view),manual=source.manualLandmarks||{},manualEvidencePoints=cleanManualEvidencePoints(source.manualEvidencePoints,view);
        const hasTransform=Math.abs(t.translateX)>.0005||Math.abs(t.translateY)>.0005||Math.abs(t.scaleX-1)>.0005||Math.abs(t.scaleY-1)>.0005||Math.abs(t.rotateDeg)>.05||t.flipX;
        if(!hasTransform&&!Object.keys(manual).length&&!manualEvidencePoints.length)continue;
        corrections.push({view,source_signature:sourceCorrectionSignature(source),context_key:sourceLearningContext(source,view),source_pixels:[source.originalWidth,source.originalHeight],reference_transform:t,manual_landmarks:manual,manual_evidence_points:manualEvidencePoints,auto_landmarks:source.autoLandmarks||{},notes:"Owner-corrected Image Forge registration and component extent evidence."});
      }
      const response=await this.learningRequest("",{method:"POST",body:{corrections,registration_before:Number(this.structuralAudit?.registration_percent||0),correction_summary:counts}});
      this.learningRecordId=response?.record?.id||null;this.lastLearningRecordId=this.learningRecordId;await this.loadPermanentLearning();return response;
    }

    async recordPermanentLearningOutcome() {
      if(!this.learningRecordId)return null;const id=this.learningRecordId;
      const response=await this.learningRequest(`/${encodeURIComponent(id)}/outcome`,{method:"POST",body:{registration_after:Number(this.structuralAudit?.registration_percent||0),analysis_ready:Boolean(this.analysisReady),component_count:Number(this.intelligentAnalyses.front?.components?.length||0),failure_count:Number(this.structuralAudit?.failures?.length||0),owner_verdict:"unreviewed"}});
      this.learningRecordId=null;return response;
    }

    async recordOwnerLearningVerdict(verdict) {
      const id=this.lastLearningRecordId||this.permanentLearning?.latest_project_record?.id;if(!id)return this.notify("Teach a correction before rating its result.",true);
      try {
        const response=await this.learningRequest(`/${encodeURIComponent(id)}/outcome`,{method:"POST",body:{registration_after:Number(this.structuralAudit?.registration_percent||0),analysis_ready:Boolean(this.analysisReady),component_count:Number(this.intelligentAnalyses.front?.components?.length||0),failure_count:Number(this.structuralAudit?.failures?.length||0),owner_verdict:verdict}});
        if(verdict==="needs-work"){for(const source of Object.values(this.sources)){if(source)delete this.guidedCorrections[sourceCorrectionSignature(source)];}this.saveGuidedCorrections();}
        await this.loadPermanentLearning();
        if(verdict==="good")this.notify(`Result confirmed. Learning record ${id.slice(0,8)} is eligible to join a reusable prior after at least two distinct agreeing examples.`);
        else this.notify(`Result marked NEEDS WORK. Learning record ${id.slice(0,8)} remains in auditable history but its correction will not be reused or included in learned priors.`);
        return response;
      } catch(error){this.notify(`Learning feedback did not save: ${error?.message||error}`,true);return null;}
    }

    async rollbackPermanentLearning() {
      const current=Math.max(0,Number(this.permanentLearning?.model_version||0));if(!current)return this.notify("There is no permanent Image Forge learning version to roll back.",true);
      try {
        const result=await this.learningRequest("/rollback",{method:"POST",body:{model_version:current-1}});
        this.guidedCorrections={};try{global.localStorage?.removeItem(this.guidanceStorageKey);}catch(_){}
        await this.loadPermanentLearning();
        for(const source of Object.values(this.sources)){if(!source)continue;source.guidanceLearnedAt=null;source.guidancePermanent=false;}
        this.renderAll();this.notify(`Permanent Continuum learning rolled back from model v${current} to v${Number(result.model_version||0)}. Reference pixels and project geometry were not deleted.`);
      } catch(error){this.notify(`Learning rollback failed: ${error?.message||error}`,true);}
    }

    saveGuidedCorrections() {
      try { global.localStorage?.setItem(this.guidanceStorageKey,JSON.stringify(this.guidedCorrections||{})); } catch (_) {}
    }

    bindGuidanceTools() {
      document.querySelectorAll?.("[data-forge-interaction]").forEach(button=>button.addEventListener("click",()=>this.setInteractionMode(button.dataset.forgeInteraction)));
      byId("imageForgeResetGuidance")?.addEventListener("click",()=>this.resetActiveGuidance());
      byId("imageForgeTeach")?.addEventListener("click",()=>this.teachCorrections());
      byId("imageForgeRollbackLearning")?.addEventListener("click",()=>this.rollbackPermanentLearning());
      byId("imageForgeLearningGood")?.addEventListener("click",()=>this.recordOwnerLearningVerdict("good"));
      byId("imageForgeLearningNeedsWork")?.addEventListener("click",()=>this.recordOwnerLearningVerdict("needs-work"));
      byId("imageForgeInspect3D")?.addEventListener("click",()=>this.inspect3D());
      byId("imageForgeInspect3DFooter")?.addEventListener("click",()=>this.inspect3D());
      byId("imageForgeEvidenceUpdate")?.addEventListener("click",()=>this.updateSelectedEvidencePoint());
      byId("imageForgeEvidenceDelete")?.addEventListener("click",()=>this.deleteSelectedEvidencePoint());
      byId("imageForgeEvidencePointList")?.addEventListener("click",event=>{const button=event.target?.closest?.("[data-evidence-point-id]");if(button)this.selectEvidencePoint(button.dataset.evidencePointId);});
      byId("imageForgeConnectionList")?.addEventListener("click",event=>{const button=event.target?.closest?.("[data-connection-id]");if(button)this.selectConnection(button.dataset.connectionId);});
      byId("imageForgeConnectionFront")?.addEventListener("click",()=>this.activateConnectionView("front"));
      byId("imageForgeConnectionBack")?.addEventListener("click",()=>this.activateConnectionView("back"));
      byId("imageForgeConnectionLabelMissing")?.addEventListener("click",()=>this.labelMissingConnectionPart());
      byId("imageForgeConnectionDelete")?.addEventListener("click",()=>this.deleteActiveConnectionPoint());
      for(const view of VIEW_KEYS){
        const cap=view[0].toUpperCase()+view.slice(1),canvas=byId(`image${cap}Canvas`),wrap=canvas?.parentElement;if(!canvas||!wrap)continue;
        let frame=wrap.querySelector(".imageTransformFrame");
        if(!frame){
          frame=document.createElement("div");frame.className="imageTransformFrame";frame.dataset.transformView=view;
          frame.innerHTML='<button class="imageTransformMoveSurface" data-transform-handle="move" type="button" aria-label="Move reference"></button><span class="imageTransformRotateStem"></span><button class="imageTransformHandle" data-transform-handle="rotate" type="button" aria-label="Rotate reference"></button><button class="imageTransformHandle" data-transform-handle="nw" type="button" aria-label="Resize from top left"></button><button class="imageTransformHandle" data-transform-handle="ne" type="button" aria-label="Resize from top right"></button><button class="imageTransformHandle" data-transform-handle="sw" type="button" aria-label="Resize from bottom left"></button><button class="imageTransformHandle" data-transform-handle="se" type="button" aria-label="Resize from bottom right"></button>';
          wrap.appendChild(frame);
          frame.querySelectorAll("[data-transform-handle]").forEach(handle=>handle.addEventListener("pointerdown",event=>this.startReferenceGesture(view,handle.dataset.transformHandle,event)));
        }
      }
      this.syncInteractionUi();
    }

    setInteractionMode(mode) {
      if(!["mask","transform","anchors","identify","connections"].includes(mode))return;
      this.interactionMode=mode;this.syncInteractionUi();
      const instructions={mask:"Mask Brush paints object/background evidence.",transform:"Free Transform: drag inside the frame to move, drag corners to resize, or drag the round top handle to rotate.",anchors:"Move Yellow Anchors: drag named structural points to their correct visible locations, then choose TEACH + REANALYZE.",identify:"Add + Label Points: choose a component and axis role, click to add, drag to move, then TEACH + REANALYZE. Side reads depth/height; Top reads width/depth.",connections:"Confirm Connections: select an exact failed link, then place its visible exterior joint in Front and Back. This is owner proof, not an AI-detected body joint."};
      this.notify(instructions[mode]);
    }

    syncInteractionUi() {
      document.querySelectorAll?.("[data-forge-interaction]").forEach(button=>button.classList.toggle("active",button.dataset.forgeInteraction===this.interactionMode));
      for(const view of VIEW_KEYS){
        const card=document.querySelector?.(`[data-image-view-card="${view}"]`),wrap=card?.querySelector?.(".imageViewCanvasWrap");if(!wrap)continue;
        wrap.classList.toggle("transform-tool",this.interactionMode==="transform"&&view===this.activeView);
        wrap.classList.toggle("anchor-tool",this.interactionMode==="anchors"&&view===this.activeView);
        wrap.classList.toggle("identify-tool",this.interactionMode==="identify"&&view===this.activeView);
        wrap.classList.toggle("connection-tool",this.interactionMode==="connections"&&view===this.activeView&&["front","back"].includes(view));
        this.syncTransformFrame(view);
      }
      byId("imageForgeIdentifyEditor")?.classList.toggle("active",this.interactionMode==="identify");
      byId("imageForgeConnectionEditor")?.classList.toggle("active",this.interactionMode==="connections");
      this.renderEvidenceEditor();
      this.renderConnectionEditor();
      this.renderGuidanceState();
    }

    syncTransformFrame(view) {
      const cap=view[0].toUpperCase()+view.slice(1),canvas=byId(`image${cap}Canvas`),wrap=canvas?.parentElement,frame=wrap?.querySelector?.(".imageTransformFrame");
      if(!canvas||!wrap||!frame)return;
      const source=this.sources[view];frame.classList.toggle("active",Boolean(source&&this.interactionMode==="transform"&&view===this.activeView));
      if(!source||!frame.classList.contains("active"))return;
      const apply=()=>{
        const width=canvas.offsetWidth||canvas.getBoundingClientRect().width,height=canvas.offsetHeight||canvas.getBoundingClientRect().height;
        if(!(width>0&&height>0))return;
        frame.style.left=`${canvas.offsetLeft}px`;frame.style.top=`${canvas.offsetTop}px`;frame.style.width=`${width}px`;frame.style.height=`${height}px`;frame.style.transform=canvas.style.transform||"none";frame.style.transformOrigin=canvas.style.transformOrigin||"center center";
      };
      if(typeof global.requestAnimationFrame==="function")global.requestAnimationFrame(apply);else apply();
    }

    startReferenceGesture(view,kind,event) {
      const source=this.sources[view],engine=structuralEngine();if(!source||!engine||event.button!==0)return;
      this.setActiveView(view);
      const cap=view[0].toUpperCase()+view.slice(1),canvas=byId(`image${cap}Canvas`);if(!canvas)return;
      const rect=canvas.getBoundingClientRect(),current=engine.sanitizeTransform(source.referenceTransform),center={x:rect.left+rect.width/2,y:rect.top+rect.height/2};
      this.referenceGesture={view,kind,startX:event.clientX,startY:event.clientY,startAngle:Math.atan2(event.clientY-center.y,event.clientX-center.x),center,current,baseWidth:Math.max(1,(canvas.offsetWidth||rect.width)),baseHeight:Math.max(1,(canvas.offsetHeight||rect.height)),target:event.currentTarget};
      try{event.currentTarget.setPointerCapture(event.pointerId);}catch(_){}
      const move=moveEvent=>this.moveReferenceGesture(moveEvent),up=upEvent=>{global.removeEventListener?.("pointermove",move);this.endReferenceGesture(upEvent);};
      this.referenceGesture.move=move;global.addEventListener?.("pointermove",move);global.addEventListener?.("pointerup",up,{once:true});event.preventDefault();event.stopPropagation();
    }

    moveReferenceGesture(event) {
      const gesture=this.referenceGesture,engine=structuralEngine();if(!gesture||!engine)return;
      const source=this.sources[gesture.view];if(!source)return;
      const dx=event.clientX-gesture.startX,dy=event.clientY-gesture.startY,patch={};
      if(gesture.kind==="move"){
        patch.translateX=gesture.current.translateX+dx/gesture.baseWidth;patch.translateY=gesture.current.translateY+dy/gesture.baseHeight;
      }else if(gesture.kind==="rotate"){
        const angle=Math.atan2(event.clientY-gesture.center.y,event.clientX-gesture.center.x);
        patch.rotateDeg=gesture.current.rotateDeg+(angle-gesture.startAngle)*180/Math.PI;
      }else{
        const widthFactor=Math.max(.08,Math.abs(event.clientX-gesture.center.x)*2/Math.max(1,gesture.baseWidth*gesture.current.scaleX));
        const heightFactor=Math.max(.08,Math.abs(event.clientY-gesture.center.y)*2/Math.max(1,gesture.baseHeight*gesture.current.scaleY));
        if(gesture.current.lockAspect){const factor=Math.max(widthFactor,heightFactor);patch.scaleX=gesture.current.scaleX*factor;patch.scaleY=gesture.current.scaleY*factor;}
        else{patch.scaleX=gesture.current.scaleX*widthFactor;patch.scaleY=gesture.current.scaleY*heightFactor;}
      }
      source.referenceTransform=engine.sanitizeTransform({...gesture.current,...patch});source.guidanceDirty=true;
      this.renderSource(gesture.view);this.syncReferenceEditor();this.renderGuidanceState();event.preventDefault();
    }

    endReferenceGesture(event) {
      const gesture=this.referenceGesture;if(!gesture)return;this.referenceGesture=null;
      try{gesture.target?.releasePointerCapture?.(event?.pointerId);}catch(_){}
      this.commitReferenceEdit();const source=this.sources[gesture.view];if(source)source.guidanceDirty=true;
      this.pushHistory();this.renderGuidanceState();
    }

    editableLandmarks(view) {
      const source=this.sources[view];if(!source)return{};
      const analysis=this.intelligentAnalyses[view],base=analysis?.image_landmarks||landmarkAuthorityForView(view,source)||{};
      return {...base,...(source.manualLandmarks||{})};
    }

    canvasPoint(event,canvas) {
      const width=Math.max(1,canvas.offsetWidth||canvas.getBoundingClientRect().width),height=Math.max(1,canvas.offsetHeight||canvas.getBoundingClientRect().height);
      let x=Number(event.offsetX),y=Number(event.offsetY);
      if(!Number.isFinite(x)||!Number.isFinite(y)){const rect=canvas.getBoundingClientRect();x=(event.clientX-rect.left)/Math.max(1,rect.width)*width;y=(event.clientY-rect.top)/Math.max(1,rect.height)*height;}
      return [clamp(x/width,0,1),clamp(y/height,0,1)];
    }

    startAnchorGesture(view,event) {
      const source=this.sources[view];if(!source)return;
      this.setActiveView(view);const canvas=event.currentTarget,point=this.canvasPoint(event,canvas),landmarks=this.editableLandmarks(view);
      let nearest=null,distance=Infinity;for(const [key,value] of Object.entries(landmarks)){if(!Array.isArray(value))continue;const d=Math.hypot(value[0]-point[0],value[1]-point[1]);if(d<distance){nearest=key;distance=d;}}
      const threshold=24/Math.max(120,Math.min(canvas.offsetWidth||canvas.width,canvas.offsetHeight||canvas.height));
      if(!nearest||distance>threshold)return this.notify("Drag directly on a yellow anchor. Turn on LABELS if you need its structural name.",true);
      source.autoLandmarks={...(source.autoLandmarks||{})};if(!source.autoLandmarks[nearest])source.autoLandmarks[nearest]=[...landmarks[nearest]];
      source.manualLandmarks={...(source.manualLandmarks||{}),[nearest]:[...landmarks[nearest]]};source.guidanceDirty=true;
      this.anchorGesture={view,key:nearest,target:canvas};try{canvas.setPointerCapture(event.pointerId);}catch(_){}event.preventDefault();
    }

    moveAnchorGesture(view,event) {
      const gesture=this.anchorGesture;if(!gesture||gesture.view!==view)return;
      const source=this.sources[view],point=this.canvasPoint(event,event.currentTarget);if(!source)return;
      source.manualLandmarks={...(source.manualLandmarks||{}),[gesture.key]:point};source.guidanceDirty=true;
      this.applyManualAnchor(view,gesture.key,point);this.renderSource(view);this.renderGuidanceState();event.preventDefault();
    }

    endAnchorGesture(view,event) {
      const gesture=this.anchorGesture;if(!gesture||gesture.view!==view)return;this.anchorGesture=null;
      try{event.currentTarget.releasePointerCapture(event.pointerId);}catch(_){}
      this.applyManualAnchor(view,gesture.key,this.sources[view]?.manualLandmarks?.[gesture.key]);
      this.refreshStructuralAudit();this.calibrateReferences(false);this.pushHistory();this.renderAll();
      this.notify(`${view.toUpperCase()} ${gesture.key.replace(/_/g," ")} saved as reversible user correction evidence. Choose TEACH + REANALYZE when the anchors are aligned.`);
    }

    applyManualAnchor(view,key,point) {
      if(!Array.isArray(point))return;const source=this.sources[view],bounds=source?.objectBounds;if(!source||!bounds)return;
      for(const collection of [this.intelligentAnalyses,this.rawIntelligentAnalyses]){
        const analysis=collection?.[view];if(!analysis)continue;
        analysis.image_landmarks={...(analysis.image_landmarks||{}),[key]:[...point]};
        analysis.landmarks={...(analysis.landmarks||{}),[key]:mapPointToObject(point,bounds)};
        analysis.manual_landmark_ids=[...new Set([...(analysis.manual_landmark_ids||[]),key])];
      }
    }

    applyOwnerConnectionAnchor(view,row,point) {
      if(!row||!Array.isArray(point))return false;let applied=false;
      for(const collection of [this.intelligentAnalyses,this.rawIntelligentAnalyses]){const analysis=collection?.[view];if(!analysis)continue;applied=Boolean(structuralEngine()?.applyOwnerConnectionPoint?.(analysis,this.sources[view],row,point))||applied;}
      return applied;
    }

    evidenceSelectionFromUi() {
      const selected=String(byId("imageForgeEvidenceComponent")?.value||"whole-object"),custom=String(byId("imageForgeEvidenceLabel")?.value||"").trim();
      if(selected==="custom"&&!custom)return null;
      const componentId=selected==="custom"?cleanEvidenceId(custom):selected;
      const label=custom||OWNER_EVIDENCE_COMPONENTS.find(row=>row[0]===selected)?.[1]||componentId.replace(/-/g," ");
      const role=OWNER_EVIDENCE_ROLES.has(String(byId("imageForgeEvidenceRole")?.value||""))?String(byId("imageForgeEvidenceRole").value):"center";
      return{componentId,label:String(label),role};
    }

    markEvidenceChanged(source) {
      if(!source)return;source.guidanceDirty=true;source.guidanceLearnedAt=null;source.evidencePending=true;this.analysisReady=false;this.renderGuidanceState();this.renderButtons();
    }

    selectEvidencePoint(id) {
      const source=this.sources[this.activeView],point=cleanManualEvidencePoints(source?.manualEvidencePoints,this.activeView).find(item=>item.id===id);if(!source||!point)return;
      this.selectedEvidencePointId=point.id;
      const known=OWNER_EVIDENCE_COMPONENTS.some(row=>row[0]===point.component_id&&row[0]!=="custom");
      if(byId("imageForgeEvidenceComponent"))byId("imageForgeEvidenceComponent").value=known?point.component_id:"custom";
      if(byId("imageForgeEvidenceLabel"))byId("imageForgeEvidenceLabel").value=known?"":point.label;
      if(byId("imageForgeEvidenceRole"))byId("imageForgeEvidenceRole").value=point.role;
      this.renderEvidenceEditor();this.renderSource(this.activeView);
    }

    startEvidencePointGesture(view,event) {
      const source=this.sources[view];if(!source)return;
      this.setActiveView(view);const canvas=event.currentTarget,at=this.canvasPoint(event,canvas),points=cleanManualEvidencePoints(source.manualEvidencePoints,view);
      let nearest=null,distance=Infinity;for(const point of points){const d=Math.hypot(point.point[0]-at[0],point.point[1]-at[1]);if(d<distance){nearest=point;distance=d;}}
      const threshold=24/Math.max(120,Math.min(canvas.offsetWidth||canvas.width,canvas.offsetHeight||canvas.height));
      let active=nearest&&distance<=threshold?nearest:null;
      if(!active){
        const selection=this.evidenceSelectionFromUi();if(!selection)return this.notify("Enter a custom component label before placing its point.",true);
        const id=`owner-${selection.componentId}-${selection.role}-${Date.now().toString(36)}`;
        const duplicate=points.find(point=>point.component_id===selection.componentId&&point.role===selection.role);
        if(duplicate){duplicate.point=at;duplicate.label=selection.label;active=duplicate;}
        else{active={id,view,component_id:selection.componentId,label:selection.label,role:selection.role,point:at,owner_confirmed:true,truth_state:"user-confirmed-correction-evidence"};points.push(active);}
        source.manualEvidencePoints=points;
      }
      this.selectedEvidencePointId=active.id;this.evidencePointGesture={view,id:active.id,target:canvas};this.markEvidenceChanged(source);this.selectEvidencePoint(active.id);
      try{canvas.setPointerCapture(event.pointerId);}catch(_){}this.renderSource(view);this.renderEvidenceEditor();event.preventDefault();
    }

    moveEvidencePointGesture(view,event) {
      const gesture=this.evidencePointGesture;if(!gesture||gesture.view!==view)return;const source=this.sources[view];if(!source)return;
      const points=cleanManualEvidencePoints(source.manualEvidencePoints,view),point=points.find(item=>item.id===gesture.id);if(!point)return;
      point.point=this.canvasPoint(event,event.currentTarget);source.manualEvidencePoints=points;this.markEvidenceChanged(source);this.renderSource(view);this.renderEvidenceEditor();event.preventDefault();
    }

    endEvidencePointGesture(view,event) {
      const gesture=this.evidencePointGesture;if(!gesture||gesture.view!==view)return;this.evidencePointGesture=null;
      try{event.currentTarget.releasePointerCapture(event.pointerId);}catch(_){}
      this.pushHistory();this.calibrateReferences(false);this.renderAll();
      const point=cleanManualEvidencePoints(this.sources[view]?.manualEvidencePoints,view).find(item=>item.id===gesture.id);
      this.notify(`${view.toUpperCase()} ${point?.label||"component"} · ${String(point?.role||"point").replace(/_/g," ")} saved as reversible owner-confirmed evidence. Add the remaining axis edges, then choose TEACH + REANALYZE.`);
    }

    updateSelectedEvidencePoint() {
      const source=this.sources[this.activeView],selection=this.evidenceSelectionFromUi();if(!source||!this.selectedEvidencePointId)return this.notify("Select an owner-labeled point first.",true);if(!selection)return this.notify("Enter a custom component label before updating the point.",true);
      let points=cleanManualEvidencePoints(source.manualEvidencePoints,this.activeView),point=points.find(item=>item.id===this.selectedEvidencePointId);if(!point)return;
      points=points.filter(item=>item.id===point.id||item.component_id!==selection.componentId||item.role!==selection.role);
      point.component_id=selection.componentId;point.label=selection.label;point.role=selection.role;source.manualEvidencePoints=points;this.markEvidenceChanged(source);this.pushHistory();this.renderAll();
      this.notify(`Selected point relabeled as ${selection.label} · ${selection.role.replace(/_/g," ")}.`);
    }

    deleteSelectedEvidencePoint() {
      const source=this.sources[this.activeView];if(!source||!this.selectedEvidencePointId)return this.notify("Select an owner-labeled point first.",true);
      const before=cleanManualEvidencePoints(source.manualEvidencePoints,this.activeView),removed=before.find(item=>item.id===this.selectedEvidencePointId);source.manualEvidencePoints=before.filter(item=>item.id!==this.selectedEvidencePointId);this.selectedEvidencePointId=null;this.markEvidenceChanged(source);this.pushHistory();this.calibrateReferences(false);this.renderAll();
      this.notify(`${removed?.label||"Owner-labeled point"} correction removed. Original reference pixels remain untouched.`);
    }

    renderEvidenceEditor() {
      const source=this.sources[this.activeView],axis=evidenceAxisLabels(this.activeView),points=cleanManualEvidencePoints(source?.manualEvidencePoints,this.activeView),axisEl=byId("imageForgeEvidenceAxis"),summary=byId("imageForgeEvidenceSummary"),list=byId("imageForgeEvidencePointList");
      if(this.selectedEvidencePointId&&!points.some(point=>point.id===this.selectedEvidencePointId))this.selectedEvidencePointId=null;
      if(axisEl)axisEl.textContent=`${this.activeView.toUpperCase()} · HORIZONTAL = ${axis.x} · VERTICAL = ${axis.y}`;
      const groups=ownerEvidenceGroups(source,this.activeView),complete=[];
      for(const [id,rows] of groups){const roles=new Set(rows.map(item=>item.role));const x=roles.has("x_min")&&roles.has("x_max"),y=roles.has("y_min")&&roles.has("y_max");complete.push(`${rows[0]?.label||id}: ${x?"H✓":"H—"} ${y?"V✓":"V—"}`);}
      if(summary)summary.textContent=points.length?`${points.length} user-confirmed point${points.length===1?"":"s"}. ${complete.join(" · ")} · Side H is depth; Top H/V are width/depth. TEACH + REANALYZE persists and applies them.`:"Choose a component and point role, then click its visible location. Four edge points define a complete box; Side and Top axis meanings are shown here.";
      if(list)list.innerHTML=points.length?points.map(point=>`<button type="button" data-evidence-point-id="${esc(point.id)}" class="${point.id===this.selectedEvidencePointId?"selected":""}">${esc(point.label)} · ${esc(point.role.replace(/_/g," "))}</button>`).join(""):'<span class="forgeEmptyList">No owner-labeled points in this active reference.</span>';
      if(byId("imageForgeEvidenceUpdate"))byId("imageForgeEvidenceUpdate").disabled=!this.selectedEvidencePointId;
      if(byId("imageForgeEvidenceDelete"))byId("imageForgeEvidenceDelete").disabled=!this.selectedEvidencePointId;
    }

    connectionRows() {
      return Array.isArray(this.structuralAudit?.connections)?this.structuralAudit.connections:[];
    }

    selectedConnection() {
      const engine=structuralEngine(),rows=this.connectionRows();
      return rows.find(row=>row.id===this.selectedConnectionId)||engine?.CONNECTION_GRAPH?.find(row=>row.id===this.selectedConnectionId)||null;
    }

    selectConnection(id) {
      const engine=structuralEngine(),row=this.connectionRows().find(item=>item.id===id)||engine?.CONNECTION_GRAPH?.find(item=>item.id===id);if(!row)return;
      this.selectedConnectionId=row.id;this.renderConnectionEditor();VIEW_KEYS.forEach(view=>this.renderSource(view));
    }

    activateConnectionView(view) {
      if(!["front","back"].includes(view))return;
      if(!this.selectedConnectionId){const first=this.connectionRows().find(row=>!row.passed);if(first)this.selectedConnectionId=first.id;}
      if(!this.selectedConnectionId)return this.notify("Run Analyze Structure, then select one failed connection before placing its Front/Back joint.",true);
      this.setActiveView(view);this.setInteractionMode("connections");
      this.notify(`${view.toUpperCase()} is active. Click the true ${String(this.selectedConnection()?.joint||"connection").replace(/-/g," ")} location; drag it to refine placement.`);
    }

    labelMissingConnectionPart() {
      const row=this.selectedConnection();if(!row)return this.notify("Select a failed connection first.",true);
      const missing=Object.entries(row.missing_semantic_components||{}).flatMap(([view,parts])=>(parts||[]).map(component=>({view,component})));
      if(!missing.length)return this.notify("Both component identities exist. Use PLACE / MOVE FRONT JOINT and PLACE / MOVE BACK JOINT to correct this connection.");
      const preferred=missing.find(item=>item.view===this.activeView)||missing[0],select=byId("imageForgeEvidenceComponent");
      this.setActiveView(preferred.view);if(select&&OWNER_EVIDENCE_COMPONENTS.some(option=>option[0]===preferred.component))select.value=preferred.component;
      if(byId("imageForgeEvidenceRole"))byId("imageForgeEvidenceRole").value="x_min";
      this.setInteractionMode("identify");
      this.notify(`${preferred.view.toUpperCase()} is missing ${preferred.component.replace(/-/g," ")}. Add all four edge roles for that exterior component, then return to CONFIRM CONNECTIONS.`);
    }

    connectionLandmarkKey(row=this.selectedConnection()) {
      return row&&structuralEngine()?.jointLandmarkKey?.(row)||"";
    }

    startConnectionPointGesture(view,event) {
      if(!["front","back"].includes(view))return this.notify("Connection proof is placed only in FRONT and BACK. Side/Top remain shape evidence.",true);
      const source=this.sources[view],row=this.selectedConnection();if(!source)return;if(!row)return this.notify("Select a failed connection before placing a joint.",true);
      this.setActiveView(view);const key=this.connectionLandmarkKey(row),point=this.canvasPoint(event,event.currentTarget);if(!key)return;
      source.manualLandmarks={...(source.manualLandmarks||{}),[key]:point};source.ownerConnectionKeys=[...new Set([...(source.ownerConnectionKeys||[]),key])];source.ownerConnectionTruthState="user-confirmed-connection-point";
      this.applyOwnerConnectionAnchor(view,row,point);this.connectionPointGesture={view,key,connectionId:row.id,target:event.currentTarget};this.markEvidenceChanged(source);
      try{event.currentTarget.setPointerCapture(event.pointerId);}catch(_){}this.refreshStructuralAudit();this.renderAll();event.preventDefault();
    }

    moveConnectionPointGesture(view,event) {
      const gesture=this.connectionPointGesture;if(!gesture||gesture.view!==view)return;const source=this.sources[view];if(!source)return;
      const point=this.canvasPoint(event,event.currentTarget),row=this.connectionRows().find(item=>item.id===gesture.connectionId)||this.selectedConnection();source.manualLandmarks={...(source.manualLandmarks||{}),[gesture.key]:point};this.applyOwnerConnectionAnchor(view,row,point);this.markEvidenceChanged(source);this.refreshStructuralAudit();this.renderSource(view);this.renderConnectionEditor();event.preventDefault();
    }

    endConnectionPointGesture(view,event) {
      const gesture=this.connectionPointGesture;if(!gesture||gesture.view!==view)return;this.connectionPointGesture=null;
      try{event.currentTarget.releasePointerCapture(event.pointerId);}catch(_){}
      const selectedRow=this.connectionRows().find(item=>item.id===gesture.connectionId)||this.selectedConnection();this.applyOwnerConnectionAnchor(view,selectedRow,this.sources[view]?.manualLandmarks?.[gesture.key]);this.refreshStructuralAudit();this.pushHistory();this.renderAll();
      const row=this.connectionRows().find(item=>item.id===gesture.connectionId),front=Boolean(this.sources.front?.manualLandmarks?.[gesture.key]),back=Boolean(this.sources.back?.manualLandmarks?.[gesture.key]);
      this.notify(`${view.toUpperCase()} owner connection point saved for ${row?.parent||"parent"} → ${row?.child||"child"}. ${front&&back?(row?.passed?"Front/Back proof now agrees; choose TEACH + REANALYZE to make it permanent.":"Both views are marked, but their joint positions still disagree or a component is missing. Review the exact reason shown in Confirm Connections."):"Place the same true joint in the other primary view."}`);
    }

    deleteActiveConnectionPoint() {
      const row=this.selectedConnection(),view=this.activeView;if(!row||!["front","back"].includes(view))return this.notify("Select a connection and make FRONT or BACK active first.",true);
      const source=this.sources[view],key=this.connectionLandmarkKey(row);if(!source||!Object.prototype.hasOwnProperty.call(source.manualLandmarks||{},key))return this.notify(`${view.toUpperCase()} has no owner connection point for this link.`,true);
      const manual={...(source.manualLandmarks||{})};delete manual[key];source.manualLandmarks=manual;source.ownerConnectionKeys=(source.ownerConnectionKeys||[]).filter(item=>item!==key);
      for(const collection of [this.intelligentAnalyses,this.rawIntelligentAnalyses]){const analysis=collection?.[view];if(!analysis)continue;analysis.manual_landmark_ids=(analysis.manual_landmark_ids||[]).filter(item=>item!==key);const fallback=source.autoLandmarks?.[key];if(Array.isArray(fallback)){analysis.image_landmarks={...(analysis.image_landmarks||{}),[key]:fallback};if(analysis.object_bounds)analysis.landmarks={...(analysis.landmarks||{}),[key]:mapPointToObject(fallback,analysis.object_bounds)};}else{if(analysis.image_landmarks)delete analysis.image_landmarks[key];if(analysis.landmarks)delete analysis.landmarks[key];}}
      this.markEvidenceChanged(source);this.refreshStructuralAudit();this.pushHistory();this.renderAll();this.notify(`${view.toUpperCase()} owner connection point removed. The AI result was not rewritten as user evidence.`);
    }

    renderConnectionEditor() {
      const list=byId("imageForgeConnectionList"),title=byId("imageForgeConnectionTitle"),detail=byId("imageForgeConnectionDetail"),rows=this.connectionRows(),failed=rows.filter(row=>!row.passed),engine=structuralEngine();
      if(!list||!title||!detail)return;
      if(!rows.length){list.innerHTML='<span class="forgeEmptyList">Run Analyze Structure to inspect all 21 parent/child links.</span>';title.textContent="NO CONNECTION AUDIT YET";detail.textContent="After analysis, every failed link and exact reason will appear here.";return;}
      if(!failed.length){this.selectedConnectionId=null;list.innerHTML='<span class="forgeEmptyList">21/21 CONNECTIONS PASS · no owner override is needed.</span>';title.textContent="CONNECTION GRAPH PASSED";detail.textContent="Every Front/Back exterior-shell connection agrees. Side/Top remain width/depth shape constraints.";return;}
      if(!failed.some(row=>row.id===this.selectedConnectionId))this.selectedConnectionId=failed[0].id;
      list.innerHTML=failed.map(row=>{const key=engine?.jointLandmarkKey?.(row)||"",front=Boolean(this.sources.front?.manualLandmarks?.[key]),back=Boolean(this.sources.back?.manualLandmarks?.[key]),reason=(row.failure_reasons||[]).join("; ")||"connection evidence incomplete";return `<button type="button" data-connection-id="${esc(row.id)}" class="${row.id===this.selectedConnectionId?"selected":""}"><span><strong>${esc(row.parent.replace(/-/g," "))} → ${esc(row.child.replace(/-/g," "))}</strong><small>${esc(reason)}</small></span><i>FRONT ${front?"✓":"—"} · BACK ${back?"✓":"—"}</i></button>`;}).join("");
      const row=failed.find(item=>item.id===this.selectedConnectionId),key=engine?.jointLandmarkKey?.(row)||"",front=Boolean(this.sources.front?.manualLandmarks?.[key]),back=Boolean(this.sources.back?.manualLandmarks?.[key]),missing=Object.entries(row?.missing_semantic_components||{}).filter(([,parts])=>parts?.length).map(([view,parts])=>`${view.toUpperCase()}: ${parts.join(" + ")}`).join(" · "),residual=Number.isFinite(Number(row?.cross_view_residual))?Number(row.cross_view_residual).toFixed(4):"not available";
      title.textContent=`${String(row.parent).replace(/-/g," ").toUpperCase()} → ${String(row.child).replace(/-/g," ").toUpperCase()} · ${String(row.joint).replace(/-/g," ").toUpperCase()}`;
      detail.textContent=`WHY BLOCKED: ${(row.failure_reasons||[]).join("; ")||"connection evidence incomplete"}. OWNER POINTS: Front ${front?"PLACED":"MISSING"}; Back ${back?"PLACED":"MISSING"}. Front/Back shared-axis residual: ${residual} (limit ${Number(row.residual_tolerance||0).toFixed(4)}).${missing?` Missing component identity: ${missing}.`:""} Place the visible exterior joint—not an imagined body joint—in both primary views.`;
      byId("imageForgeConnectionFront")&&(byId("imageForgeConnectionFront").disabled=!this.sources.front);byId("imageForgeConnectionBack")&&(byId("imageForgeConnectionBack").disabled=!this.sources.back);byId("imageForgeConnectionLabelMissing")&&(byId("imageForgeConnectionLabelMissing").disabled=!missing);byId("imageForgeConnectionDelete")&&(byId("imageForgeConnectionDelete").disabled=!["front","back"].includes(this.activeView)||!Boolean(this.sources[this.activeView]?.manualLandmarks?.[key]));
    }

    correctionCounts() {
      let transformed=0,anchors=0,evidencePoints=0,learned=0,pending=0;
      for(const view of VIEW_KEYS){const source=this.sources[view];if(!source)continue;const t=this.referenceTransform(view);if(Math.abs(t.translateX)>.0005||Math.abs(t.translateY)>.0005||Math.abs(t.scaleX-1)>.0005||Math.abs(t.scaleY-1)>.0005||Math.abs(t.rotateDeg)>.05||t.flipX)transformed+=1;anchors+=Object.keys(source.manualLandmarks||{}).length;evidencePoints+=cleanManualEvidencePoints(source.manualEvidencePoints,view).length;if(source.guidanceLearnedAt)learned+=1;if(source.guidanceDirty||source.evidencePending)pending+=1;}
      return{transformed,anchors,evidencePoints,learned,pending,total:transformed+anchors+evidencePoints};
    }

    renderGuidanceState() {
      const el=byId("imageForgeGuidanceState");if(!el)return;const counts=this.correctionCounts(),source=this.sources[this.activeView];
      const state=counts.total?`${counts.evidencePoints} LABELED POINTS · ${counts.anchors} MANUAL ANCHORS · ${counts.transformed} TRANSFORMED VIEWS`:"NO USER CORRECTIONS";
      const learned=counts.learned?` Saved correction evidence is active for ${counts.learned} matching reference${counts.learned===1?"":"s"}.`:"";
      el.innerHTML=`<strong>${esc(state)}</strong><span>${counts.total?"Corrections constrain deterministic registration and are included in the next Sentra analysis context.":"Move/resize a reference, drag named anchors, or add component-labeled extent points, then teach the active project."}${esc(learned)} User evidence is stored permanently in Continuum; it does not claim remote Sentra model-weight training.</span>`;
      byId("imageForgeResetGuidance")&&(byId("imageForgeResetGuidance").disabled=!source||(!Object.keys(source.manualLandmarks||{}).length&&!cleanManualEvidencePoints(source.manualEvidencePoints,this.activeView).length&&this.referenceTransform(this.activeView).translateX===0&&this.referenceTransform(this.activeView).translateY===0&&this.referenceTransform(this.activeView).scaleX===1&&this.referenceTransform(this.activeView).scaleY===1&&this.referenceTransform(this.activeView).rotateDeg===0&&!this.referenceTransform(this.activeView).flipX));
      byId("imageForgeTeach")&&(byId("imageForgeTeach").disabled=!counts.total||this.intelligentBusy);
      byId("imageForgeRollbackLearning")&&(byId("imageForgeRollbackLearning").disabled=Number(this.permanentLearning?.model_version||0)<=0||this.intelligentBusy);
      for(const id of ["imageForgeLearningGood","imageForgeLearningNeedsWork"]){const button=byId(id);if(button)button.disabled=!this.lastLearningRecordId||this.intelligentBusy;}
    }

    restoreGuidanceForSource(source) {
      const signature=sourceCorrectionSignature(source),permanent=this.permanentLearning?.exact?.[signature],saved=permanent?{referenceTransform:permanent.reference_transform,manualLandmarks:permanent.manual_landmarks,manualEvidencePoints:permanent.manual_evidence_points,learned_at:permanent.learned_at}:this.guidedCorrections?.[signature];if(!saved)return false;const engine=structuralEngine();
      if(saved.referenceTransform&&engine){source.referenceTransform=engine.sanitizeTransform(saved.referenceTransform);source.referenceHistory=engine.createEditorHistory(source.referenceTransform);}
      source.manualLandmarks=JSON.parse(JSON.stringify(saved.manualLandmarks||{}));source.manualEvidencePoints=cleanManualEvidencePoints(saved.manualEvidencePoints||[],source.view);source.guidanceLearnedAt=saved.learned_at||null;source.guidanceDirty=false;source.evidencePending=false;source.guidancePermanent=Boolean(permanent);return true;
    }

    resetActiveGuidance() {
      const source=this.sources[this.activeView],engine=structuralEngine();if(!source||!engine)return;
      source.referenceTransform=engine.sanitizeTransform({});source.referenceHistory=engine.createEditorHistory(source.referenceTransform);source.manualLandmarks={};source.manualEvidencePoints=[];source.guidanceLearnedAt=null;source.guidanceDirty=false;source.evidencePending=false;this.selectedEvidencePointId=null;
      delete this.guidedCorrections[sourceCorrectionSignature(source)];this.saveGuidedCorrections();
      this.clearIntelligentAnalysis();this.calibrateReferences(false);this.pushHistory();this.renderAll();
      this.notify(`${this.activeView.toUpperCase()} transform, manual anchors, and owner-labeled evidence points were reset for this active session. The original reference pixels remain untouched; use ROLLBACK LAST LEARN if you also need to remove the latest permanent learning version.`);
    }

    async teachCorrections() {
      const counts=this.correctionCounts();if(!counts.total)return this.notify("Make at least one reference transform, manual anchor, or owner-labeled point correction before teaching the project.",true);
      const learnedAt=new Date().toISOString();
      for(const view of VIEW_KEYS){const source=this.sources[view];if(!source)continue;const hasAnchors=Object.keys(source.manualLandmarks||{}).length,manualEvidencePoints=cleanManualEvidencePoints(source.manualEvidencePoints,view),t=this.referenceTransform(view),hasTransform=Math.abs(t.translateX)>.0005||Math.abs(t.translateY)>.0005||Math.abs(t.scaleX-1)>.0005||Math.abs(t.scaleY-1)>.0005||Math.abs(t.rotateDeg)>.05||t.flipX;if(!hasAnchors&&!manualEvidencePoints.length&&!hasTransform)continue;
        source.guidanceLearnedAt=learnedAt;source.guidanceDirty=false;source.evidencePending=false;this.guidedCorrections[sourceCorrectionSignature(source)]={view,referenceTransform:t,manualLandmarks:JSON.parse(JSON.stringify(source.manualLandmarks||{})),manualEvidencePoints:JSON.parse(JSON.stringify(manualEvidencePoints)),learned_at:learnedAt,truth_state:"user-confirmed-correction-evidence",model_weight_training:false};
      }
      this.saveGuidedCorrections();this.renderGuidanceState();
      try {
        const persisted=await this.persistPermanentLearning(counts);
        this.notify(`Permanent Continuum learning model v${Number(persisted?.learning?.model_version||this.permanentLearning?.model_version||0)} saved ${counts.evidencePoints} component-labeled points, ${counts.anchors} manual anchors, and ${counts.transformed} reference transforms on disk. Matching references will reuse them, and the next bounded Sentra analysis receives them as owner-confirmed context.`);
        if(VIEW_KEYS.every(view=>this.sources[view])&&!this.intelligentBusy){this.clearIntelligentAnalysis();await this.analyzeIntelligent();await this.recordPermanentLearningOutcome();}
      } catch(error) {
        this.notify(`Permanent learning did not save: ${error?.message||error}. The correction remains reversible in this browser session, but it was not promoted to the on-disk learning model.`,true);
      }
    }

    bind() {
      this.bindWindowFrame();
      this.bindGuidanceTools();
      byId("imageForgeClose")?.addEventListener("click", () => this.returnToDesign());
      byId("imageForgeReturn")?.addEventListener("click", () => this.returnToDesign());
      byId("imageForgeGenerate")?.addEventListener("click", () => this.generate());
      byId("imageForgeIntelligent")?.addEventListener("click", () => this.analyzeIntelligent());
      byId("imageForgeExportStl")?.addEventListener("click", () => this.exportStl());
      byId("imageForgeExportProject")?.addEventListener("click", () => this.exportInterpretation());
      byId("imageForgeCommit")?.addEventListener("click", () => this.commitToProject());
      byId("imageForgeUndo")?.addEventListener("click", () => this.undo());
      byId("imageForgeRedo")?.addEventListener("click", () => this.redo());
      byId("imageForgeResetMask")?.addEventListener("click", () => this.resetActiveMask());
      byId("imageForgeAlignViews")?.addEventListener("click", () => this.calibrateReferences(true));
      byId("imageForgeBuild3D")?.addEventListener("click", () => this.buildIntelligent());
      byId("imageForgeEditActive")?.addEventListener("click", () => {
        byId("imageForgeReferenceEditor")?.scrollIntoView({behavior:"smooth",block:"nearest"});
        this.syncReferenceEditor();
      });
      byId("imageForgeReferenceReset")?.addEventListener("click", () => this.resetReferenceEdit());
      byId("imageForgeReferenceUndo")?.addEventListener("click", () => this.undoReferenceEdit());
      byId("imageForgeReferenceRedo")?.addEventListener("click", () => this.redoReferenceEdit());
      byId("imageForgeReferenceFlip")?.addEventListener("click", () => {
        const current=this.referenceTransform(); this.applyReferenceEdit({flipX:!current.flipX},true);
      });
      byId("imageForgeReferenceLockAspect")?.addEventListener("change", event => this.applyReferenceEdit({lockAspect:Boolean(event.target.checked)},true));
      const editFields={imageForgeReferenceScaleX:"scaleX",imageForgeReferenceScaleY:"scaleY",imageForgeReferenceTranslateX:"translateX",imageForgeReferenceTranslateY:"translateY",imageForgeReferenceRotate:"rotateDeg"};
      for(const [id,key] of Object.entries(editFields)){
        const field=byId(id); if(!field)continue;
        field.addEventListener("input",()=>this.applyReferenceEdit({[key]:Number(field.value)},false));
        field.addEventListener("change",()=>this.commitReferenceEdit());
      }
      document.querySelectorAll("[data-forge-display]").forEach(button => button.addEventListener("click", () => {
        const key=button.dataset.forgeDisplay; if(!(key in this.display)) return; this.display[key]=!this.display[key];
        button.classList.toggle("active",this.display[key]); this.renderAll();
      }));
      document.querySelectorAll("[data-image-zoom]").forEach(button => button.addEventListener("click", () => {
        const view=button.dataset.imageView; const source=this.sources[view]; if(!source) return;
        const op=button.dataset.imageZoom; source.viewState=source.viewState||{zoom:1};
        source.viewState.zoom = op === "fit" ? 1 : Math.max(.01,source.viewState.zoom * (op === "in" ? 1.25 : .8));
        this.renderSource(view);
      }));
      document.querySelectorAll("[data-image-focus]").forEach(button => button.addEventListener("click", () => {
        const view=button.dataset.imageFocus;
        this.focusedView = this.focusedView === view ? null : view;
        const grid=document.querySelector(".imageViewGrid.forgeFourView");
        grid?.classList.toggle("focus-view",Boolean(this.focusedView));
        document.querySelectorAll("[data-image-view-card]").forEach(card=>card.classList.toggle("focused",card.dataset.imageViewCard===this.focusedView));
        document.querySelectorAll("[data-image-focus]").forEach(item=>{const active=item.dataset.imageFocus===this.focusedView;item.classList.toggle("active",active);item.textContent=active?"ALL VIEWS":"FOCUS";});
        if(this.focusedView)this.setActiveView(this.focusedView);
        requestAnimationFrame(()=>this.renderAll());
      }));
      byId("imageForgeScaleKnown")?.addEventListener("change", event => {
        this.settings.scaleKnown = Boolean(event.target.checked);
        if (!this.settings.scaleKnown) this.settings.scaleValueMm = 0;
        this.calibrateReferences(false); this.syncFields(); this.renderAll();
      });
      byId("imageForgeScaleAxis")?.addEventListener("change", event => { this.settings.scaleAxis=String(event.target.value||"height"); this.calibrateReferences(false); this.renderAll(); });
      byId("imageForgeScaleValue")?.addEventListener("input", event => { this.settings.scaleValueMm=Math.max(0,Number(event.target.value)||0); this.calibrateReferences(false); this.renderAll(); });
      document.querySelectorAll("[data-image-scope],[data-image-region],[data-image-projection]").forEach(control => control.addEventListener("change", () => {
        const view=control.dataset.imageScope||control.dataset.imageRegion||control.dataset.imageProjection; const source=this.sources[view]; if(!source)return;
        if(control.dataset.imageScope)source.scope=control.value; if(control.dataset.imageRegion)source.region=control.value; if(control.dataset.imageProjection)source.projection=control.value;
        this.calibrateReferences(false); this.renderAll();
      }));
      for (const view of VIEW_KEYS) {
        const input = byId(`image${view[0].toUpperCase()}${view.slice(1)}Input`);
        const choose = byId(`image${view[0].toUpperCase()}${view.slice(1)}Choose`);
        const chooseInner = byId(`image${view[0].toUpperCase()}${view.slice(1)}ChooseInner`);
        choose?.addEventListener("click", () => input?.click());
        chooseInner?.addEventListener("click", () => input?.click());
        input?.addEventListener("change", event => {
          const file = event.target.files?.[0];
          if (file) this.loadSource(view, file);
          event.target.value = "";
        });
        const canvas = byId(`image${view[0].toUpperCase()}${view.slice(1)}Canvas`);
        canvas?.addEventListener("pointerdown", event => this.handleCanvasPointerDown(view, event));
        canvas?.addEventListener("pointermove", event => this.handleCanvasPointerMove(view, event));
        canvas?.addEventListener("pointerup", event => this.handleCanvasPointerUp(view, event));
        canvas?.addEventListener("pointercancel", event => this.handleCanvasPointerUp(view, event));
        canvas?.addEventListener("click", () => this.setActiveView(view));
      }
      document.querySelectorAll("[data-image-brush]").forEach(button => button.addEventListener("click", () => {
        this.brushMode = button.dataset.imageBrush;
        document.querySelectorAll("[data-image-brush]").forEach(item => item.classList.toggle("active", item === button));
        this.renderStatus();
      }));
      const fields = {
        imageForgeSubjectInterpretation: ["subjectInterpretation", String], imageForgeMode: ["mode", String], imageForgeAssumption: ["assumption", String], imageForgeName: ["name", String], imageForgeWidth: ["widthMm", Number],
        imageForgeHeight: ["heightMm", Number], imageForgeDepth: ["depthMm", Number], imageForgeBase: ["baseMm", Number],
        imageForgeResolution: ["resolution", Number], imageForgeThreshold: ["threshold", Number], imageForgeSmoothing: ["smoothing", Number],
        imageForgeRoundness: ["roundness", Number], imageForgeBrushSize: ["brushSize", Number]
      };
      for (const [id, [key, transform]] of Object.entries(fields)) {
        const element = byId(id);
        element?.addEventListener("input", () => {
          const value = transform(element.value);
          if (key === "brushSize") this.brushSize = Number(value);
          else if (["threshold","smoothing"].includes(key) && this.sources[this.activeView]) this.sources[this.activeView].maskSettings[key] = value;
          else this.settings[key] = value;
          this.updateReadouts();
          if (["threshold", "smoothing"].includes(key)) { this.recomputeMask(this.activeView); this.clearIntelligentAnalysis(); this.calibrateReferences(false); }
          else if (key === "mode") { this.recomputeMasks(); this.clearIntelligentAnalysis(); }
          else if (key === "subjectInterpretation") { this.clearIntelligentAnalysis(); this.notify(value==="exterior_assembly"?"Wearable Armor · Human-Fit Aware is active. Continuum will reason about occupant fit, joint clearance, and articulation, while visible armor pixels and owner corrections remain the only exterior-geometry authority. No occupant mesh is created.":`Subject interpretation changed to ${String(value).replace(/_/g," ")}. Re-analyze the references before Build 3D.`); }
        });
        element?.addEventListener("change", () => {
          this.pushHistory();
          if (this.sources.front && !this.analysisReady && !["threshold","smoothing","brushSize","name"].includes(key)) this.scheduleGenerate();
          if (["widthMm","heightMm","depthMm"].includes(key)) this.calibrateReferences(false);
        });
      }
      const checks = {
        imageForgeInvertMask: "invertMask", imageForgeInvertDepth: "invertDepth", imageForgeCrop: "cropBackground",
        imageForgeLargest: "keepLargest", imageForgePlate: "keepPlate"
      };
      for (const [id, key] of Object.entries(checks)) {
        byId(id)?.addEventListener("change", event => {
          const value=Boolean(event.target.checked);
          if (["invertMask","keepLargest"].includes(key) && this.sources[this.activeView]) this.sources[this.activeView].maskSettings[key]=value;
          else this.settings[key] = value;
          if (["invertMask","keepLargest"].includes(key)) { this.recomputeMask(this.activeView); this.clearIntelligentAnalysis(); } else this.recomputeMasks();
          this.pushHistory();
          this.calibrateReferences(false);
        });
      }
      this.syncFields();
    }

    open() {
      this.active = true;
      const panel = byId("imageForgePanel");
      panel?.classList.remove("forgeWindowMinimized");
      panel?.classList.add("open");
      panel?.setAttribute("aria-hidden", "false");
      this.applyWindowLayout();this.updateWindowButtons();
      if(!this.sourceRestorePromise){
        this.sourceRestorePromise=this.restoreProjectSources().catch(error=>this.notify(error.message||String(error),true)).finally(()=>{this.sourceRestorePromise=null;});
      }
      this.onModeChange({ active: true, generated: this.generated, forge: this });
      this.renderAll();
      this.notify("Image Forge Structural Reconstruction is open. Load Front, Back, Side, and Top; BUILD 3D stays blocked until placement and connection registration reaches 100%.");
    }

    reviewComponent(componentId) {
      const id=String(componentId||"");if(!id)return this.open();const component=this.intelligentAssembly?.components?.find(item=>String(item.id)===id);this.reviewComponentId=id;this.display.segments=true;this.display.labels=true;this.display.guides=true;this.focusedView=null;const panel=byId("imageForgePanel"),grid=panel?.querySelector(".imageViewGrid");grid?.classList.remove("focus-view");document.querySelectorAll("[data-image-view-card]").forEach(card=>card.classList.remove("focused"));document.querySelectorAll("[data-image-focus]").forEach(button=>{button.classList.remove("active");button.textContent="FOCUS";});const views=component?.reprojection_validation?.views||{},preferred=Object.values(views).filter(view=>view?.observed).sort((a,b)=>Number(b.mean_relative_error||0)-Number(a.mean_relative_error||0))[0]?.view||"front";this.setActiveView(VIEW_KEYS.includes(preferred)?preferred:"front");this.setInteractionMode("identify");this.open();if(panel&&!panel.classList.contains("forgeWindowMaximized"))this.setWindowMaximized(true);this.renderAll();const status=String(component?.reprojection_validation?.status||"not yet available").replace(/-/g," ");this.notify(`${component?.label||id} is highlighted across every view where that component was independently identified. Reprojection status: ${status}. The owner-label tool is active so you can add or move component evidence, then TEACH + REANALYZE and rebuild.`);
    }

    returnToDesign() {
      this.active = false;
      const panel = byId("imageForgePanel");
      this.captureWindowLayout();
      panel?.classList.remove("forgeWindowMinimized");
      panel?.classList.remove("open");
      panel?.setAttribute("aria-hidden", "true");
      this.onReturn();
      this.onModeChange({ active: false, generated: false, forge: this });
      this.notify("Returned to the parametric mechanical design. The image-derived draft remains only in this local session.");
    }

    guidancePrompt(view,source) {
      const manual=source?.manualLandmarks||{},ownerPoints=cleanManualEvidencePoints(source?.manualEvidencePoints,view),transform=this.referenceTransform(view),priorIds=source?.learnedPriorIds||[];
      const hasTransform=Math.abs(transform.translateX)>.0005||Math.abs(transform.translateY)>.0005||Math.abs(transform.scaleX-1)>.0005||Math.abs(transform.scaleY-1)>.0005||Math.abs(transform.rotateDeg)>.05||transform.flipX;
      if(!Object.keys(manual).length&&!ownerPoints.length&&!hasTransform&&!priorIds.length)return"";
      const compactManual=Object.fromEntries(Object.entries(manual).map(([key,point])=>[key,[Number(point[0].toFixed(5)),Number(point[1].toFixed(5))]]));
      const compactPoints=ownerPoints.map(item=>({component_id:item.component_id,label:item.label,role:item.role,point:item.point.map(value=>Number(value.toFixed(5))),authority:"owner-confirmed"}));
      return `OWNER CORRECTION EVIDENCE: normalized manual anchors=${JSON.stringify(compactManual)}; owner-labeled component extent points=${JSON.stringify(compactPoints)}; accepted reference transform=${JSON.stringify(transform)}; applied permanent Continuum priors=${JSON.stringify(priorIds)}. Treat owner-placed anchors and labeled extents as fixed registration constraints, including the design-specific human-fit and articulation locations they establish, but preserve their authority label as owner-confirmed rather than claiming they were independently detected. This feedback is from Continuum's permanent local learning model v${Number(this.permanentLearning?.model_version||0)}; it is not a claim that Sentra model weights changed.`;
    }

    reconstructionPrompt(view, source, region = "full", retry = false, confirmation = false) {
      const title = String(this.settings.name || "Continuum reconstruction");
      const role = String(view || "reference").toLowerCase();
      const wearableAssembly=this.settings.subjectInterpretation==="exterior_assembly";
      const interpretationRule=wearableAssembly
        ? "SUBJECT INTERPRETATION IS WEARABLE ARMOR, HUMAN-FIT AWARE. Recognize that a human occupant must fit and articulate inside the armor. Use anatomy only to reason about component names, connection order, expected joint clearance, symmetry, range-of-motion plausibility, and fit. Detect only visible exterior shells, plates, covers, gauntlets, boots, gaps, and connection locations. Never create skin, muscle, bone, a mannequin, an inner torso, inner limbs, or human mesh; never move, stretch, or inflate exterior armor toward an imagined body. Visible pixels and owner-confirmed evidence are the only exterior-geometry authority."
        : this.settings.subjectInterpretation==="product_machine"
          ? "SUBJECT INTERPRETATION IS PRODUCT / MACHINE ASSEMBLY. Detect visible exterior parts and mechanical connections only. Do not assume a human occupant."
          : "SUBJECT INTERPRETATION IS VISIBLE ANATOMICAL FIGURE. Report only anatomy actually visible in the selected reference; hidden internal anatomy remains unknown.";
      const viewerRight=role==="back"?"viewer-right":"viewer-left",viewerLeft=role==="back"?"viewer-left":"viewer-right";
      const regionInstructions = {
        "front-core": "Return ONLY helmet/head shell, neck armor if visible, chest/torso armor, distinct abdomen plates when separable, pelvis armor, and left/right shoulder armor. Do not return hands, forearms, thighs, knees, shins, boots, or feet. Prefer 6 to 10 components; do not collapse the whole torso into one box.",
        "front-right-arm": `This crop is ONLY the labeled RIGHT exterior arm assembly (${viewerRight} in this ${role} view). Return visible right upper-arm armor, right elbow/joint cover, right forearm/gauntlet, right wrist cover if distinct, and exterior right hand shell. Do not infer an arm inside it and do not return torso, left-arm, pelvis, or leg components.`,
        "front-left-arm": `This crop is ONLY the labeled LEFT exterior arm assembly (${viewerLeft} in this ${role} view). Return visible left upper-arm armor, left elbow/joint cover, left forearm/gauntlet, left wrist cover if distinct, and exterior left hand shell. Do not infer an arm inside it and do not return torso, right-arm, pelvis, or leg components.`,
        "front-right-leg": `This crop is ONLY the labeled RIGHT exterior leg assembly (${viewerRight} in this ${role} view). Return separate visible right thigh armor, right knee cover, right shin/lower shell, ankle cover if distinct, and right boot shell. Never create a leg inside it or return a generic 'right leg' component.`,
        "front-left-leg": `This crop is ONLY the labeled LEFT exterior leg assembly (${viewerLeft} in this ${role} view). Return separate visible left thigh armor, left knee cover, left shin/lower shell, ankle cover if distinct, and left boot shell. Right/left labels follow the assembly. Never create a leg inside it or return a generic 'left leg' component.`,
        "front-arms": "Return separate left/right upper-arm armor, elbow covers, forearms/gauntlets, wrists, and hands. This legacy pass is not used by the high-integrity pipeline.",
        "front-legs": "Return separate left/right thighs, knees, shins, ankles, and boots. This legacy pass is not used by the high-integrity pipeline.",
        "depth-map": "Return every visible matching part for depth guidance; do not truncate the component list. Prefer the same stable IDs used in a front view. bbox and depth_ratio are enough; outline may be omitted.",
        full: "Return the major separately visible designed components. Maximum 10 components."
      };
      const schema = region === "depth-map"
        ? '{"view":"side|top","parts":[{"id":"stable-id","label":"name","bbox":[x,y,w,h],"confidence":0.0,"depth_ratio":0.1}]}'
        : '{"view":"front","parts":[{"id":"stable-id","label":"descriptive part name","category":"armor_shell|joint_cover|limb_shell|other","bbox":[x,y,w,h],"confidence":0.0,"depth_ratio":0.1,"layer_index":0}]}' ;
      return [
        "Continuum reconstruction request. The owner explicitly selected this reference image for one-time visual analysis.",
        `Project/object label: ${title}. Reference role: ${role.toUpperCase()}. Analysis pass: ${String(region).toUpperCase()}. Reference scope: ${String(source?.scope||"unknown").toUpperCase()}. Covered region: ${String(source?.region||"whole").toUpperCase()}. Projection: ${String(source?.projection||"unknown").toUpperCase()}.`,
        "Treat the subject as a designed physical object. Do not identify unknown real people or infer personal attributes.",
        interpretationRule,
        "Return ONE COMPACT JSON OBJECT ONLY. No markdown, explanation, code fences, comments, or trailing commas.",
        retry ? "IMPORTANT: the previous response for this region was unusable. Return ONLY the parts array in the required schema, with fewer parts if necessary, and close the JSON object." : "Keep the response short enough to finish the closing braces.",
        confirmation ? "INDEPENDENT CONFIRMATION PASS: inspect the pixels again from scratch. Do not copy an expected part list. Omit every component that is hidden, occluded, cropped out, or not visually separable in this exact view." : "INITIAL VISIBILITY PASS: report only components whose identity and placement are actually visible in this exact image.",
        "Coordinates are normalized 0.0 to 1.0 with origin at top-left.",
        this.guidancePrompt(role,source),
        region === "depth-map" ? "Match existing exterior part IDs only where they are actually visible in this reference. Do not invent hidden body parts or missing shells merely because the front view contains them." : "Keep subject-relative left/right explicit in every bilateral exterior component ID and label. In wearable-armor mode, anatomy may supply non-geometric fit and articulation expectations, but this pass is only semantic detection and tight image bounding boxes; it does not authorize an internal body model or exterior contour changes.",
        region === "depth-map" && role === "top" ? "TOP has width and depth axes but no body-height axis. Never assign leg, knee, shin, boot, helmet, or other anatomical identity from an expected front-view height. Return an exact part ID only when distinct visible boundaries or surface appearance identify that same part from above; otherwise omit it." : "",
        region === "depth-map" && role === "side" ? "SIDE may overlap left and right limbs. Do not duplicate one silhouette into two bilateral identities. Return left/right identity only when the two visible shapes are actually separable in this image." : "",
        regionInstructions[region] || regionInstructions.full,
        region === "depth-map" ? "Do not spend tokens on prose or outlines." : "Do NOT describe polygons, hidden anatomy, or internal forms in this pass. Continuum will trace the selected exterior pixels and use connection anchors only for registration. Spend the response budget only on stable exterior part IDs and tight bounding boxes.",
        "Use canonical stable IDs when applicable: helmet, chest, abdomen, pelvis, left-shoulder, right-shoulder, left-upper-arm, right-upper-arm, left-elbow, right-elbow, left-forearm, right-forearm, left-hand, right-hand, left-thigh, right-thigh, left-knee, right-knee, left-shin, right-shin, left-boot, right-boot.",
        "Do not invent hidden internal mechanisms.",
        `Required compact schema: ${schema}`,
        `Image file: ${String(source?.name || "reference")}.`
      ].join("\n");
    }

    posePrompt(source, retry = false, view = "front") {
      const title = String(this.settings.name || "Continuum reconstruction");
      const fullSchema = '{"landmarks":{"head_center":[x,y],"neck":[x,y],"sternum":[x,y],"pelvis_center":[x,y],"left_shoulder":[x,y],"right_shoulder":[x,y],"left_elbow":[x,y],"right_elbow":[x,y],"left_wrist":[x,y],"right_wrist":[x,y],"left_hip":[x,y],"right_hip":[x,y],"left_knee":[x,y],"right_knee":[x,y],"left_ankle":[x,y],"right_ankle":[x,y],"left_foot":[x,y],"right_foot":[x,y]}}';
      const retrySchema = '{"landmarks":{"head_center":[x,y],"sternum":[x,y],"pelvis_center":[x,y],"left_shoulder":[x,y],"right_shoulder":[x,y],"left_elbow":[x,y],"right_elbow":[x,y],"left_wrist":[x,y],"right_wrist":[x,y],"left_hip":[x,y],"right_hip":[x,y],"left_knee":[x,y],"right_knee":[x,y],"left_ankle":[x,y],"right_ankle":[x,y]}}';
      return [
        "Continuum exterior-assembly connection-anchor request. The owner explicitly selected this image for one-time visual analysis.",
        `Project/object label: ${title}. Reference role: ${String(view).toUpperCase()}. Scope: ${String(source?.scope||"unknown").toUpperCase()}. Region: ${String(source?.region||"whole").toUpperCase()}. Projection: ${String(source?.projection||"unknown").toUpperCase()}.`,
        "Return ONE SMALL JSON OBJECT ONLY. No markdown, explanation, prose, parts, armor descriptions, code fences, or trailing commas.",
        "Coordinates are normalized 0.0 to 1.0 with origin at top-left.",
        this.guidancePrompt(view,source),
        this.settings.subjectInterpretation==="exterior_assembly"?"These landmark names are intended human-fit and articulation centers expressed through visible armor connections. Use human anatomy to test whether an occupant could fit and move, but do not generate a skeleton, mannequin, skin, muscle, or internal body, and do not reshape armor from anatomy alone.":this.settings.subjectInterpretation==="product_machine"?"These landmark names identify visible mechanical connection locations only; do not assume a human occupant.":"Estimate only landmarks actually visible in this reference. Hidden anatomy remains unknown.",
        "Estimate only connection locations actually visible in this reference. Omit uncertain or cropped-out points. Preserve subject-relative left and right.",
        retry ? "The previous connection-anchor response was unusable. Return the reduced landmark set only." : "This is a connection-anchor-only pass. Do not return component geometry or an internal figure.",
        `Required schema: ${retry ? retrySchema : fullSchema}`,
        `Image file: ${String(source?.name || "reference")}.`
      ].join("\n");
    }

    analysisImageForRegion(source, region, landmarks = null) {
      const crop=String(region).startsWith("front-") ? anatomicalRegionCrop(region, source, landmarks || landmarkAuthorityForView("front", source)) : regionCrop(region);
      const sx=Math.max(0,Math.floor(crop.x*source.width)), sy=Math.max(0,Math.floor(crop.y*source.height));
      const sw=Math.max(2,Math.min(source.width-sx,Math.ceil(crop.w*source.width))), sh=Math.max(2,Math.min(source.height-sy,Math.ceil(crop.h*source.height)));
      const scale=Math.min(1,1024/Math.max(sw,sh)); const width=Math.max(2,Math.round(sw*scale)), height=Math.max(2,Math.round(sh*scale));
      const canvas=document.createElement("canvas"); canvas.width=width; canvas.height=height; const ctx=canvas.getContext("2d");
      const sourceCanvas=document.createElement("canvas"); sourceCanvas.width=source.width; sourceCanvas.height=source.height;
      const sourceCtx=sourceCanvas.getContext("2d"); const imageData=sourceCtx.createImageData(source.width,source.height); imageData.data.set(source.pixels); sourceCtx.putImageData(imageData,0,0);
      ctx.drawImage(sourceCanvas,sx,sy,sw,sh,0,0,width,height);
      return { dataUrl:canvas.toDataURL("image/webp",.94), crop };
    }

    async analyzeReconstructionPass(engine, view, source, region, landmarks = null, options = {}) {
      let lastError = null;
      const maxAttempts=options.maxAttempts===1?1:2;
      for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
        try {
          const evidence=this.analysisImageForRegion(source,region,landmarks);
          const response = await this.analyzeReference({
            consent: true,
            view_role: view,
            filename: source.name,
            image_data_url: evidence.dataUrl,
            prompt: this.reconstructionPrompt(view, source, region, attempt > 0, options.confirmation === true)
          });
          return tagAnalysisPass(remapAnalysisFromCrop(engine.normalizeAnalysis(response.answer, view), evidence.crop), region);
        } catch (error) {
          lastError = error;
          if (attempt === 0&&maxAttempts>1&&options.quietFailure!==true) this.notify(`Sentra returned an incomplete ${region.replace(/-/g," ")} component pass. Retrying with a component-only schema.`);
        }
      }
      if (options.allowFallback !== false && String(region).startsWith("front-") && typeof engine.canonicalRegionAnalysis === "function") {
        this.notify(`Sentra did not return usable ${region.replace(/-/g," ")} component JSON after two attempts. Continuum is using selected-mask exterior regions plus non-geometric human-fit connection order. No occupant mesh will be generated and anatomy cannot reshape the visible armor.`, true);
        return tagAnalysisPass(engine.canonicalRegionAnalysis(region, source), region);
      }
      throw lastError || new Error(`Sentra could not analyze ${region}.`);
    }

    async analyzePosePass(engine, source, view = "front") {
      let lastError = null;
      for (let attempt = 0; attempt < 2; attempt += 1) {
        try {
          const response = await this.analyzeReference({
            consent: true,
            view_role: view,
            filename: source.name,
            image_data_url: source.thumbnail,
            prompt: this.posePrompt(source, attempt > 0, view)
          });
          const normalized=engine.normalizeLandmarks(response.answer);source.lastSentraLandmarks=JSON.parse(JSON.stringify(normalized||{}));
          return this.applyLearnedPriorsToLandmarks(view,normalized,source);
        } catch (error) {
          lastError = error;
          if (attempt === 0) this.notify(`Sentra's first ${view} landmark pass was incomplete. Retrying with a reduced landmark-only schema.`);
        }
      }
      throw lastError || new Error(`Sentra could not return usable ${view} landmarks.`);
    }

    referenceTransform(view = this.activeView) {
      const source=this.sources[view], engine=structuralEngine();
      return engine?.sanitizeTransform(source?.referenceTransform)||{translateX:0,translateY:0,scaleX:1,scaleY:1,rotateDeg:0,flipX:false,lockAspect:true};
    }

    applyReferenceEdit(patch, push = false) {
      const source=this.sources[this.activeView], engine=structuralEngine();
      if(!source||!engine)return;
      if(push){
        source.referenceHistory=engine.editReference(source.referenceHistory||engine.createEditorHistory(source.referenceTransform),patch);
        source.referenceTransform=engine.editorValue(source.referenceHistory);
      }else{
        const current=engine.sanitizeTransform({...source.referenceTransform,...patch});
        if(current.lockAspect&&Object.prototype.hasOwnProperty.call(patch,"scaleX"))current.scaleY=current.scaleX;
        if(current.lockAspect&&Object.prototype.hasOwnProperty.call(patch,"scaleY"))current.scaleX=current.scaleY;
        source.referenceTransform=engine.sanitizeTransform(current);
      }
      this.refreshStructuralAudit();
      this.calibrateReferences(false);
      this.renderAll();
    }

    commitReferenceEdit() {
      const source=this.sources[this.activeView],engine=structuralEngine();if(!source||!engine)return;
      const current=engine.sanitizeTransform(source.referenceTransform);
      const history=source.referenceHistory||engine.createEditorHistory();
      const previous=engine.editorValue(history);
      if(JSON.stringify(previous)!==JSON.stringify(current))source.referenceHistory=engine.editReference(history,current);
      source.referenceTransform=engine.editorValue(source.referenceHistory);
      this.refreshStructuralAudit();this.calibrateReferences(false);this.renderAll();
      this.notify(`${this.activeView.toUpperCase()} reference alignment saved as a reversible edit. Original pixels remain untouched.`);
    }

    resetReferenceEdit() {
      const source=this.sources[this.activeView],engine=structuralEngine();if(!source||!engine)return;
      source.referenceHistory=engine.editReference(source.referenceHistory||engine.createEditorHistory(),engine.DEFAULT_TRANSFORM);
      source.referenceTransform=engine.editorValue(source.referenceHistory);
      this.refreshStructuralAudit();this.calibrateReferences(false);this.renderAll();
      this.notify(`${this.activeView.toUpperCase()} reference transform reset. The original full-resolution image was never resampled.`);
    }

    undoReferenceEdit() {
      const source=this.sources[this.activeView],engine=structuralEngine();if(!source||!engine)return;
      source.referenceHistory=engine.undoReference(source.referenceHistory);source.referenceTransform=engine.editorValue(source.referenceHistory);
      this.refreshStructuralAudit();this.calibrateReferences(false);this.renderAll();
    }

    redoReferenceEdit() {
      const source=this.sources[this.activeView],engine=structuralEngine();if(!source||!engine)return;
      source.referenceHistory=engine.redoReference(source.referenceHistory);source.referenceTransform=engine.editorValue(source.referenceHistory);
      this.refreshStructuralAudit();this.calibrateReferences(false);this.renderAll();
    }

    syncReferenceEditor() {
      const source=this.sources[this.activeView],engine=structuralEngine();
      const values=engine?.sanitizeTransform(source?.referenceTransform)||{translateX:0,translateY:0,scaleX:1,scaleY:1,rotateDeg:0,flipX:false,lockAspect:true};
      const map={imageForgeReferenceScaleX:values.scaleX,imageForgeReferenceScaleY:values.scaleY,imageForgeReferenceTranslateX:values.translateX,imageForgeReferenceTranslateY:values.translateY,imageForgeReferenceRotate:values.rotateDeg};
      for(const [id,value] of Object.entries(map)){const field=byId(id);if(field&&document.activeElement!==field)field.value=String(value);}
      if(byId("imageForgeReferenceLockAspect"))byId("imageForgeReferenceLockAspect").checked=Boolean(values.lockAspect);
      const label=byId("imageForgeReferenceEditorView");if(label)label.textContent=source?`${this.activeView.toUpperCase()} · ${source.originalWidth}×${source.originalHeight} ORIGINAL · ${(engine.nativeAspect(source)||1).toFixed(4)}:1 NATIVE ASPECT`:`${this.activeView.toUpperCase()} · LOAD A REFERENCE`;
      const history=source?.referenceHistory;
      if(byId("imageForgeReferenceUndo"))byId("imageForgeReferenceUndo").disabled=!history||history.index<=0;
      if(byId("imageForgeReferenceRedo"))byId("imageForgeReferenceRedo").disabled=!history||history.index>=history.entries.length-1;
    }

    refreshStructuralAudit() {
      const engine=structuralEngine();if(!engine||!this.intelligentAnalyses.front)return null;
      this.structuralAudit=engine.evaluateStructure({analyses:this.intelligentAnalyses,sources:this.sources});
      this.analysisPasses=engine.buildPassLedger(this.structuralAudit,this.intelligentAnalyses,{rescanAttempts:this.rescanAttempts,maxRescans:this.maxStructuralRescans});
      this.analysisReady=Boolean(this.structuralAudit.ready);
      return this.structuralAudit;
    }

    clearIntelligentAnalysis() {
      this.reconstructionMode = "visual_hull";
      this.intelligentAnalyses = { front: null, back: null, side: null, top: null };
      this.rawIntelligentAnalyses = { front: null, back: null, side: null, top: null };
      this.intelligentAssembly = null;
      this.analysisReady = false;
      this.structuralAudit = null;
      this.analysisPasses = [];
      this.rescanAttempts = 0;
      this.renderButtons();
    }

    async analyzeStructuralView(engine, source, view, options = {}) {
      if(!source)return null;
      const recoveryOnly=options.recovery===true,fallbackLandmarks=this.applyLearnedPriorsToLandmarks(view,landmarkAuthorityForView(view,source),source),poseScans=[],poseErrors=[],discardedPriorSentraLandmarks=recoveryOnly?Object.keys(options.existingAnalysis?.landmarks||{}).length:0;
      // A failed Sentra result is not a second independent observation. The final
      // bounded recovery must start from the current reference mask, then apply
      // only explicit owner corrections and durable learned priors. Reusing the
      // previous response twice poisoned distal crops and removed hands/forearms.
      if(recoveryOnly){poseScans[0]={};poseScans[1]={};}
      else for(let pass=0;pass<2;pass+=1){
        try{poseScans[pass]=await this.analyzePosePass(engine,source,view);}
        catch(error){poseErrors.push(error?.message||String(error));poseScans[pass]={};}
      }
      const pose=landmarkConsensus(poseScans[0],poseScans[1],fallbackLandmarks);
      if(recoveryOnly){
        pose.confirmed=[];
        pose.calculated=Object.keys(pose.landmarks||{});
        pose.evidence_summary={...(pose.evidence_summary||{}),confirmed_landmarks:0,calculated_fallback_landmarks:pose.calculated.length,recovery_landmarks_are_calculated:true,recovery_landmark_source:"fresh-local-mask-plus-owner-corrections-and-learned-priors",discarded_prior_sentra_landmarks:discardedPriorSentraLandmarks,failed_sentra_landmark_reuse:false};
      }
      source.autoLandmarks=JSON.parse(JSON.stringify(recoveryOnly?(pose.landmarks||{}):(source.lastSentraLandmarks||pose.landmarks||{})));
      pose.landmarks={...(pose.landmarks||{}),...(source.manualLandmarks||{})};
      const manualLandmarkIds=Object.keys(source.manualLandmarks||{});
      pose.evidence_summary={...(pose.evidence_summary||{}),user_confirmed_landmarks:manualLandmarkIds.length,confirmed_landmark_ids:[...(pose.confirmed||[])],calculated_landmark_ids:[...(pose.calculated||[])],manual_landmark_ids:manualLandmarkIds,learned_prior_landmarks:(source.learnedPriorIds||[]).length,permanent_learning_model_version:Number(this.permanentLearning?.model_version||0)};
      const regions=["front-core","front-right-arm","front-left-arm","front-right-leg","front-left-leg"],acceptedPasses=[],recoveredPasses=[],rejected=[],scanErrors=[...(options.existingAnalysis?.scan_errors||[])];
      for(const region of regions){
        let first=null,second=null;
        if(!recoveryOnly){
          try{first=await this.analyzeReconstructionPass(engine,view,source,region,pose.landmarks,{allowFallback:false,confirmation:false});}
          catch(error){scanErrors.push({view,region,pass:"initial",message:error?.message||String(error)});}
          try{second=await this.analyzeReconstructionPass(engine,view,source,region,pose.landmarks,{allowFallback:false,confirmation:true});}
          catch(error){scanErrors.push({view,region,pass:"confirmation",message:error?.message||String(error)});}
        }
        if(first&&second){
          const consensus=consensusAnalysis(first,second,view);
          rejected.push(...(consensus.rejected_components||[]));
          const checked=semanticPlacementIntegrity(consensus,pose.landmarks,view);
          rejected.push(...(checked.rejected_components||[]));
          if(checked.components?.length)acceptedPasses.push(checked);
        }
        if(options.recovery===true){
          const recovery=recoveredStructuralRegion(engine,source,region,pose.landmarks,view);
          rejected.push(...(recovery?.rejected_components||[]).map(part=>({...part,recovery_stage:true})));
          if(recovery?.components?.length)recoveredPasses.push(recovery);
        }
      }
      let observed=options.existingAnalysis?.components?.length?options.existingAnalysis:null,recovered=null,analysis;
      if(acceptedPasses.length)observed=engine.mergeAnalyses([...(observed?[observed]:[]),...acceptedPasses],view);
      if(recoveredPasses.length)recovered=engine.mergeAnalyses(recoveredPasses,view);
      if(observed||recovered)analysis=mergeObservedAndRecovered(observed,recovered,view);
      else analysis={format:"sentra.continuum.visual-decomposition.v1",version:VERSION,view,subject_class:"reference subject",complexity:"unresolved",components:[],landmarks:{},notes:[]};
      analysis=mergeOwnerConfirmedComponents(analysis,ownerConfirmedComponentAnalysis(view,source,analysis,source));
      analysis=engine.refineAnalysisWithSource(analysis,source);
      analysis={
        ...analysis,
        view,
        subject_interpretation:this.settings.subjectInterpretation,
        internal_human_form_authorized:this.settings.subjectInterpretation==="anatomical_figure",
        human_occupant_fit_reasoning:this.settings.subjectInterpretation==="exterior_assembly",
        occupant_fit_envelope_mesh_authorized:false,
        visible_exterior_evidence_is_geometry_authority:this.settings.subjectInterpretation!=="anatomical_figure",
        components:(analysis.components||[]).map(part=>part.owner_confirmed===true?part:part.structural_hypothesis_confirmed===true?part:{...part,identity_confirmed:true,visibility_state:"observed",evidence_pass_count:2,evidence_mode:"independent-vision-consensus",source_view:view}),
        rejected_components:[...(analysis.rejected_components||[]),...rejected],
        landmarks:pose.landmarks,
        confirmed_landmark_ids:[...(pose.confirmed||[])],
        calculated_landmark_ids:[...(pose.calculated||[])],
        manual_landmark_ids:manualLandmarkIds,
        owner_labeled_points:cleanManualEvidencePoints(source.manualEvidencePoints,view),
        pose_evidence:pose.evidence_summary,
        semantic_integrity:{passed:true,accepted:analysis.components?.length||0,rejected:rejected.length,rejected_candidates_safely_omitted:true},
        evidence_summary:{...(analysis.evidence_summary||{}),independent_passes:2,confirmed_components:analysis.components?.length||0,rejected_components:rejected.length,failed_region_passes:scanErrors.length,pose_scan_errors:poseErrors.length,occlusion_policy:"unknown-not-fabricated"},
        scan_errors:scanErrors,
        notes:[...(analysis.notes||[]),"Observed identities require two independent Sentra passes; explicit owner-labeled component extents remain separately marked user-confirmed; recovered structural hypotheses require two independent mask thresholds and remain labeled calculated.",...(poseErrors.length?["Unconfirmed pose landmarks were replaced by a calculated local mask scaffold for crop guidance only."]:[])]
      };
      return attachSurfaceDetailEvidence(analysis,source);
    }

    async analyzeDepthView(engine, view, frontAnalysis, source, options = {}) {
      const landmarks={...this.applyLearnedPriorsToLandmarks(view,landmarkAuthorityForView(view,source),source),...(source.manualLandmarks||{})},allowedIds=new Set((frontAnalysis?.components||[]).map(canonicalPartId).filter(Boolean)),scans=[],advisoryErrors=[...(options.existingAnalysis?.sentra_semantic_errors||[])];
      for(let pass=0;pass<2&&options.recovery!==true;pass+=1){
        try{scans[pass]=await this.analyzeReconstructionPass(engine,view,source,"depth-map",null,{allowFallback:false,confirmation:pass===1,maxAttempts:1,quietFailure:true});}
        catch(error){advisoryErrors.push(error?.message||String(error));scans[pass]=null;}
      }
      const detected=scans[0]&&scans[1]?consensusAnalysis(scans[0],scans[1],view,allowedIds):{components:[],rejected_components:[],evidence_summary:{independent_passes:0}};
      const owner=ownerConfirmedComponentAnalysis(view,source,frontAnalysis,this.sources.front),visible=mergeOwnerConfirmedComponents(detected,owner);
      let analysis=options.recovery===true&&options.existingAnalysis?options.existingAnalysis:(view==="side"?localSideDepthEvidence(frontAnalysis,this.sources.front,source,visible):localTopDepthEvidence(frontAnalysis,this.sources.front,source,visible));
      const envelope=view==="side"?globalSideEnvelopeEvidence(this.sources.front,source):globalTopEnvelopeEvidence(this.sources.front,source);
      if(envelope?.usable){
        const componentDepthUsable=analysis?.evidence_summary?.usable_for_depth===true;
        analysis={...(analysis||landmarkOnlyAnalysis(view,landmarks)),view,global_envelope_evidence:envelope.sections,global_envelope_object_depth_ratio:envelope.object_depth_ratio,front_reference_bounds:envelope.front_reference_bounds,source_reference_bounds:envelope.source_reference_bounds,depth_axis_mapping:envelope.axis_mapping,evidence_summary:{...(analysis?.evidence_summary||{}),independent_passes:2,depth_sections:Math.max(Number(analysis?.evidence_summary?.depth_sections||0),envelope.sections.length),usable_for_depth:true,envelope_only:!componentDepthUsable,evidence_mode:componentDepthUsable?"component-local-sections-plus-dual-threshold-local-envelope":envelope.evidence_mode,local_depth_authority:true,sentra_semantic_depth_required:false,sentra_semantic_status:scans[0]&&scans[1]?"available-advisory":"unavailable-advisory",occlusion_policy:"unknown-not-fabricated"},notes:[...(analysis?.notes||[]),`${view.toUpperCase()} depth came from registered local mask measurements repeated at two thresholds. Sentra component labels are advisory and are not required for relative depth.`]};
      }
      if(!analysis)analysis=landmarkOnlyAnalysis(view,landmarks);
      analysis={...analysis,view,subject_interpretation:this.settings.subjectInterpretation,internal_human_form_authorized:this.settings.subjectInterpretation==="anatomical_figure",human_occupant_fit_reasoning:this.settings.subjectInterpretation==="exterior_assembly",occupant_fit_envelope_mesh_authorized:false,visible_exterior_evidence_is_geometry_authority:this.settings.subjectInterpretation!=="anatomical_figure",landmarks,owner_labeled_points:cleanManualEvidencePoints(source.manualEvidencePoints,view),scan_errors:[],sentra_semantic_errors:advisoryErrors,sentra_semantic_depth_required:false,local_depth_measurement_active:Boolean(envelope?.usable)};
      if(view==="top")analysis.coordinate_axes={horizontal:"width-x",vertical:"depth-z",body_height_axis_present:false};
      return analysis;
    }

    async performStructuralScan(engine, requestedViews=VIEW_KEYS, existingRaw=null, options = {}) {
      const raw={front:null,back:null,side:null,top:null,...(existingRaw||{})};
      const requested=new Set((requestedViews||VIEW_KEYS).filter(view=>VIEW_KEYS.includes(view)));
      if(!existingRaw)for(const view of VIEW_KEYS)requested.add(view);
      if(requested.has("front")){
        const existingAnalysis=raw.front;raw.front=this.sources.front?await this.analyzeStructuralView(engine,this.sources.front,"front",{...options,existingAnalysis}):null;
        if(this.sources.side)requested.add("side");
        if(this.sources.top)requested.add("top");
      }
      if(requested.has("back")){const existingAnalysis=raw.back;raw.back=this.sources.back?await this.analyzeStructuralView(engine,this.sources.back,"back",{...options,existingAnalysis}):null;}
      if((requested.has("side")||requested.has("top"))&&!raw.front&&this.sources.front)raw.front=await this.analyzeStructuralView(engine,this.sources.front,"front",{...options,existingAnalysis:raw.front});
      if(requested.has("side")){const existingAnalysis=raw.side;raw.side=raw.front&&this.sources.side?await this.analyzeDepthView(engine,"side",raw.front,this.sources.side,{...options,existingAnalysis}):null;}
      if(requested.has("top")){const existingAnalysis=raw.top;raw.top=raw.front&&this.sources.top?await this.analyzeDepthView(engine,"top",raw.front,this.sources.top,{...options,existingAnalysis}):null;}
      const analyses={front:null,back:null,side:null,top:null};
      for(const view of VIEW_KEYS)if(raw[view]&&this.sources[view])analyses[view]=analysisToObjectSpace(raw[view],this.sources[view]);
      return{raw,analyses};
    }

    async analyzeIntelligent() {
      if (this.intelligentBusy) return;
      try {
        if (!this.sources.front) throw new Error("Load a front reference before intelligent reconstruction.");
        const engine = global.ContinuumIntelligentReconstruction;
        if (!engine) throw new Error("Continuum Intelligent Reconstruction did not load.");
        const structural=structuralEngine();
        if(!structural)throw new Error("Continuum Structural Reconstruction Engine did not load.");
        this.intelligentBusy = true;
        this.analysisReady=false;
        this.rescanAttempts=0;
        this.renderButtons();
        this.notify("Structural analysis started: two independent exterior-component scans per view → visible shell consensus → non-geometric human-fit and articulation checks → occlusion-aware Side/Top sections → owner-correctable connection graph → targeted contradiction rescan → build readiness. The occupant is reasoning context, never generated mesh or exterior-shape authority.");

        let scan=await this.performStructuralScan(engine);
        this.rawIntelligentAnalyses=scan.raw;
        this.intelligentAnalyses=scan.analyses;
        this.refreshStructuralAudit();
        let retryable=(this.structuralAudit?.failures||[]).some(row=>["placement","connection","component-coverage","view-evidence","fabricated-secondary-match"].includes(row.type));
        while(retryable&&this.rescanAttempts<this.maxStructuralRescans){
          this.rescanAttempts+=1;
          const plan=structural.rescanPlan(this.structuralAudit,this.rescanAttempts);
          const views=[...new Set(plan.flatMap(row=>row.view?[row.view]:[]))];
          if(!views.length)views.push("front","back","side","top");
          this.notify(`Structural contradiction pass ${this.rescanAttempts}: independently rescanning ${views.map(view=>view.toUpperCase()).join(" / ")} (${this.rescanAttempts}/${this.maxStructuralRescans}).`);
          scan=await this.performStructuralScan(engine,views,this.rawIntelligentAnalyses,{recovery:this.rescanAttempts===this.maxStructuralRescans});
          this.rawIntelligentAnalyses=scan.raw;
          this.intelligentAnalyses=scan.analyses;
          this.refreshStructuralAudit();
          retryable=(this.structuralAudit?.failures||[]).some(row=>["placement","connection","component-coverage","view-evidence","fabricated-secondary-match"].includes(row.type));
        }

        this.reconstructionMode = "segmented";
        this.intelligentAssembly = null;
        this.calibrateReferences(false);
        this.renderAll();
        const metrics=segmentationMetrics(this.intelligentAnalyses.front);
        const audit=this.structuralAudit;
        if(this.analysisReady)this.notify(`Structural analysis passed: ${metrics.parts} anterior components, ${this.intelligentAnalyses.back?.components?.length||0} posterior components, and ${audit.registration_percent}% occlusion-aware placement/connection registration. BUILD 3D is enabled.`);
        else{
          const first=(audit?.failures||[]).map(row=>row.message).join(" ");
          const errors=VIEW_KEYS.reduce((sum,view)=>sum+(this.rawIntelligentAnalyses?.[view]?.scan_errors?.length||0),0);
          this.notify(`Structural analysis stopped at ${audit?.registration_percent||0}% digital registration after ${this.rescanAttempts} bounded rescan${this.rescanAttempts===1?"":"s"}. ${first||"Load all four references and align them in the Reference Editor."}${errors?` ${errors} Sentra component request${errors===1?"":"s"} failed or returned unusable JSON; the final bounded local recovery also did not produce safe evidence.`:""} BUILD 3D remains blocked.`,true);
        }
      } catch (error) {
        this.reconstructionMode = "visual_hull";
        this.intelligentAssembly = null;
        this.notify(error.message || String(error), true);
      } finally {
        this.intelligentBusy = false;
        this.renderButtons();
      }
    }

    buildIntelligent() {
      try {
        this.refreshStructuralAudit();
        if (!this.analysisReady || !this.intelligentAnalyses.front) {
          const percent=Number(this.structuralAudit?.registration_percent||0);
          const reason=this.structuralAudit?.failures?.[0]?.message||"Analyze all four references and resolve structural conflicts first.";
          throw new Error(`BUILD 3D BLOCKED at ${percent}% digital anchor registration. ${reason}`);
        }
        this.calibrateReferences(false);
        this.reconstructionMode="intelligent";
        return this.generateIntelligent();
      } catch(error) { this.notify(error.message||String(error),true); return null; }
    }

    generateIntelligent(options = {}) {
      const engine = global.ContinuumIntelligentReconstruction;
      const surfaceEngine = global.ContinuumSurfaceReconstruction;
      if (!engine || !this.intelligentAnalyses.front) throw new Error("Run Image Forge structural analysis before intelligent reconstruction.");
      if (!surfaceEngine) throw new Error("Continuum Professional Surface Reconstruction did not load. Restart Continuum; legacy prism fallback is disabled.");
      const scale=resolveScaleFromReferences(this.sources,this.settings);
      const dimensions=reconstructionDimensions(this.sources,this.settings);
      const sideEnvelope=this.sources.side?.mask?globalSideEnvelopeEvidence(this.sources.front,this.sources.side):null,topEnvelope=this.sources.top?.mask?globalTopEnvelopeEvidence(this.sources.front,this.sources.top):null,depthCalibration={
        requested_depth_ratio:dimensions.widthMm>0?dimensions.depthMm/dimensions.widthMm:null,
        side_object_depth_ratio:Number(sideEnvelope?.object_depth_ratio)||null,
        top_object_depth_ratio:Number(topEnvelope?.object_depth_ratio)||null,
        authority:dimensions.units==="relative"?"registered-whole-object-side-top-relative-depth":"resolved-physical-dimensions"
      };
      const assembly = surfaceEngine.buildAssembly(this.intelligentAnalyses, {
        widthMm: dimensions.widthMm,
        heightMm: dimensions.heightMm,
        depthMm: dimensions.depthMm,
        dimensionUnits: dimensions.units,
        relativeShape: dimensions.relative_shape,
        depthCalibration,
        subjectInterpretation: this.settings.subjectInterpretation,
        structuralAudit: JSON.parse(JSON.stringify(this.structuralAudit||{})),
        referenceTransforms: Object.fromEntries(VIEW_KEYS.map(view=>[view,JSON.parse(JSON.stringify(this.sources[view]?.referenceTransform||{}))]))
      });
      this.intelligentAssembly = assembly;
      this.currentMesh = assembly.preview_mesh;
      this.currentStats = {
        method: "Component-local 56×10 four-view visual-hull fusion with reprojection validation",
        surface: "regularized Front/Back faces intersected by component-local Side/Top depth profiles",
        activeCells: null,
        component_count: assembly.components.length,
        subject_class: assembly.subject_class,
        front_reference: true,
        back_reference: Boolean(this.intelligentAnalyses.back),
        side_reference: Boolean(this.intelligentAnalyses.side),
        top_reference: Boolean(this.intelligentAnalyses.top),
        pixel_contours: Number(this.intelligentAnalyses.front?.pixel_refinement?.pixel_contours || 0),
        semantic_fallbacks: Number(this.intelligentAnalyses.front?.pixel_refinement?.semantic_fallbacks || 0),
        truth_state: assembly.truth_state,
        subject_interpretation: this.settings.subjectInterpretation,
        internal_human_form_generated: false,
        human_occupant_fit_reasoning: this.settings.subjectInterpretation==="exterior_assembly",
        occupant_fit_envelope_mesh_generated: false,
        visible_exterior_evidence_is_geometry_authority: this.settings.subjectInterpretation!=="anatomical_figure",
        humanoid_scaffold_applied: Boolean(assembly.summary?.humanoid_scaffold_applied),
        scaffold_corrected_components: Number(assembly.summary?.scaffold_corrected_components || 0),
        anatomy_sanity: assembly.summary?.anatomy_sanity_after || null,
        scale_state: scale.state,
        scale_complete: Boolean(scale.complete),
        reconstruction_dimension_units:dimensions.units,
        relative_shape_applied:dimensions.units==="relative"&&dimensions.relative_shape?.interpreted===true,
        local_depth_measurement_active:Boolean(this.intelligentAnalyses.side?.local_depth_measurement_active&&this.intelligentAnalyses.top?.local_depth_measurement_active),
        sentra_semantic_depth_required:false,
        planar_component_face_caps:false,
        reference_registration: this.calibration,
        structural_audit: JSON.parse(JSON.stringify(this.structuralAudit||{})),
        section_curves_total:Number(assembly.summary?.section_curves_total||0),
        detail_curves_registered:Number(assembly.summary?.detail_curves_registered||0),
        detail_rail_count:Number(assembly.summary?.detail_rail_count||0),
        detail_rail_attempted_count:Number(assembly.summary?.detail_rail_attempted_count||0),
        detail_rail_rejected_count:Number(assembly.summary?.detail_rail_rejected_count||0),
        detail_rail_collapsed_count:Number(assembly.summary?.detail_rail_collapsed_count||0),
        detail_rail_merge_rejected_count:Number(assembly.summary?.detail_rail_merge_rejected_count||0),
        optional_detail_failures_are_nonfatal:Boolean(assembly.summary?.optional_detail_failures_are_nonfatal),
        base_solid_validation_weakened:Boolean(assembly.summary?.base_solid_validation_weakened),
        solid_component_count:Number(assembly.summary?.solid_component_count||0),
        hard_surface_component_count:Number(assembly.summary?.hard_surface_component_count||0),
        mask_contour_components:Number(assembly.summary?.mask_contour_components||0),
        semantic_fallback_components:Number(assembly.summary?.semantic_fallback_components||0),
        mannequin_envelope_fallback_used:Boolean(assembly.summary?.mannequin_envelope_fallback_used),
        reference_fidelity_pipeline:String(assembly.summary?.reference_fidelity_pipeline||"unavailable"),
        open_components:Number(assembly.summary?.open_components||0),
        nonmanifold_components:Number(assembly.summary?.nonmanifold_components||0),
        all_components_outward_winding:Boolean(assembly.summary?.all_components_outward_winding),
        total_component_enclosed_volume_mm3:Number(assembly.summary?.total_component_enclosed_volume_mm3||0),
        top_global_envelope_reused_for_hidden_lower_body:Boolean(assembly.summary?.top_global_envelope_reused_for_hidden_lower_body),
        continuity_adjustments:Number(assembly.summary?.continuity_adjustments||0),
        continuity_score:Number(assembly.summary?.continuity_score||0),
        continuity_gap_improvement:Number(assembly.summary?.continuity_gap_improvement||0),
        component_local_visual_hull:Boolean(assembly.summary?.component_local_visual_hull),
        whole_object_envelopes_can_inflate_components:Boolean(assembly.summary?.whole_object_envelopes_can_inflate_components),
        robust_contour_regularization:Boolean(assembly.summary?.robust_contour_regularization),
        reprojection_validation_active:Boolean(assembly.summary?.reprojection_validation_active),
        reprojection_passed_components:Number(assembly.summary?.reprojection_passed_components||0),
        reprojection_review_components:Number(assembly.summary?.reprojection_review_components||0),
        reprojection_needs_work_components:Number(assembly.summary?.reprojection_needs_work_components||0),
        reprojection_gross_mismatch_components:Number(assembly.summary?.reprojection_gross_mismatch_components||0)
      };
      const viewportStats = this.viewport.setCustomAssembly(assembly.components, {
        previewMesh: assembly.preview_mesh,
        semanticId: "image.interpretation",
        label: `${this.settings.name || "Image-Derived Concept"} · Intelligent Assembly`,
        color: [0.28,0.72,0.66,1],
        metadata: { version: VERSION, reconstruction_mode: "intelligent", stats: this.currentStats },
        parameters: {
          ...(scale.complete ? { image_width_mm: dimensions.widthMm, image_height_mm: dimensions.heightMm, image_depth_mm: dimensions.depthMm } : { image_width_relative: dimensions.widthMm, image_height_relative: dimensions.heightMm, image_depth_relative: dimensions.depthMm, scale_state: scale.state, relative_shape_applied:true })
        }
      });
      this.generated = true;
      this.onModeChange({ active: true, generated: true, forge: this, stats: { ...this.currentStats, ...viewportStats } });
      this.renderAll();
      if (!options.quiet) {
        const envelopeOnly=this.structuralAudit?.view_evidence?.side?.envelope_only||this.structuralAudit?.view_evidence?.top?.envelope_only;
        const omittedDetails=Number(assembly.summary?.detail_rail_rejected_count||0)+Number(assembly.summary?.detail_rail_collapsed_count||0);
        this.setWindowMinimized(true,{announce:false});
        this.notify(`Built ${assembly.components.length} separately selectable exterior components with component-local Front/Back/Side/Top fusion. Each height station now samples ten lateral Top-depth positions instead of one center point; whole-object envelopes can constrain missing evidence but cannot enlarge an individual part. ${Number(assembly.summary?.reprojection_passed_components||0)} component${Number(assembly.summary?.reprojection_passed_components||0)===1?"":"s"} passed source-space reprojection, ${Number(assembly.summary?.reprojection_review_components||0)} need review, and ${Number(assembly.summary?.reprojection_needs_work_components||0)} need owner correction.${envelopeOnly?" Some occluded parts still use conservative fallback depth because no component-local Side/Top identity was observed.":" Component-local Side/Top measurements were used where independently identified."}${omittedDetails?` ${omittedDetails} collapsed or unsafe optional detail segment${omittedDetails===1?" was":"s were"} omitted without removing the valid base component.`:""} Every displayed component passed fold, enclosed-volume, open-edge, non-manifold, and outward-winding checks. Reprojection is an editable-draft diagnostic; hidden geometry and physical accuracy remain unproven.`);
      }
      return assembly;
    }

    async loadScanProjection(scan = {}) {
      try {
        const files=scan.files||{},dimensions=scan.dimensions_mm||{};
        if(!files.front)throw new Error("The scan needs a front view before surface reconstruction.");
        this.settings.name=String(scan.name||"Object Scan");
        this.settings.mode="form";
        this.settings.assumption="rounded_volume";
        this.settings.widthMm=Math.max(.1,Number(dimensions.width)||120);
        this.settings.heightMm=Math.max(.1,Number(dimensions.height)||80);
        this.settings.depthMm=Math.max(.1,Number(dimensions.depth)||40);
        this.settings.scanMetadata={
          view_count:Number(scan.view_count||Object.keys(files).length),
          scale_evidence:String(scan.scale_evidence||"declared_dimensions"),
          truth_state:String(scan.truth_state||"inferred_exterior"),
          captured_views:Object.keys(files)
        };
        this.sources={front:null,back:null,side:null,top:null};
        this.syncFields();
        this.open();
        await this.loadSource("front",files.front);
        const back=files.back||files.rear;
        if(back)await this.loadSource("back",back);
        const side=files.right||files.left;
        if(side)await this.loadSource("side",side);
        if(files.top)await this.loadSource("top",files.top);
        this.generate();
        this.notify("Multi-view scan projection generated as an editable exterior draft. Hidden interiors remain unknown.");
        return true;
      } catch(error){this.notify(error.message||String(error),true);return false;}
    }

    async commitToProject() {
      try {
        if(!this.currentMesh)throw new Error("Generate a 3D draft before adding it to the project.");
        const sources={};
        for(const view of VIEW_KEYS){if(this.sources[view])sources[view]={name:this.sources[view].name,pixels:[this.sources[view].originalWidth,this.sources[view].originalHeight],scope:this.sources[view].scope,region:this.sources[view].region,projection:this.sources[view].projection,reference_transform:JSON.parse(JSON.stringify(this.sources[view].referenceTransform||{})),manual_landmarks:JSON.parse(JSON.stringify(this.sources[view].manualLandmarks||{})),manual_evidence_points:JSON.parse(JSON.stringify(cleanManualEvidencePoints(this.sources[view].manualEvidencePoints,view))),learning_recorded_at:this.sources[view].guidanceLearnedAt||null};}
        const accepted=await this.onCommit({
          name:this.settings.name||"Image-Derived Draft",
          mesh:JSON.parse(JSON.stringify(this.currentMesh)),
          settings:JSON.parse(JSON.stringify(this.settings)),
          stats:JSON.parse(JSON.stringify(this.currentStats||{})),
          sources,
          components:this.intelligentAssembly ? JSON.parse(JSON.stringify(this.intelligentAssembly.components)) : null,
          reconstruction_mode:this.reconstructionMode,
          visual_decomposition:this.intelligentAnalyses.front ? JSON.parse(JSON.stringify(this.intelligentAnalyses)) : null,
          structural_audit:this.structuralAudit?JSON.parse(JSON.stringify(this.structuralAudit)):null,
          analysis_passes:JSON.parse(JSON.stringify(this.analysisPasses||[])),
          permanent_learning:{model_version:Number(this.permanentLearning?.model_version||0),remote_sentra_model_weights_changed:false},
          truth_state:this.reconstructionMode === "intelligent" ? "mixed_observed_and_inferred" : "rough_visual_hull"
        });
        if(accepted!==false)this.returnToDesign();
      } catch(error){this.notify(error.message||String(error),true);}
    }

    syncFields() {
      const map = {
        imageForgeSubjectInterpretation: this.settings.subjectInterpretation||"exterior_assembly", imageForgeMode: this.settings.mode, imageForgeAssumption: this.settings.assumption, imageForgeName: this.settings.name, imageForgeWidth: this.settings.widthMm,
        imageForgeHeight: this.settings.heightMm, imageForgeDepth: this.settings.depthMm, imageForgeBase: this.settings.baseMm,
        imageForgeResolution: this.settings.resolution, imageForgeThreshold: this.sources[this.activeView]?.maskSettings?.threshold ?? this.settings.threshold,
        imageForgeSmoothing: this.sources[this.activeView]?.maskSettings?.smoothing ?? this.settings.smoothing, imageForgeRoundness: this.settings.roundness,
        imageForgeBrushSize: this.brushSize
      };
      for (const [id, value] of Object.entries(map)) {
        const el=byId(id); if(!el)continue;
        if(["imageForgeWidth","imageForgeHeight","imageForgeDepth"].includes(id) && !this.settings.scaleKnown) el.value=""; else el.value=value;
      }
      if(byId("imageForgeScaleKnown"))byId("imageForgeScaleKnown").checked=Boolean(this.settings.scaleKnown);
      if(byId("imageForgeScaleAxis"))byId("imageForgeScaleAxis").value=this.settings.scaleAxis||"height";
      if(byId("imageForgeScaleValue"))byId("imageForgeScaleValue").value=this.settings.scaleKnown&&this.settings.scaleValueMm?this.settings.scaleValueMm:"";
      for(const view of VIEW_KEYS){const source=this.sources[view];if(!source)continue;normalizeReferenceMeta(source,view);const cap=view[0].toUpperCase()+view.slice(1);if(byId(`image${cap}Scope`))byId(`image${cap}Scope`).value=source.scope;if(byId(`image${cap}Region`))byId(`image${cap}Region`).value=source.region;if(byId(`image${cap}Projection`))byId(`image${cap}Projection`).value=source.projection;}
      const checks = {
        imageForgeInvertMask: this.sources[this.activeView]?.maskSettings?.invertMask ?? this.settings.invertMask, imageForgeInvertDepth: this.settings.invertDepth,
        imageForgeCrop: this.settings.cropBackground, imageForgeLargest: this.sources[this.activeView]?.maskSettings?.keepLargest ?? this.settings.keepLargest,
        imageForgePlate: this.settings.keepPlate
      };
      for (const [id, value] of Object.entries(checks)) if (byId(id)) byId(id).checked = Boolean(value);
      this.updateReadouts();
    }

    updateReadouts() {
      const activeMask=this.sources[this.activeView]?.maskSettings||this.settings;
      if (byId("imageForgeThresholdValue")) byId("imageForgeThresholdValue").textContent = `${Math.round(activeMask.threshold ?? this.settings.threshold)}%`;
      if (byId("imageForgeSmoothingValue")) { const value=Math.round(activeMask.smoothing ?? this.settings.smoothing); byId("imageForgeSmoothingValue").textContent = `${value} pass${value === 1 ? "" : "es"}`; }
      if (byId("imageForgeRoundnessValue")) byId("imageForgeRoundnessValue").textContent = `${Math.round(this.settings.roundness)}%`;
      if (byId("imageForgeBrushValue")) byId("imageForgeBrushValue").textContent = `${Math.round(this.brushSize)} px`;
      const modeHelp = {
        form: "Builds a solid from the visible outline, then applies the chosen hidden-form assumption. Side and top images can constrain rounded volume.",
        relief: "Converts light and shadow into a raised surface. Best for faces, textures, terrain, and sculptural references.",
        linework: "Raises blueprint, logo, sketch, or drawing lines into a three-dimensional draft."
      };
      const assumptionHelp = {
        flat_extrusion: "Flat extrusion keeps one constant assumed depth behind the visible silhouette.",
        rounded_volume: "Rounded volume uses distance from the outline plus optional side/top silhouettes to infer hidden depth.",
        rotational_form: "Rotational form revolves the front profile around a vertical axis. Use only for objects that are approximately axisymmetric."
      };
      if (byId("imageForgeModeHelp")) byId("imageForgeModeHelp").textContent = modeHelp[this.settings.mode] || modeHelp.form;
      if (byId("imageForgeAssumptionHelp")) byId("imageForgeAssumptionHelp").textContent = this.settings.mode === "form" ? (assumptionHelp[this.settings.assumption] || assumptionHelp.rounded_volume) : "Hidden-form assumptions apply only to FORM FROM SILHOUETTE.";
      const assumption = byId("imageForgeAssumption");
      if (assumption) assumption.disabled = this.settings.mode !== "form";
      const depthInput = byId("imageForgeDepth");
      if (depthInput) {
        const rotational = this.settings.mode === "form" && this.settings.assumption === "rotational_form";
        depthInput.disabled = rotational;
        depthInput.title = rotational ? "Rotational form uses the front width as the revolved diameter." : "Assumed hidden depth in millimeters.";
      }
      const scale=resolveScaleFromReferences(this.sources,this.settings);
      const relative=relativeShapeFromReferences(this.sources);
      if(scale.width)this.settings.widthMm=Number(scale.width.toFixed(3)); if(scale.height)this.settings.heightMm=Number(scale.height.toFixed(3)); if(scale.depth)this.settings.depthMm=Number(scale.depth.toFixed(3));
      for(const id of ["imageForgeWidth","imageForgeHeight","imageForgeDepth"]){const el=byId(id);if(el){el.disabled=!this.settings.scaleKnown;el.title=this.settings.scaleKnown?"Dimension is measured or derived from a full-object reference and the trusted scale anchor.":"Scale unresolved. Add a trusted measurement first.";}}
      const scaleState=byId("imageForgeScaleState");if(scaleState){const unresolved=[];for(const axis of ["width","height","depth"])if(!scale[axis])unresolved.push(axis);scaleState.textContent=scale.state==="unresolved"?"SCALE UNRESOLVED":scale.complete?`SCALE RESOLVED · ${String(scale.anchor_axis).toUpperCase()} ANCHOR`:`SCALE PARTIAL · ${unresolved.join(" / ").toUpperCase()} INFERRED`;scaleState.classList.toggle("good",Boolean(scale.complete));}
      const relativeEl=byId("imageForgeRelativeShape");if(relativeEl){const ratio=value=>Number.isFinite(Number(value))?Number(value).toFixed(3):"—",pointText=relative.owner_labeled_point_count?` · ${relative.owner_labeled_point_count} OWNER-LABELED POINTS ACTIVE`:"";relativeEl.innerHTML=`<b>RELATIVE X/Y/Z SHAPE:</b> W/H ${ratio(relative.width_to_height)} · D/H ${ratio(relative.depth_to_height)} · W/D ${ratio(relative.width_to_depth)}${esc(pointText)} · ${relative.interpreted?"SIDE + TOP PROPORTIONS ARE ACTIVE; millimeters still require one trusted measurement.":"load full Front, Side, and Top views or label the Whole Object envelope."}`;}
      const multiView = byId("imageForgeMultiViewState");
      if (multiView) {
        const count = VIEW_KEYS.filter(view => this.sources[view]).length;
        multiView.textContent = count <= 1 ? "SINGLE VIEW · DEPTH INFERRED" : `${count}-VIEW FUSION · DEPTH CONSTRAINED`;
        multiView.classList.toggle("signal", count > 1);
      }
      this.renderEvidenceEditor();
    }

    async loadSource(view, file, options = {}) {
      try {
        if (!/^image\/(png|jpe?g|webp|gif|bmp)$/i.test(file.type || "")) throw new Error("Choose a PNG, JPG, WebP, GIF, or BMP image.");
        const dataUrl = await readFileAsDataUrl(file);
        const image = await decodeImage(dataUrl);
        const prepared = createSourceCanvas(image, 1600);
        const analysisPrepared = createSourceCanvas(image, 1024);
        const pixels = new Uint8ClampedArray(prepared.imageData.data);
        const luminance=luminanceFromPixels(pixels);
        const source = {
          view,
          name: file.name,
          mime: file.type || "image/unknown",
          originalWidth: image.naturalWidth || image.width,
          originalHeight: image.naturalHeight || image.height,
          originalDataUrl: dataUrl,
          sourceId:options.sourceId||null,
          artifactHash:options.artifactHash||null,
          width: prepared.width,
          height: prepared.height,
          pixels,
          luminance,
          edges:sobel(luminance,prepared.width,prepared.height),
          overrides: new Int8Array(prepared.width * prepared.height),
          automaticMask: null,
          mask: null,
          objectBounds:null,
          maskSettings:{ threshold:this.settings.threshold, smoothing:this.settings.smoothing, invertMask:this.settings.invertMask, keepLargest:this.settings.keepLargest },
          scope: "full",
          region: "whole",
          projection: "near-orthographic",
          viewState:{zoom:1},
          referenceTransform: structuralEngine()?.sanitizeTransform({}) || {translateX:0,translateY:0,scaleX:1,scaleY:1,rotateDeg:0,flipX:false,lockAspect:true},
          referenceHistory: structuralEngine()?.createEditorHistory({}) || {entries:[{translateX:0,translateY:0,scaleX:1,scaleY:1,rotateDeg:0,flipX:false,lockAspect:true}],index:0},
          manualLandmarks: {},
          manualEvidencePoints: [],
          guidanceLearnedAt: null,
          guidanceDirty: false,
          thumbnail: analysisPrepared.canvas.toDataURL("image/webp", 0.94)
        };
        const restoredGuidance=this.restoreGuidanceForSource(source);
        this.sources[view] = source;
        this.blueprintEvidencePackage=null;this.settings.blueprintDimensions=null;this.settings.blueprintDimensionUnits=null;
        this.clearIntelligentAnalysis();

        this.recomputeMask(view);
        this.setActiveView(view);
        this.history = [];
        this.historyIndex = -1;
        this.pushHistory();
        this.calibrateReferences(false);
        this.renderAll();
        if (this.sources.front && !this.analysisReady) this.generate({quiet:true});
        if(!options.quiet)this.notify(`${view[0].toUpperCase() + view.slice(1)} reference loaded locally at ${source.originalWidth}×${source.originalHeight}. Native aspect is preserved; use FREE TRANSFORM, MOVE YELLOW ANCHORS, or ADD + LABEL POINTS for reversible correction.${restoredGuidance?" Matching project-local correction evidence was restored.":""}`);
        return true;
      } catch (error) {
        if(options.rethrow)throw error;
        this.notify(error.message, true);
        return false;
      }
    }

    loadBlueprintPackage(blueprint = {}) {
      const format=String(blueprint?.format||"");if(format!=="sentra.continuum.bidirectional-blueprint.v1")throw new Error("Image Forge needs a Continuum bidirectional Blueprint package.");const forbidden=new Set(["mesh","vertices","triangles","preview_mesh"]),walk=node=>{if(!node||typeof node!=="object")return;for(const [key,child] of Object.entries(node)){if(forbidden.has(key))throw new Error(`Blueprint → 3D rejected forbidden exact-mesh field: ${key}.`);walk(child);}};walk(blueprint);const views=blueprint.views||{};let expectedCount=null,frontIds=null;for(const view of VIEW_KEYS){const rows=views[view]?.components;if(!Array.isArray(rows)||!rows.length)throw new Error(`Blueprint → 3D is missing ${view.toUpperCase()} component evidence.`);if(expectedCount==null)expectedCount=rows.length;else if(rows.length!==expectedCount)throw new Error(`Blueprint → 3D has ${rows.length} ${view.toUpperCase()} components but ${expectedCount} FRONT components.`);const values=rows.map(part=>String(part?.id||"").trim());if(values.some(id=>!id)||new Set(values).size!==values.length)throw new Error(`Blueprint → 3D needs unique nonblank ${view.toUpperCase()} component IDs.`);if(rows.some(part=>!Array.isArray(part?.outline)||part.outline.length<3))throw new Error(`Blueprint → 3D contains an unusable ${view.toUpperCase()} component contour.`);const current=new Set(values);if(view==="front")frontIds=current;else for(const id of frontIds)if(!current.has(id))throw new Error(`Blueprint → 3D correspondence is missing ${id} in ${view.toUpperCase()}.`);if(view==="side"||view==="top"){const field=view==="side"?"depth_sections":"lateral_sections";for(const part of rows){const sections=part?.[field];if(!Array.isArray(sections)||sections.length!==56||sections.some((section,index)=>!Number.isFinite(Number(section?.t))||!Number.isFinite(Number(section?.depth_ratio))||Number(section.depth_ratio)<=0||!Number.isFinite(Number(section?.center_offset))||index&&Number(section.t)<=Number(sections[index-1]?.t)))throw new Error(`Blueprint → 3D needs 56 ordered positive ${view.toUpperCase()} depth sections for ${part?.id||"each component"}.`);}}}
      for(const link of blueprint.connections||[])if(!frontIds.has(String(link?.parent_id||""))||!frontIds.has(String(link?.child_id||"")))throw new Error("Blueprint → 3D contains a connection to a missing component ID.");
      if(Number(blueprint.source_component_count||expectedCount)!==expectedCount)throw new Error("Blueprint → 3D component count does not match its four registered views.");const dimensions=blueprint.dimensions_mm||blueprint.model_dimensions||blueprint.dimensions||{},rawDimensions=[dimensions.width,dimensions.height,dimensions.depth].map(Number);if(!rawDimensions.every(value=>Number.isFinite(value)&&value>0))throw new Error("Blueprint → 3D needs positive Width X, Height Y, and Depth Z dimensions.");const [width,height,depth]=rawDimensions,grounded=blueprint.dimension_status==="dimensionally-grounded"&&blueprint.units==="mm"&&Boolean(blueprint.dimensions_mm);
      this.settings.name=String(blueprint.name||"Blueprint-Derived Concept");this.settings.mode="linework";this.settings.subjectInterpretation="exterior_assembly";this.settings.scaleKnown=grounded;this.settings.scaleAxis="height";this.settings.scaleValueMm=grounded?height:0;this.settings.widthMm=width;this.settings.heightMm=height;this.settings.depthMm=depth;this.settings.blueprintDimensionUnits=grounded?"mm":"relative";this.settings.blueprintDimensions={width,height,depth,units:this.settings.blueprintDimensionUnits};
      this.intelligentAnalyses=JSON.parse(JSON.stringify(views));this.rawIntelligentAnalyses=JSON.parse(JSON.stringify(views));this.sources=Object.fromEntries(VIEW_KEYS.map(view=>[view,blueprintVectorSource(view,this.intelligentAnalyses[view],this.settings.name)]));this.structuralAudit=JSON.parse(JSON.stringify(blueprint.structural_audit||{ready:true,registration_percent:100,connections:blueprint.connections||[],failures:[]}));this.structuralAudit.ready=true;this.structuralAudit.registration_percent=100;this.analysisReady=true;this.reconstructionMode="intelligent";this.blueprintEvidencePackage=JSON.parse(JSON.stringify(blueprint));this.open();this.syncFields();this.renderAll();const assembly=this.generateIntelligent({quiet:true});this.notify(`Blueprint → 3D built ${assembly.components.length} separately selectable components from registered Front, Back, Side, and Top vector evidence. ${grounded?"The Blueprint carries declared millimeter scale.":"Shape is preserved in relative model units; physical millimeter scale remains unresolved."} Hidden geometry is calculated, not claimed as observed; the original exact mesh was not smuggled into the package.`);return assembly;
    }

    recomputeMask(view) {
      const source = this.sources[view];
      if (!source) return;
      source.automaticMask = inferAutomaticMask(source, { ...this.settings, ...(source.maskSettings||{}) });
      source.mask = applyOverrides(source, source.automaticMask);
      source.objectBounds=maskBounds(source.mask,source.width,source.height);
      this.renderSource(view);
    }

    recomputeMasks() {
      VIEW_KEYS.forEach(view => this.recomputeMask(view));
      this.updateReadouts();
    }

    setActiveView(view) {
      if (!VIEW_KEYS.includes(view)) return;
      this.activeView = view;
      document.querySelectorAll("[data-image-view-card]").forEach(card => card.classList.toggle("active", card.dataset.imageViewCard === view));
      this.syncFields();
      this.syncReferenceEditor();
      this.renderStatus();
      this.syncInteractionUi();
    }

    renderSource(view) {
      const source = this.sources[view];
      const cap=view[0].toUpperCase()+view.slice(1);
      const canvas = byId(`image${cap}Canvas`);
      const name = byId(`image${cap}Name`);
      const empty = byId(`image${cap}Empty`);
      if (!canvas || !name || !empty) return;
      if (!source) {
        canvas.width = 640; canvas.height = 420;
        const ctx = canvas.getContext("2d"); ctx.clearRect(0,0,canvas.width,canvas.height);
        name.textContent = `${cap} image required`;
        empty.style.display = "grid"; return;
      }
      empty.style.display = "none";
      canvas.width = source.width; canvas.height = source.height;
      const ctx = canvas.getContext("2d");
      const imageData = ctx.createImageData(source.width, source.height);
      for (let p = 0, i = 0; p < source.mask.length; p += 1, i += 4) {
        const m = clamp(source.mask[p], 0, 1), override=source.overrides[p];
        let r=source.pixels[i], g=source.pixels[i+1], b=source.pixels[i+2], a=source.pixels[i+3];
        if(this.display.mask){const overlay=override<0?[255,92,105]:override>0?[117,231,202]:[78,176,210]; const strength=m*.28+(override?.18:0); r=Math.round(r*(1-strength)+overlay[0]*strength); g=Math.round(g*(1-strength)+overlay[1]*strength); b=Math.round(b*(1-strength)+overlay[2]*strength);}
        if(this.display.edges && source.edges[p]>.22){const e=clamp((source.edges[p]-.22)*1.55,0,.72); r=Math.round(r*(1-e)+235*e); g=Math.round(g*(1-e)+205*e); b=Math.round(b*(1-e)+115*e);}
        imageData.data[i]=r; imageData.data[i+1]=g; imageData.data[i+2]=b; imageData.data[i+3]=a;
      }
      ctx.putImageData(imageData,0,0);
      const bounds=source.objectBounds||maskBounds(source.mask,source.width,source.height); source.objectBounds=bounds;
      const occupiedLabels=[];
      const drawOverlayLabel=(label,desiredX,desiredY,maxWidth,background,foreground)=>{
        const lineHeight=Math.max(18,source.width/58),width=Math.min(maxWidth,ctx.measureText(label).width+12),x=clamp(desiredX,0,Math.max(0,source.width-width));
        const candidates=[desiredY,desiredY+lineHeight+3,desiredY-lineHeight-3].map(y=>clamp(y,0,Math.max(0,source.height-lineHeight)));
        const y=candidates.find(candidate=>!occupiedLabels.some(rect=>x<rect.x+rect.w&&x+width>rect.x&&candidate<rect.y+rect.h&&candidate+lineHeight>rect.y));
        if(y==null)return false;
        occupiedLabels.push({x,y,w:width,h:lineHeight});ctx.fillStyle=background;ctx.fillRect(x,y,width,lineHeight);ctx.fillStyle=foreground;ctx.fillText(label,x+5,y+lineHeight-5);return true;
      };
      if(this.display.guides){
        ctx.save(); ctx.lineWidth=Math.max(1,source.width/700); ctx.setLineDash([Math.max(6,source.width/140),Math.max(5,source.width/180)]); ctx.strokeStyle="rgba(242,198,109,.78)";
        const cx=(bounds.x+bounds.w/2)*source.width, top=bounds.y*source.height, base=(bounds.y+bounds.h)*source.height;
        ctx.beginPath(); ctx.moveTo(cx,top); ctx.lineTo(cx,base); ctx.stroke();
        ctx.strokeStyle="rgba(117,231,202,.65)"; for(const t of [0,.25,.5,.75,1]){const y=(bounds.y+bounds.h*t)*source.height;ctx.beginPath();ctx.moveTo(bounds.x*source.width,y);ctx.lineTo((bounds.x+bounds.w)*source.width,y);ctx.stroke();}
        ctx.strokeRect(bounds.x*source.width,bounds.y*source.height,bounds.w*source.width,bounds.h*source.height); ctx.restore();
      }
      const analysis=this.intelligentAnalyses[view];
      if(this.display.segments && analysis?.components?.length){
        ctx.save(); ctx.lineWidth=Math.max(2,source.width/500); ctx.font=`${Math.max(11,source.width/90)}px Segoe UI,Arial`; let n=0;
        for(const part of analysis.components){
          const outline=Array.isArray(part.image_outline)&&part.image_outline.length>=3?part.image_outline:Array.isArray(part.outline)&&part.outline.length>=3?part.outline:null; const b=part.image_bbox||part.bbox,isReview=Boolean(this.reviewComponentId&&canonicalPartId(part)===canonicalPartId({id:this.reviewComponentId}));
          ctx.lineWidth=isReview?Math.max(5,source.width/260):Math.max(2,source.width/500);ctx.strokeStyle=isReview?"rgba(255,151,84,1)":n%2?"rgba(199,163,90,.96)":"rgba(117,231,202,.96)"; ctx.fillStyle=isReview?"rgba(255,151,84,.20)":n%2?"rgba(199,163,90,.10)":"rgba(117,231,202,.10)";
          ctx.beginPath();
          if(outline){outline.forEach((pt,i)=>{const x=pt[0]*source.width,y=pt[1]*source.height;i?ctx.lineTo(x,y):ctx.moveTo(x,y)});ctx.closePath();}
          else if(b){ctx.rect(b.x*source.width,b.y*source.height,b.w*source.width,b.h*source.height);}
          ctx.fill();ctx.stroke();
          if(this.display.labels && b){const label=`${isReview?"REVIEW · ":""}${String(part.label||part.id||`Part ${n+1}`)}`;drawOverlayLabel(label,b.x*source.width,b.y*source.height-Math.max(18,source.width/58)-2,source.width*.42,isReview?"rgba(52,18,2,.94)":"rgba(3,8,12,.86)",isReview?"#ffb27f":"#f4f1e9");}
          n+=1;
        }
        ctx.restore();
      }
      if(this.display.segments && analysis?.rejected_components?.length){
        ctx.save();ctx.lineWidth=Math.max(2,source.width/450);ctx.setLineDash([8,5]);ctx.strokeStyle="rgba(255,82,99,.98)";ctx.fillStyle="rgba(255,82,99,.12)";ctx.font=`${Math.max(11,source.width/90)}px Segoe UI,Arial`;
        for(const part of analysis.rejected_components){const b=part.image_bbox||part.bbox;if(!b)continue;ctx.strokeRect(b.x*source.width,b.y*source.height,b.w*source.width,b.h*source.height);ctx.fillRect(b.x*source.width,b.y*source.height,b.w*source.width,b.h*source.height);if(this.display.labels){const label=view==="side"||view==="top"?"UNKNOWN · UNCONFIRMED CANDIDATE":`REJECTED · ${String(part.label||part.id||"component")}`;ctx.setLineDash([]);drawOverlayLabel(label,b.x*source.width,b.y*source.height-Math.max(18,source.width/58)-2,source.width*.46,"rgba(60,0,8,.90)","#ffd9df");ctx.setLineDash([8,5]);ctx.fillStyle="rgba(255,82,99,.12)";}}
        ctx.restore();
      }
      const editableLandmarks=this.editableLandmarks(view),manualLandmarks=source.manualLandmarks||{};
      if(this.display.guides && Object.keys(editableLandmarks).length){ctx.save();ctx.fillStyle="#f2c66d";ctx.lineWidth=Math.max(2,source.width/420);for(const [key,pt] of Object.entries(editableLandmarks)){if(!Array.isArray(pt))continue;const x=pt[0]*source.width,y=pt[1]*source.height,isManual=Object.prototype.hasOwnProperty.call(manualLandmarks,key);ctx.strokeStyle=isManual?"rgba(117,231,202,.98)":"rgba(5,8,10,.95)";ctx.beginPath();ctx.arc(x,y,Math.max(isManual?6:4,source.width/(isManual?150:180)),0,Math.PI*2);ctx.fill();ctx.stroke();if(isManual){ctx.beginPath();ctx.arc(x,y,Math.max(9,source.width/115),0,Math.PI*2);ctx.stroke();}if(this.display.labels&&(this.interactionMode==="anchors"||/center|neck|sternum|pelvis|extent/.test(key))){drawOverlayLabel(`${isManual?"USER · ":""}${String(key).replace(/_/g," ")}`,x+7,y-14,source.width*.34,"rgba(3,8,12,.86)","#f2c66d");ctx.fillStyle="#f2c66d";}}ctx.restore();}
      const activeConnection=this.selectedConnection(),connectionKey=this.connectionLandmarkKey(activeConnection),connectionPoint=connectionKey&&["front","back"].includes(view)?manualLandmarks[connectionKey]:null;
      if(Array.isArray(connectionPoint)){
        const x=connectionPoint[0]*source.width,y=connectionPoint[1]*source.height,size=Math.max(10,source.width/110);ctx.save();ctx.fillStyle="#ff9754";ctx.strokeStyle="rgba(3,8,12,.98)";ctx.lineWidth=Math.max(2,source.width/420);ctx.beginPath();ctx.moveTo(x,y-size);ctx.lineTo(x+size,y);ctx.lineTo(x,y+size);ctx.lineTo(x-size,y);ctx.closePath();ctx.fill();ctx.stroke();ctx.beginPath();ctx.arc(x,y,size*1.45,0,Math.PI*2);ctx.strokeStyle="rgba(255,178,127,.94)";ctx.stroke();if(this.display.labels||this.interactionMode==="connections")drawOverlayLabel(`OWNER CONNECTION · ${String(activeConnection?.parent||"").replace(/-/g," ")} → ${String(activeConnection?.child||"").replace(/-/g," ")}`,x+size+3,y-size-3,source.width*.58,"rgba(28,10,2,.94)","#ffb27f");ctx.restore();
      }
      const ownerPoints=cleanManualEvidencePoints(source.manualEvidencePoints,view);
      if(ownerPoints.length){
        ctx.save();ctx.lineWidth=Math.max(2,source.width/430);ctx.font=`${Math.max(11,source.width/92)}px Segoe UI,Arial`;
        for(const rows of ownerEvidenceGroups(source,view).values()){
          const roles=Object.fromEntries(rows.map(item=>[item.role,item.point]));ctx.strokeStyle="rgba(242,198,109,.82)";ctx.setLineDash([Math.max(5,source.width/180),Math.max(4,source.width/220)]);
          if(roles.x_min&&roles.x_max){ctx.beginPath();ctx.moveTo(roles.x_min[0]*source.width,roles.x_min[1]*source.height);ctx.lineTo(roles.x_max[0]*source.width,roles.x_max[1]*source.height);ctx.stroke();}
          if(roles.y_min&&roles.y_max){ctx.beginPath();ctx.moveTo(roles.y_min[0]*source.width,roles.y_min[1]*source.height);ctx.lineTo(roles.y_max[0]*source.width,roles.y_max[1]*source.height);ctx.stroke();}
          if(roles.x_min&&roles.x_max&&roles.y_min&&roles.y_max){const x0=Math.min(roles.x_min[0],roles.x_max[0])*source.width,x1=Math.max(roles.x_min[0],roles.x_max[0])*source.width,y0=Math.min(roles.y_min[1],roles.y_max[1])*source.height,y1=Math.max(roles.y_min[1],roles.y_max[1])*source.height;ctx.strokeRect(x0,y0,x1-x0,y1-y0);}
        }
        ctx.setLineDash([]);
        for(const point of ownerPoints){const x=point.point[0]*source.width,y=point.point[1]*source.height,selected=point.id===this.selectedEvidencePointId;ctx.fillStyle=selected?"#75e7ca":"#f2c66d";ctx.strokeStyle=selected?"#f2c66d":"rgba(3,8,12,.96)";ctx.beginPath();ctx.arc(x,y,Math.max(selected?8:6,source.width/(selected?125:155)),0,Math.PI*2);ctx.fill();ctx.stroke();if(selected){ctx.beginPath();ctx.arc(x,y,Math.max(12,source.width/98),0,Math.PI*2);ctx.stroke();}if(this.display.labels&&(this.interactionMode==="identify"||selected))drawOverlayLabel(`USER ID · ${point.label} · ${point.role.replace(/_/g," ")}`,x+8,y-18,source.width*.48,"rgba(3,8,12,.91)","#f2c66d");}
        ctx.restore();
      }
      const zoom=source.viewState?.zoom||1;
      const reference=structuralEngine()?.sanitizeTransform(source.referenceTransform)||{translateX:0,translateY:0,scaleX:1,scaleY:1,rotateDeg:0,flipX:false};
      const flip=reference.flipX?-1:1;
      canvas.style.transform=`translate(${reference.translateX*100}%,${reference.translateY*100}%) rotate(${reference.rotateDeg||0}deg) scale(${zoom*reference.scaleX*flip},${zoom*reference.scaleY})`;
      canvas.style.transformOrigin="center center";
      this.syncTransformFrame(view);
      const quality=byId(`image${cap}Quality`); if(quality){const cal=this.calibration?.views?.[view];quality.textContent=cal?`${Math.round(cal.score*100)}% REG · ${String(source.scope||"?").toUpperCase()} · ${source.width}×${source.height}`:`${source.width}×${source.height} WORK`;quality.classList.toggle("good",Boolean(cal&&cal.score>=.75));}
      name.textContent = `${source.name} · ${source.originalWidth}×${source.originalHeight}`;
    }

    renderAll() {
      VIEW_KEYS.forEach(view => this.renderSource(view));
      this.updateReadouts();
      this.renderStatus();
      this.renderCalibration();
      this.renderSegmentList();
      this.renderPassLedger();
      this.renderConnectionEditor();
      this.syncReferenceEditor();
      this.renderButtons();
    }

    calibrateReferences(announce = false) {
      this.calibration=calibrationForSources(this.sources,this.settings,this.intelligentAnalyses);
      this.renderCalibration(); VIEW_KEYS.forEach(view=>this.renderSource(view));
      if(announce){const score=Math.round((this.calibration.overall_score||0)*100);this.notify(`${this.calibration.view_count}-view calibration evaluated at ${score}% reference agreement. Mask bounds, known dimensions, and view proportions are now linked in object space.`);}
      return this.calibration;
    }

    renderCalibration() {
      const el=byId("imageForgeAlignmentReport"); if(!el)return;
      const cal=this.calibration||{views:{},overall_score:0,view_count:0,scale:{state:"unresolved"},region_agreement:{}};
      if(!cal.view_count){el.innerHTML="<strong>NOT REGISTERED</strong><span>Load references, set each reference scope, and refine the masks.</span>";return;}
      const score=Math.round((cal.registration_score??cal.overall_score??0)*100);
      const rows=VIEW_KEYS.filter(v=>cal.views[v]).map(v=>{const row=cal.views[v];return `${v.toUpperCase()} ${Math.round(row.score*100)}% · ${String(row.scope).toUpperCase()}/${String(row.region).toUpperCase()}`}).join(" · ");
      const regionRows=Object.entries(cal.region_agreement||{}).map(([region,row])=>row.score==null?`${region.toUpperCase()} FRONT ONLY`:`${region.toUpperCase()} ${Math.round(row.score*100)}%`).join(" · ");
      const landmarkRows=(cal.landmark_registration||[]).filter(row=>row.shared).map(row=>`${row.view.toUpperCase()} LANDMARKS ${Math.round((row.score||0)*100)}% (${row.shared})`).join(" · ");
      const relative=relativeShapeFromReferences(this.sources),ownerRows=VIEW_KEYS.map(view=>[view,cleanManualEvidencePoints(this.sources[view]?.manualEvidencePoints,view).length]).filter(row=>row[1]).map(row=>`${row[0].toUpperCase()} OWNER POINTS ${row[1]}`).join(" · ");
      const scaleLabel=cal.scale?.state==="resolved"?"SCALE RESOLVED":cal.scale?.state==="partially-resolved"?"SCALE PARTIAL":"SCALE UNRESOLVED";
      const structural=this.structuralAudit?` · STRUCTURE ${this.structuralAudit.registration_percent}%${this.structuralAudit.ready?" READY":" BLOCKED"}`:"";
      el.innerHTML=`<strong>${score}% REFERENCE READINESS${esc(structural)} · ${esc(scaleLabel)}${relative.interpreted?" · RELATIVE X/Y/Z ACTIVE":""}</strong><span>${esc(rows)}${regionRows?`<br>${esc(regionRows)}`:""}${landmarkRows?`<br>${esc(landmarkRows)}`:""}${ownerRows?`<br>${esc(ownerRows)}`:""}</span>`;
      el.classList.toggle("good",score>=75); el.classList.toggle("warn",score<55);
    }

    renderSegmentList() {
      const el=byId("imageForgeSegmentList"); if(!el)return; const analysis=this.intelligentAnalyses.front; const metrics=segmentationMetrics(analysis);
      if(!metrics.parts){el.innerHTML='<div class="forgeEmptyList">No structural segmentation yet. Choose <strong>ANALYZE STRUCTURE</strong> after all four references are loaded and aligned.</div>';return;}
      const failed=new Set((this.structuralAudit?.failures||[]).flatMap(row=>[row.part_id,row.connection_id?.split("--")[0],row.connection_id?.split("--")[1]]).filter(Boolean));
      const accepted=(analysis.components||[]).map((part,index)=>{const id=String(part.id||"");const state=failed.has(id)?"REVIEW CONNECTION":"PLACEMENT + CONNECTION OK";return `<div class="forgeSegmentRow${failed.has(id)?" structuralFail":""}"><b>${index+1}</b><span><strong>${esc(part.label||part.id||"Component")}</strong><small>${esc(id)} · ${esc(state)} · ${Math.round(clamp(part.confidence??.5,0,1)*100)}%</small></span></div>`;}).join("");
      const rejected=(analysis.rejected_components||[]).map(part=>`<div class="forgeSegmentRow" style="border-color:rgba(255,82,99,.55)"><b>!</b><span><strong>REJECTED · ${esc(part.label||part.id||"Component")}</strong><small>${esc(part.rejection_reason||"exterior assembly placement is inconsistent")}</small></span></div>`).join("");
      el.innerHTML=accepted+rejected;
    }

    renderPassLedger() {
      const el=byId("imageForgePassLedger");if(!el)return;
      if(!this.analysisPasses.length){el.innerHTML='<div class="forgeEmptyList">Eight structural review stages will appear here after two-pass Analyze Structure.</div>';return;}
      el.innerHTML=this.analysisPasses.map((pass,index)=>`<div class="forgePassRow ${esc(pass.status)}"><b>${index+1}</b><span><strong>${esc(pass.label)}</strong><small>${esc(pass.summary)} · ${esc(String(pass.truth_state||"unknown").toUpperCase())}</small></span><i>${esc(String(pass.status).toUpperCase())}</i></div>`).join("");
    }

    renderStatus() {
      const status = byId("imageForgeStatus");
      const uncertainty = byId("imageForgeUncertainty");
      if (!status || !uncertainty) return;
      if (!this.sources.front) {
        status.innerHTML = "<strong>Start with a front image.</strong> A transparent PNG, isolated product photo, sketch, blueprint, or logo works best.";
        uncertainty.textContent = "No model exists yet.";
        return;
      }
      const count = VIEW_KEYS.filter(view => this.sources[view]).length;
      const brush = this.brushMode === "add" ? "paint object" : this.brushMode === "remove" ? "remove background" : "return pixels to automatic interpretation";
      const assumptionLabel = this.settings.mode === "form" ? String(this.settings.assumption || "rounded_volume").replace(/_/g, " ") : this.settings.mode;
      if (this.reconstructionMode === "segmented" && this.analysisReady) {
        const metrics=segmentationMetrics(this.intelligentAnalyses.front);
        status.innerHTML = `<strong>${esc(this.settings.name || "Image-Derived Concept")}</strong><br>STRUCTURAL REVIEW · ${metrics.parts} anterior + ${this.intelligentAnalyses.back?.components?.length||0} posterior components · ${this.structuralAudit?.registration_percent||0}% DIGITAL ANCHOR REGISTRATION · BUILD READY.`;
        uncertainty.textContent = "Front/Back placement and every parent/child connection passed; human-fit and articulation order were checked without generating an occupant mesh; independently visible Side/Top components supplied depth support. Occluded identities remained unknown. This is digital evidence registration, not proof of physical fit or manufacturing accuracy.";
        return;
      }
      if(this.reconstructionMode==="segmented"&&this.structuralAudit&&!this.analysisReady){
        status.innerHTML=`<strong>${esc(this.settings.name||"Image-Derived Concept")}</strong><br>STRUCTURAL REVIEW · ${this.structuralAudit.registration_percent}% DIGITAL ANCHOR REGISTRATION · ${this.structuralAudit.failures.length} CONFLICT${this.structuralAudit.failures.length===1?"":"S"} · BUILD BLOCKED.`;
        const connectionFailures=this.connectionRows().filter(row=>!row.passed).length;
        uncertainty.textContent=connectionFailures?`${connectionFailures} exact parent/child link${connectionFailures===1?" is":"s are"} unresolved. Open CONFIRM CONNECTIONS, select each link, and place its intended human-fit/articulation center through the visible armor in Front and Back. The occupant remains reasoning context and is never generated as mesh.`:"Use Edit Active Reference or Add + Label Points to correct the named evidence conflict, then re-analyze.";
        return;
      }
      if (this.reconstructionMode === "intelligent" && this.intelligentAssembly) {
        status.innerHTML = `<strong>${esc(this.settings.name || "Image-Derived Concept")}</strong><br>INTELLIGENT ASSEMBLY · ${esc(this.intelligentAssembly.components.length)} separately interpreted components · active reference: ${esc(this.activeView)}.`;
        uncertainty.textContent = "Visible component outlines are grounded in the selected reference image. Thickness, hidden surfaces, rear geometry, fit, and internal structure remain inferred until supported by additional views or measurements.";
        return;
      }
      status.innerHTML = `<strong>${esc(this.settings.name || "Image-Derived Concept")}</strong><br>ROUGH VISUAL HULL · local silhouette/depth preview only. For complex subjects, use INTELLIGENT RECONSTRUCTION. Interpretation: ${esc(assumptionLabel)} · active mask: ${esc(this.activeView)} · brush will ${esc(brush)}.`;
      if (this.settings.mode === "form" && this.settings.assumption === "flat_extrusion") {
        uncertainty.textContent = "The visible outline is evidence; the entire hidden depth is assumed constant. Measure depth before manufacturing.";
      } else if (this.settings.mode === "form" && this.settings.assumption === "rotational_form") {
        uncertainty.textContent = "The profile is revolved around a vertical axis. This is valid only when the real object is approximately rotationally symmetric.";
      } else if (count === 1) uncertainty.textContent = "The back and side depth are extrapolated from one view. Add side or top references to constrain them.";
      else if (count === 2) uncertainty.textContent = "Two silhouettes constrain the form; the missing third axis remains inferred.";
      else if(count===4) uncertainty.textContent = "Front, back, side, and top evidence are loaded. Analyze Structure will compare placement and connections in repeated passes.";
      else uncertainty.textContent = "Four-view structural reconstruction needs Front, Back, Side, and Top. Hidden detail and scale still require measurement.";
    }

    renderButtons() {
      const intelligentButton = byId("imageForgeIntelligent");
      if (intelligentButton) {
        intelligentButton.disabled = this.intelligentBusy || !this.sources.front;
        intelligentButton.textContent = this.intelligentBusy ? "STRUCTURAL PASSES…" : (this.structuralAudit ? "RE-ANALYZE STRUCTURE" : "ANALYZE STRUCTURE");
      }
      const pendingCorrections=this.correctionCounts().pending>0;
      const failedConnections=this.connectionRows().filter(row=>!row.passed).length,connectionButton=byId("imageForgeConnectionTool");
      if(connectionButton){connectionButton.textContent=failedConnections?`CONFIRM CONNECTIONS (${failedConnections})`:this.connectionRows().length?"CONNECTIONS ✓":"CONFIRM CONNECTIONS";connectionButton.classList.toggle("needs-review",failedConnections>0);}
      const buildButton=byId("imageForgeBuild3D"); if(buildButton){buildButton.disabled=this.intelligentBusy||pendingCorrections||!this.analysisReady||Number(this.structuralAudit?.registration_percent||0)!==100;buildButton.textContent=this.reconstructionMode==="intelligent"?"REBUILD 3D":"BUILD 3D";buildButton.title=pendingCorrections?"Owner corrections changed the evidence. Choose TEACH + REANALYZE before Build 3D.":this.analysisReady?"All digital placement and connection checks passed.":`Blocked until structural registration reaches 100%. Current: ${Number(this.structuralAudit?.registration_percent||0)}%.`;}
      const hasFront = Boolean(this.sources.front);
      if (byId("imageForgeGenerate")) byId("imageForgeGenerate").disabled = !hasFront;
      if (byId("imageForgeExportStl")) byId("imageForgeExportStl").disabled = !this.currentMesh || !resolveScaleFromReferences(this.sources,this.settings).complete;
      if (byId("imageForgeExportProject")) byId("imageForgeExportProject").disabled = !hasFront;
      if (byId("imageForgeCommit")) byId("imageForgeCommit").disabled = !this.currentMesh;
      if (byId("imageForgeUndo")) byId("imageForgeUndo").disabled = this.historyIndex <= 0;
      if (byId("imageForgeRedo")) byId("imageForgeRedo").disabled = this.historyIndex < 0 || this.historyIndex >= this.history.length - 1;
      if (byId("imageForgeResetMask")) byId("imageForgeResetMask").disabled = !this.sources[this.activeView];
      for(const id of ["imageForgeInspect3D","imageForgeInspect3DFooter"]){const button=byId(id);if(button)button.disabled=!this.generated||!this.currentMesh;}
      this.renderGuidanceState();
    }

    handleCanvasPointerDown(view,event) {
      if(this.interactionMode==="anchors")return this.startAnchorGesture(view,event);
      if(this.interactionMode==="identify")return this.startEvidencePointGesture(view,event);
      if(this.interactionMode==="connections")return this.startConnectionPointGesture(view,event);
      if(this.interactionMode==="transform")return;
      this.startBrush(view,event);
    }

    handleCanvasPointerMove(view,event) {
      if(this.interactionMode==="anchors")return this.moveAnchorGesture(view,event);
      if(this.interactionMode==="identify")return this.moveEvidencePointGesture(view,event);
      if(this.interactionMode==="connections")return this.moveConnectionPointGesture(view,event);
      if(this.interactionMode==="transform")return;
      this.moveBrush(view,event);
    }

    handleCanvasPointerUp(view,event) {
      if(this.anchorGesture)return this.endAnchorGesture(view,event);
      if(this.evidencePointGesture)return this.endEvidencePointGesture(view,event);
      if(this.connectionPointGesture)return this.endConnectionPointGesture(view,event);
      if(this.interactionMode==="transform")return;
      this.endBrush(view,event);
    }

    startBrush(view, event) {
      const source = this.sources[view];
      if (!source) return;
      this.setActiveView(view);
      const canvas = event.currentTarget;
      canvas.setPointerCapture(event.pointerId);
      this.strokeActive = true;
      this.paint(view, event);
      event.preventDefault();
    }

    moveBrush(view, event) {
      if (!this.strokeActive || !this.sources[view]) return;
      this.paint(view, event);
      event.preventDefault();
    }

    endBrush(view, event) {
      if (!this.strokeActive) return;
      this.strokeActive = false;
      try { event.currentTarget.releasePointerCapture(event.pointerId); } catch (_) {}
      this.recomputeMask(view);
      this.clearIntelligentAnalysis();
      this.pushHistory();
      this.calibrateReferences(false);
      this.renderAll();
    }

    paint(view, event) {
      const source = this.sources[view];
      const canvas = event.currentTarget;
      const rect = canvas.getBoundingClientRect();
      const x = (event.clientX - rect.left) / rect.width * source.width;
      const y = (event.clientY - rect.top) / rect.height * source.height;
      const radius = Math.max(1, this.brushSize / rect.width * source.width);
      const minX = Math.max(0, Math.floor(x - radius));
      const maxX = Math.min(source.width - 1, Math.ceil(x + radius));
      const minY = Math.max(0, Math.floor(y - radius));
      const maxY = Math.min(source.height - 1, Math.ceil(y + radius));
      const value = this.brushMode === "add" ? 1 : this.brushMode === "remove" ? -1 : 0;
      for (let yy = minY; yy <= maxY; yy += 1) {
        for (let xx = minX; xx <= maxX; xx += 1) {
          if (Math.hypot(xx - x, yy - y) <= radius) source.overrides[yy * source.width + xx] = value;
        }
      }
      source.mask = applyOverrides(source, source.automaticMask);
      this.renderSource(view);
    }

    resetActiveMask() {
      const source = this.sources[this.activeView];
      if (!source) return;
      source.overrides.fill(0);
      this.recomputeMask(this.activeView);
      this.clearIntelligentAnalysis();
      this.pushHistory();
      this.calibrateReferences(false);
      this.notify(`${this.activeView[0].toUpperCase()+this.activeView.slice(1)} mask returned to automatic interpretation. Existing semantic segmentation was invalidated so stale boundaries cannot be reused.`);
    }

    pushHistory() {
      const snapshot = {
        settings: JSON.parse(JSON.stringify(this.settings)),
        brushSize: this.brushSize,
        activeView: this.activeView,
        overrides: {}, maskSettings:{}, referenceTransforms:{}, referenceHistories:{}, manualLandmarks:{}, manualEvidencePoints:{}, autoLandmarks:{}
      };
      for (const view of VIEW_KEYS) if (this.sources[view]) { snapshot.overrides[view] = Array.from(this.sources[view].overrides); snapshot.maskSettings[view]=JSON.parse(JSON.stringify(this.sources[view].maskSettings||{}));snapshot.referenceTransforms[view]=JSON.parse(JSON.stringify(this.sources[view].referenceTransform||{}));snapshot.referenceHistories[view]=JSON.parse(JSON.stringify(this.sources[view].referenceHistory||{}));snapshot.manualLandmarks[view]=JSON.parse(JSON.stringify(this.sources[view].manualLandmarks||{}));snapshot.manualEvidencePoints[view]=JSON.parse(JSON.stringify(cleanManualEvidencePoints(this.sources[view].manualEvidencePoints,view)));snapshot.autoLandmarks[view]=JSON.parse(JSON.stringify(this.sources[view].autoLandmarks||{})); }
      if (this.historyIndex < this.history.length - 1) this.history = this.history.slice(0, this.historyIndex + 1);
      this.history.push(snapshot);
      this.historyIndex = this.history.length - 1;
      this.renderButtons();
    }

    restoreSnapshot(snapshot) {
      if (!snapshot) return;
      this.settings = JSON.parse(JSON.stringify(snapshot.settings));
      this.brushSize = snapshot.brushSize;
      this.activeView = snapshot.activeView;
      for (const view of VIEW_KEYS) {
        const source = this.sources[view];
        const stored = snapshot.overrides[view];
        if (source && stored && stored.length === source.overrides.length) source.overrides.set(stored);
        if (source && snapshot.maskSettings?.[view]) source.maskSettings=JSON.parse(JSON.stringify(snapshot.maskSettings[view]));
        if (source && snapshot.referenceTransforms?.[view]) source.referenceTransform=JSON.parse(JSON.stringify(snapshot.referenceTransforms[view]));
        if (source && snapshot.referenceHistories?.[view]) source.referenceHistory=JSON.parse(JSON.stringify(snapshot.referenceHistories[view]));
        if (source && snapshot.manualLandmarks?.[view]) source.manualLandmarks=JSON.parse(JSON.stringify(snapshot.manualLandmarks[view]));
        if (source && snapshot.manualEvidencePoints?.[view]) source.manualEvidencePoints=JSON.parse(JSON.stringify(snapshot.manualEvidencePoints[view]));
        if (source && snapshot.autoLandmarks?.[view]) source.autoLandmarks=JSON.parse(JSON.stringify(snapshot.autoLandmarks[view]));
      }
      this.syncFields();
      this.recomputeMasks();
      this.generate();
      this.renderAll();
    }

    undo() {
      if (this.historyIndex <= 0) return;
      this.historyIndex -= 1;
      this.restoreSnapshot(this.history[this.historyIndex]);
      this.notify("Image interpretation moved back one reversible step.");
    }

    redo() {
      if (this.historyIndex >= this.history.length - 1) return;
      this.historyIndex += 1;
      this.restoreSnapshot(this.history[this.historyIndex]);
      this.notify("Image interpretation moved forward one step.");
    }

    scheduleGenerate() {
      clearTimeout(this.renderTimer);
      this.renderTimer = setTimeout(() => this.generate({ quiet: true }), 180);
    }

    setDimensionFromViewport(parameter, value) {
      const map = { image_width_mm: "widthMm", image_height_mm: "heightMm", image_depth_mm: "depthMm" };
      const key = map[parameter];
      if (!key || !this.sources.front) return false;
      const numeric = Number(value);
      if(!Number.isFinite(numeric))return false;
      this.settings[key] = Math.max(key === "depthMm" ? 0.4 : 1, numeric);
      this.syncFields();
      if (!this.analysisReady) this.scheduleGenerate(); else this.calibrateReferences(false);
      clearTimeout(this.dimensionHistoryTimer);
      this.dimensionHistoryTimer = setTimeout(() => {
        this.pushHistory();
        this.notify(`${key === "widthMm" ? "Width" : key === "heightMm" ? "Height" : "Depth"} changed directly in the 3D viewport. The source image and prior interpretation remain reversible.`);
      }, 520);
      return true;
    }

    generate(options = {}) {
      try {
        if (!this.sources.front) throw new Error("Load a front image before generating a 3D draft.");
        if (this.reconstructionMode === "intelligent" && this.intelligentAnalyses.front) return this.generateIntelligent(options);
        this.settings.widthMm = Math.max(1, Number(this.settings.widthMm) || 1);
        this.settings.heightMm = Math.max(1, Number(this.settings.heightMm) || 1);
        this.settings.depthMm = Math.max(0.4, Number(this.settings.depthMm) || 0.4);
        this.settings.baseMm = Math.max(0.2, Number(this.settings.baseMm) || 0.2);
        this.settings.resolution = Math.max(12, Math.round(Number(this.settings.resolution) || 12));
        this.recomputeMasks();
        let result;
        if (this.settings.mode === "relief") result = generateReliefMesh(this.sources, this.settings);
        else if (this.settings.mode === "linework") result = generateLineworkMesh(this.sources, this.settings);
        else if (this.settings.assumption === "rotational_form") result = generateRotationalMesh(this.sources, this.settings);
        else result = generateFormMesh(this.sources, this.settings);
        this.reconstructionMode = "visual_hull";
        this.intelligentAssembly = null;
        this.currentMesh = result.mesh;
        this.currentStats = { ...result.stats, truth_state: "rough_visual_hull", reconstruction_mode: "visual_hull" };
        const viewportStats = this.viewport.setCustomMesh(result.mesh, {
          semanticId: "image.interpretation",
          label: this.settings.name || "Image-Derived 3D Draft",
          color: this.settings.mode === "linework" ? [0.36,0.55,0.82,1] : this.settings.mode === "relief" ? [0.55,0.42,0.72,1] : [0.20,0.62,0.55,1],
          metadata: { version: VERSION, settings: JSON.parse(JSON.stringify(this.settings)), stats: this.currentStats },
          parameters: {
            image_width_mm: this.settings.widthMm,
            image_height_mm: this.settings.heightMm,
            image_depth_mm: this.settings.depthMm
          }
        });
        this.generated = true;
        this.onModeChange({ active: true, generated: true, forge: this, stats: { ...this.currentStats, ...viewportStats } });
        this.renderAll();
        if (!options.quiet) this.notify(`ROUGH VISUAL HULL generated from ${result.stats.method}. For complex subjects use INTELLIGENT RECONSTRUCTION before judging the model.`);
      } catch (error) {
        this.notify(error.message, true);
      }
    }

    exportStl() {
      if (!this.currentMesh) return this.notify("Generate an image-derived 3D draft before exporting STL.", true);
      const scale=resolveScaleFromReferences(this.sources,this.settings);
      if(!scale.complete)return this.notify("STL export is blocked because real scale is not fully resolved. Add a trusted measurement and full-object references for the remaining axes before manufacturing export.",true);
      const safeName = String(this.settings.name || "continuum-image-draft").trim().replace(/[^a-z0-9_-]+/gi, "-").replace(/^-+|-+$/g, "") || "continuum-image-draft";
      downloadBlob(stlBlob(this.currentMesh, safeName), `${safeName}-INFERRED-DRAFT.stl`);
      this.notify("Draft STL exported locally. No printer was contacted. Verify dimensions, watertightness, material, and loads before fabrication.");
    }

    exportInterpretation() {
      if (!this.sources.front) return;
      const payload = {
        format: "sentra.continuum.image-interpretation.v1",
        version: VERSION,
        created_at: new Date().toISOString(),
        truth_state: "inferred",
        warning: "This package records a visual extrapolation, not measured or engineering-verified geometry.",
        settings: JSON.parse(JSON.stringify(this.settings)),
        sources: {},
        mesh_summary: this.currentMesh ? {
          vertices: this.currentMesh.positions.length / 3,
          triangles: this.currentMesh.indices.length / 3,
          bounds_mm: this.currentMesh.bounds
        } : null,
        interpretation_stats: this.currentStats,
        reconstruction_mode: this.reconstructionMode,
        visual_decomposition: this.intelligentAnalyses.front ? JSON.parse(JSON.stringify(this.intelligentAnalyses)) : null,
        component_summary: this.intelligentAssembly ? this.intelligentAssembly.components.map(item => ({ id:item.id,label:item.label,category:item.category,confidence:item.confidence,truth_state:item.truth_state,depth_mm:item.depth_mm })) : [],
        reference_calibration: JSON.parse(JSON.stringify(this.calibration||{})),
        segmentation_ready: Boolean(this.analysisReady),
        permanent_continuum_learning: { model_version:Number(this.permanentLearning?.model_version||0), permanent_storage:Boolean(this.permanentLearning?.permanent_storage), learned_priors_applied:Object.fromEntries(VIEW_KEYS.map(view=>[view,[...(this.sources[view]?.learnedPriorIds||[])]])), remote_sentra_model_weights_changed:false }
        ,structural_audit: this.structuralAudit ? JSON.parse(JSON.stringify(this.structuralAudit)) : null
        ,analysis_passes: JSON.parse(JSON.stringify(this.analysisPasses||[]))
      };
      for (const view of VIEW_KEYS) {
        const source = this.sources[view];
        if (!source) continue;
        payload.sources[view] = {
          filename: source.name,
          mime: source.mime,
          original_pixels: [source.originalWidth, source.originalHeight],
          working_pixels: [source.width, source.height],
          thumbnail_data_url: source.thumbnail,
          mask_rle: encodeMaskRle(source.mask),
          object_bounds: source.objectBounds || maskBounds(source.mask,source.width,source.height),
          mask_settings: JSON.parse(JSON.stringify(source.maskSettings||{})),
          reference_scope: source.scope,
          covered_region: source.region,
          projection_class: source.projection
          ,reference_transform: JSON.parse(JSON.stringify(source.referenceTransform||{}))
          ,manual_landmarks: JSON.parse(JSON.stringify(source.manualLandmarks||{}))
          ,manual_evidence_points: JSON.parse(JSON.stringify(cleanManualEvidencePoints(source.manualEvidencePoints,view)))
          ,learning_recorded_at: source.guidanceLearnedAt||null
          ,original_preserved: true
        };
      }
      const safeName = String(this.settings.name || "continuum-image-draft").trim().replace(/[^a-z0-9_-]+/gi, "-").replace(/^-+|-+$/g, "") || "continuum-image-draft";
      downloadBlob(new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" }), `${safeName}.continuum-image.json`);
      this.notify("The local image-interpretation package was saved with its assumptions and inferred-truth label.");
    }

    inspectorHtml() {
      const count = VIEW_KEYS.filter(view => this.sources[view]).length;
      const stats = this.currentStats;
      const sourceList = VIEW_KEYS.filter(view => this.sources[view]).map(view => `${view.toUpperCase()}: ${esc(this.sources[view].name)}`).join("<br>") || "No source image loaded.";
      const intelligent = this.reconstructionMode === "intelligent" && this.intelligentAssembly;
      const stateLabel = intelligent ? `STRUCTURAL ASSEMBLY · ${this.intelligentAssembly.components.length} MANIPULABLE COMPONENTS · ${Number(stats?.reprojection_passed_components||0)} REPROJECT PASSED · ${Number(stats?.reprojection_review_components||0)+Number(stats?.reprojection_needs_work_components||0)} REVIEW` : this.analysisReady ? `100% DIGITAL ANCHOR REGISTRATION · ${this.intelligentAnalyses.front?.components?.length||0} COMPONENTS` : this.structuralAudit ? `${this.structuralAudit.registration_percent}% REGISTRATION · BUILD BLOCKED` : "ROUGH VISUAL HULL";
      const scale=resolveScaleFromReferences(this.sources,this.settings),relative=relativeShapeFromReferences(this.sources); const relativeValue=axis=>axis==="height"?1:axis==="width"?relative.width_to_height:relative.depth_to_height,dim=(axis)=>scale[axis]?`${Number(scale[axis]).toFixed(2)} mm${scale.axes?.[axis]==="measured"?" measured":" derived"}`:relativeValue(axis)?`${Number(relativeValue(axis)).toFixed(3)} × HEIGHT · RELATIVE`:"UNRESOLVED",scaleLabel=scale.state==="unresolved"&&relative.interpreted?"UNRESOLVED mm · RELATIVE SHAPE ACTIVE":String(scale.state||"unresolved").toUpperCase();
      return `<div class="imageInspectorCard"><strong>${esc(this.settings.name || "Image-Derived Concept")}</strong><span>${esc(stateLabel)}</span><p>${sourceList}</p></div>
        <div class="imageInspectorGrid"><div><span>Method</span><strong>${esc(stats?.method || this.settings.mode)}</strong></div><div><span>Views</span><strong>${count}</strong></div><div><span>Width</span><strong>${esc(dim("width"))}</strong></div><div><span>Height</span><strong>${esc(dim("height"))}</strong></div><div><span>Depth</span><strong>${esc(dim("depth"))}</strong></div><div><span>Scale</span><strong>${esc(scaleLabel)}</strong></div><div><span>Reprojection</span><strong>${intelligent?`${Number(stats?.reprojection_passed_components||0)} PASS · ${Number(stats?.reprojection_review_components||0)} REVIEW · ${Number(stats?.reprojection_needs_work_components||0)} NEEDS WORK`:"NOT RUN"}</strong></div><div><span>Depth authority</span><strong>${stats?.component_local_visual_hull?"COMPONENT-LOCAL SIDE/TOP INTERSECTION":"NOT BUILT"}</strong></div></div>
        <div class="lockedCard"><strong>Truth boundary.</strong><br>Pixels can suggest form, but they cannot prove hidden geometry, scale, wall thickness, material, tolerances, or strength. Add measured dimensions and more viewpoints before treating this as a manufacturing candidate.</div>`;
    }
  }

  global.ContinuumImageForgeDiagnostics = { maskBounds, regionCrop, remapAnalysisFromCrop, analysisToObjectSpace, calibrationForSources, segmentationMetrics, normalizeReferenceMeta, sourceSupportsRegion, sourceRegistrationReadiness, resolveScaleFromReferences, relativeShapeFromReferences, reconstructionDimensions, cleanManualEvidencePoints, ownerEvidenceGroups, ownerConfirmedComponentAnalysis, mergeOwnerConfirmedComponents, evidenceAxisLabels, broadRegionForPart, regionAgreement, landmarkRegistration, semanticSideForPart, semanticPlacementCheck, semanticPlacementIntegrity, consensusAnalysis, landmarkConsensus, secondaryPlacementAgreement, localStructuralRegionAnalysis, recoveredStructuralRegion, mergeObservedAndRecovered, recoveryAnchorDefinition, maskBoundsAlongAnchors, anchorBoundedRecoveryAnalysis, passAllowsPart, maskedHorizontalSpan, maskedVerticalSpan, globalSideEnvelopeEvidence, globalTopEnvelopeEvidence, localSideDepthEvidence, localTopDepthEvidence, extractDetailCurves, attachSurfaceDetailEvidence, localFrontLandmarks, localBackLandmarks, localSideLandmarks, localTopLandmarks, landmarkAuthorityForView, anatomicalRegionCrop, normalizeForgeWindowLayout, sourceCorrectionSignature, sourceLearningContext };
  global.ContinuumImageForge = ContinuumImageForge;
})(window);
