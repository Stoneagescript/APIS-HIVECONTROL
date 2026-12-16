'use strict';
// Sidebar navigation reuses the original action nodes. Only the active view is
// exposed, and leaving the form never submits, clears or rebinds the draft.
(()=>{
  const workspace=$('#workspace'),form=$('#newForm'),side=$('.accountSide');
  const nav=document.createElement('nav');
  nav.id='accountConsole';
  nav.setAttribute('aria-label','主控台');
  workspace.before(nav);
  const icons={
    accounts:'M15 21v-2a5 5 0 0 0-5-5H7a5 5 0 0 0-5 5v2 M12 7a4 4 0 1 1-8 0 4 4 0 1 1 8 0 M16 3c4 1 4 7 0 8 M18 14q4 1 4 6',
    login:'M12 2v13m-5-5 5 5 5-5M3 15v5a1 1 0 0 0 1 1h16a1 1 0 0 0 1-1v-5',
    nodes:'M5 15v-3h14v3M12 8v4M9 2h6v6H9zM2 15h6v6H2zM16 15h6v6h-6z',
    diagnostics:'M2 12h5l3-8 4 16 3-8h5',
    extensions:'M12 2 2 7v10l10 5 10-5V7L12 2M2 7l10 5 10-5M12 12v10M7 4.5l10 5',
    version:'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M12 11v6m0-10v.5',
    facebook:'M14 22V13h3l.5-4H14V7q0-2 2-2h2V2h-3q-5 0-5 5v2H7v4h3v9Z'
  };
  const label=text=>{
    const h=document.createElement('h3');h.textContent=text;nav.append(h);
  };
  const link=(kind,button,text)=>{
    button.innerHTML='<svg viewBox="0 0 24 24" aria-hidden="true"><path d="'+icons[kind]+'"/></svg>';
    button.classList.remove('gold');
    button.append(text);
    button.dataset.view=kind;
    nav.append(button);
  };
  const tool=(kind,panel,title)=>{
    panel.id=panel.id||'console-'+kind;
    panel.classList.add('consoleTool');
    panel.open=false;
    const b=document.createElement('button');
    link(kind,b,title);
    b.setAttribute('aria-controls',panel.id);
    b.onclick=()=>openWorkspace(kind).catch(()=>{});
    workspaceSections[kind]={panel,button:b};
    workspace.append(panel);
  };
  label('账号');
  link('accounts',directoryButton,'账号库');
  link('login',quickButton,'导入凭据');
  link('facebook',$('#facebookMode'),'Facebook 模式');
  label('工具');
  tool('nodes',$('#nodeForm').closest('details'),'节点与线路');
  tool('diagnostics',$('#networkInfo').closest('details'),'网络诊断');
  link('extensions',$('#extensions'),'扩展与记录');
  label('系统');
  tool('version',$('#browserInfo'),'版本与说明');
  const version=document.createElement('p');
  version.textContent='APIS Standard · '+document.title.split(' · ').at(-1);
  if(!document.title.includes('隔离试用'))version.textContent='APIS Standard';
  $('#browserInfo').querySelector('summary').after(version);
  side.remove();
  const capacity=document.createElement('div');
  capacity.className='consoleCapacity';
  capacity.innerHTML='<div>已开窗口 <strong></strong></div><small>开窗前至少可用 400 MiB</small>';
  const resource=$('#resources');
  capacity.append(resource);
  nav.append(capacity);
  const extra=$('#nodeForm').closest('details').querySelector('p.help');
  extra.textContent=extra.textContent.replace('在左侧下拉框选择','在新建账号时选择代理节点');
  const sourceHelp=$('#quickLoginPanel>p');
  if(sourceHelp)sourceHelp.textContent=sourceHelp.textContent.replace('“新工蜂”','账号库中的“新建账号”');
  const container=$('.accountLayout');
  const discard=document.createElement('button');
  discard.type='button';
  discard.textContent='放弃草稿';
  discard.hidden=true;
  $('#cancelEdit').before(discard);
  const submit=form.querySelector('[type=submit]');
  let dirty=false;
  const view=(key)=>workspace.dataset.view===key;
  const closing=()=>!!submit.disabled;
  function changed(){
    dirty=true;
    syncDraft();
  }
  function syncDraft(){
    const active=!!editing||dirty;
    const text=editing?'继续编辑':dirty?'继续新建':'＋ 新建账号';
    $('#directoryAdd').textContent=text;
    $('#newTab').textContent=active?text:'＋ 新账号';
    $('#newTab').title=active?'返回未保存的账号表单':'新建独立账号环境';
    discard.hidden=!dirty||!!editing;
  }
  function resume(){
    openWorkspace('dashboard').then(()=>form.elements.name.focus()).catch(()=>{});
  }
  window.accountDraft={
    open(url=''){
      if(closing())return;
      if(editing||dirty){
        resume();
        if(url)message('已保留未保存的账号设置，未替换起始网址。');
        return;
      }
      newForm(url);
      if(url)changed();
    },
    beforeEdit(id){
      if(closing())return false;
      if(!editing&&!dirty)return true;
      resume();
      if(!id||id!==editing)message('请先保存或取消当前编辑，再修改其他账号。');
      return false;
    },
    changed,
    saved(){
      dirty=false;syncDraft();
      if(view('dashboard'))selectWorkspace('accounts');
    },
    discard(){
      if(closing())return;
      if(dirty&&!window.confirm('放弃尚未保存的账号设置？'))return;
      newForm();
      dirty=false;syncDraft();selectWorkspace('accounts');
    }
  };
  discard.onclick=window.accountDraft.discard;
  $('#directoryAdd').onclick=()=>window.accountDraft.open();
  form.addEventListener('input',changed);
  form.addEventListener('change',changed);
  form.addEventListener('reset',()=>queueMicrotask(syncDraft));
  const extras=['nodes','diagnostics','version'];
  function updateView(){
    const mode=workspace.dataset.view;
    const hidden=workspace.hidden||mode==='downloads'||mode==='library';
    nav.hidden=hidden;
    document.body.classList.toggle('consoleOpen',!hidden);
    container.hidden=mode!=='dashboard';
    workspace.querySelector(':scope>.intro').hidden=mode!=='dashboard';
    for(const name of extras){
      const p=workspaceSections[name].panel;
      if(mode===name&&!p.open&&p.hidden)p.open=true;
    }
    if(hidden)directory.querySelector('.accountChoices:popover-open')?.hidePopover();
  }
  document.addEventListener('apis-workspace-changed',()=>{
    updateView();
    scrollTo(0,0);
  });
  window.updateAccountConsole=()=>{
    updateView();
    const r=state.resources;
    if(r){
      capacity.querySelector('strong').textContent=String(state.accounts.filter(a=>a.active).length);
      const free=Math.floor(r.freeGiB*1024);
      const low=!Number.isFinite(free)||free<400;
      resource.textContent=Number.isFinite(free)?'可用 '+(free>=1024?r.freeGiB.toFixed(2)+' GiB':free+' MiB'):'内存未读到';
      capacity.classList.toggle('lowMemory',low);
      capacity.querySelector('small').textContent=low?'暂停开窗 · 需 400 MiB':'开窗前至少可用 400 MiB';
    }
    refreshDirectory();
  };
  selectWorkspace('accounts');
  window.updateAccountConsole();
  syncDraft();
  const style=document.createElement('style');
  style.textContent=`
    body.consoleOpen{--chrome-height:78px;background-repeat:no-repeat;--rail:211px;background:radial-gradient(ellipse at 86% 0%,#19305282,transparent 53%) no-repeat fixed,#0c1321}
    body.consoleOpen .top :is(.nav,#webStrip,#newTab,#accountOptions),
    #workspace [hidden],#accountConsole[hidden]{display:none!important}
    #accountConsole{position:fixed;inset:calc(var(--chrome-height) + 1px) auto 1px 0;width:var(--rail);display:flex;flex-direction:column;overflow:auto;
      padding:3px 15px 20px;background:linear-gradient(150deg,#19253c,#111b2c 56%);border-right:1px solid #2a354b}
    #accountConsole h3{font-size:12px;color:#8ea2bf;letter-spacing:2px;font-weight:500;margin:22px 14px 8px}
    #accountConsole button{display:flex;align-items:center;gap:13px;margin:2px 0;padding:12px 14px;flex:none;
      color:#cbd6eb;background:none;box-shadow:none;outline-offset:-2px;font-size:15px;border:0;line-height:22px;white-space:nowrap}
    #accountConsole button:hover{background:#253551;color:white}
    #accountConsole button[aria-current=page]{color:#ffca5c;background:linear-gradient(100deg,#624423,#423425);
      font-weight:620;box-shadow:inset 3px 0 #ffc249;outline:none}
    #accountConsole button:focus-visible{outline:2px solid #ffcf67}
    #accountConsole svg,.directoryQuery svg,.siteLogo svg{width:19px;height:19px;stroke:currentColor;fill:none;stroke-width:1.7;stroke-linecap:round;stroke-linejoin:round}
    .consoleCapacity{margin:auto 6px 0;padding:24px 6px 0;color:#c1cee2;font-size:13px}
    .consoleCapacity div{display:flex;justify-content:space-between}
    .consoleCapacity strong{color:#f3f7ff}
    .consoleCapacity small{display:block;font-size:12px;line-height:1.6;color:#8da3c2;margin-top:8px}
    .consoleCapacity.lowMemory small{color:#ffd375}
    .consoleCapacity #resources{display:block;padding:0;border:0;background:none;color:#99abc7}
    body.consoleOpen #workspace{max-width:1470px;margin-inline:var(--rail) 0;padding:28px clamp(24px,3.1vw,50px) 40px}
    body.consoleOpen #workspace .accountLayout{display:block;max-width:800px;margin:20px 0}
    body.consoleOpen #workspace>.intro>div{display:flex;align-items:baseline;flex-wrap:wrap;gap:8px 16px}
    body.consoleOpen #workspace>.intro h1{margin:0}
    body.consoleOpen .accountLayout .connectionFields{display:grid;grid-template-columns:minmax(0,1.2fr) minmax(0,1fr);gap:16px}
    body.consoleOpen #workspace{min-height:calc(100vh - var(--chrome-height))}
    #workspace:not([data-view=accounts])>#provisionPanel{display:none}
    #workspace>.consoleTool{margin:0;padding:22px 28px;max-width:930px;border-radius:14px;background:#152237;border:1px solid #2a3a54;overflow-wrap:anywhere}
    #workspace>.consoleTool>summary{font-size:21px;color:white;padding-block:4px}
    #workspace>.consoleTool>summary small{display:inline-block;font-size:13px;color:#6bddc4;margin-left:12px}
    #workspace>.consoleTool .help{font-size:13px}
    #accountDirectory{color:#f3f6ff}
    #accountDirectory .consoleTitle,.directoryFilters,.directoryFoot,.directoryQuery,#directoryStatus,.directoryName,.directoryActions{display:flex;align-items:center}
    #accountDirectory .consoleTitle,.directoryFoot,.directoryFilters{justify-content:space-between;gap:14px}
    .consoleTitle:has(+.directoryFilters[hidden]){margin-bottom:22px}
    #accountDirectory h1{font-size:28px;margin:0;letter-spacing:.02em}
    #directoryTotal{font-size:18px;font-weight:400;color:#97aacc;margin-left:4px}
    #directoryAdd,.accountLayout .gold.submit{background:linear-gradient(112deg,#ffcf60,#ffaf27);border:1px solid #ffca55;color:#271a06;
      border-radius:9px;box-shadow:0 4px 18px #ffb73919;font-weight:690;padding:10px 19px;font-size:15px;white-space:nowrap}
    #directoryAdd:hover,.accountLayout .gold.submit:hover{background:#ffdb85}
    .directoryFilters{margin:24px 0 17px;flex-wrap:wrap}
    #directoryStatus{border-radius:10px;padding:4px;gap:2px;background:#172337}
    #directoryStatus button{background:none;padding:7px 11px;box-shadow:none;border:0;font-size:13px;color:#b9c9e2;white-space:nowrap}
    #directoryStatus button:hover{background:#22334b}
    #directoryStatus button[aria-pressed=true]{color:white;background:#314766;box-shadow:0 1px 5px #0002}
    #directoryStatus small{font-size:12px;opacity:.85;margin-left:6px}
    .directoryQuery{gap:10px}
    .directoryQuery label{position:relative;margin:0}
    .directoryQuery svg{position:absolute;left:12px;top:11px;color:#9fb2d0}
    .directoryQuery #directorySearch,#directoryPlatforms{color:#e7eefc;background:#101a2b;margin:0;min-height:40px;border:1px solid #354560;border-radius:8px;padding:7px 12px;font-size:14px}
    .directoryQuery #directorySearch{width:clamp(164px,17vw,252px);padding-left:38px}
    .directoryQuery #directorySearch::placeholder{color:#93a4be}
    #directoryRows{border-radius:14px;background:#131e30;border:1px solid #2b3a52}
    .directory-account,.directoryHead{display:grid;align-items:center;grid-template-columns:minmax(0,1.45fr) minmax(0,1fr) minmax(98px,.72fr) 126px;gap:14px;padding:0 23px}
    .directory-account{min-height:78px;border-top:1px solid #263348}
    .directory-account:last-child{border-radius:0 0 14px 14px}
    .directory-account:hover{background:#19273d}
    .directoryHead{min-height:47px;background:#19263b;color:#a4b7d4;font-size:13px;border-radius:14px 14px 0 0}
    .directoryHead span:last-child{text-align:right;padding-right:11px}
    .directoryName{gap:14px;min-width:0}
    .directoryName>div,.directoryName strong,.directoryName small,.directoryRoute{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    .directoryName strong{display:block;font-size:15px;font-weight:590;margin-bottom:4px}
    .directoryName small{display:block;color:#9dafcc;font-size:12px}
    .directoryRoute{color:#cad7ec}
    .directoryName input{width:16px;height:16px;flex:none;accent-color:#ffc249;margin:0}
    .siteLogo{flex:none;width:38px;height:38px;border-radius:12px;display:grid;place-items:center;background:#243957;color:#a3c4f3}
    .siteLogo svg{width:22px;height:22px}
    .siteLogo.douyin{background:#060a10;border:1px solid #303a48;color:#fff}
    .siteLogo.douyin svg{filter:drop-shadow(-1px -1px 0 #00e5ed) drop-shadow(1.5px 1px 0 #ff2e59)}
    .siteLogo.facebook svg,.siteLogo.douyin svg{fill:currentColor;stroke:none}
    .siteLogo.instagram{background:linear-gradient(35deg,#f19427,#d62d6b 45%,#7d47df);color:white}
    .siteLogo.facebook{background:#2164df;color:white}
    .directoryState{display:inline-flex;align-items:center;white-space:nowrap;gap:7px;border-radius:18px;background:#243148;color:#b9c6dc;font-size:12px;padding:5px 10px}
    .directoryState:before{content:'';width:6px;height:6px;border-radius:50%;background:currentColor}
    .directoryState.active{color:#57dfbc;background:#113833}
    .directoryState.pending{color:#ffcc67;background:#3e321f}
    .directoryState.owned{color:#afcaff;background:#21375e}
    .directoryActions{justify-content:flex-end;gap:9px}
    .directoryActions>button{min-width:76px;padding:7px 10px;font-size:13px;color:#d5e3f8;background:#152137;border:1px solid #344561;white-space:nowrap}
    .directoryActions>button.enter{background:#253c60;color:#d4e6ff;border-color:#3b5988}
    .directoryActions .accountMore,.directoryFoot button{min-width:0;padding:9px;background:none;box-shadow:none;border:0;color:#b0c4e3}
    .directoryActions .accountMore{letter-spacing:2px;font-weight:bold;font-size:15px}
    .directoryActions>button:hover,.directoryFoot button:hover{background:#2b415f}
    .accountChoices,#directoryInfo{background:#1b2940;color:#edf4ff;border-radius:12px;border:1px solid #3d506d;box-shadow:0 10px 34px #0007}
    .accountChoices{position:fixed;margin:0;inset:auto;padding:6px;min-width:157px}
    .accountChoices button{display:block;width:100%;text-align:left;border:0;padding:10px 13px;box-shadow:none;background:none}
    .accountChoices button:hover{background:#304566}
    #directoryInfo{padding:26px;width:min(500px,86vw)}
    #directoryInfo::backdrop{background:#030a16aa}
    #directoryInfo dl{display:grid;grid-template-columns:110px 1fr;gap:12px}
    #directoryInfo dt{color:#a5bad8}
    #directoryInfo dd{margin:0;overflow-wrap:anywhere}
    #directoryInfo h2{overflow-wrap:anywhere}
    .directoryFoot{font-size:13px;color:#9eb1cc;margin-top:12px}
    .directoryEmpty{text-align:center;padding:clamp(42px,10vh,96px) 22px;border-radius:14px;background:radial-gradient(ellipse at 50% 0%,#263956,#121d30 70%)}
    .directoryEmpty img{width:84px;height:84px;object-fit:contain;margin-bottom:14px;filter:drop-shadow(0 6px 29px #ffb93325)}
    .directoryEmpty h2{font-size:23px;margin-bottom:13px}
    .directoryEmpty p{margin:6px 0 24px}
    .directory-selection{margin:18px 0!important;gap:14px!important}
    .directory-selection label{margin:0}
    @media(max-width:1120px){
      body.consoleOpen{--rail:180px}
      #accountConsole{padding-inline:10px}
      #accountConsole button{font-size:14px;padding-inline:12px;gap:10px}
      .directory-account,.directoryHead{padding-inline:15px;gap:9px;grid-template-columns:minmax(0,1.48fr) minmax(0,1fr) 90px 114px}
      .directoryName{gap:9px}.directoryActions{gap:2px}
      #directoryStatus button{padding-inline:8px}
      .directoryQuery #directorySearch{width:148px}
      .directoryQuery{gap:7px}
      #directoryPlatforms{width:110px;padding-inline:7px}
      .directoryFilters{gap:10px}
    }
    @media(max-height:750px){
      body.consoleOpen #workspace{padding-top:18px}
      body.consoleOpen #workspace .accountLayout{margin-top:14px}
      .accountLayout>.panel{padding:20px 24px}
      #accountConsole h3{margin-block:12px 7px}
      #accountConsole button{padding-block:9px}
      .consoleCapacity{padding-top:16px}
      .directoryFilters{margin:19px 0 14px}
      .directory-account{min-height:71px}
      .directoryHead{min-height:43px}
      .accountLayout label{margin-top:14px}
    }`;
  document.head.append(style);
})();
