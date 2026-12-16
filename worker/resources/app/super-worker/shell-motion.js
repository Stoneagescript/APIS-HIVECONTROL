// Animate explicit workspace interactions only, never background state refreshes.
(()=>{const reduced=matchMedia('(prefers-reduced-motion: reduce)');let timer;
 const show=()=>{if(reduced.matches||document.hidden)return;const workspace=document.querySelector('#workspace');if(!workspace||workspace.hidden)return;workspace.classList.remove('apis-view-enter');requestAnimationFrame(()=>{workspace.classList.add('apis-view-enter');clearTimeout(timer);timer=setTimeout(()=>workspace.classList.remove('apis-view-enter'),200);});};
 document.addEventListener('apis-workspace-changed',show);
 document.addEventListener('click',event=>{const button=event.target.closest('button');if(button&&(['dashboard','newTab','extensions'].includes(button.id)||button.closest('[role=tablist]')||button.dataset.workspaceView))show();});
})();
