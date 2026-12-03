(() => {
 document.body.classList.add('browser-dock-ready');
 const dock=document.createElement('section');dock.id='browserDock';dock.setAttribute('aria-label','浏览器工具');
 const button=document.createElement('button');button.id='browserDockToggle';button.textContent='控制台 ▴';button.setAttribute('aria-expanded','false');button.setAttribute('aria-controls','browserDockBody');
 const body=document.createElement('div');body.id='browserDockBody';body.hidden=true;
 const metrics=document.createElement('div');metrics.className='dock-metrics';body.append(metrics);
 Promise.resolve(window.APISStudioReady).then(()=>{for(const id of ['resources','engineInfo']){const node=document.getElementById(id);if(node)metrics.append(node);}const head=document.querySelector('.board-head');if(head)head.hidden=true;});
 for(const selector of ['.top .nav','.top .activity-bar']){const node=document.querySelector(selector);if(node)body.append(node);}
 dock.append(button,body);document.body.append(dock);
 new ResizeObserver(()=>{document.documentElement.style.setProperty('--dock-height',Math.ceil(dock.getBoundingClientRect().height+10)+'px');}).observe(dock);
 function setOpen(open){body.hidden=!open;document.body.classList.toggle('browser-dock-open',open);button.setAttribute('aria-expanded',String(open));button.textContent=open?'收起控制台 ▾':'控制台 ▴';document.documentElement.style.setProperty('--dock-height',Math.ceil(dock.getBoundingClientRect().height+10)+'px');requestAnimationFrame(()=>window.StudioPreview?.viewport());}
 button.onclick=()=>setOpen(body.hidden);
 body.addEventListener('keydown',e=>{if(e.key==='Escape'){setOpen(false);button.focus();}});
 // Handles replace the native thick frame; actual screen deltas are calculated in the trusted main process.
 for(const edge of ['top','bottom','left','right']){
  const handle=document.createElement('div');handle.className='window-resize-handle resize-'+edge;handle.setAttribute('aria-hidden','true');document.body.append(handle);
  let dragging=false,frame=0;
  handle.onpointerdown=async e=>{if(e.button!==0)return;e.preventDefault();handle.setPointerCapture(e.pointerId);dragging=true;await window.apis.call('window-resize-start',{edge});};
  handle.onpointermove=()=>{if(!dragging||frame)return;frame=requestAnimationFrame(()=>{frame=0;if(dragging)window.apis.call('window-resize-step').catch(()=>{});});};
  const stop=()=>{if(!dragging)return;dragging=false;window.apis.call('window-resize-stop').catch(()=>{});};
  handle.onpointerup=stop;handle.onlostpointercapture=stop;
 }
})();
