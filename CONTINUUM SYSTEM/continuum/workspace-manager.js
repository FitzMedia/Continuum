"use strict";
(function continuumWorkspaceManager(global){
  const KEY="sentra.continuum.workspace-manager.v1";
  const q=(sel,root=document)=>root.querySelector(sel);
  const qa=(sel,root=document)=>Array.from(root.querySelectorAll(sel));
  let state={focus:false,panels:{}};
  try{state=Object.assign(state,JSON.parse(localStorage.getItem(KEY)||"{}"));}catch(_){ }
  const save=()=>{try{localStorage.setItem(KEY,JSON.stringify(state))}catch(_){}};
  const style=document.createElement("style");
  style.textContent=`
.continuumWorkspaceButton{height:30px;border:1px solid #344148;background:#0b1216;color:#a9b5b0;border-radius:7px;padding:0 9px;font-size:11px;font-weight:900;letter-spacing:.06em}.continuumWorkspaceButton:hover{border-color:#62d9bb;color:#62d9bb}.continuumWorkspaceDrawer{position:fixed;right:12px;top:54px;z-index:260;width:290px;border:1px solid #405057;background:rgba(8,12,15,.985);box-shadow:0 28px 90px rgba(0,0,0,.72);border-radius:11px;padding:10px;display:none}.continuumWorkspaceDrawer.open{display:block}.continuumWorkspaceDrawer h3{margin:0;color:#62d9bb;font-size:11.5px;letter-spacing:.14em}.continuumWorkspaceDrawer p{margin:5px 0 9px;color:#7f8c92;font-size:11px;line-height:1.45}.continuumWorkspaceGrid{display:grid;grid-template-columns:1fr 1fr;gap:5px}.continuumWorkspaceGrid button{border:1px solid #344148;background:#10171b;color:#c4ceca;border-radius:7px;padding:8px 6px;font-size:11px;font-weight:800}.continuumWorkspaceGrid button:hover{border-color:#62d9bb;color:#62d9bb}.continuumFocusMode .workspace{grid-template-columns:minmax(480px,1fr)!important;padding:4px!important}.continuumFocusMode .toolRail,.continuumFocusMode .inspector{display:none!important}.continuumFocusMode .creatorStage{border-radius:7px!important}.floatingToolPanel.workspaceMovable{resize:both!important;overflow:auto!important;max-width:calc(100vw - 16px);max-height:calc(100vh - 64px)}.floatingToolPanel.workspaceMovable .floatingToolHeader{cursor:grab;user-select:none}.workspaceSnapGlow{box-shadow:0 0 0 1px rgba(98,217,187,.65),0 20px 80px rgba(0,0,0,.68)!important}
`;
  document.head.appendChild(style);
  function inject(){
    const top=q(".topStatus"); if(top&&!q("#continuumWorkspaceButton")){const b=document.createElement("button");b.id="continuumWorkspaceButton";b.className="continuumWorkspaceButton";b.type="button";b.textContent="WORKSPACE";top.insertBefore(b,top.firstChild);b.onclick=()=>q("#continuumWorkspaceDrawer")?.classList.toggle("open");}
    if(!q("#continuumWorkspaceDrawer")){const d=document.createElement("div");d.id="continuumWorkspaceDrawer";d.className="continuumWorkspaceDrawer";d.innerHTML=`<h3>PROFESSIONAL WORKSPACE</h3><p>Move panels, preserve layouts, and strip the interface down when the creation needs the whole screen.</p><div class="continuumWorkspaceGrid"><button data-wm="focus">FOCUS CANVAS</button><button data-wm="restore">RESTORE PANELS</button><button data-wm="drawing">OPEN DRAWING</button><button data-wm="forge">OPEN IMAGE FORGE</button><button data-wm="reset">RESET LAYOUT</button><button data-wm="save">SAVE LAYOUT</button></div>`;document.body.appendChild(d);d.addEventListener("click",e=>{const a=e.target.closest("[data-wm]");if(a)action(a.dataset.wm)});}
    state.focus&&document.body.classList.add("continuumFocusMode");
    preparePanels();
  }
  function action(name){
    if(name==="focus"){state.focus=true;document.body.classList.add("continuumFocusMode");}
    if(name==="restore"){state.focus=false;document.body.classList.remove("continuumFocusMode");}
    if(name==="drawing"){document.querySelector('[data-studio="drawing"]')?.click();}
    if(name==="forge"){document.querySelector('#homeImageConnected')?.click();}
    if(name==="reset"){state={focus:false,panels:{}};document.body.classList.remove("continuumFocusMode");qa(".floatingToolPanel.workspaceMovable").forEach(p=>{p.style.left=p.style.top=p.style.right=p.style.bottom=p.style.width=p.style.height="";p.classList.remove("workspaceSnapGlow")});}
    if(name==="save")capturePanels();
    save();q("#continuumWorkspaceDrawer")?.classList.remove("open");
  }
  function capturePanels(){qa(".floatingToolPanel.workspaceMovable").forEach(p=>{if(!p.id)return;const r=p.getBoundingClientRect();state.panels[p.id]={left:p.style.left||`${r.left}px`,top:p.style.top||`${r.top}px`,width:p.style.width||`${r.width}px`,height:p.style.height||`${r.height}px`};});save();}
  function preparePanels(){qa(".floatingToolPanel").forEach(panel=>{if(panel.dataset.workspaceReady)return;panel.dataset.workspaceReady="1";panel.classList.add("workspaceMovable");const h=q(".floatingToolHeader",panel);if(!h)return;const cfg=panel.id&&state.panels[panel.id];if(cfg){for(const k of ["left","top","width","height"])if(cfg[k])panel.style[k]=cfg[k];}h.addEventListener("pointerdown",e=>{if(e.target.closest("button,input,select"))return;const r=panel.getBoundingClientRect(),sx=e.clientX,sy=e.clientY;panel.style.position="fixed";panel.style.left=`${r.left}px`;panel.style.top=`${r.top}px`;panel.style.right="auto";panel.style.bottom="auto";panel.style.width=`${r.width}px`;panel.classList.add("workspaceSnapGlow");const move=ev=>{panel.style.left=`${Math.max(-r.width+80,Math.min(innerWidth-80,r.left+ev.clientX-sx))}px`;panel.style.top=`${Math.max(54,Math.min(innerHeight-44,r.top+ev.clientY-sy))}px`;};const up=()=>{window.removeEventListener("pointermove",move);window.removeEventListener("pointerup",up);panel.classList.remove("workspaceSnapGlow");capturePanels();};window.addEventListener("pointermove",move);window.addEventListener("pointerup",up,{once:true});e.preventDefault();});});}
  new MutationObserver(()=>preparePanels()).observe(document.documentElement,{subtree:true,childList:true,attributes:true,attributeFilter:["class","aria-hidden"]});
  window.addEventListener("keydown",e=>{if((e.ctrlKey||e.metaKey)&&e.shiftKey&&e.key.toLowerCase()==="w"){e.preventDefault();q("#continuumWorkspaceDrawer")?.classList.toggle("open");}else if(e.key==="Tab"&&!q(".drawingStudio.open")&&!['INPUT','TEXTAREA','SELECT'].includes(document.activeElement?.tagName)){e.preventDefault();state.focus=!state.focus;document.body.classList.toggle("continuumFocusMode",state.focus);save();}});
  global.ContinuumWorkspaceManager={version:"3.6.1",saveLayout:capturePanels,reset:()=>action("reset")};
  if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",inject);else inject();
})(window);
