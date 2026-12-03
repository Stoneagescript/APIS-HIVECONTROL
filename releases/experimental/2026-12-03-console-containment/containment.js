(() => {
 Promise.resolve(window.APISStudioReady).then(()=>{
  const browser=document.querySelector('.studio-browser'),dock=document.querySelector('#browserDock');
  if(!browser||!dock)return;
  let key='',frame=0;
  function update(){
   frame=0;const r=browser.getBoundingClientRect();
   const right=Math.max(30,Math.ceil(innerWidth-r.right+8));
   const width=Math.max(0,Math.floor(innerWidth-right-r.left-8));
   const next=right+':'+width;if(next===key)return;key=next;
   dock.style.setProperty('--console-right',right+'px');dock.style.setProperty('--console-width',width+'px');
  }
  const schedule=()=>{if(!frame)frame=requestAnimationFrame(update);};
  update();document.body.classList.add('console-contained');
  new ResizeObserver(schedule).observe(browser);window.addEventListener('resize',schedule);
 });
})();
