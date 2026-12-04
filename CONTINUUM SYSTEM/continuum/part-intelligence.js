"use strict";

(function partIntelligenceModule(global) {
  const clone = value => JSON.parse(JSON.stringify(value));
  const clamp = (value,min,max) => Math.max(min,Math.min(max,value));
  const magnitude = value => Math.hypot(Number(value[0])||0,Number(value[1])||0,Number(value[2])||0);
  const normalize = value => {
    const length=magnitude(value)||1;
    return value.map(item=>(Number(item)||0)/length);
  };

  const ROLE_RULES = [
    [/\b(motor|servo|actuator)\b/i,"Actuator","Converts supplied energy into mechanical movement."],
    [/\b(pump|impeller)\b/i,"Pump","Moves fluid or creates pressure through the connected flow path."],
    [/\b(fan|blower)\b/i,"Cooling fan","Moves air for cooling, ventilation, or pressure control."],
    [/\b(gear|sprocket|pulley)\b/i,"Power transmission","Transfers or changes rotational speed, torque, or direction."],
    [/\b(shaft|axle|spindle)\b/i,"Shaft","Carries rotation or aligns moving parts along an axis."],
    [/\b(bearing|bushing)\b/i,"Bearing support","Supports motion while reducing friction and controlling alignment."],
    [/\b(battery|cell|power pack)\b/i,"Energy source","Stores and supplies electrical energy."],
    [/\b(pcb|circuit|control board|controller)\b/i,"Control electronics","Processes signals and controls connected electrical functions."],
    [/\b(sensor|encoder|transducer)\b/i,"Sensor","Measures a physical condition and provides a signal to the control system."],
    [/\b(camera|lens|optic)\b/i,"Optical system","Captures or directs light for imaging, sensing, or alignment."],
    [/\b(wire|cable|harness)\b/i,"Electrical path","Carries power or signals between components."],
    [/\b(connector|plug|socket|terminal)\b/i,"Connector","Creates a removable electrical or mechanical interface."],
    [/\b(screw|bolt|nut|washer|fastener|rivet)\b/i,"Fastener","Secures components while allowing controlled assembly or service."],
    [/\b(spring)\b/i,"Spring","Stores mechanical energy and applies a return or preload force."],
    [/\b(seal|gasket|o-ring)\b/i,"Seal","Limits leakage and helps isolate dust, moisture, air, or fluid."],
    [/\b(housing|shell|case|enclosure|body)\b/i,"Housing","Protects, locates, and supports the parts contained by the assembly."],
    [/\b(cover|lid|door|cap)\b/i,"Access cover","Closes an opening while permitting assembly, inspection, or service."],
    [/\b(frame|chassis|structure)\b/i,"Structural frame","Carries and locates other components in the assembly."],
    [/\b(bracket|mount|support)\b/i,"Mounting support","Positions a component and transfers its loads into the surrounding structure."],
    [/\b(clamp|collar)\b/i,"Clamp","Grips another part to hold position or transmit load."],
    [/\b(tube|pipe|hose|duct|channel)\b/i,"Flow or routing path","Routes fluid, air, wiring, or a guided moving element."],
    [/\b(valve)\b/i,"Valve","Controls the direction, pressure, or rate of a flow path."],
    [/\b(switch|button|trigger|lever)\b/i,"User control","Lets a person initiate or adjust a function."],
    [/\b(light|lamp|led)\b/i,"Indicator or light source","Produces visible light for status, illumination, or signaling."],
    [/\b(screen|display|monitor)\b/i,"Display","Presents system information to a user."],
    [/\b(heat sink|heatsink|radiator)\b/i,"Thermal control","Moves heat away from a component into surrounding air or structure."],
    [/\b(blade|cutter|knife)\b/i,"Cutting element","Concentrates force along an edge to cut or shear material."],
    [/\b(wheel|roller)\b/i,"Rolling element","Supports rolling motion, guidance, or force transmission."]
  ];

  function volumeOf(object) {
    return (object.dimensions || [0,0,0]).reduce((product,value)=>product*Math.max(.0001,Math.abs(Number(value)||0)),1);
  }

  function geometryRole(object, largest) {
    const dimensions=(object.dimensions||[1,1,1]).map(value=>Math.max(.0001,Math.abs(Number(value)||0)));
    const sorted=dimensions.slice().sort((a,b)=>a-b);
    const slender=sorted[0]/sorted[2];
    if(largest)return {role:"Primary body",purpose:"Likely provides the main structure or envelope for the other modeled components.",confidence:.58,evidence:"largest modeled volume"};
    if(object.primitive==="tube")return {role:"Sleeve or conduit",purpose:"Likely guides, surrounds, or routes another component through its hollow center.",confidence:.69,evidence:"tube geometry"};
    if(object.primitive==="cylinder"&&slender<.28)return {role:"Pin or shaft",purpose:"Likely aligns parts, carries rotation, or forms a pivot/fastening element.",confidence:.57,evidence:"slender cylindrical geometry"};
    if(object.primitive==="sphere")return {role:"Ball or joint element",purpose:"Likely provides a rounded contact, joint, or reference volume.",confidence:.52,evidence:"spherical geometry"};
    if(slender<.14)return {role:"Panel or plate",purpose:"Likely closes, reinforces, spaces, or mounts parts across a broad thin surface.",confidence:.55,evidence:"thin broad geometry"};
    return {role:"Unidentified component",purpose:"Its function cannot be determined reliably from geometry alone.",confidence:.22,evidence:"geometry only"};
  }

  function analyzeScene(scene, options = {}) {
    const visible=(scene||[]).filter(object=>object&&object.visible!==false&&object.primitive!=="rig");
    const largest=visible.slice().sort((left,right)=>volumeOf(right)-volumeOf(left))[0] || null;
    const parts=visible.map((object,index)=>{
      const name=String(object.name||("Part "+(index+1)));
      let classification=null;
      for(const [pattern,role,purpose] of ROLE_RULES){
        if(pattern.test(name)){classification={role,purpose,confidence:.82,evidence:"component name"};break;}
      }
      const feature=object.feature||{};
      if(feature.type==="hole")classification={role:"Machined hole feature",purpose:"Removes material to create a fastening, clearance, bearing, or routing opening.",confidence:.94,evidence:"modeled feature history"};
      else if(["union","subtract","intersect"].includes(feature.type))classification={role:"Combined solid feature",purpose:"Records a Boolean relationship between preserved source solids.",confidence:.94,evidence:"modeled feature history"};
      else if(feature.type==="drawing_extrude")classification={role:"Concept-derived solid",purpose:"Carries an editable closed profile from the Drawing surface into the 3D model.",confidence:.92,evidence:"Drawing-to-3D feature history"};
      else if(feature.type==="scan_projection")classification={role:"Scan-derived exterior",purpose:"Represents the visible outer form inferred from the supplied scan views.",confidence:.9,evidence:"scan projection history"};
      if(!classification)classification=geometryRole(object,object===largest);
      const position=(object.position||[0,0,0]).map(Number);
      const neighbors=visible.filter(other=>other!==object).map(other=>({
        name:String(other.name||"Part"),
        distance:Math.hypot(...position.map((value,axis)=>value-Number(other.position?.[axis]||0)))
      })).sort((left,right)=>left.distance-right.distance).slice(0,2);
      return {
        id:String(object.id||("part-"+index)),
        name,
        role:classification.role,
        purpose:classification.purpose,
        confidence:Number(classification.confidence.toFixed(2)),
        confidence_label:classification.confidence>=.8?"LIKELY":classification.confidence>=.5?"POSSIBLE":"UNKNOWN",
        evidence:classification.evidence,
        source:String(object.created_from||"creator-tool"),
        modeled_dimensions_mm:(object.dimensions||[0,0,0]).map(value=>Number(Number(value||0).toFixed(3))),
        nearest_components:neighbors
      };
    });
    const scanDerived=visible.some(object=>/scan|image/i.test(String(object.created_from||""))||object.feature?.type==="scan_projection");
    const separateComponents=visible.length;
    let interior;
    if(scanDerived&&separateComponents<2)interior={
      status:"UNKNOWN",
      message:"This is an exterior scan-derived surface. Hidden internal parts cannot be seen or identified from outside photographs."
    };
    else if(separateComponents<2)interior={
      status:"NOT SEPARATED",
      message:"Only one modeled component is available. Add separate parts, a disassembly scan, CAD, internal photographs, or X-ray/CT data before requesting an interior exploded view."
    };
    else interior={
      status:"MODELED COMPONENTS ONLY",
      message:"Exploded view can separate the components present in this model. It does not prove that unmodeled internal parts do not exist."
    };
    return {
      generated_at:new Date().toISOString(),
      truth_state:"inferred_unless_feature_history",
      warning:"Part roles are local geometric/name-based inferences, not teardown proof or engineering certification.",
      component_count:visible.length,
      scan_derived:scanDerived,
      interior,
      parts,
      context:clone(options||{})
    };
  }

  function explodeScene(scene, distance = 30) {
    const output=clone(scene||[]);
    const visible=output.filter(object=>object&&object.visible!==false);
    if(visible.length<2)return output;
    const centroid=[0,1,2].map(axis=>visible.reduce((sum,item)=>sum+Number(item.position?.[axis]||0),0)/visible.length);
    const fallbacks=[
      [1,.35,0],[-1,.2,.25],[0,.45,1],[.25,-.35,-1],[.7,.7,.35],[-.65,.55,-.45],[.35,-.7,.65],[-.4,-.55,-.7]
    ];
    const amount=clamp(Number(distance)||30,1,1000);
    visible.forEach((object,index)=>{
      let direction=(object.position||[0,0,0]).map((value,axis)=>Number(value||0)-centroid[axis]);
      if(magnitude(direction)<.001)direction=fallbacks[index%fallbacks.length];
      direction=normalize(direction);
      const layer=1+Math.floor(index/fallbacks.length)*.25;
      object.position=(object.position||[0,0,0]).map((value,axis)=>Number(value||0)+direction[axis]*amount*layer);
      object.exploded_preview=true;
    });
    return output;
  }

  const API={analyzeScene,explodeScene};
  global.ContinuumPartIntelligence=API;
  if(typeof module!=="undefined"&&module.exports)module.exports=API;
})(typeof window!=="undefined"?window:globalThis);
