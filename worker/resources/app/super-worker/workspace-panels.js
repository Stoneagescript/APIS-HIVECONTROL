// One workspace section at a time; hiding a section retains its draft inputs.
const extensionPanel=document.createElement('section');extensionPanel.id='extensionsPanel';extensionPanel.className='panel';extensionPanel.hidden=true;
extensionPanel.innerHTML='<div class="intro"><div><h1>扩展与 Cookie 记录</h1><p>管理当前工蜂的记录器和扩展。切换账号后，这里会显示对应账号的状态。</p></div></div>';
extensionPanel.append($('#recordInfo').closest('.extension'),$('#installedExtensions'));
$('#workspace').prepend(extensionPanel);
const panelStyle=document.createElement('style');panelStyle.textContent=`#workspace[data-view="login"]>:not(#quickLoginPanel):not(#message),#workspace[data-view="extensions"]>:not(#extensionsPanel):not(#message){display:none!important}.panel-collapse{float:right;margin:0 0 12px 16px}.workspace-selected{outline:2px solid #f4cc70;outline-offset:2px}#quickLoginPanel,#extensionsPanel{max-width:1000px;margin:0 auto}#quickLoginPanel>.row{clear:both}#extensionsPanel .extension{margin-top:20px}`;document.head.append(panelStyle);
const workspaceSections={login:{panel:quickPanel,button:quickButton},accounts:{panel:directory,button:directoryButton},extensions:{panel:extensionPanel,button:$('#extensions')}};
let workspaceView='dashboard';
function updateWorkspaceButtons(){
 for(const [name,{button}] of Object.entries(workspaceSections)){
  const expanded=workspaceView===name&&!$('#workspace').hidden;
  button.setAttribute('aria-expanded',String(expanded));button.classList.toggle('workspace-selected',expanded);
  button.setAttribute('aria-current',expanded?'page':'false');
 }
}
function selectWorkspace(view){
 workspaceView=view;$('#workspace').dataset.view=view;document.dispatchEvent(new Event('apis-workspace-changed'));
 $('#workspace').classList.toggle('directory-view',view==='accounts');
 for(const [name,{panel}] of Object.entries(workspaceSections))panel.hidden=name!==view;
 if(view==='login')quickRefresh();if(view==='accounts')refreshDirectory();updateWorkspaceButtons();
}
async function openWorkspace(view){
 
 selectWorkspace(view);await call('dashboard');updateWorkspaceButtons();window.scrollTo(0,0);
 if(view==='login')$('#quickPlatform').focus();else if(view==='accounts')$('#directorySearch').focus();
}
window.APISWorkspace={open:openWorkspace,select:selectWorkspace};
for(const [view,{panel,button}] of Object.entries(workspaceSections)){
 button.setAttribute('aria-controls',panel.id);
 button.onclick=()=>openWorkspace(view).catch(()=>{});
}
$('#dashboard').onclick=()=>openWorkspace('dashboard').catch(()=>{});
window.apis.onNewTab(()=>selectWorkspace('dashboard'));
window.apis.onState(()=>queueMicrotask(updateWorkspaceButtons));
selectWorkspace('dashboard');
