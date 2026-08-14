(function(global){
"use strict";
const VERSION="3.9.5-contour-safe-bidirectional-blueprints";
const EPS=1e-8;
const SECTION_COUNT=56;
const SECTION_SAMPLES=56;
const PROFILE_SAMPLES=56;
const SURFACE_STATIONS=56;
const SURFACE_RING_SAMPLES=8;
const MAX_DEPTH_RATIO=Number.POSITIVE_INFINITY;
const clamp=(v,a,b)=>Math.max(a,Math.min(b,Number(v)||0));
const finiteArray=a=>Array.isArray(a)&&a.every(Number.isFinite);
const stableMedian=values=>{const rows=(values||[]).map(Number).filter(Number.isFinite).sort((a,b)=>a-b);if(!rows.length)return 0;const middle=Math.floor(rows.length/2);return rows.length%2?rows[middle]:(rows[middle-1]+rows[middle])/2;};
const canonicalLabel=v=>String(v||"").toLowerCase().replace(/[^a-z0-9]+/g," ").trim();
const canonicalId=v=>String(v||"").toLowerCase().replace(/[^a-z0-9]+/g,"-").replace(/^-+|-+$/g,"");
function transformConfig(value){const t=value&&typeof value==="object"?value:{},positive=value=>Number.isFinite(Number(value))&&Number(value)>EPS?Number(value):1,rotation=Number.isFinite(Number(t.rotateDeg))?Number(t.rotateDeg):0;return{translateX:Number.isFinite(Number(t.translateX))?Number(t.translateX):0,translateY:Number.isFinite(Number(t.translateY))?Number(t.translateY):0,scaleX:positive(t.scaleX),scaleY:positive(t.scaleY),rotateDeg:((rotation%360)+360)%360,flipX:t.flipX===true};}
function transformedAxisExtent(value,axis){const t=transformConfig(value),r=t.rotateDeg*Math.PI/180,c=Math.abs(Math.cos(r)),s=Math.abs(Math.sin(r));return axis==="x"?t.scaleX*c+t.scaleY*s:t.scaleX*s+t.scaleY*c;}
function transformPoint2(point,value){const t=transformConfig(value),sign=t.flipX?-1:1,radians=t.rotateDeg*Math.PI/180,cos=Math.cos(radians),sin=Math.sin(radians),x=(Number(point[0])-.5)*t.scaleX*sign,y=(Number(point[1])-.5)*t.scaleY;return[.5+x*cos-y*sin+t.translateX,.5+x*sin+y*cos+t.translateY];}
function transformPart(part,value){
  const out={...(part||{})},corners=[];if(part?.bbox){const b=part.bbox;corners.push([b.x,b.y],[b.x+b.w,b.y],[b.x+b.w,b.y+b.h],[b.x,b.y+b.h]);}
  if(corners.length){const pts=corners.map(p=>transformPoint2(p,value)),xs=pts.map(p=>p[0]),ys=pts.map(p=>p[1]);out.bbox={x:Math.min(...xs),y:Math.min(...ys),w:Math.max(EPS,Math.max(...xs)-Math.min(...xs)),h:Math.max(EPS,Math.max(...ys)-Math.min(...ys))};}
  if(Array.isArray(part?.outline))out.outline=part.outline.map(p=>transformPoint2(p,value));
  if(Array.isArray(part?.detail_curves))out.detail_curves=part.detail_curves.map(row=>(Array.isArray(row)?row:row?.points||[]).map(p=>transformPoint2(p,value)));
  return out;
}
function cleanOutline(part){
  const raw=Array.isArray(part?.outline)&&part.outline.length>=3?part.outline:null;
  if(raw){const pts=raw.map(p=>[Number(p[0]),Number(p[1])]).filter(p=>finiteArray(p));if(pts.length>=3)return pts;}
  const b=part?.bbox||{x:.4,y:.4,w:.2,h:.2};
  return [[b.x,b.y],[b.x+b.w,b.y],[b.x+b.w,b.y+b.h],[b.x,b.y+b.h]].map(p=>p.map(Number)).filter(finiteArray);
}
function polygonArea(points){let a=0;for(let i=0,j=points.length-1;i<points.length;j=i++)a+=points[j][0]*points[i][1]-points[i][0]*points[j][1];return a*.5;}
function centroid2(points){
  let a=0,cx=0,cy=0;
  for(let i=0,j=points.length-1;i<points.length;j=i++){const f=points[j][0]*points[i][1]-points[i][0]*points[j][1];a+=f;cx+=(points[j][0]+points[i][0])*f;cy+=(points[j][1]+points[i][1])*f;}
  if(Math.abs(a)<EPS){const s=points.reduce((o,p)=>[o[0]+p[0],o[1]+p[1]],[0,0]);return[s[0]/points.length,s[1]/points.length];}
  a*=.5;return[cx/(6*a),cy/(6*a)];
}
function sampleClosedOutline(points,count){
  let poly=(points||[]).map(p=>[Number(p[0]),Number(p[1])]).filter(finiteArray);if(poly.length<3)return[];
  if(polygonArea(poly)<0)poly=poly.slice().reverse();
  let start=0;for(let i=1;i<poly.length;i++)if(poly[i][1]<poly[start][1]||poly[i][1]===poly[start][1]&&poly[i][0]<poly[start][0])start=i;
  poly=poly.slice(start).concat(poly.slice(0,start));
  const lengths=[],total=poly.reduce((sum,p,i)=>{const q=poly[(i+1)%poly.length],d=Math.hypot(q[0]-p[0],q[1]-p[1]);lengths.push(d);return sum+d;},0);
  if(total<EPS)return[];const out=[];let edge=0,walk=0;
  for(let i=0;i<count;i++){const target=i/count*total;while(edge<poly.length-1&&walk+lengths[edge]<target){walk+=lengths[edge];edge++;}const a=poly[edge],b=poly[(edge+1)%poly.length],t=(target-walk)/Math.max(EPS,lengths[edge]);out.push([a[0]+(b[0]-a[0])*t,a[1]+(b[1]-a[1])*t]);}
  return out;
}
function normalizedProfile(points){
  const bounds=polygonBounds2(points),width=Math.max(EPS,bounds.maxX-bounds.minX),height=Math.max(EPS,bounds.maxY-bounds.minY);return points.map(p=>[(p[0]-bounds.minX)/width,(p[1]-bounds.minY)/height]);
}
function orient2(a,b,c){return(b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0]);}
function strictSegmentsIntersect2(a,b,c,d){
  const abC=orient2(a,b,c),abD=orient2(a,b,d),cdA=orient2(c,d,a),cdB=orient2(c,d,b);return abC*abD<-EPS&&cdA*cdB<-EPS;
}
function connectorCrossings(front,rear){
  let crossings=0;for(let i=0;i<front.length;i++)for(let j=i+1;j<front.length;j++){if(Math.abs(i-j)<=1||Math.abs(i-j)>=front.length-1)continue;if(strictSegmentsIntersect2(front[i],rear[i],front[j],rear[j]))crossings++;}return crossings;
}
function alignClosedProfiles(frontPoints,rearPoints,count=PROFILE_SAMPLES){
  const sourceDirectionReversed=polygonArea(frontPoints||[])*polygonArea(rearPoints||[])<0,front=sampleClosedOutline(frontPoints,count),rearBase=sampleClosedOutline(rearPoints,count);if(front.length!==count||rearBase.length!==count)throw new Error("Front/Back contour correspondence requires two valid closed profiles.");
  const frontN=normalizedProfile(front),candidates=[];
  for(const direction of [1,-1])for(let shift=0;shift<count;shift++){
    const rear=Array.from({length:count},(_,i)=>rearBase[(shift+(direction===1?i:count-i))%count]),rearN=normalizedProfile(rear);let squared=0,maximum=0;for(let i=0;i<count;i++){const distance=Math.hypot(frontN[i][0]-rearN[i][0],frontN[i][1]-rearN[i][1]);squared+=distance*distance;maximum=Math.max(maximum,distance);}const crossings=connectorCrossings(frontN,rearN);candidates.push({rear,rearN,shift,direction,crossings,rms:Math.sqrt(squared/count),maximum,score:Math.sqrt(squared/count)+crossings*10});
  }
  candidates.sort((a,b)=>a.score-b.score||a.maximum-b.maximum);const best=candidates[0];return{front,rear:best.rear,correspondence:{source_direction_reversed:sourceDirectionReversed,reversed:sourceDirectionReversed||best.direction===-1,direction_tested:true,cyclic_shift:best.shift,root_mean_square_pair_distance:best.rms,maximum_pair_distance:best.maximum,crossed_connector_pairs:best.crossings}};
}
function posteriorOutline(part,back,count,transform){
  const hit=findMatch(part,back);if(!hit)return null;const transformed=transformPart(hit,transform);let outline=cleanOutline(transformed).map(p=>[1-p[0],p[1]]);if(outline.length<3)return null;if(polygonArea(outline)<0)outline.reverse();const sampled=sampleClosedOutline(outline,count);return sampled.length===count?{hit:transformed,outline:sampled}:null;
}
function mapPoint(p,width,height,z){return[(p[0]-.5)*width,(.5-p[1])*height,z];}
function findMatch(part,analysis){
  const rows=Array.isArray(analysis?.components)?analysis.components:[];
  const id=String(part?.id||"");let hit=rows.find(x=>id&&String(x?.id||"")===id);if(hit)return hit;
  const label=canonicalLabel(part?.label);return rows.find(x=>label&&canonicalLabel(x?.label)===label)||null;
}
function defaultDepthRatio(part){
  const key=canonicalLabel(`${part?.label||""} ${part?.category||""}`);
  if(/helmet|head/.test(key))return .18;
  if(/chest|torso/.test(key))return .24;
  if(/shoulder/.test(key))return .19;
  if(/abdomen|pelvis|waist/.test(key))return .20;
  if(/upper arm|forearm|gauntlet|thigh|shin|calf/.test(key))return .13;
  if(/hand|boot|foot/.test(key))return .11;
  if(/knee|elbow/.test(key))return .10;
  return .12;
}
function sortedSections(rows,key="t"){
  return (Array.isArray(rows)?rows:[]).filter(r=>Number.isFinite(Number(r?.[key]))).map(r=>({...r,[key]:clamp(r[key],0,1)})).sort((a,b)=>a[key]-b[key]);
}
function interpolateSections(rows,t,valueKey,fallback){
  const s=sortedSections(rows);if(!s.length)return fallback;if(s.length===1)return Number.isFinite(Number(s[0][valueKey]))?Number(s[0][valueKey]):fallback;
  t=clamp(t,0,1);if(t<=s[0].t)return Number.isFinite(Number(s[0][valueKey]))?Number(s[0][valueKey]):fallback;if(t>=s[s.length-1].t)return Number.isFinite(Number(s[s.length-1][valueKey]))?Number(s[s.length-1][valueKey]):fallback;
  for(let i=1;i<s.length;i++)if(t<=s[i].t){const a=s[i-1],b=s[i],den=Math.max(EPS,b.t-a.t),u=(t-a.t)/den,av=Number(a[valueKey]),bv=Number(b[valueKey]);if(Number.isFinite(av)&&Number.isFinite(bv))return av+(bv-av)*u;if(Number.isFinite(av))return av;if(Number.isFinite(bv))return bv;}
  return fallback;
}
function depthRatio(part,side,top,transforms={}){
  const sideHit=findMatch(part,side),topHit=findMatch(part,top);
  const sideT=transformConfig(transforms.side),topT=transformConfig(transforms.top),values=[];
  if(Number.isFinite(Number(sideHit?.depth_ratio)))values.push(Number(sideHit.depth_ratio)*transformedAxisExtent(sideT,"x"));
  if(Number.isFinite(Number(topHit?.depth_ratio)))values.push(Number(topHit.depth_ratio)*transformedAxisExtent(topT,"y"));
  if(!values.length&&Number.isFinite(Number(part?.depth_ratio)))values.push(Number(part.depth_ratio));
  return clamp(values.length?values.reduce((a,b)=>a+b,0)/values.length:defaultDepthRatio(part),.025,MAX_DEPTH_RATIO);
}
function partLocalCoordinates(part,p){
  const b=part?.bbox||{x:0,y:0,w:1,h:1};
  return {x:clamp((p[0]-Number(b.x||0))/Math.max(EPS,Number(b.w||1)),0,1),y:clamp((p[1]-Number(b.y||0))/Math.max(EPS,Number(b.h||1)),0,1)};
}
function pointDepthEvidence(part,p,side,top,transforms={}){
  const sideT=transformConfig(transforms.side),topT=transformConfig(transforms.top),sideFactor=transformedAxisExtent(sideT,"x"),topFactor=transformedAxisExtent(topT,"y");
  const fallback=depthRatio(part,side,top,transforms),local=partLocalCoordinates(part,p),sideHit=findMatch(part,side),topHit=findMatch(part,top);
  const sideGlobal=!sideHit?.depth_sections&&Array.isArray(side?.global_envelope_evidence),topGlobal=!topHit?.lateral_sections&&Array.isArray(top?.global_envelope_evidence);
  const sideRows=sideHit?.depth_sections||side?.global_envelope_evidence,topRows=topHit?.lateral_sections||top?.global_envelope_evidence;
  const rawSideDepth=interpolateSections(sideRows,sideGlobal?clamp(p[1],0,1):local.y,"depth_ratio",Number(sideHit?.depth_ratio)),rawTopDepth=interpolateSections(topRows,topGlobal?clamp(p[0],0,1):local.x,"depth_ratio",Number(topHit?.depth_ratio));
  const sideDepth=Number.isFinite(rawSideDepth)?rawSideDepth*sideFactor:rawSideDepth,topDepth=Number.isFinite(rawTopDepth)?rawTopDepth*topFactor:rawTopDepth;
  const key=canonicalLabel(`${part?.id||""} ${part?.label||""} ${part?.category||""}`),topEnvelopeCanShape=/helmet|head|chest|torso|shoulder|upper arm|upper-arm|elbow|forearm|gauntlet|hand|abdomen/.test(key);
  const vals=[[fallback,.18]];
  if(Number.isFinite(sideDepth))vals.push([clamp(sideDepth,.025,MAX_DEPTH_RATIO),sideGlobal ? .62 : .82]);
  if(Number.isFinite(topDepth)&&(!topGlobal||topEnvelopeCanShape))vals.push([clamp(topDepth,.025,MAX_DEPTH_RATIO),topGlobal ? .46 : .58]);
  const w=vals.reduce((s,x)=>s+x[1],0),ratio=vals.reduce((s,x)=>s+x[0]*x[1],0)/Math.max(EPS,w);
  const sideCenterRaw=interpolateSections(sideRows,sideGlobal?clamp(p[1],0,1):local.y,"center_offset",0),topCenterRaw=interpolateSections(topRows,topGlobal?clamp(p[0],0,1):local.x,"center_offset",0),sideCos=Math.cos(sideT.rotateDeg*Math.PI/180),topCos=Math.cos(topT.rotateDeg*Math.PI/180),sideCenter=(Number(sideCenterRaw)||0)*sideT.scaleX*sideCos*(sideT.flipX?-1:1)+sideT.translateX,topCenter=(Number(topCenterRaw)||0)*topT.scaleY*topCos+topT.translateY;
  const topCenterWeight=topGlobal&&!topEnvelopeCanShape?0:(topGlobal ? .12 : .32),sideCenterWeight=Number.isFinite(sideCenter)?1:0,rawCenter=(sideCenter*sideCenterWeight+topCenter*topCenterWeight)/Math.max(EPS,sideCenterWeight+topCenterWeight),center=Number.isFinite(rawCenter)?rawCenter:0;
  return {ratio:clamp(ratio,.025,MAX_DEPTH_RATIO),center,side_component_evidence:Boolean(sideHit),top_component_evidence:Boolean(topHit),side_envelope_evidence:sideGlobal,top_envelope_evidence:topGlobal&&topEnvelopeCanShape};
}
function shellScale(part,zn){
  const key=canonicalLabel(`${part?.label||""} ${part?.category||""}`),a=Math.abs(zn)/.5;
  let edge=.66;
  if(/helmet|shoulder|knee|elbow|boot|hand/.test(key))edge=.49;
  else if(/chest|torso|abdomen|pelvis|plate/.test(key))edge=.73;
  else if(/upper arm|forearm|gauntlet|thigh|shin|calf/.test(key))edge=.58;
  const smooth=1-Math.pow(clamp(a,0,1),1.7)*(1-edge);
  return clamp(smooth,.42,1);
}
function sectionLevels(){return Array.from({length:SECTION_COUNT},(_,i)=>-.5+i/(SECTION_COUNT-1));}
function polygonBounds2(points){const xs=points.map(p=>Number(p[0])),ys=points.map(p=>Number(p[1]));return{minX:Math.min(...xs),maxX:Math.max(...xs),minY:Math.min(...ys),maxY:Math.max(...ys)};}
function scanlineSpan(points,y){
  const xs=[];for(let i=0,j=points.length-1;i<points.length;j=i++){const a=points[j],b=points[i],ay=Number(a[1]),by=Number(b[1]);if((ay<=y&&by>y)||(by<=y&&ay>y)){const delta=by-ay,t=(y-ay)/(Math.abs(delta)<EPS?(delta<0?-EPS:EPS):delta),x=Number(a[0])+(Number(b[0])-Number(a[0]))*t;if(Number.isFinite(x))xs.push(x);}}
  xs.sort((a,b)=>a-b);if(xs.length<2)return null;let best=null;for(let i=0;i+1<xs.length;i+=2){const row={min:xs[i],max:xs[i+1]};if(!best||row.max-row.min>best.max-best.min)best=row;}return best?{...best,center:(best.min+best.max)/2,half:Math.max(EPS,(best.max-best.min)/2)}:null;
}
function crossSectionExponent(part){const key=canonicalLabel(`${part?.id||""} ${part?.label||""} ${part?.category||""}`);if(/chest|torso|abdomen|pelvis|waist|plate/.test(key))return 5.2;if(/boot|foot|gauntlet|forearm/.test(key))return 3.8;if(/shoulder|knee|elbow/.test(key))return 3.4;if(/helmet|head/.test(key))return 3.0;return 2.8;}
function endSectionTaper(part,t){const key=canonicalLabel(`${part?.id||""} ${part?.label||""}`),edge=/chest|torso|abdomen|pelvis|plate/.test(key) ? .82 : (/shoulder|knee|elbow|helmet|head|boot|hand/.test(key) ? .64 : .70);return clamp(edge+(1-edge)*Math.pow(Math.sin(Math.PI*clamp(t,0,1)),.62),edge,1);}
function signedMeshVolume(mesh){let volume=0;for(let i=0;i<mesh.indices.length;i+=3){const ai=mesh.indices[i]*3,bi=mesh.indices[i+1]*3,ci=mesh.indices[i+2]*3,a=[mesh.positions[ai],mesh.positions[ai+1],mesh.positions[ai+2]],b=[mesh.positions[bi],mesh.positions[bi+1],mesh.positions[bi+2]],c=[mesh.positions[ci],mesh.positions[ci+1],mesh.positions[ci+2]];volume+=(a[0]*(b[1]*c[2]-b[2]*c[1])-a[1]*(b[0]*c[2]-b[2]*c[0])+a[2]*(b[0]*c[1]-b[1]*c[0]))/6;}return volume;}
function triangleArea(mesh,offset){const ids=[mesh.indices[offset],mesh.indices[offset+1],mesh.indices[offset+2]],p=ids.map(id=>mesh.positions.slice(id*3,id*3+3)),u=[p[1][0]-p[0][0],p[1][1]-p[0][1],p[1][2]-p[0][2]],v=[p[2][0]-p[0][0],p[2][1]-p[0][1],p[2][2]-p[0][2]];return Math.hypot(u[1]*v[2]-u[2]*v[1],u[2]*v[0]-u[0]*v[2],u[0]*v[1]-u[1]*v[0])*.5;}
function conformMeshWinding(mesh,core){
  const current=core.recalc(mesh),faceCount=current.indices.length/3,edgeMap=new Map(),adj=Array.from({length:faceCount},()=>[]),key=(a,b)=>`${Math.min(a,b)}:${Math.max(a,b)}`;
  for(let face=0;face<faceCount;face++){const tri=current.indices.slice(face*3,face*3+3);for(const [a,b] of [[tri[0],tri[1]],[tri[1],tri[2]],[tri[2],tri[0]]]){const k=key(a,b),rows=edgeMap.get(k)||[];rows.push({face,a,b});edgeMap.set(k,rows);}}
  for(const rows of edgeMap.values())if(rows.length===2){const same=rows[0].a===rows[1].a&&rows[0].b===rows[1].b;adj[rows[0].face].push([rows[1].face,same]);adj[rows[1].face].push([rows[0].face,same]);}
  const state=new Array(faceCount).fill(null);for(let seed=0;seed<faceCount;seed++){if(state[seed]!=null)continue;state[seed]=false;const queue=[seed];while(queue.length){const face=queue.shift();for(const [next,same] of adj[face]){const expected=Boolean(state[face])!==Boolean(same);if(state[next]==null){state[next]=expected;queue.push(next);}}}}
  const indices=current.indices.slice();for(let face=0;face<faceCount;face++)if(state[face]){const offset=face*3,temp=indices[offset+1];indices[offset+1]=indices[offset+2];indices[offset+2]=temp;}return core.recalc({positions:current.positions.slice(),indices});
}
function enforceClosedOutwardSolid(mesh,core,label="Component"){
  let solid=conformMeshWinding(mesh,core),signed=signedMeshVolume(solid);if(signed<0)solid=core.reverseNormals(solid);solid=core.recalc(solid);signed=signedMeshVolume(solid);
  const topology=core.topology(solid),bounds=core.bounds(solid),spans=bounds.max.map((value,index)=>Math.max(0,value-bounds.min[index])),boxVolume=spans[0]*spans[1]*spans[2],volume=Math.abs(signed),degenerate=Array.from({length:solid.indices.length/3},(_,i)=>triangleArea(solid,i*3)).filter(area=>area<1e-7).length,volumeRatio=boxVolume>EPS?volume/boxVolume:0;
  if(topology.boundaryEdges.length)throw new Error(`${label}: generated surface is open (${topology.boundaryEdges.length} boundary edges).`);if(topology.nonmanifoldEdges.length)throw new Error(`${label}: generated surface is non-manifold (${topology.nonmanifoldEdges.length} non-manifold edges).`);if(!(signed>EPS)||volumeRatio<.015)throw new Error(`${label}: generated surface has no safe enclosed volume.`);if(degenerate>Math.max(2,solid.indices.length/300))throw new Error(`${label}: generated surface contains too many collapsed faces.`);
  return{mesh:solid,signed_volume_mm3:signed,enclosed_volume_mm3:volume,bounding_volume_ratio:volumeRatio,boundary_edges:0,nonmanifold_edges:0,degenerate_triangles:degenerate,outward_winding:true,spans};
}
function enforceClosedDetailRail(mesh,core,label="Panel rail",expectedVolume=0){
  let solid=conformMeshWinding(mesh,core),signed=signedMeshVolume(solid);if(signed<0)solid=core.reverseNormals(solid);solid=core.recalc(solid);signed=signedMeshVolume(solid);
  const topology=core.topology(solid),volume=Math.abs(signed),expected=Math.max(0,Number(expectedVolume)||0),expectedRatio=expected>EPS?volume/expected:0,degenerate=Array.from({length:solid.indices.length/3},(_,i)=>triangleArea(solid,i*3)).filter(area=>area<1e-7).length;
  if(topology.boundaryEdges.length)throw new Error(`${label}: generated detail rail is open (${topology.boundaryEdges.length} boundary edges).`);
  if(topology.nonmanifoldEdges.length)throw new Error(`${label}: generated detail rail is non-manifold (${topology.nonmanifoldEdges.length} non-manifold edges).`);
  if(!(signed>EPS)||!(expected>EPS)||expectedRatio<.50||expectedRatio>1.50)throw new Error(`${label}: generated detail rail has no safe oriented enclosed volume.`);
  if(degenerate)throw new Error(`${label}: generated detail rail contains collapsed faces.`);
  return{mesh:solid,signed_volume_mm3:signed,enclosed_volume_mm3:volume,expected_volume_mm3:expected,expected_volume_ratio:expectedRatio,boundary_edges:0,nonmanifold_edges:0,degenerate_triangles:0,outward_winding:true};
}
function earClip2D(points){
  const n=points.length;if(n<3)return[];const order=polygonArea(points)>=0?1:-1,verts=points.map((_,i)=>i),out=[],cross=(a,b,c)=>(b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0]),inside=(p,a,b,c)=>{const c1=cross(a,b,p)*order,c2=cross(b,c,p)*order,c3=cross(c,a,p)*order;return c1>=-EPS&&c2>=-EPS&&c3>=-EPS;};
  for(let guard=0;verts.length>3&&guard<n*n*2;guard++){
    let clipped=false;for(let i=0;i<verts.length;i++){const ia=verts[(i-1+verts.length)%verts.length],ib=verts[i],ic=verts[(i+1)%verts.length],a=points[ia],b=points[ib],c=points[ic];if(cross(a,b,c)*order<=EPS)continue;if(verts.some(v=>v!==ia&&v!==ib&&v!==ic&&inside(points[v],a,b,c)))continue;out.push(ia,ib,ic);verts.splice(i,1);clipped=true;break;}if(!clipped)break;
  }
  if(verts.length===3)out.push(...verts);return out.length===(n-2)*3?out:[];
}
function bevelInsetRatio(part){const key=canonicalLabel(`${part?.id||""} ${part?.label||""} ${part?.category||""}`);if(/chest|torso|abdomen|pelvis|plate/.test(key))return .035;if(/helmet|head|shoulder|knee|elbow|boot|hand/.test(key))return .050;return .042;}
function insetProfile(points,amount){const center=centroid2(points);return points.map(p=>[center[0]+(p[0]-center[0])*(1-amount),center[1]+(p[1]-center[1])*(1-amount)]);}
function componentDepthAt(part,p,frontOutline,rearOutline,side,top,dimensions){
  const transforms=dimensions?.referenceTransforms||{},width=Math.max(1,Number(dimensions.widthMm)||120),overallDepth=Math.max(width*.04,Number(dimensions.depthMm)||width*.4),frontSpan=scanlineSpan(frontOutline,p[1]),rearSpan=scanlineSpan(rearOutline,p[1]),span=frontSpan||rearSpan,evidence=pointDepthEvidence(part,p,side,top,transforms),sectionWidth=Math.max(EPS,Math.max(frontSpan?.half||0,rearSpan?.half||0,span?.half||0)*2*width),minimumDepth=Math.max(.8,Math.min(width*.018,sectionWidth*.35)),fullDepth=Math.max(minimumDepth,width*evidence.ratio),centerZ=evidence.center*overallDepth;
  return{...evidence,fullDepth,halfDepth:Math.max(.4,fullDepth*.5),centerZ,frontZ:centerZ+Math.max(.4,fullDepth*.5),backZ:centerZ-Math.max(.4,fullDepth*.5),sectionWidth,center_units:"registered-depth-axis"};
}
function scaleMeshAxes(mesh,scales,origin,core){
  if(!Array.isArray(scales)||scales.some(scale=>!(Number.isFinite(scale)&&scale>0)))throw new Error("Assembly dimension calibration received an invalid axis scale.");const center=Array.isArray(origin)&&origin.length===3?origin:[0,0,0],positions=mesh.positions.slice();for(let i=0;i<positions.length;i+=3)for(let axis=0;axis<3;axis++)positions[i+axis]=center[axis]+(positions[i+axis]-center[axis])*scales[axis];return core.recalc({...mesh,positions});
}
function calibrateAssemblyDimensions(components,analyses,dimensions,core){
  const targets=[Math.max(1,Number(dimensions?.widthMm)||120),Math.max(1,Number(dimensions?.heightMm)||240),Math.max(1,Number(dimensions?.depthMm)||48)],beforeMesh=mergeMeshes(components.map(component=>component.mesh),core),beforeBounds=core.bounds(beforeMesh),beforeSpans=beforeBounds.max.map((value,axis)=>Math.max(EPS,value-beforeBounds.min[axis])),scales=targets.map((target,axis)=>target/beforeSpans[axis]),unsafe=scales.find(scale=>!Number.isFinite(scale)||scale<=0);if(unsafe)throw new Error(`Assembly dimension calibration is numerically invalid (${scales.map(value=>Number(value).toPrecision(5)).join(" × ")}). Correct the Front/Back/Side/Top registration before rebuilding.`);const origin=beforeBounds.max.map((value,axis)=>(value+beforeBounds.min[axis])/2),sideRatio=Number(dimensions?.depthCalibration?.side_object_depth_ratio)||Number(analyses?.side?.global_envelope_object_depth_ratio),topRatio=Number(dimensions?.depthCalibration?.top_object_depth_ratio)||Number(analyses?.top?.global_envelope_object_depth_ratio),measured=[sideRatio,topRatio].filter(value=>Number.isFinite(value)&&value>.02),measuredRatio=measured.length?measured.reduce((sum,value)=>sum+value,0)/measured.length:null;
  for(const component of components){
    component.mesh=scaleMeshAxes(component.mesh,scales,origin,core);const validation=enforceClosedOutwardSolid(component.mesh,core,component.label||component.id||"Component");component.mesh=validation.mesh;component.depth_mm*=scales[2];component.depth_ratio*=scales[2]/scales[0];
    const stats=component.surface_stats||{};stats.enclosed_volume_mm3=validation.enclosed_volume_mm3;stats.bounding_volume_ratio=validation.bounding_volume_ratio;stats.boundary_edges=validation.boundary_edges;stats.nonmanifold_edges=validation.nonmanifold_edges;stats.outward_winding=validation.outward_winding;stats.front_face_plane_z=origin[2]+(Number(stats.front_face_plane_z||0)-origin[2])*scales[2];stats.rear_face_plane_z=origin[2]+(Number(stats.rear_face_plane_z||0)-origin[2])*scales[2];stats.face_cap_z_spread=Number(stats.face_cap_z_spread||0)*scales[2];stats.bevel_depth=Number(stats.bevel_depth||0)*scales[2];stats.cross_view_sections=(stats.cross_view_sections||[]).map(row=>({...row,depth_ratio:Number(row.depth_ratio||0)*scales[2]/scales[0],depth_center_ratio:Number(row.depth_center_ratio||0)*scales[2]/scales[0],front_z:origin[2]+(Number(row.front_z||0)-origin[2])*scales[2],back_z:origin[2]+(Number(row.back_z||0)-origin[2])*scales[2],bevel_depth:Number(row.bevel_depth||0)*scales[2]}));
  }
  const afterMesh=mergeMeshes(components.map(component=>component.mesh),core),afterBounds=core.bounds(afterMesh),afterSpans=afterBounds.max.map((value,axis)=>Math.max(0,value-afterBounds.min[axis])),verified=afterSpans.every((value,axis)=>Math.abs(value-targets[axis])<=Math.max(.02,targets[axis]*.002));
  return{target_dimensions:targets,before_dimensions:beforeSpans,after_dimensions:afterSpans,axis_scales:scales,requested_depth_ratio:targets[2]/targets[0],measured_object_depth_ratio:measuredRatio,authority:dimensions?.depthCalibration?.authority||"requested-reconstruction-dimensions",verified};
}
function addRingBridge(indices,aOffset,bOffset,count){for(let i=0;i<count;i++){const j=(i+1)%count,a=aOffset+i,b=aOffset+j,c=bOffset+j,d=bOffset+i;indices.push(a,b,c,a,c,d);}}
function addProfileCap(profile,offset,reverse,positions,indices,z){
  const triangles=earClip2D(profile);if(triangles.length){for(let i=0;i<triangles.length;i+=3){const a=offset+triangles[i],b=offset+triangles[i+1],c=offset+triangles[i+2];reverse?indices.push(a,c,b):indices.push(a,b,c);}return triangles.length/3;}
  const center=centroid2(profile),centerIndex=positions.length/3;positions.push(...mapPoint(center,z.width,z.height,z.value));for(let i=0;i<profile.length;i++){const j=(i+1)%profile.length;reverse?indices.push(centerIndex,offset+j,offset+i):indices.push(centerIndex,offset+i,offset+j);}return profile.length;
}
function ringSelfIntersectionsXZ(positions,offset,count){
  const points=Array.from({length:count},(_,i)=>[positions[(offset+i)*3],positions[(offset+i)*3+2]]);let intersections=0;for(let i=0;i<count;i++){const i2=(i+1)%count;for(let j=i+1;j<count;j++){const j2=(j+1)%count;if(i===j||i2===j||j2===i)continue;if(strictSegmentsIntersect2(points[i],points[i2],points[j],points[j2]))intersections++;}}return intersections;
}
function bridgeConnectorCrossingsXZ(positions,aOffset,bOffset,count){
  let crossings=0;for(let edge=0;edge<count;edge++){const next=(edge+1)%count,a=[positions[(aOffset+edge)*3],positions[(aOffset+edge)*3+2]],d=[positions[(bOffset+edge)*3],positions[(bOffset+edge)*3+2]],b=[positions[(aOffset+next)*3],positions[(aOffset+next)*3+2]],c=[positions[(bOffset+next)*3],positions[(bOffset+next)*3+2]];if(strictSegmentsIntersect2(a,d,b,c))crossings++;}return crossings;
}
function validateReconstructionSurface(mesh,options={}){
  const positions=Array.isArray(mesh?.positions)?mesh.positions:[],indices=Array.isArray(mesh?.indices)?mesh.indices:[],stationRecords=options.stationRecords||options.sectionRecords,ringSamples=Number(options.ringSamples||options.loopOffsets?.ringSamples||0),stationCount=Number(options.stationCount||options.loopOffsets?.stationCount||stationRecords?.length||0);let selfIntersections=0,foldedBridgeQuads=0,invertedFrontTriangles=0,degenerateTriangles=0;
  for(let i=0;i<indices.length;i+=3){const tri={positions,indices},area=triangleArea(tri,i);if(!Number.isFinite(area)||area<1e-7)degenerateTriangles++;}
  if(stationRecords&&ringSamples>=4&&stationCount===stationRecords.length&&positions.length/3>=stationCount*ringSamples){
    let direction=0,ringAreaSign=0;for(let station=0;station<stationCount;station++){
      const offset=station*ringSamples,row=stationRecords[station],frontZ=Number(row.front_z),backZ=Number(row.back_z);if(!(frontZ>backZ+EPS))invertedFrontTriangles++;
      selfIntersections+=ringSelfIntersectionsXZ(positions,offset,ringSamples);const ring=Array.from({length:ringSamples},(_,i)=>[positions[(offset+i)*3],positions[(offset+i)*3+2]]),area=polygonArea(ring),sign=Math.sign(area);if(!sign)foldedBridgeQuads++;else if(ringAreaSign&&sign!==ringAreaSign)foldedBridgeQuads++;else ringAreaSign=sign;
      if(station){const previousY=positions[((station-1)*ringSamples)*3+1],currentY=positions[offset*3+1],delta=currentY-previousY,currentDirection=Math.sign(delta);if(!currentDirection||direction&&currentDirection!==direction)foldedBridgeQuads++;else direction=currentDirection;}
    }
    for(let station=0;station<stationCount-1;station++){foldedBridgeQuads+=bridgeConnectorCrossingsXZ(positions,station*ringSamples,(station+1)*ringSamples,ringSamples);for(let edge=0;edge<ringSamples;edge++){
      const next=(edge+1)%ringSamples,a=(station*ringSamples+edge)*3,b=(station*ringSamples+next)*3,c=((station+1)*ringSamples+next)*3,d=((station+1)*ringSamples+edge)*3;if([a,b,c,d].some(offset=>!Number.isFinite(positions[offset])||!Number.isFinite(positions[offset+1])||!Number.isFinite(positions[offset+2])))foldedBridgeQuads++;
    }}
  }
  const paired=options.pairedSurfaces;if(paired?.front?.length&&paired.front.length===paired.rear?.length)for(let i=0;i<paired.front.length;i++){const frontZ=positions[Number(paired.front[i])*3+2],rearZ=positions[Number(paired.rear[i])*3+2];if(!(frontZ>rearZ+EPS))invertedFrontTriangles++;}
  const safe=selfIntersections===0&&foldedBridgeQuads===0&&invertedFrontTriangles===0&&degenerateTriangles<=Math.max(2,indices.length/300);return{safe,self_intersections:selfIntersections,folded_bridge_quads:foldedBridgeQuads,inverted_front_triangles:invertedFrontTriangles,degenerate_triangles:degenerateTriangles,safety_scope:stationRecords?"monotone-height-station-loft":"declared-surface-pair-and-degenerate-face-gate",component_label:String(options.componentLabel||"Component")};
}
function registeredProfileHardSurface(part,frontOutline,rearOutline,side,top,dimensions,core){
  const width=Math.max(1,Number(dimensions.widthMm)||120),height=Math.max(1,Number(dimensions.heightMm)||240),rearPoints=rearOutline?.length>=3?rearOutline:frontOutline,aligned=alignClosedProfiles(frontOutline,rearPoints,PROFILE_SAMPLES),frontBounds=polygonBounds2(frontOutline),rearBounds=polygonBounds2(rearPoints),margin=.008,rawStations=[];
  for(let station=0;station<SURFACE_STATIONS;station++){
    const t=margin+(1-margin*2)*station/(SURFACE_STATIONS-1),frontY=frontBounds.minY+(frontBounds.maxY-frontBounds.minY)*t,rearY=rearBounds.minY+(rearBounds.maxY-rearBounds.minY)*t,frontSpan=scanlineSpan(frontOutline,frontY),rearSpan=scanlineSpan(rearPoints,rearY);if(!frontSpan||!rearSpan)throw new Error(`${part?.label||part?.id||"Component"}: Front/Back contour has no complete registered width station at ${Math.round(t*100)}%.`);const imageY=(frontY+rearY)*.5,evidence=componentDepthAt(part,[(frontSpan.center+rearSpan.center)*.5,imageY],frontOutline,rearPoints,side,top,dimensions);rawStations.push({t,frontY,rearY,imageY,frontSpan,rearSpan,evidence});
  }
  const stations=rawStations.map((station,index)=>{const previous=rawStations[Math.max(0,index-1)].evidence,current=station.evidence,next=rawStations[Math.min(rawStations.length-1,index+1)].evidence,fullDepth=previous.fullDepth*.18+current.fullDepth*.64+next.fullDepth*.18,centerZ=previous.centerZ*.18+current.centerZ*.64+next.centerZ*.18,halfDepth=Math.max(.4,fullDepth*.5),bevelDepth=Math.min(halfDepth*.38,Math.max(Math.min(width,height)*.001,fullDepth*.09));return{...station,fullDepth,centerZ,halfDepth,frontZ:centerZ+halfDepth,backZ:centerZ-halfDepth,bevelDepth};});
  const positions=[],indices=[],records=[],inset=bevelInsetRatio(part);
  for(const station of stations){
    const f=station.frontSpan,r=station.rearSpan,frontInsetHalf=f.half*(1-inset),rearInsetHalf=r.half*(1-inset),ring=[
      [f.center-frontInsetHalf,station.imageY,station.frontZ],[f.center+frontInsetHalf,station.imageY,station.frontZ],[f.max,station.imageY,station.frontZ-station.bevelDepth],[r.max,station.imageY,station.backZ+station.bevelDepth],
      [r.center+rearInsetHalf,station.imageY,station.backZ],[r.center-rearInsetHalf,station.imageY,station.backZ],[r.min,station.imageY,station.backZ+station.bevelDepth],[f.min,station.imageY,station.frontZ-station.bevelDepth]
    ];for(const p of ring)positions.push(...mapPoint([p[0],p[1]],width,height,p[2]));records.push({t:station.t,image_y:station.imageY,width_ratio_front:f.half*2,width_ratio_back:r.half*2,depth_ratio:station.fullDepth/width,depth_center_ratio:station.evidence.center,front_z:station.frontZ,back_z:station.backZ,bevel_depth:station.bevelDepth,side_component_evidence:station.evidence.side_component_evidence,top_component_evidence:station.evidence.top_component_evidence,side_envelope_evidence:station.evidence.side_envelope_evidence,top_envelope_evidence:station.evidence.top_envelope_evidence,center_units:station.evidence.center_units});
  }
  for(let station=0;station<SURFACE_STATIONS-1;station++)addRingBridge(indices,station*SURFACE_RING_SAMPLES,(station+1)*SURFACE_RING_SAMPLES,SURFACE_RING_SAMPLES);
  const capRing=(station,reverse)=>{const offset=station*SURFACE_RING_SAMPLES,centerIndex=positions.length/3,center=[0,0,0];for(let i=0;i<SURFACE_RING_SAMPLES;i++)for(let axis=0;axis<3;axis++)center[axis]+=positions[(offset+i)*3+axis]/SURFACE_RING_SAMPLES;positions.push(...center);for(let i=0;i<SURFACE_RING_SAMPLES;i++){const next=(i+1)%SURFACE_RING_SAMPLES;reverse?indices.push(centerIndex,offset+next,offset+i):indices.push(centerIndex,offset+i,offset+next);}};capRing(0,true);capRing(SURFACE_STATIONS-1,false);
  const rawMesh={positions,indices},loopOffsets={stationCount:SURFACE_STATIONS,ringSamples:SURFACE_RING_SAMPLES},geometricSafety=validateReconstructionSurface(rawMesh,{stationRecords:records,stationCount:SURFACE_STATIONS,ringSamples:SURFACE_RING_SAMPLES,componentLabel:part?.label||part?.id});if(!geometricSafety.safe)throw new Error(`${part?.label||part?.id||"Component"}: registered station surface failed geometric safety (${geometricSafety.self_intersections} ring crossings, ${geometricSafety.folded_bridge_quads} folded strips, ${geometricSafety.inverted_front_triangles} inverted depth stations).`);
  const frontZs=records.map(row=>row.front_z),backZs=records.map(row=>row.back_z),spread=values=>Math.max(...values)-Math.min(...values);return{raw_mesh:rawMesh,loop_offsets:loopOffsets,section_records:records,front_surface_sections:records,ring_samples:SURFACE_RING_SAMPLES,surface_station_count:SURFACE_STATIONS,front_profile_points:PROFILE_SAMPLES,rear_profile_points:PROFILE_SAMPLES,front_cap_triangles:(SURFACE_STATIONS-1)*2,rear_cap_triangles:(SURFACE_STATIONS-1)*2,front_face_plane_z:stableMedian(frontZs),rear_face_plane_z:stableMedian(backZs),face_cap_z_spread:Math.max(spread(frontZs),spread(backZs)),bevel_depth:stableMedian(records.map(row=>row.bevel_depth)),planar_face_caps:false,piecewise_planar_faces:true,construction:"registered-56-height-station-front-back-contour-beveled-hard-surface-fusion",profile_correspondence:"height-registered-front-to-back-no-perimeter-bridges",contour_alignment:aligned.correspondence,geometric_safety:geometricSafety,depth_center_units:"registered-depth-axis"};
}
function fusedComponentVolume(part,frontOutline,rearOutline,side,top,dimensions,core){
  const transforms=dimensions?.referenceTransforms||{},width=Math.max(1,Number(dimensions.widthMm)||120),height=Math.max(1,Number(dimensions.heightMm)||240),overallDepth=Math.max(width*.04,Number(dimensions.depthMm)||width*.4),frontBounds=polygonBounds2(frontOutline),rearPoints=rearOutline?.length>=3?rearOutline:frontOutline,rearBounds=polygonBounds2(rearPoints),ringSamples=Math.max(24,SECTION_SAMPLES),positions=[],indices=[],sectionRecords=[],exponent=crossSectionExponent(part),margin=.035;
  for(let section=0;section<SECTION_COUNT;section++){
    const t=margin+(1-margin*2)*section/(SECTION_COUNT-1),frontY=frontBounds.minY+(frontBounds.maxY-frontBounds.minY)*t,rearY=rearBounds.minY+(rearBounds.maxY-rearBounds.minY)*t,frontSpan=scanlineSpan(frontOutline,frontY),rearSpan=scanlineSpan(rearPoints,rearY);if(!frontSpan&&!rearSpan)throw new Error(`${part?.label||part?.id||"Component"}: exterior contour has no usable cross-section at ${Math.round(t*100)}%.`);
    const f=frontSpan||rearSpan,r=rearSpan||frontSpan,taper=endSectionTaper(part,t),y=(frontY+rearY)/2,evidence=pointDepthEvidence(part,[f.center,frontY],side,top,transforms),sectionWidth=Math.max(f.half,r.half)*2*width*taper,minimumDepth=Math.max(.8,Math.min(width*.018,sectionWidth*.35)),fullDepth=Math.max(minimumDepth,width*evidence.ratio),halfDepth=Math.max(.4,fullDepth*.5*taper),centerZ=evidence.center*overallDepth;
    for(let sample=0;sample<ringSamples;sample++){
      const angle=sample/ringSamples*Math.PI*2,sin=Math.sin(angle),cos=Math.cos(angle),frontWeight=(sin+1)/2,centerX=r.center+(f.center-r.center)*frontWeight,halfX=Math.max(.006,(r.half+(f.half-r.half)*frontWeight)*taper),xFactor=Math.sign(cos)*Math.pow(Math.abs(cos),2/exponent),zFactor=Math.sign(sin)*Math.pow(Math.abs(sin),2/exponent),point=[centerX+halfX*xFactor,y];positions.push(...mapPoint(point,width,height,centerZ+halfDepth*zFactor));
    }
    sectionRecords.push({t,image_y:y,width_ratio_front:f.half*2,width_ratio_back:r.half*2,depth_ratio:fullDepth/width,depth_center_ratio:evidence.center,side_component_evidence:evidence.side_component_evidence,top_component_evidence:evidence.top_component_evidence,side_envelope_evidence:evidence.side_envelope_evidence,top_envelope_evidence:evidence.top_envelope_evidence});
  }
  for(let section=0;section<SECTION_COUNT-1;section++)for(let sample=0;sample<ringSamples;sample++){const next=(sample+1)%ringSamples,a=section*ringSamples+sample,b=section*ringSamples+next,c=(section+1)*ringSamples+next,d=(section+1)*ringSamples+sample;indices.push(a,b,c,a,c,d);}
  const startCenter=positions.length/3,startRing=Array.from({length:ringSamples},(_,i)=>positions.slice(i*3,i*3+3)),startPoint=startRing.reduce((sum,p)=>[sum[0]+p[0],sum[1]+p[1],sum[2]+p[2]],[0,0,0]).map(value=>value/ringSamples);positions.push(...startPoint);for(let sample=0;sample<ringSamples;sample++)indices.push(startCenter,(sample+1)%ringSamples,sample);
  const lastOffset=(SECTION_COUNT-1)*ringSamples,endCenter=positions.length/3,endRing=Array.from({length:ringSamples},(_,i)=>positions.slice((lastOffset+i)*3,(lastOffset+i)*3+3)),endPoint=endRing.reduce((sum,p)=>[sum[0]+p[0],sum[1]+p[1],sum[2]+p[2]],[0,0,0]).map(value=>value/ringSamples);positions.push(...endPoint);for(let sample=0;sample<ringSamples;sample++)indices.push(endCenter,lastOffset+sample,lastOffset+(sample+1)%ringSamples);
  return{raw_mesh:{positions,indices},section_records:sectionRecords,ring_samples:ringSamples,construction:"component-local-y-stations-with-front-back-width-and-side-top-depth"};
}
function translateMesh(mesh,v,core){const positions=mesh.positions.slice();for(let i=0;i<positions.length;i+=3){positions[i]+=v[0];positions[i+1]+=v[1];positions[i+2]+=v[2];}return core.recalc({...mesh,positions});}
function mergeMeshes(meshes,core){const positions=[],indices=[];let offset=0;for(const mesh of meshes){if(!mesh?.positions?.length||!mesh?.indices?.length)continue;positions.push(...mesh.positions);for(const i of mesh.indices)indices.push(i+offset);offset+=mesh.positions.length/3;}if(!indices.length)return{positions:[],indices:[],normals:[],bounds:{min:[0,0,0],max:[0,0,0]}};return core.recalc({positions,indices});}
function meshCenter(mesh,core){const b=core.bounds(mesh);return[(b.min[0]+b.max[0])/2,(b.min[1]+b.max[1])/2,(b.min[2]+b.max[2])/2];}
function aabbGap(a,b,core){const A=core.bounds(a),B=core.bounds(b);let d2=0;for(let k=0;k<3;k++){let d=0;if(A.max[k]<B.min[k])d=B.min[k]-A.max[k];else if(B.max[k]<A.min[k])d=A.min[k]-B.max[k];d2+=d*d;}return Math.sqrt(d2);}
function normalize3(v){const l=Math.hypot(v[0],v[1],v[2])||1;return[v[0]/l,v[1]/l,v[2]/l];}
function semanticMap(components){const m=new Map();for(const c of components){const id=canonicalId(c.id||c.label);if(id)m.set(id,c);}return m;}
function resolveComponent(map,ids){for(const id of ids){const hit=map.get(id);if(hit)return hit;}return null;}
function adjacencyPairs(){
  const out=[
    [["helmet","head","head-shell"],["chest","chest-armor","torso"]],
    [["chest","chest-armor","torso"],["abdomen","abdomen-armor"]],
    [["abdomen","abdomen-armor"],["pelvis","pelvis-armor","waist"]],
    [["chest","chest-armor","torso"],["right-shoulder","right-shoulder-armor"]],
    [["chest","chest-armor","torso"],["left-shoulder","left-shoulder-armor"]]
  ];
  for(const side of["right","left"]){
    out.push(
      [[`${side}-shoulder`,`${side}-shoulder-armor`],[`${side}-upper-arm`,`${side}-upper-arm-armor`]],
      [[`${side}-upper-arm`,`${side}-upper-arm-armor`],[`${side}-elbow`,`${side}-elbow-cover`]],
      [[`${side}-elbow`,`${side}-elbow-cover`],[`${side}-forearm`,`${side}-forearm-gauntlet`,`${side}-gauntlet`]],
      [[`${side}-forearm`,`${side}-forearm-gauntlet`,`${side}-gauntlet`],[`${side}-hand`]],
      [["pelvis","pelvis-armor","waist"],[`${side}-thigh`,`${side}-thigh-armor`]],
      [[`${side}-thigh`,`${side}-thigh-armor`],[`${side}-knee`,`${side}-knee-armor`]],
      [[`${side}-knee`,`${side}-knee-armor`],[`${side}-shin`,`${side}-shin-armor`,`${side}-lower-leg`]],
      [[`${side}-shin`,`${side}-shin-armor`,`${side}-lower-leg`],[`${side}-boot`,`${side}-foot`]]
    );
  }
  return out;
}
function fitAssemblyContinuity(components,dimensions,core){
  const map=semanticMap(components),height=Math.max(1,Number(dimensions.heightMm)||240),targetGap=Math.max(.8,height*.0045),pairs=adjacencyPairs();
  const gapRows=()=>pairs.map(([parentIds,childIds])=>{const a=resolveComponent(map,parentIds),b=resolveComponent(map,childIds);return a&&b?{a,b,gap:aabbGap(a.mesh,b.mesh,core)}:null;}).filter(Boolean);
  const measured=gapRows(),mean=measured.length?measured.reduce((s,row)=>s+row.gap,0)/measured.length:0,acceptable=measured.filter(row=>row.gap<=targetGap*5).length;return{adjustments:[],score:measured.length?acceptable/measured.length:1,target_gap_mm:targetGap,tested_pairs:measured.length,before_mean_gap_mm:mean,after_mean_gap_mm:mean,gap_improvement:0,placement_preserved:true,mode:"diagnostic-only-owner-correctable-connections",unresolved_pairs:measured.filter(row=>row.gap>targetGap*5).map(row=>({parent:row.a.id,child:row.b.id,gap_mm:row.gap}))};
}
function panelRailPrism(a,b,halfWidth,height,embed,core,label){
  const dx=b[0]-a[0],dy=b[1]-a[1],length=Math.hypot(dx,dy);if(length<halfWidth*1.5)return null;const nx=-dy/length*halfWidth,ny=dx/length*halfWidth,az=a[2]-embed,bz=b[2]-embed,topA=a[2]+height,topB=b[2]+height,positions=[a[0]+nx,a[1]+ny,az,a[0]-nx,a[1]-ny,az,b[0]-nx,b[1]-ny,bz,b[0]+nx,b[1]+ny,bz,a[0]+nx,a[1]+ny,topA,a[0]-nx,a[1]-ny,topA,b[0]-nx,b[1]-ny,topB,b[0]+nx,b[1]+ny,topB],indices=[0,3,2,0,2,1,4,5,6,4,6,7,0,1,5,0,5,4,1,2,6,1,6,5,2,3,7,2,7,6,3,0,4,3,4,7],expectedVolume=length*(halfWidth*2)*(height+embed);return enforceClosedDetailRail({positions,indices},core,label,expectedVolume).mesh;
}
function detailRailFailureReason(error){const message=String(error?.message||error||"").toLowerCase();if(message.includes("open"))return"open-detail-rail";if(message.includes("non-manifold"))return"nonmanifold-detail-rail";if(message.includes("collapsed"))return"collapsed-detail-rail";if(message.includes("volume"))return"unsafe-oriented-volume";return"detail-rail-validation";}
function projectedDetailMeshes(part,frontOutline,rearOutline,side,top,dimensions,core,surface=null){
  const curves=Array.isArray(part?.detail_curves)?part.detail_curves:[];if(!curves.length)return{meshes:[],curves:[]};
  const width=Math.max(1,Number(dimensions.widthMm)||120),height=Math.max(1,Number(dimensions.heightMm)||240),railHalf=Math.max(.16,width*.0024),railHeight=Math.max(.16,width*.0028),embed=Math.max(.06,width*.0007),meshes=[],records=[];
  for(let curveIndex=0;curveIndex<curves.length;curveIndex++){
    const row=curves[curveIndex],pts=(Array.isArray(row)?row:row?.points||[]).filter(p=>Array.isArray(p)&&p.length>=2&&Number.isFinite(Number(p[0]))&&Number.isFinite(Number(p[1])));if(pts.length<2)continue;let emitted=0,rejected=0,collapsed=0;const rejectionReasons=[];
    for(let i=1;i<pts.length;i++){
      const pa=pts[i-1],pb=pts[i],da=componentDepthAt(part,pa,frontOutline,rearOutline,side,top,dimensions),db=componentDepthAt(part,pb,frontOutline,rearOutline,side,top,dimensions),surfaceRows=surface?.front_surface_sections||[],surfaceZ=point=>interpolateSections(surfaceRows,partLocalCoordinates(part,point).y,"front_z",NaN),za=surfaceZ(pa),zb=surfaceZ(pb),faceZ=Number(surface?.front_face_plane_z),a=mapPoint(pa,width,height,Number.isFinite(za)?za:(Number.isFinite(faceZ)?faceZ:da.frontZ)),b=mapPoint(pb,width,height,Number.isFinite(zb)?zb:(Number.isFinite(faceZ)?faceZ:db.frontZ));let rail=null;try{rail=panelRailPrism(a,b,railHalf,railHeight,embed,core,`${part?.label||part?.id||"Component"} panel rail ${curveIndex+1}.${i}`);}catch(error){rejected++;rejectionReasons.push(detailRailFailureReason(error));continue;}if(rail){meshes.push(rail);emitted++;}else collapsed++;
    }
    records.push({point_count:pts.length,segment_count:Math.max(0,pts.length-1),closed_rail_segments:emitted,rejected_rail_segments:rejected,collapsed_rail_segments:collapsed,rejected_reasons:[...new Set(rejectionReasons)],source:"front-reference-linework",mode:"registered-front-surface-panel-rail",geometry_emitted:emitted>0,truth_state:"observed-linework-calculated-shallow-surface-relief"});
  }
  return{meshes,curves:records,attempted_segments:records.reduce((s,row)=>s+row.segment_count,0),rejected_segments:records.reduce((s,row)=>s+row.rejected_rail_segments,0),collapsed_segments:records.reduce((s,row)=>s+row.collapsed_rail_segments,0),merge_rejected_segments:0};
}
function buildComponent(part,back,side,top,dimensions,core){
  const transforms=dimensions?.referenceTransforms||{},workingPart=transformPart(part,transforms.front);let outline=cleanOutline(workingPart);if(outline.length<3)throw new Error(`${part?.label||part?.id||"Component"}: no usable front contour.`);if(polygonArea(outline)<0)outline=outline.slice().reverse();
  const rear=posteriorOutline(part,back,PROFILE_SAMPLES,transforms.back),exterior=String(dimensions?.subjectInterpretation||"exterior_assembly")!=="anatomical_figure",fused=exterior?registeredProfileHardSurface(workingPart,outline,rear?.outline||outline,side,top,dimensions,core):fusedComponentVolume(workingPart,outline,rear?.outline||null,side,top,dimensions,core),label=part?.label||part?.id||"Component";let validation=enforceClosedOutwardSolid(fused.raw_mesh,core,label),mesh=validation.mesh;
  const smoothKey=canonicalLabel(`${part?.label||""} ${part?.category||""}`);
  const highValueSurface=/helmet|chest|torso|shoulder|abdomen|pelvis|waist/.test(smoothKey);
  if(!exterior&&highValueSurface){try{validation=enforceClosedOutwardSolid(core.loopSubdivision(mesh,1,[]),core,label);mesh=validation.mesh;}catch(_){/* retain the already validated solid */}}
  const baseMesh=mesh,baseValidation=validation,detail=exterior?projectedDetailMeshes(workingPart,outline,rear?.outline||outline,side,top,dimensions,core,fused):{meshes:[],curves:[],attempted_segments:0,rejected_segments:0,collapsed_segments:0,merge_rejected_segments:0};if(detail.meshes.length){try{const detailedMesh=mergeMeshes([baseMesh,...detail.meshes],core),detailedValidation=enforceClosedOutwardSolid(detailedMesh,core,label);mesh=detailedValidation.mesh;validation=detailedValidation;}catch(_){detail.merge_rejected_segments=detail.meshes.length;detail.rejected_segments+=detail.meshes.length;for(const row of detail.curves){row.rejected_rail_segments+=row.closed_rail_segments;row.closed_rail_segments=0;row.geometry_emitted=false;row.rejected_reasons=[...new Set([...(row.rejected_reasons||[]),"component-merge-validation"])];}detail.meshes=[];mesh=baseMesh;validation=baseValidation;}}
  const width=Math.max(1,Number(dimensions.widthMm)||120),avgRatio=fused.section_records.reduce((sum,row)=>sum+row.depth_ratio,0)/Math.max(1,fused.section_records.length),depth=width*avgRatio,topo=core.topology(mesh);
  if(!mesh?.positions?.length||!mesh?.indices?.length)throw new Error(`${part?.label||part?.id||"Component"}: Geometry Core returned an empty surface.`);if(mesh.positions.some(v=>!Number.isFinite(v))||mesh.indices.some(v=>!Number.isInteger(v)))throw new Error(`${part?.label||part?.id||"Component"}: Geometry Core returned invalid mesh data.`);
  return {mesh,base_mesh:baseMesh,depth_mm:depth,depth_ratio:avgRatio,boundary_loops:0,boundary_edges:validation.boundary_edges,nonmanifold_edges:validation.nonmanifold_edges,outward_winding:validation.outward_winding,enclosed_volume_mm3:validation.enclosed_volume_mm3,bounding_volume_ratio:validation.bounding_volume_ratio,degenerate_triangles:validation.degenerate_triangles,vertex_count:mesh.positions.length/3,triangle_count:mesh.indices.length/3,topology_edges:topo.edges.size,section_count:Number(fused.surface_station_count||SECTION_COUNT),section_samples:fused.ring_samples,cross_view_sections:fused.section_records,detail_curve_count:detail.curves.length,detail_rail_count:detail.meshes.length,detail_rail_attempted_count:Number(detail.attempted_segments||0),detail_rail_rejected_count:Number(detail.rejected_segments||0),detail_rail_collapsed_count:Number(detail.collapsed_segments||0),detail_rail_merge_rejected_count:Number(detail.merge_rejected_segments||0),detail_records:detail.curves,detail_geometry_emitted:detail.meshes.length>0,posterior_contour_used:Boolean(rear),front_profile_points:Number(fused.front_profile_points||0),rear_profile_points:Number(fused.rear_profile_points||0),front_cap_triangles:Number(fused.front_cap_triangles||0),rear_cap_triangles:Number(fused.rear_cap_triangles||0),front_face_plane_z:Number(fused.front_face_plane_z||0),rear_face_plane_z:Number(fused.rear_face_plane_z||0),face_cap_z_spread:Number(fused.face_cap_z_spread||0),bevel_depth:Number(fused.bevel_depth||0),planar_face_caps:fused.planar_face_caps===true,piecewise_planar_faces:fused.piecewise_planar_faces===true,construction:fused.construction,profile_correspondence:fused.profile_correspondence||"section-registered",contour_alignment:fused.contour_alignment||null,geometric_safety:fused.geometric_safety||null,depth_center_units:fused.depth_center_units||"registered-depth-axis"};
}
function buildAssembly(analyses,dimensions={}){
  const core=global.ContinuumGeometryCore;if(!core)throw new Error("Continuum Geometry Core is unavailable. Image Forge will not fall back to legacy prism geometry.");
  const front=analyses?.front;if(!front||!Array.isArray(front.components)||!front.components.length)throw new Error("Image Forge needs accepted front component contours before surface construction.");
  const audit=dimensions?.structuralAudit;if(!audit||audit.ready!==true||Number(audit.registration_percent)!==100)throw new Error(`Four-view structural Build 3D is blocked. Digital anchor registration is ${Number(audit?.registration_percent||0)}%, not 100%.`);
  if(!analyses?.back||!analyses?.side||!analyses?.top)throw new Error("Front, Back, Side, and Top structural analyses are all required before surface construction.");
  const subjectInterpretation=String(dimensions?.subjectInterpretation||front.subject_interpretation||"exterior_assembly");
  if(subjectInterpretation!=="anatomical_figure"){
    const forbidden=(front.components||[]).filter(part=>/\b(skin|muscle|flesh|mannequin|skeleton|bone|underbody)\b|\b(human|person|inner)[-_ ]body\b|\bbody[-_ ](mesh|form)\b/i.test(`${part?.id||""} ${part?.label||""} ${part?.category||""}`));
    if(forbidden.length)throw new Error(`Exterior Assembly mode rejected ${forbidden.length} internal-body component${forbidden.length===1?"":"s"}. Only visible armor/object shells may become geometry.`);
    const pipeline=String(front.pixel_refinement?.pipeline_version||""),acceptedPipeline=pipeline==="3.9.0-reference-faithful-mask-envelope"||pipeline==="3.9.5-blueprint-four-view-vector-envelope";if(!acceptedPipeline)throw new Error("REFERENCE FIDELITY REBUILD REQUIRED. This project does not contain current pixel-mask contours or a registered four-view Blueprint evidence package. Re-analyze or import a Continuum Blueprint package before rebuilding.");
    const evidenceContour=part=>{const source=String(part?.contour_source||"");return source.startsWith("pixel_mask_")||source.startsWith("blueprint_vector_");},fallback=(front.components||[]).filter(part=>!evidenceContour(part)),majorFallback=fallback.filter(part=>/helmet|head|chest|torso|shoulder|upper.?arm|forearm|gauntlet|pelvis|thigh|shin|boot|foot/i.test(`${part?.id||""} ${part?.label||""} ${part?.category||""}`)),criticalFallback=fallback.filter(part=>/helmet|head|chest|torso|pelvis/i.test(`${part?.id||""} ${part?.label||""} ${part?.category||""}`)),maskRatio=((front.components||[]).length-fallback.length)/Math.max(1,(front.components||[]).length);
    if(maskRatio<.72||majorFallback.length>1||criticalFallback.length)throw new Error(`REFERENCE FIDELITY BLOCKED. ${fallback.length} of ${(front.components||[]).length} Front components still use generic envelopes${majorFallback.length?`: ${majorFallback.map(part=>part.label||part.id).join(", ")}`:""}. Adjust those masks/labels and re-analyze; Image Forge will not present another mannequin-like draft as armor.`);
  }
  const components=[],failures=[];
  front.components.forEach((part,index)=>{try{
    const built=buildComponent(part,analyses.back,analyses.side,analyses.top,dimensions,core);
    components.push({id:part.id||`component-${index+1}`,label:part.label||`Component ${index+1}`,category:part.category||"component",confidence:Number(part.confidence||0),truth_state:built.posterior_contour_used?"observed_front_back_profiles_calculated_closed_hard_surface":"observed_front_profile_calculated_closed_hard_surface",contour_source:part.contour_source||part.contour_method||"front-reference",contour_quality:Number(part.contour_quality||0),source_view:"front+back+side+top",depth_mm:built.depth_mm,depth_ratio:built.depth_ratio,layer_index:Number(part.layer_index||0),observed:[...(Array.isArray(part.observed)?part.observed:[]),...(built.posterior_contour_used?["Posterior component contour matched by stable ID from the back reference."]:[])],inferred:[...(Array.isArray(part.inferred)?part.inferred:[]),"Occluded transitions between registered exterior profiles remain calculated and inferred, never observed."],anatomical_anchor:part.anatomical_anchor||"source_position",placement_source:`${part.placement_source||"source_contour"}+confirmed_cross_view_connection_gate`,mesh:built.mesh,geometry_method:subjectInterpretation==="anatomical_figure"?"closed_component_local_cross_view_volume_fusion":"registered_height_station_front_back_contour_surface_fusion",geometry_operator:subjectInterpretation==="anatomical_figure"?"front_back_scanline_width+side_top_depth_sections+explicit_caps+outward_winding":"registered_56_height_stations+eight_point_non_crossing_rings+side_top_depth_axis+controlled_bevel+closed_panel_relief",manipulable_component:true,connection_gate_passed:true,surface_stats:{vertices:built.vertex_count,triangles:built.triangle_count,boundary_loops:built.boundary_loops,boundary_edges:built.boundary_edges,nonmanifold_edges:built.nonmanifold_edges,outward_winding:built.outward_winding,enclosed_volume_mm3:built.enclosed_volume_mm3,bounding_volume_ratio:built.bounding_volume_ratio,degenerate_triangles:built.degenerate_triangles,topology_edges:built.topology_edges,section_count:built.section_count,section_samples:built.section_samples,front_profile_points:built.front_profile_points,rear_profile_points:built.rear_profile_points,front_cap_triangles:built.front_cap_triangles,rear_cap_triangles:built.rear_cap_triangles,front_face_plane_z:built.front_face_plane_z,rear_face_plane_z:built.rear_face_plane_z,face_cap_z_spread:built.face_cap_z_spread,bevel_depth:built.bevel_depth,planar_face_caps:built.planar_face_caps,piecewise_planar_faces:built.piecewise_planar_faces,construction:built.construction,profile_correspondence:built.profile_correspondence,contour_alignment:built.contour_alignment,geometric_safety:built.geometric_safety,depth_center_units:built.depth_center_units,detail_curves_registered:built.detail_curve_count,detail_rail_count:built.detail_rail_count,detail_rail_attempted_count:built.detail_rail_attempted_count,detail_rail_rejected_count:built.detail_rail_rejected_count,detail_rail_collapsed_count:built.detail_rail_collapsed_count,detail_rail_merge_rejected_count:built.detail_rail_merge_rejected_count,detail_geometry_emitted:built.detail_geometry_emitted,posterior_contour_used:built.posterior_contour_used,cross_view_sections:built.cross_view_sections},detail_projection:built.detail_records});
  }catch(error){failures.push({id:part.id||`component-${index+1}`,label:part.label||`Component ${index+1}`,error:error.message||String(error)});}});
  if(failures.length)throw new Error(`Reference-faithful hard-surface fusion stopped. ${failures.length} component${failures.length===1?"":"s"} failed: ${failures.map(f=>`${f.label}: ${f.error}`).join(" | ")}`);
  const continuity=fitAssemblyContinuity(components,dimensions,core),depthCalibration=calibrateAssemblyDimensions(components,analyses,dimensions,core),merged=mergeMeshes(components.map(c=>c.mesh),core),previewValidation=enforceClosedOutwardSolid(merged,core,"Assembly preview"),preview=previewValidation.mesh,detailCount=components.reduce((s,c)=>s+Number(c.surface_stats?.detail_curves_registered||0),0),detailRailCount=components.reduce((s,c)=>s+Number(c.surface_stats?.detail_rail_count||0),0),detailRailAttempted=components.reduce((s,c)=>s+Number(c.surface_stats?.detail_rail_attempted_count||0),0),detailRailRejected=components.reduce((s,c)=>s+Number(c.surface_stats?.detail_rail_rejected_count||0),0),detailRailCollapsed=components.reduce((s,c)=>s+Number(c.surface_stats?.detail_rail_collapsed_count||0),0),detailRailMergeRejected=components.reduce((s,c)=>s+Number(c.surface_stats?.detail_rail_merge_rejected_count||0),0),sectionCount=components.reduce((s,c)=>s+Number(c.surface_stats?.section_count||0),0),componentVolume=components.reduce((s,c)=>s+Number(c.surface_stats?.enclosed_volume_mm3||0),0),sideLocalSections=components.reduce((s,c)=>s+(c.surface_stats?.cross_view_sections||[]).filter(row=>row.side_component_evidence).length,0),topLocalSections=components.reduce((s,c)=>s+(c.surface_stats?.cross_view_sections||[]).filter(row=>row.top_component_evidence).length,0),maskContourCount=components.filter(c=>{const source=String(c.contour_source||"");return source.startsWith("pixel_mask_")||source.startsWith("blueprint_vector_");}).length;
  return {format:"sentra.continuum.surface-reconstruction.v9",version:VERSION,truth_state:"observed_registered_front_back_contours_calculated_closed_surface_with_side_top_depth_axis",subject_class:front.subject_class||"reference subject",subject_interpretation:subjectInterpretation,components,preview_mesh:preview,connection_graph:audit.connections||[],summary:{component_count:components.length,manipulable_component_count:components.filter(c=>c.manipulable_component).length,solid_component_count:components.filter(c=>c.surface_stats?.outward_winding&&c.surface_stats?.boundary_edges===0&&c.surface_stats?.nonmanifold_edges===0).length,hard_surface_component_count:subjectInterpretation==="anatomical_figure"?0:components.length,front_components:front.components.length,back_reference_used:true,posterior_contour_components:components.filter(c=>c.surface_stats.posterior_contour_used).length,mask_contour_components:maskContourCount,semantic_fallback_components:components.length-maskContourCount,mannequin_envelope_fallback_used:false,reference_fidelity_pipeline:front.pixel_refinement?.pipeline_version||"unavailable",front_profile_points_total:components.reduce((s,c)=>s+Number(c.surface_stats?.front_profile_points||0),0),rear_profile_points_total:components.reduce((s,c)=>s+Number(c.surface_stats?.rear_profile_points||0),0),planar_component_face_caps:false,piecewise_planar_component_faces:components.every(c=>c.surface_stats?.planar_face_caps===false),geometric_fold_gate_passed:components.every(c=>c.surface_stats?.geometric_safety?.safe===true),crossed_perimeter_bridges_allowed:false,maximum_face_cap_z_spread:Math.max(0,...components.map(c=>Number(c.surface_stats?.face_cap_z_spread||0))),controlled_component_bevels:components.every(c=>Number(c.surface_stats?.bevel_depth||0)>0),dimension_calibration:depthCalibration,requested_preview_dimensions:depthCalibration.target_dimensions,actual_preview_dimensions:depthCalibration.after_dimensions,axis_calibration_scales:depthCalibration.axis_scales,dimension_calibration_verified:depthCalibration.verified,side_reference_used:true,top_reference_used:true,local_side_top_depth_authority:true,sentra_semantic_depth_required:false,relative_dimensions_applied:dimensions?.dimensionUnits==="relative",dimension_units:dimensions?.dimensionUnits||"mm",side_component_depth_sections:sideLocalSections,top_component_depth_sections:topLocalSections,top_global_envelope_reused_for_hidden_lower_body:false,reference_editor_transforms_applied:true,digital_anchor_registration_percent:100,connection_gate_passed:(audit.failures||[]).length===0,owner_connection_proof_links:(audit.connections||[]).filter(row=>row.owner_connection_proof_complete===true).length,geometry_core:"ContinuumGeometryCore",construction_method:subjectInterpretation==="anatomical_figure"?"closed_component_local_cross_view_volume_fusion":"registered_56_height_station_front_back_contour_surface_fusion",section_curves_total:sectionCount,detail_curves_registered:detailCount,detail_rail_count:detailRailCount,detail_rail_attempted_count:detailRailAttempted,detail_rail_rejected_count:detailRailRejected,detail_rail_collapsed_count:detailRailCollapsed,detail_rail_merge_rejected_count:detailRailMergeRejected,optional_detail_failures_are_nonfatal:true,base_solid_validation_weakened:false,detail_geometry_emitted:detailRailCount,all_components_outward_winding:true,open_components:0,nonmanifold_components:0,total_component_enclosed_volume_mm3:componentVolume,preview_enclosed_volume_mm3:previewValidation.enclosed_volume_mm3,preview_boundary_edges:previewValidation.boundary_edges,preview_nonmanifold_edges:previewValidation.nonmanifold_edges,continuity_adjustments:continuity.adjustments.length,continuity_score:continuity.score,continuity_target_gap_mm:continuity.target_gap_mm,continuity_pairs_tested:continuity.tested_pairs,continuity_before_mean_gap_mm:continuity.before_mean_gap_mm,continuity_after_mean_gap_mm:continuity.after_mean_gap_mm,continuity_gap_improvement:continuity.gap_improvement,continuity_mode:continuity.mode,reference_placement_preserved:continuity.placement_preserved===true,legacy_prism_fallbacks:0,failed_components:0,internal_structure_generated:false,internal_human_form_generated:false,anatomy_used_for_geometry:false,anatomical_terms_are_component_addresses:subjectInterpretation!=="anatomical_figure",anatomical_terms_support_fit_reasoning:subjectInterpretation==="exterior_assembly",human_occupant_fit_reasoning:subjectInterpretation==="exterior_assembly",occupant_fit_connection_links:(audit.connections||[]).length,occupant_fit_confirmed_links:(audit.connections||[]).filter(row=>row.passed===true).length,occupant_fit_owner_corrected_links:(audit.connections||[]).filter(row=>row.owner_connection_proof_complete===true).length,occupant_fit_envelope_mesh_generated:false,visible_exterior_evidence_is_geometry_authority:subjectInterpretation!=="anatomical_figure",physical_certification:false}};
}
const API={VERSION,SECTION_COUNT,SECTION_SAMPLES,PROFILE_SAMPLES,SURFACE_STATIONS,SURFACE_RING_SAMPLES,buildAssembly,buildComponent,depthRatio,cleanOutline,pointDepthEvidence,fitAssemblyContinuity,sampleClosedOutline,alignClosedProfiles,posteriorOutline,transformConfig,transformPoint2,transformedAxisExtent,transformPart,scanlineSpan,stableMedian,signedMeshVolume,conformMeshWinding,enforceClosedOutwardSolid,enforceClosedDetailRail,validateReconstructionSurface,fusedComponentVolume,registeredProfileHardSurface,componentDepthAt,earClip2D,panelRailPrism,projectedDetailMeshes};
global.ContinuumSurfaceReconstruction=Object.freeze(API);if(typeof module!=="undefined"&&module.exports)module.exports=API;
})(typeof window!=="undefined"?window:globalThis);
