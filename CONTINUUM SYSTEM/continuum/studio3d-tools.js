(function (global) {
  "use strict";

  const MAX_VERTICES = 65000;
  const EPS = 1e-7;
  const clone = value => JSON.parse(JSON.stringify(value));
  const clamp = (value, low, high) => Math.max(low, Math.min(high, Number(value) || 0));

  function assertMesh(mesh) {
    if (!mesh || !Array.isArray(mesh.positions) || !Array.isArray(mesh.indices)) throw new Error("The selected object does not contain editable mesh geometry.");
    if (mesh.positions.length % 3 !== 0 || mesh.indices.length % 3 !== 0) throw new Error("The selected mesh arrays are incomplete.");
    if (mesh.positions.length / 3 > MAX_VERTICES) throw new Error("This mesh exceeds Continuum's protected interactive vertex limit. Reduce or split it first.");
  }

  function bounds(mesh) {
    assertMesh(mesh);
    const min = [Infinity,Infinity,Infinity], max = [-Infinity,-Infinity,-Infinity];
    for (let i=0;i<mesh.positions.length;i+=3) {
      for (let axis=0;axis<3;axis+=1) {
        const value=Number(mesh.positions[i+axis]||0);
        min[axis]=Math.min(min[axis],value);max[axis]=Math.max(max[axis],value);
      }
    }
    return {min,max};
  }

  function recalculateNormals(mesh) {
    assertMesh(mesh);
    const positions=mesh.positions.map(Number), indices=mesh.indices.map(Number);
    const normals=new Array(positions.length).fill(0);
    for(let i=0;i<indices.length;i+=3){
      const ia=indices[i]*3,ib=indices[i+1]*3,ic=indices[i+2]*3;
      const ax=positions[ia],ay=positions[ia+1],az=positions[ia+2];
      const bx=positions[ib],by=positions[ib+1],bz=positions[ib+2];
      const cx=positions[ic],cy=positions[ic+1],cz=positions[ic+2];
      const ux=bx-ax,uy=by-ay,uz=bz-az,vx=cx-ax,vy=cy-ay,vz=cz-az;
      const nx=uy*vz-uz*vy,ny=uz*vx-ux*vz,nz=ux*vy-uy*vx;
      for(const base of [ia,ib,ic]){normals[base]+=nx;normals[base+1]+=ny;normals[base+2]+=nz;}
    }
    for(let i=0;i<normals.length;i+=3){const length=Math.hypot(normals[i],normals[i+1],normals[i+2])||1;normals[i]/=length;normals[i+1]/=length;normals[i+2]/=length;}
    return {positions,indices,normals,bounds:mesh.bounds?clone(mesh.bounds):bounds({positions,indices})};
  }

  function weldMesh(mesh,tolerance=0.00008){
    assertMesh(mesh);tolerance=Math.max(1e-7,Math.abs(Number(tolerance)||0.00008));
    const positions=[], map=new Map(), remap=new Array(mesh.positions.length/3);
    const key=(x,y,z)=>[x,y,z].map(v=>Math.round(v/tolerance)).join(",");
    for(let i=0;i<mesh.positions.length;i+=3){
      const x=Number(mesh.positions[i]||0),y=Number(mesh.positions[i+1]||0),z=Number(mesh.positions[i+2]||0),k=key(x,y,z);
      let target=map.get(k);
      if(target==null){target=positions.length/3;map.set(k,target);positions.push(x,y,z);}remap[i/3]=target;
    }
    const indices=[];
    for(let i=0;i<mesh.indices.length;i+=3){const a=remap[mesh.indices[i]],b=remap[mesh.indices[i+1]],c=remap[mesh.indices[i+2]];if(a!==b&&b!==c&&a!==c)indices.push(a,b,c);}
    return recalculateNormals({positions,indices,bounds:bounds({positions,indices})});
  }

  function topologyStats(mesh){
    const welded=weldMesh(mesh);
    const edges=new Map();
    for(let i=0;i<welded.indices.length;i+=3){const tri=[welded.indices[i],welded.indices[i+1],welded.indices[i+2]];for(const pair of [[tri[0],tri[1]],[tri[1],tri[2]],[tri[2],tri[0]]]){const a=Math.min(...pair),b=Math.max(...pair),k=a+":"+b;edges.set(k,(edges.get(k)||0)+1);}}
    const boundary=Array.from(edges.values()).filter(count=>count===1).length;
    const nonmanifold=Array.from(edges.values()).filter(count=>count>2).length;
    return {vertices:welded.positions.length/3,triangles:welded.indices.length/3,edges:edges.size,boundary_edges:boundary,nonmanifold_edges:nonmanifold,closed:boundary===0&&nonmanifold===0};
  }

  function subdivide(mesh,levels=1){
    let current=weldMesh(mesh);levels=Math.max(1,Math.min(2,Math.round(Number(levels)||1)));
    for(let level=0;level<levels;level+=1){
      const positions=current.positions.slice(),edgeMid=new Map(),indices=[];
      const midpoint=(a,b)=>{const low=Math.min(a,b),high=Math.max(a,b),key=low+":"+high;if(edgeMid.has(key))return edgeMid.get(key);const ai=a*3,bi=b*3,index=positions.length/3;positions.push((positions[ai]+positions[bi])/2,(positions[ai+1]+positions[bi+1])/2,(positions[ai+2]+positions[bi+2])/2);edgeMid.set(key,index);return index;};
      for(let i=0;i<current.indices.length;i+=3){const a=current.indices[i],b=current.indices[i+1],c=current.indices[i+2],ab=midpoint(a,b),bc=midpoint(b,c),ca=midpoint(c,a);indices.push(a,ab,ca,ab,b,bc,ca,bc,c,ab,bc,ca);}
      if(positions.length/3>MAX_VERTICES)throw new Error("Subdivision would exceed the protected interactive mesh limit. Reduce the mesh first.");
      current=recalculateNormals({positions,indices,bounds:bounds({positions,indices})});
    }
    return current;
  }

  function adjacency(mesh){
    const lists=Array.from({length:mesh.positions.length/3},()=>new Set());
    for(let i=0;i<mesh.indices.length;i+=3){const a=mesh.indices[i],b=mesh.indices[i+1],c=mesh.indices[i+2];lists[a].add(b);lists[a].add(c);lists[b].add(a);lists[b].add(c);lists[c].add(a);lists[c].add(b);}return lists;
  }

  function smooth(mesh,strength=0.35,iterations=2){
    let current=weldMesh(mesh);strength=clamp(strength,0,1);iterations=Math.max(1,Math.min(8,Math.round(Number(iterations)||2)));
    const neighbors=adjacency(current);
    for(let pass=0;pass<iterations;pass+=1){const source=current.positions.slice(),next=source.slice();for(let vertex=0;vertex<neighbors.length;vertex+=1){const set=neighbors[vertex];if(!set.size)continue;let x=0,y=0,z=0;for(const neighbor of set){x+=source[neighbor*3];y+=source[neighbor*3+1];z+=source[neighbor*3+2];}x/=set.size;y/=set.size;z/=set.size;const base=vertex*3;next[base]=source[base]+(x-source[base])*strength;next[base+1]=source[base+1]+(y-source[base+1])*strength;next[base+2]=source[base+2]+(z-source[base+2])*strength;}current=recalculateNormals({positions:next,indices:current.indices.slice(),bounds:bounds({positions:next,indices:current.indices})});}
    return current;
  }

  function inflate(mesh,amount=0.04){
    const current=recalculateNormals(weldMesh(mesh));amount=Number(amount)||0;const positions=current.positions.slice();
    for(let i=0;i<positions.length;i+=3){positions[i]+=current.normals[i]*amount;positions[i+1]+=current.normals[i+1]*amount;positions[i+2]+=current.normals[i+2]*amount;}
    return recalculateNormals({positions,indices:current.indices.slice(),bounds:bounds({positions,indices:current.indices})});
  }

  function axisIndex(axis){return ({x:0,y:1,z:2})[String(axis||"y").toLowerCase()] ?? 1;}
  function perpendicularAxes(axis){const a=axisIndex(axis);return [0,1,2].filter(value=>value!==a);}

  function taper(mesh,amount=0.35,axis="y"){
    const current=weldMesh(mesh),a=axisIndex(axis),other=perpendicularAxes(axis),b=bounds(current),min=b.min[a],span=Math.max(EPS,b.max[a]-min),positions=current.positions.slice();amount=clamp(amount,-0.95,2);
    for(let i=0;i<positions.length;i+=3){const t=(positions[i+a]-min)/span-.5,scale=1+amount*t*2;positions[i+other[0]]*=scale;positions[i+other[1]]*=scale;}
    return recalculateNormals({positions,indices:current.indices.slice(),bounds:bounds({positions,indices:current.indices})});
  }

  function twist(mesh,degrees=45,axis="y"){
    const current=weldMesh(mesh),a=axisIndex(axis),other=perpendicularAxes(axis),b=bounds(current),min=b.min[a],span=Math.max(EPS,b.max[a]-min),positions=current.positions.slice(),radians=(Number(degrees)||0)*Math.PI/180;
    for(let i=0;i<positions.length;i+=3){const t=(positions[i+a]-min)/span-.5,angle=radians*t,c=Math.cos(angle),s=Math.sin(angle),u=positions[i+other[0]],v=positions[i+other[1]];positions[i+other[0]]=u*c-v*s;positions[i+other[1]]=u*s+v*c;}
    return recalculateNormals({positions,indices:current.indices.slice(),bounds:bounds({positions,indices:current.indices})});
  }

  function bend(mesh,degrees=30,axis="y"){
    const current=weldMesh(mesh),a=axisIndex(axis),other=perpendicularAxes(axis),bendAxis=other[0],depthAxis=other[1],b=bounds(current),min=b.min[a],span=Math.max(EPS,b.max[a]-min),theta=(Number(degrees)||0)*Math.PI/180;
    if(Math.abs(theta)<1e-5)return current;const radius=span/theta,positions=current.positions.slice();
    for(let i=0;i<positions.length;i+=3){const along=positions[i+a]-min,localAngle=along/span*theta,offset=positions[i+bendAxis],depth=positions[i+depthAxis],r=radius+offset;positions[i+a]=min+Math.sin(localAngle)*r;positions[i+bendAxis]=Math.cos(localAngle)*r-radius;positions[i+depthAxis]=depth;}
    return recalculateNormals({positions,indices:current.indices.slice(),bounds:bounds({positions,indices:current.indices})});
  }

  function mirrorGeometry(mesh,axis="x"){
    const current=weldMesh(mesh),a=axisIndex(axis),positions=current.positions.slice(),indices=[];for(let i=a;i<positions.length;i+=3)positions[i]=-positions[i];for(let i=0;i<current.indices.length;i+=3)indices.push(current.indices[i],current.indices[i+2],current.indices[i+1]);return recalculateNormals({positions,indices,bounds:bounds({positions,indices})});
  }

  function symmetry(mesh,axis="x"){
    const current=weldMesh(mesh),mirrored=mirrorGeometry(current,axis),offset=current.positions.length/3,positions=current.positions.concat(mirrored.positions),indices=current.indices.concat(mirrored.indices.map(value=>value+offset));if(positions.length/3>MAX_VERTICES)throw new Error("Symmetry would exceed the protected interactive mesh limit.");return weldMesh({positions,indices,bounds:bounds({positions,indices})},0.00012);
  }

  function shell(mesh,thickness=0.025){
    const current=recalculateNormals(weldMesh(mesh));thickness=Math.max(0.0005,Math.abs(Number(thickness)||0.025));const count=current.positions.length/3,positions=[],indices=[];
    for(let i=0;i<count;i+=1){const base=i*3;positions.push(current.positions[base]+current.normals[base]*thickness/2,current.positions[base+1]+current.normals[base+1]*thickness/2,current.positions[base+2]+current.normals[base+2]*thickness/2);}
    for(let i=0;i<count;i+=1){const base=i*3;positions.push(current.positions[base]-current.normals[base]*thickness/2,current.positions[base+1]-current.normals[base+1]*thickness/2,current.positions[base+2]-current.normals[base+2]*thickness/2);}
    for(let i=0;i<current.indices.length;i+=3){const a=current.indices[i],b=current.indices[i+1],c=current.indices[i+2];indices.push(a,b,c,a+count,c+count,b+count);}
    if(positions.length/3>MAX_VERTICES)throw new Error("Shell would exceed the protected interactive mesh limit. Reduce the mesh first.");return recalculateNormals({positions,indices,bounds:bounds({positions,indices})});
  }

  function reduce(mesh,ratio=0.55){
    const source=weldMesh(mesh);ratio=clamp(ratio,0.08,0.98);if(ratio>0.96)return source;
    const b=bounds(source),span=Math.max(b.max[0]-b.min[0],b.max[1]-b.min[1],b.max[2]-b.min[2],EPS);const target=Math.max(16,Math.round((source.positions.length/3)*ratio));
    let best=source;
    for(let attempt=1;attempt<=8;attempt+=1){const cells=Math.max(2,Math.cbrt(target)*(0.72+attempt*0.10)),step=span/cells,map=new Map(),positions=[],remap=new Array(source.positions.length/3);for(let i=0;i<source.positions.length;i+=3){const key=[0,1,2].map(a=>Math.round(source.positions[i+a]/step)).join(",");let index=map.get(key);if(index==null){index=positions.length/3;map.set(key,index);positions.push(source.positions[i],source.positions[i+1],source.positions[i+2]);}remap[i/3]=index;}const indices=[];for(let i=0;i<source.indices.length;i+=3){const a=remap[source.indices[i]],bb=remap[source.indices[i+1]],c=remap[source.indices[i+2]];if(a!==bb&&bb!==c&&a!==c)indices.push(a,bb,c);}if(indices.length>=12){const candidate=weldMesh({positions,indices,bounds:bounds({positions,indices})});const sourceStats=topologyStats(source),candidateStats=topologyStats(candidate);const safe=(sourceStats.closed?candidateStats.closed:true)&&candidateStats.nonmanifold_edges<=sourceStats.nonmanifold_edges;if(safe){best=candidate;if(candidate.positions.length/3<=target*1.25)break;}}}
    return best;
  }

  function autoRemesh(mesh,quality="balanced"){
    let current=weldMesh(mesh);const stats=topologyStats(current);if(stats.triangles<900&&current.positions.length/3<15000)current=subdivide(current,1);current=smooth(current,quality==="detail"?0.16:0.24,quality==="detail"?1:2);if(current.positions.length/3>24000)current=reduce(current,quality==="detail"?0.78:0.62);return weldMesh(current);
  }

  function componentMeshes(mesh){
    const current=weldMesh(mesh),triangleCount=current.indices.length/3;if(triangleCount<2)return[current];const triByVertex=Array.from({length:current.positions.length/3},()=>[]);for(let tri=0;tri<triangleCount;tri+=1)for(let j=0;j<3;j+=1)triByVertex[current.indices[tri*3+j]].push(tri);const visited=new Uint8Array(triangleCount),components=[];for(let start=0;start<triangleCount;start+=1){if(visited[start])continue;const queue=[start],triangles=[];visited[start]=1;while(queue.length){const tri=queue.pop();triangles.push(tri);for(let j=0;j<3;j+=1){for(const neighbor of triByVertex[current.indices[tri*3+j]])if(!visited[neighbor]){visited[neighbor]=1;queue.push(neighbor);}}}components.push(triangles);}return components.sort((a,b)=>b.length-a.length).map(group=>{const used=new Map(),positions=[],indices=[];for(const tri of group){for(let j=0;j<3;j+=1){const old=current.indices[tri*3+j];let next=used.get(old);if(next==null){next=positions.length/3;used.set(old,next);positions.push(current.positions[old*3],current.positions[old*3+1],current.positions[old*3+2]);}indices.push(next);}}return recalculateNormals({positions,indices,bounds:bounds({positions,indices})});});
  }

  function normalizeComponent(parent,mesh,index){
    const b=bounds(mesh),center=b.min.map((value,a)=>(value+b.max[a])/2),span=b.min.map((value,a)=>Math.max(0.0001,b.max[a]-value)),positions=mesh.positions.slice();for(let i=0;i<positions.length;i+=3)for(let a=0;a<3;a+=1)positions[i+a]=(positions[i+a]-center[a])/span[a];const dimensions=span.map((value,a)=>Math.max(0.1,value*Number(parent.dimensions?.[a]||1))),position=center.map((value,a)=>Number(parent.position?.[a]||0)+value*Number(parent.dimensions?.[a]||1));const normalized=recalculateNormals({positions,indices:mesh.indices.slice(),bounds:{min:[-.5,-.5,-.5],max:[.5,.5,.5]}});return Object.assign({},clone(parent),{id:String(parent.id)+"-shell-"+(index+1),name:String(parent.name||"Mesh")+" Shell "+(index+1),primitive:"mesh",position,rotation:[0,0,0],dimensions,mesh:normalized,mesh_hash:hashMesh(normalized),created_from:"studio3d-separate-shells",feature:Object.assign({},clone(parent.feature||{}),{studio3d_separated_from:parent.id})});
  }

  function hashMesh(mesh){let hash=2166136261,sample=[].concat(mesh.positions||[],mesh.indices||[]);for(let i=0;i<sample.length;i+=Math.max(1,Math.floor(sample.length/12000))){const text=String(Number(sample[i]).toFixed(5));for(let j=0;j<text.length;j+=1){hash^=text.charCodeAt(j);hash=Math.imul(hash,16777619);}}return (hash>>>0).toString(16).padStart(8,"0")+"-"+(mesh.positions?.length||0)+"-"+(mesh.indices?.length||0);}

  function editableObject(object,csg){
    if(!object)throw new Error("Select one object first.");if(object.primitive==="mesh"&&object.mesh){const next=clone(object);next.mesh=weldMesh(next.mesh);next.mesh_hash=hashMesh(next.mesh);return next;}if(!csg||typeof csg.sceneGeometry!=="function")throw new Error("Continuum's mechanical geometry engine is not available.");const geometry=csg.sceneGeometry([object]);return Object.assign({},clone(object),{primitive:"mesh",position:geometry.position,rotation:[0,0,0],dimensions:geometry.dimensions,mesh:weldMesh(geometry.mesh),mesh_hash:geometry.mesh_hash,created_from:"studio3d-editable-mesh",feature:Object.assign({},clone(object.feature||{}),{studio3d_source_primitive:object.primitive})});
  }

  function applyMesh(object,mesh,operation,parameters,csg){const next=editableObject(object,csg);next.mesh=mesh;next.mesh_hash=hashMesh(mesh);next.modifiers=Array.isArray(next.modifiers)?next.modifiers:[];next.modifiers.push({id:"modifier-"+Date.now().toString(36)+"-"+Math.random().toString(36).slice(2,6),type:operation,parameters:clone(parameters||{}),applied:true});if(next.modifiers.length>40)next.modifiers=next.modifiers.slice(-40);next.feature=Object.assign({},clone(next.feature||{}),{studio3d_last_operation:operation});return next;}

  function modifyObject(object,operation,parameters={},csg){const editable=editableObject(object,csg);let mesh=editable.mesh;switch(operation){case"convert":return editable;case"weld":mesh=weldMesh(mesh,parameters.tolerance);break;case"normals":mesh=recalculateNormals(mesh);break;case"subdivide":mesh=subdivide(mesh,parameters.levels);break;case"smooth":mesh=smooth(mesh,parameters.strength,parameters.iterations);break;case"inflate":mesh=inflate(mesh,parameters.amount);break;case"deflate":mesh=inflate(mesh,-Math.abs(Number(parameters.amount)||0.04));break;case"taper":mesh=taper(mesh,parameters.amount,parameters.axis);break;case"twist":mesh=twist(mesh,parameters.degrees,parameters.axis);break;case"bend":mesh=bend(mesh,parameters.degrees,parameters.axis);break;case"mirror_geometry":mesh=mirrorGeometry(mesh,parameters.axis);break;case"symmetry":mesh=symmetry(mesh,parameters.axis);break;case"shell":mesh=shell(mesh,parameters.thickness);break;case"reduce":mesh=reduce(mesh,parameters.ratio);break;case"auto_remesh":mesh=autoRemesh(mesh,parameters.quality);break;default:throw new Error("Unknown Studio 3D operation: "+operation);}return applyMesh(editable,mesh,operation,parameters,csg);}

  function separateObjectShells(object,csg){const editable=editableObject(object,csg),components=componentMeshes(editable.mesh);if(components.length<2)return [editable];return components.slice(0,96).map((mesh,index)=>normalizeComponent(editable,mesh,index));}

  function materialPreview(object,options={}){const next=clone(object);next.material=Object.assign({model:"continuum-standard",metalness:0.0,roughness:0.45,emission:0.0},next.material||{},options||{});next.material.metalness=clamp(next.material.metalness,0,1);next.material.roughness=clamp(next.material.roughness,0.03,1);next.material.emission=clamp(next.material.emission,0,2);return next;}

  const CAPABILITY_TARGET={
    modeling:["polygon component editing","extrude","bevel","bridge","multi-cut","booleans","retopology","subdivision","NURBS curves and surfaces","sculpting","UV mapping"],
    rigging:["skeletons","IK/FK","skin binding","deformers","constraints","humanoid characterization","retargeting"],
    animation:["timeline","keyframes","graph editor","dope sheet","animation layers","clips","sequencing","motion capture"],
    lookdev:["materials","texture graphs","UVs","lights","cameras","render preview","AOV/render passes","color management"],
    procedural_fx:["node graphs","instancing","scattering","particles","rigid bodies","soft bodies","cloth","hair","fluids","smoke","fire"],
    pipeline:["USD","FBX","Alembic","OBJ","STL","references","variants","plug-ins","scripting","batch workflows"]
  };

  const API={MAX_VERTICES,bounds,recalculateNormals,weldMesh,topologyStats,subdivide,smooth,inflate,taper,twist,bend,mirrorGeometry,symmetry,shell,reduce,autoRemesh,componentMeshes,editableObject,modifyObject,separateObjectShells,materialPreview,hashMesh,CAPABILITY_TARGET};
  global.ContinuumStudio3D=API;
  if(typeof module!=="undefined"&&module.exports)module.exports=API;
})(typeof window!=="undefined"?window:globalThis);
