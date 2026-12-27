(function (global) {
  "use strict";

  const EPS = 1e-6;
  const DEFAULT_TOLERANCE = 0.35;
  const clamp = (v,a,b)=>Math.max(a,Math.min(b,v));
  const num = (v,f=0)=>Number.isFinite(Number(v))?Number(v):f;
  const clone = value => JSON.parse(JSON.stringify(value));
  const dist = (a,b)=>Math.hypot(num(a?.[0])-num(b?.[0]),num(a?.[1])-num(b?.[1]));
  const add=(a,b)=>[a[0]+b[0],a[1]+b[1]], sub=(a,b)=>[a[0]-b[0],a[1]-b[1]], scale=(a,s)=>[a[0]*s,a[1]*s];
  const dot=(a,b)=>a[0]*b[0]+a[1]*b[1];
  const len=a=>Math.hypot(a[0],a[1]);
  const unit=a=>{const l=len(a);return l<EPS?[1,0]:[a[0]/l,a[1]/l];};
  const perp=a=>[-a[1],a[0]];
  const midpoint=(a,b)=>[(a[0]+b[0])/2,(a[1]+b[1])/2];
  const almost=(a,b,t=DEFAULT_TOLERANCE)=>dist(a,b)<=t;
  const id = prefix => `${prefix || "sk"}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2,8)}`;

  function normalizeEntity(entity) {
    const e=clone(entity||{}); e.id=String(e.id||id("entity")); e.type=String(e.type||"line"); e.fixed=Boolean(e.fixed);
    if(e.type==="line") { e.p1=[num(e.p1?.[0]),num(e.p1?.[1])]; e.p2=[num(e.p2?.[0],10),num(e.p2?.[1])]; }
    else if(e.type==="circle") { e.c=[num(e.c?.[0]),num(e.c?.[1])]; e.r=Math.max(.05,num(e.r,5)); }
    else if(e.type==="arc") {
      e.p1=[num(e.p1?.[0]),num(e.p1?.[1])]; e.pm=[num(e.pm?.[0],5),num(e.pm?.[1],5)]; e.p2=[num(e.p2?.[0],10),num(e.p2?.[1])];
    } else if(e.type==="spline") e.points=(Array.isArray(e.points)?e.points:[]).map(p=>[num(p?.[0]),num(p?.[1])]);
    else if(e.type==="point") e.p=[num(e.p?.[0]),num(e.p?.[1])];
    else if(e.type==="ellipse") { e.c=[num(e.c?.[0]),num(e.c?.[1])]; e.rx=Math.max(.05,num(e.rx,10)); e.ry=Math.max(.05,num(e.ry,5)); e.angle=num(e.angle,0); }
    e.construction=Boolean(e.construction);
    return e;
  }

  function normalizeConstraint(constraint) {
    const c=clone(constraint||{}); c.id=String(c.id||id("constraint")); c.type=String(c.type||"");
    c.entities=(Array.isArray(c.entities)?c.entities:[]).map(String); c.value=Number.isFinite(Number(c.value))?Number(c.value):null;
    c.axis=String(c.axis||"u"); c.enabled=c.enabled!==false; return c;
  }

  function normalizeSketch(sketch={}) {
    return {
      version:1,
      entities:(Array.isArray(sketch.entities)?sketch.entities:[]).map(normalizeEntity),
      constraints:(Array.isArray(sketch.constraints)?sketch.constraints:[]).map(normalizeConstraint),
      grid_mm:Math.max(.1,num(sketch.grid_mm,1)),
      snap:Boolean(sketch.snap!==false)
    };
  }

  function endpoints(entity) {
    if(!entity)return [];
    if(entity.type==="line")return [{key:"p1",point:entity.p1},{key:"p2",point:entity.p2}];
    if(entity.type==="arc")return [{key:"p1",point:entity.p1},{key:"p2",point:entity.p2}];
    if(entity.type==="spline"&&entity.points.length)return [{key:"p0",point:entity.points[0]},{key:`p${entity.points.length-1}`,point:entity.points[entity.points.length-1]}];
    if(entity.type==="point")return [{key:"p",point:entity.p}];
    return [];
  }

  function setEndpoint(entity,key,point) {
    if(entity.type==="line"||entity.type==="arc") { if(key==="p1"||key==="p2") entity[key]=[point[0],point[1]]; return; }
    if(entity.type==="point") { entity.p=[point[0],point[1]]; return; }
    if(entity.type==="spline") { const index=Math.max(0,Math.min(entity.points.length-1,Number(String(key).replace(/^p/,""))||0)); entity.points[index]=[point[0],point[1]]; }
  }

  function entityCenter(entity) {
    if(entity.type==="line")return midpoint(entity.p1,entity.p2);
    if(entity.type==="circle"||entity.type==="ellipse")return entity.c.slice();
    if(entity.type==="point")return entity.p.slice();
    if(entity.type==="arc"){const g=arcGeometry(entity);return g?g.center:midpoint(entity.p1,entity.p2);}
    if(entity.type==="spline"&&entity.points.length){const sum=entity.points.reduce((a,p)=>add(a,p),[0,0]);return scale(sum,1/entity.points.length);}
    return [0,0];
  }

  function lineLength(entity){return entity?.type==="line"?dist(entity.p1,entity.p2):0;}

  function arcGeometry(entity) {
    const a=entity.p1,b=entity.pm,c=entity.p2;
    const d=2*(a[0]*(b[1]-c[1])+b[0]*(c[1]-a[1])+c[0]*(a[1]-b[1]));
    if(Math.abs(d)<EPS)return null;
    const a2=dot(a,a),b2=dot(b,b),c2=dot(c,c);
    const ux=(a2*(b[1]-c[1])+b2*(c[1]-a[1])+c2*(a[1]-b[1]))/d;
    const uy=(a2*(c[0]-b[0])+b2*(a[0]-c[0])+c2*(b[0]-a[0]))/d;
    const center=[ux,uy],r=dist(center,a);
    const angle=p=>Math.atan2(p[1]-uy,p[0]-ux);
    let a0=angle(a),am=angle(b),a1=angle(c);
    const norm=x=>{while(x<0)x+=Math.PI*2;while(x>=Math.PI*2)x-=Math.PI*2;return x;};
    a0=norm(a0);am=norm(am);a1=norm(a1);
    const ccwDelta=(from,to)=>norm(to-from);
    const ccwMid=ccwDelta(a0,am)<=ccwDelta(a0,a1)+EPS;
    let sweep=ccwMid?ccwDelta(a0,a1):-ccwDelta(a1,a0);
    if(Math.abs(sweep)<EPS)sweep=Math.PI*2;
    return {center,r,a0,sweep};
  }

  function tessellateEntity(entity,segments=36) {
    if(entity.type==="line")return [entity.p1.slice(),entity.p2.slice()];
    if(entity.type==="circle")return Array.from({length:Math.max(16,segments)},(_,i)=>{const a=i*Math.PI*2/Math.max(16,segments);return [entity.c[0]+Math.cos(a)*entity.r,entity.c[1]+Math.sin(a)*entity.r];});
    if(entity.type==="arc") {
      const g=arcGeometry(entity); if(!g)return [entity.p1.slice(),entity.p2.slice()];
      const count=Math.max(6,Math.ceil(Math.abs(g.sweep)/(Math.PI*2)*segments));
      return Array.from({length:count+1},(_,i)=>{const a=g.a0+g.sweep*i/count;return [g.center[0]+Math.cos(a)*g.r,g.center[1]+Math.sin(a)*g.r];});
    }
    if(entity.type==="point")return [entity.p.slice()];
    if(entity.type==="ellipse"){const n=Math.max(24,segments),ca=Math.cos(entity.angle),sa=Math.sin(entity.angle);return Array.from({length:n},(_,i)=>{const t=i*Math.PI*2/n,x=Math.cos(t)*entity.rx,y=Math.sin(t)*entity.ry;return [entity.c[0]+x*ca-y*sa,entity.c[1]+x*sa+y*ca];});}
    if(entity.type==="spline") {
      const pts=entity.points||[];
      // A pen curve: start, two pull handles, end.
      if(entity.bezier&&pts.length===4){const [a,b,c,d]=pts,n=Math.max(12,Math.round(segments/2));return Array.from({length:n+1},(_,i)=>{const t=i/n,u=1-t;return [0,1].map(k=>u*u*u*a[k]+3*u*u*t*b[k]+3*u*t*t*c[k]+t*t*t*d[k]);});}
      if(pts.length<2)return pts.map(p=>p.slice());
      if(pts.length===2)return pts.map(p=>p.slice());
      const out=[];
      const get=i=>pts[Math.max(0,Math.min(pts.length-1,i))];
      for(let i=0;i<pts.length-1;i+=1){const p0=get(i-1),p1=get(i),p2=get(i+1),p3=get(i+2);const steps=8;for(let s=0;s<steps;s+=1){const t=s/steps,t2=t*t,t3=t2*t;out.push([
        .5*((2*p1[0])+(-p0[0]+p2[0])*t+(2*p0[0]-5*p1[0]+4*p2[0]-p3[0])*t2+(-p0[0]+3*p1[0]-3*p2[0]+p3[0])*t3),
        .5*((2*p1[1])+(-p0[1]+p2[1])*t+(2*p0[1]-5*p1[1]+4*p2[1]-p3[1])*t2+(-p0[1]+3*p1[1]-3*p2[1]+p3[1])*t3)
      ]);} } out.push(pts[pts.length-1].slice());return out;
    }
    return [];
  }

  function nearestEndpointPair(a,b) {
    let best=null,bestDist=Infinity;
    for(const ea of endpoints(a))for(const eb of endpoints(b)){const d=dist(ea.point,eb.point);if(d<bestDist){bestDist=d;best={a:ea,b:eb,distance:d};}}
    return best;
  }

  function translateEntity(entity,delta) {
    const move=p=>[p[0]+delta[0],p[1]+delta[1]];
    if(entity.type==="line"){entity.p1=move(entity.p1);entity.p2=move(entity.p2);}
    else if(entity.type==="circle"||entity.type==="ellipse")entity.c=move(entity.c);
    else if(entity.type==="arc"){entity.p1=move(entity.p1);entity.pm=move(entity.pm);entity.p2=move(entity.p2);}
    else if(entity.type==="spline")entity.points=entity.points.map(move);
    else if(entity.type==="point")entity.p=move(entity.p);
  }

  function applyConstraint(entitiesById,constraint) {
    if(!constraint.enabled)return {residual:0,changed:false};
    const es=constraint.entities.map(id=>entitiesById.get(id)).filter(Boolean);
    if(!es.length)return {residual:Infinity,changed:false};
    let residual=0,changed=false;
    const moveLineToDirection=(e,dir,preserveLength=true)=>{if(e.fixed||e.type!=="line")return;const c=midpoint(e.p1,e.p2),L=preserveLength?Math.max(.05,lineLength(e)):1,d=unit(dir);e.p1=[c[0]-d[0]*L/2,c[1]-d[1]*L/2];e.p2=[c[0]+d[0]*L/2,c[1]+d[1]*L/2];changed=true;};
    switch(constraint.type){
      case "horizontal": {const e=es[0];if(e.type!=="line")break;residual=Math.abs(e.p2[1]-e.p1[1]);if(!e.fixed){const y=(e.p1[1]+e.p2[1])/2;e.p1[1]=y;e.p2[1]=y;changed=true;}break;}
      case "vertical": {const e=es[0];if(e.type!=="line")break;residual=Math.abs(e.p2[0]-e.p1[0]);if(!e.fixed){const x=(e.p1[0]+e.p2[0])/2;e.p1[0]=x;e.p2[0]=x;changed=true;}break;}
      case "coincident": {if(es.length<2)break;const pair=nearestEndpointPair(es[0],es[1]);if(!pair)break;residual=pair.distance;const p=midpoint(pair.a.point,pair.b.point);if(!es[0].fixed)setEndpoint(es[0],pair.a.key,p);if(!es[1].fixed)setEndpoint(es[1],pair.b.key,p);changed=true;break;}
      case "parallel": {if(es.length<2||es[0].type!=="line"||es[1].type!=="line")break;const d1=unit(sub(es[0].p2,es[0].p1)),d2=unit(sub(es[1].p2,es[1].p1));residual=Math.abs(d1[0]*d2[1]-d1[1]*d2[0]);if(!es[1].fixed)moveLineToDirection(es[1],dot(d1,d2)<0?scale(d1,-1):d1);else if(!es[0].fixed)moveLineToDirection(es[0],d2);break;}
      case "perpendicular": {if(es.length<2||es[0].type!=="line"||es[1].type!=="line")break;const d1=unit(sub(es[0].p2,es[0].p1)),d2=unit(sub(es[1].p2,es[1].p1));residual=Math.abs(dot(d1,d2));if(!es[1].fixed)moveLineToDirection(es[1],perp(d1));else if(!es[0].fixed)moveLineToDirection(es[0],perp(d2));break;}
      case "equal": {if(es.length<2)break;const a=es[0],b=es[1];if(a.type==="line"&&b.type==="line"){const target=lineLength(a);residual=Math.abs(target-lineLength(b));if(!b.fixed){const c=midpoint(b.p1,b.p2),d=unit(sub(b.p2,b.p1));b.p1=[c[0]-d[0]*target/2,c[1]-d[1]*target/2];b.p2=[c[0]+d[0]*target/2,c[1]+d[1]*target/2];changed=true;}}else if(a.type==="circle"&&b.type==="circle"){residual=Math.abs(a.r-b.r);if(!b.fixed){b.r=a.r;changed=true;}}break;}
      case "tangent": {if(es.length<2)break;let line=es.find(e=>e.type==="line"),circle=es.find(e=>e.type==="circle"||e.type==="arc");if(!line||!circle)break;const cg=circle.type==="circle"?{center:circle.c,r:circle.r}:arcGeometry(circle);if(!cg)break;const d=unit(sub(line.p2,line.p1)),n=perp(d),signed=dot(sub(cg.center,line.p1),n),target=(signed<0?-1:1)*cg.r;residual=Math.abs(Math.abs(signed)-cg.r);if(!line.fixed){const delta=signed-target;line.p1=add(line.p1,scale(n,delta));line.p2=add(line.p2,scale(n,delta));changed=true;}break;}
      case "symmetry_u": case "symmetry_v": {const axis=constraint.type.endsWith("u")?"u":"v";for(const e of es){if(e.fixed)continue;const c=entityCenter(e);const delta=axis==="u"?-c[1]:-c[0];if(e.type==="line"){if(axis==="u"){e.p1[1]+=delta;e.p2[1]+=delta;}else{e.p1[0]+=delta;e.p2[0]+=delta;}}else if(e.type==="circle"){if(axis==="u")e.c[1]+=delta;else e.c[0]+=delta;}else if(e.type==="arc"){for(const k of ["p1","pm","p2"]){if(axis==="u")e[k][1]+=delta;else e[k][0]+=delta;}}else if(e.type==="spline"){e.points.forEach(p=>{if(axis==="u")p[1]+=delta;else p[0]+=delta;});}residual=Math.max(residual,Math.abs(axis==="u"?c[1]:c[0]));changed=true;}break;}
      case "dimension_length": {const e=es[0];if(e.type!=="line"||constraint.value==null)break;const target=Math.max(.05,constraint.value),current=lineLength(e);residual=Math.abs(current-target);if(!e.fixed){const c=midpoint(e.p1,e.p2),d=unit(sub(e.p2,e.p1));e.p1=[c[0]-d[0]*target/2,c[1]-d[1]*target/2];e.p2=[c[0]+d[0]*target/2,c[1]+d[1]*target/2];changed=true;}break;}
      case "dimension_radius": {const e=es[0];if(e.type!=="circle"||constraint.value==null)break;const target=Math.max(.05,constraint.value);residual=Math.abs(e.r-target);if(!e.fixed){e.r=target;changed=true;}break;}
      case "fix": {const e=es[0];residual=e.fixed?0:1;e.fixed=true;changed=true;break;}
      // Concentric: move the second curve so its center matches the first.
      case "concentric": {if(es.length<2)break;const centerOf=e=>e.type==="arc"?arcGeometry(e)?.center:(e.type==="circle"||e.type==="ellipse")?e.c:null;const a=centerOf(es[0]),b=centerOf(es[1]);if(!a||!b)break;residual=dist(a,b);const target=es[1].fixed?es[0]:es[1],delta=es[1].fixed?sub(b,a):sub(a,b);if(!target.fixed&&residual>EPS){translateEntity(target,delta);changed=true;}break;}
      // Midpoint: put a point (or the nearest endpoint of a curve) at a line's midpoint.
      case "midpoint": {if(es.length<2)break;let line=es[1],other=es[0];if(line.type!=="line"&&other.type==="line"){line=es[0];other=es[1];}if(line.type!=="line")break;const mid=midpoint(line.p1,line.p2);const ends=endpoints(other);if(!ends.length)break;let best=ends[0];for(const ep of ends)if(dist(ep.point,mid)<dist(best.point,mid))best=ep;residual=dist(best.point,mid);if(residual<=EPS)break;if(!other.fixed){setEndpoint(other,best.key,mid);changed=true;}else if(!line.fixed){const delta=sub(best.point,mid);line.p1=add(line.p1,delta);line.p2=add(line.p2,delta);changed=true;}break;}
      // Collinear: project the second line onto the first line's infinite line.
      case "collinear": {if(es.length<2||es[0].type!=="line"||es[1].type!=="line")break;const [a,b]=es[1].fixed?[es[1],es[0]]:[es[0],es[1]];const d=unit(sub(a.p2,a.p1)),n=perp(d);const off1=dot(sub(b.p1,a.p1),n),off2=dot(sub(b.p2,a.p1),n);residual=Math.max(Math.abs(off1),Math.abs(off2));if(!b.fixed&&residual>EPS){b.p1=sub(b.p1,scale(n,off1));b.p2=sub(b.p2,scale(n,off2));changed=true;}break;}
    }
    return {residual,changed};
  }

  function estimateDof(entities,constraints) {
    let dof=0;for(const e of entities){if(e.fixed)continue;if(e.type==="line")dof+=4;else if(e.type==="circle")dof+=3;else if(e.type==="arc")dof+=6;else if(e.type==="spline")dof+=e.points.length*2;else if(e.type==="point")dof+=2;else if(e.type==="ellipse")dof+=5;}
    const rank={horizontal:1,vertical:1,coincident:2,parallel:1,perpendicular:1,equal:1,tangent:1,symmetry_u:1,symmetry_v:1,dimension_length:1,dimension_radius:1,fix:6,concentric:2,midpoint:2,collinear:2};
    for(const c of constraints)if(c.enabled!==false)dof-=rank[c.type]||0;
    return Math.max(0,dof);
  }

  function solveSketch(sketch={},options={}) {
    const out=normalizeSketch(sketch);const map=new Map(out.entities.map(e=>[e.id,e]));let maxResidual=0;
    const iterations=Math.max(1,Math.min(32,num(options.iterations,12)));
    for(let i=0;i<iterations;i+=1){maxResidual=0;for(const c of out.constraints){const r=applyConstraint(map,c);if(Number.isFinite(r.residual))maxResidual=Math.max(maxResidual,r.residual);}}
    const unsatisfied=[];for(const c of out.constraints){const before=clone(Array.from(map.values()));const r=applyConstraint(map,c);if(Number.isFinite(r.residual)&&r.residual>Math.max(.02,num(options.tolerance,.05)))unsatisfied.push({id:c.id,type:c.type,residual:r.residual});
      // constraint application is idempotent enough for the supported set; no rollback needed.
      void before;
    }
    const dof=estimateDof(out.entities,out.constraints);
    const loops=buildContours(out,{tolerance:options.contourTolerance||DEFAULT_TOLERANCE});
    return {sketch:out,degrees_of_freedom:dof,status:unsatisfied.length?"constraint_conflict":(dof===0?"fully_constrained":"under_constrained"),unsatisfied,closed_profiles:loops.length,max_residual:maxResidual};
  }

  function snapPoint(sketch,point,options={}) {
    const s=normalizeSketch(sketch),grid=Math.max(.1,num(options.grid_mm,s.grid_mm)),tolerance=Math.max(.05,num(options.tolerance,1.2));
    let p=[num(point?.[0]),num(point?.[1])],source="free";
    const refs=[];for(const e of s.entities){for(const ep of endpoints(e))refs.push({point:ep.point,source:`${e.id}:${ep.key}`});if(e.type==="circle"||e.type==="ellipse")refs.push({point:e.c,source:`${e.id}:center`});if(e.type==="line")refs.push({point:midpoint(e.p1,e.p2),source:`${e.id}:midpoint`});}
    let best=null,bestDist=Infinity;for(const ref of refs){const d=dist(p,ref.point);if(d<bestDist){bestDist=d;best=ref;}}
    if(best&&bestDist<=tolerance){p=best.point.slice();source=best.source;} else if(options.grid!==false&&s.snap!==false){p=[Math.round(p[0]/grid)*grid,Math.round(p[1]/grid)*grid];source="grid";}
    return {point:p,source};
  }

  function buildContours(sketch={},options={}) {
    const s=normalizeSketch(sketch),tol=Math.max(.05,num(options.tolerance,DEFAULT_TOLERANCE));const loops=[];const open=[];
    for(const e of s.entities){if(e.construction)continue;if(e.type==="circle"||e.type==="ellipse"){loops.push(tessellateEntity(e,48));continue;}if(["line","arc","spline"].includes(e.type)){const pts=tessellateEntity(e,48);if(pts.length>=2)open.push({id:e.id,points:pts});}}
    const used=new Set();
    for(let i=0;i<open.length;i+=1){if(used.has(i))continue;let pts=open[i].points.slice();used.add(i);let guard=0;
      while(guard++<open.length+4){const end=pts[pts.length-1];if(pts.length>2&&almost(end,pts[0],tol)){pts[pts.length-1]=pts[0].slice();break;}let found=-1,reverse=false;
        for(let j=0;j<open.length;j+=1){if(used.has(j))continue;const candidate=open[j].points;if(almost(end,candidate[0],tol)){found=j;reverse=false;break;}if(almost(end,candidate[candidate.length-1],tol)){found=j;reverse=true;break;}}
        if(found<0)break;used.add(found);let next=open[found].points.slice();if(reverse)next.reverse();next[0]=end.slice();pts=pts.concat(next.slice(1));
      }
      if(pts.length>3&&almost(pts[pts.length-1],pts[0],tol)){pts.pop();loops.push(removeNearDuplicates(pts,tol*.25));}
    }
    return loops.filter(loop=>loop.length>=3&&Math.abs(signedArea(loop))>.01);
  }

  function removeNearDuplicates(points,tol=.02){const out=[];for(const p of points){if(!out.length||dist(out[out.length-1],p)>tol)out.push(p.slice());}if(out.length>2&&almost(out[0],out[out.length-1],tol))out.pop();return out;}
  function signedArea(points){let a=0;for(let i=0;i<points.length;i++){const j=(i+1)%points.length;a+=points[i][0]*points[j][1]-points[j][0]*points[i][1];}return a/2;}
  function pointInPolygon(point,poly){let inside=false;for(let i=0,j=poly.length-1;i<poly.length;j=i++){const xi=poly[i][0],yi=poly[i][1],xj=poly[j][0],yj=poly[j][1];const hit=((yi>point[1])!==(yj>point[1]))&&(point[0]<(xj-xi)*(point[1]-yi)/(yj-yi+EPS)+xi);if(hit)inside=!inside;}return inside;}

  function entityDistance(entity,point) {
    const p=[num(point?.[0]),num(point?.[1])];
    if(entity.type==="circle")return Math.abs(dist(entity.c,p)-entity.r);
    if(entity.type==="point")return dist(entity.p,p);
    const pts=tessellateEntity(entity,48);if(entity.type==="ellipse"&&pts.length)pts.push(pts[0].slice());let best=Infinity;for(let i=0;i<pts.length-1;i++){const a=pts[i],b=pts[i+1],ab=sub(b,a),den=dot(ab,ab)||1,t=clamp(dot(sub(p,a),ab)/den,0,1),q=add(a,scale(ab,t));best=Math.min(best,dist(p,q));}return best;
  }

  global.ContinuumSketchKernel={normalizeSketch,normalizeEntity,normalizeConstraint,solveSketch,snapPoint,tessellateEntity,buildContours,signedArea,pointInPolygon,entityDistance,arcGeometry,endpoints,entityCenter,translateEntity,id,version:"1.1.0"};
  if(typeof module!=="undefined"&&module.exports)module.exports=global.ContinuumSketchKernel;
})(typeof window!=="undefined"?window:globalThis);
