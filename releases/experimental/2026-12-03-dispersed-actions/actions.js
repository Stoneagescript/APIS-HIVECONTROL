(() => {
 window.APISDispersedActionsReady=Promise.resolve(window.APISStudioReady).then(result=>{
  if(!result?.ready)return {ready:false};
  const destinations=[
   ['#quickLoginPanel',['quickLoginButton'],'导入操作'],
   ['.board-library',['accountDirectoryButton'],'账号操作'],
   ['#boardEditor',['dashboard','facebookMode'],'环境操作'],
   ['#extensionsPanel',['queenConsole','appMenu','dragonIntroReplay'],'应用与扩展操作']
  ];
  // Move original controls, preserving handlers, rather than duplicating actions.
  for(const [selector,ids,label] of destinations){
   const panel=document.querySelector(selector);if(!panel)throw Error('Missing action destination: '+selector);
   const group=document.createElement('div');group.className='studio-section-actions';group.setAttribute('aria-label',label);
   for(const id of ids){const button=document.getElementById(id);if(!button)throw Error('Missing original action: '+id);group.append(button);}
   panel.prepend(group);
  }
  document.querySelector('.studio-direct-actions')?.remove();
  document.body.classList.add('studio-actions-dispersed');
  requestAnimationFrame(()=>window.StudioPreview?.viewport());
  return {ready:true};
 });
})();
