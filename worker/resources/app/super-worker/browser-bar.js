'use strict';
(()=>{
  const q=s=>document.querySelector(s);
  const node=(tag,label='')=>Object.assign(document.createElement(tag),{textContent:label});
  const btn=(label,description,fn)=>{
    const b=node('button',label);
    b.type='button';b.title=description;b.setAttribute('aria-label',description);b.onclick=fn;
    return b;
  };
  const invoke=(op,extra={})=>call('web-tab',{id:state.selectedId,op,source:state.webTabs?.find(p=>p.active)?.key,...extra}).catch(()=>{});
  const strip=node('div');
  strip.id='webStrip';
  const pageTabs=node('div');
  pageTabs.id='webPages';
  pageTabs.setAttribute('role','tablist');
  pageTabs.setAttribute('aria-label','当前账号的网页');
  const add=btn('＋','新建网页 (Ctrl+T)',()=>invoke('new'));
  const opening=node('span');
  opening.id='openingTab';
  opening.hidden=true;
  const stage=node('span');
  stage.setAttribute('role','status');
  const cancel=btn('取消','取消本次准备',()=>{});
  opening.append(stage,cancel);
  const reopen=btn('恢复网页','重新打开上次关闭的网页 (Ctrl+Shift+T)',()=>invoke('reopen'));
  reopen.id='reopenWeb';
  const group=node('button');
  group.type='button';
  group.id='webGroup';
  strip.append(group,pageTabs,opening,add,reopen);
  const nav=q('.top .nav');
  nav.before(strip);
  const forward=btn('→','前进 (Alt+→)',()=>invoke('forward'));
  forward.id='forwardPage';
  q('#back').after(forward);
  q('#back').title='后退 (Alt+←)';
  q('#back').onclick=()=>invoke('back');
  const address=q('#address');
  address.placeholder='输入网址 (Ctrl+L)';
  address.autocomplete='off';
  address.maxLength=8192;
  address.spellcheck=false;
  address.title='输入网址后按 Enter，按 Alt+Enter 在新标签页打开';
  const drafts=new Map();
  let editingKey=null;
  const currentTab=()=>state.webTabs?.find(p=>p.active)?.key;
  function typed(){
    const key=currentTab();
    if(!key||address.disabled)return;
    editingKey=key;
    drafts.set(key,{id:state.selectedId,text:address.value});
    address.classList.add('unsent');
  }
  address.addEventListener('input',typed);
  const editAddress=()=>{
    if(address.disabled)return;
    editingKey=currentTab();address.focus();update(state);address.select();
  };
  address.addEventListener('focus',()=>{editingKey=currentTab();update(state);});
  address.addEventListener('blur',()=>{editingKey=null;update(state);});
  async function submit(newPage){
    const source=currentTab(),id=state.selectedId;
    if(!id||!source||address.disabled||q('#go').disabled)return;
    const draft=drafts.get(source);
    const url=draft?.id===id?draft.text:address.value;
    if(!url.trim())return;
    try{
      if(newPage)await call('web-tab',{id,source,op:'new',url});
      else await call('navigate',{id,source,url});
      if(drafts.get(source)===draft)drafts.delete(source);
      update(state);
    }catch{/* The shell displays the error. Keep the draft for correction. */}
  }
  q('#go').onmousedown=e=>{if(e.button===0&&document.activeElement===address)e.preventDefault();};
  address.addEventListener('keydown',event=>{
    if(event.isComposing||event.keyCode===229)return;
    if(event.key==='Enter'){
      event.preventDefault();
      void submit(event.altKey);
    }
    if(event.key==='Escape'){
      drafts.delete(currentTab());
      update(state);
      address.select();
    }
  });
  const bar=q('.activity-bar');
  const detail=node('span');
  detail.id='webNotice';
  bar.append(detail);
  const find=btn('查找','在网页中查找 (Ctrl+F)',()=>focus('find'));
  const less=btn('−','缩小 (Ctrl+−)',()=>invoke('out'));
  const zoom=btn('100%','重置缩放 (Ctrl+0)',()=>invoke('reset'));
  const more=btn('＋','放大 (Ctrl++)',()=>invoke('in'));
  find.id='findPage';less.id='zoomOut';zoom.id='zoomReset';more.id='zoomIn';
  q('#downloadsToggle').before(find,less,zoom,more);
  const search=node('input');
  search.id='findInWeb';search.type='search';search.placeholder='在当前网页中查找';
  search.setAttribute('aria-label',search.placeholder);
  search.maxLength=500;search.autocomplete='off';search.spellcheck=false;
  const finder=node('div');
  finder.id='finder';finder.hidden=true;
  const results=node('output');
  results.id='findCount';results.setAttribute('aria-live','polite');
  let searchTimer,serial=0,previous='';
  function resetSearch(){
    clearTimeout(searchTimer);serial++;
    previous='';search.value='';results.textContent='';finder.hidden=true;
  }
  const end=()=>{
    if(!finder.hidden)invoke('search',{text:''});
    resetSearch();
    if(!state.overlay)invoke('focus-page');
  };
  async function searchStep(backward=false,next=true){
    clearTimeout(searchTimer);
    if(finder.hidden)return;
    const attempt=++serial,text=search.value;
    const advance=!!text&&next&&text===previous;
    previous=text;
    results.textContent=text?'…':'';
    const row=await invoke('search',{text,backward,next:advance});
    if(attempt!==serial||finder.hidden||!text)return;
    results.textContent=!row||row.stopped?'':row.matches?row.index+' / '+row.matches:'无匹配';
  }
  finder.append(search,results,btn('↑','上一个匹配',()=>searchStep(true)),btn('↓','下一个匹配',()=>searchStep()),btn('×','结束查找',end));
  search.oninput=e=>{
    clearTimeout(searchTimer);serial++;results.textContent='';
    if(!e.isComposing)searchTimer=setTimeout(()=>searchStep(false,false),120);
  };
  search.onkeydown=e=>{
    if(e.isComposing||e.keyCode===229)return;
    if(e.key==='Escape'){e.preventDefault();end();}
    if(e.key==='Enter'||e.key==='F3'){e.preventDefault();void searchStep(e.shiftKey);}
  };
  bar.prepend(finder);
  const tools=node('div');
  tools.id='sessionTools';
  tools.append(q('#recorderToggle'),q('#quickSave'),q('#capture'));
  q('#extensionsPanel').prepend(tools);
  bar.append(q('#routeBadge'),q('#dataSaverToggle'));
  function focus(action){
    if(action==='downloads')q('#downloadsToggle').click();
    if(action==='pages'&&!group.disabled)group.click();
    if(action==='find'&&!find.disabled){
      if(!state.overlay&&state.webTabs?.some(t=>t.active&&t.start)){
        q('#startInput')?.focus();return;
      }
      finder.hidden=false;
      search.focus();
      search.select();
    }
    if(action==='address')editAddress();
  }
  window.apis.onFocusBar(focus);
  let last,activeKey,dragging=null;
  let stride=0;
  function fitTabs(){
    const items=pageTabs.querySelectorAll('.webPage');
    const width=pageTabs.getBoundingClientRect().width;
    if(!items.length||width<1)return;
    const gap=parseFloat(getComputedStyle(pageTabs).columnGap)||0;
    const slots=Math.max(1,Math.min(items.length,Math.floor((width+gap+0.25)/(172+gap))));
    const previous=stride?Math.round(pageTabs.scrollLeft/stride):0;
    stride=(width+gap)/slots;
    pageTabs.style.setProperty('--page-width',(stride-gap)+'px');
    const active=Array.from(items).findIndex(p=>p.classList.contains('activePage'));
    const first=Math.max(0,Math.min(items.length-slots,Math.max(active-slots+1,Math.min(active,previous))));
    pageTabs.scrollLeft=first*stride;
  }
  const sizes=new ResizeObserver(fitTabs);
  sizes.observe(pageTabs);
  pageTabs.addEventListener('wheel',e=>{
    if(!e.ctrlKey&&e.deltaY&&stride&&pageTabs.scrollWidth>pageTabs.clientWidth){
      e.preventDefault();
      pageTabs.scrollLeft=(Math.round(pageTabs.scrollLeft/stride)+Math.sign(e.deltaY))*stride;
    }
  },{passive:false});
  function update(s){
    const a=s.accounts.find(x=>x.id===s.selectedId);
    const pages=s.webTabs||[],p=pages.find(x=>x.active);
    const unlocked=!!p&&!a?.busy&&!a?.hive_owner&&!a?.automationPaused;
    const current=a?.id+'|'+p?.key;
    for(const [key,draft] of drafts){
      const owner=s.accounts.find(row=>row.id===draft.id);
      if(!owner?.active||owner.hive_owner||owner.automationPaused||
         (owner.id===s.selectedId&&!pages.some(row=>row.key===key)))drafts.delete(key);
    }
    if(current!==activeKey){
      resetSearch();dragging=null;editingKey=null;
      activeKey=current;
    }
    if(!unlocked&&!finder.hidden)resetSearch();
    const draft=drafts.get(p?.key);
    const editing=!!draft&&draft.id===a?.id;
    const paused=editing&&editingKey!==p?.key;
    const target=editing&&!paused?draft.text:a?.url==='about:blank'?'':a?.url||'';
    if(address.value!==target)address.value=target;
    address.classList.toggle('unsent',editing);
    q('#go').textContent=paused?'继续编辑':'前往';
    q('#go').onclick=paused?editAddress:event=>submit(event.altKey);
    if(paused&&unlocked)q('#go').disabled=false;
    address.disabled=!unlocked;
    const label=a?.hive_owner?'任务占用':a?.automationPaused?'等待验证':s.overlay?({downloads:'下载记录',library:'浏览资料',accounts:'账号库',extensions:'扩展管理',login:'导入账号'}[workspaceView]||'环境管理'):'网页';
    group.disabled=!unlocked||!!s.overlay;
    group.textContent=group.disabled?label:'网页 '+pages.length;
    group.title=group.disabled?label:'切换当前账号的网页 (Ctrl+Shift+A)';
    group.setAttribute('aria-label',group.disabled?label:'切换网页，共 '+pages.length+' 个，Ctrl+Shift+A');
    for(const b of [add,less,zoom,more,find])b.disabled=!unlocked;
    const preparing=unlocked&&!s.overlay?p?.preparing:null;
    opening.hidden=!preparing;
    if(preparing){
      const observing=preparing.kind==='form-result'||preparing.kind==='tab-result';
      stage.textContent=preparing.kind==='form-result'?'表单结果待确认':
        preparing.kind==='tab-result'?'正在等待网页响应':
        preparing.kind==='form'?'正在准备 · 表单请求已暂缓':
        preparing.kind==='start'?'正在准备 · 网址未发送':'正在准备新网页';
      cancel.hidden=observing;
      cancel.onclick=observing?null:()=>invoke('cancel-open',{ticket:preparing.id});
      add.disabled=true;
    }else cancel.onclick=null;
    if(p?.start)for(const b of [less,zoom,more])b.disabled=true;
    reopen.hidden=!unlocked||!!preparing||!p?.canReopen;
    forward.disabled=!unlocked||!p.canForward;
    zoom.textContent=(p?.zoom||100)+'%';
    const refresh=q('#reload');
    refresh.textContent=p?.loading?'×':'↻';
    refresh.title=p?.loading?'停止加载':'刷新 (Ctrl+R)';
    refresh.onclick=()=>invoke(p?.loading?'stop':'refresh');
    q('#back').disabled=!unlocked||!p.canBack;
    refresh.disabled=!unlocked||!!p?.start;
    if(!unlocked)q('#go').disabled=true;
    detail.textContent=p?.failure?'加载失败 · '+p.failure.reason+(p.failure.code?' ('+p.failure.code+')':''):
      p?.blocked?'已阻止'+p.blocked+' · 查看网站权限':'';
    const key=JSON.stringify([current,unlocked,pages,s.overlay]);
    if(key===last)return;
    last=key;
    pageTabs.replaceChildren();
    for(const tab of pages){
      const el=node('div');
      el.className='webPage';
      el.dataset.key=tab.key;
      el.classList.toggle('mainPage',tab.main);
      el.classList.toggle('loading',tab.loading);
      el.classList.toggle('activePage',tab.active);
      el.draggable=unlocked;
      el.ondragstart=e=>{
        if(!unlocked){e.preventDefault();return;}
        dragging={key:tab.key,owner:current};
        e.dataTransfer.effectAllowed='move';
        e.dataTransfer.setData('application/x-apis-page',String(tab.key));
      };
      el.ondragover=e=>{
        if(dragging?.owner===current&&dragging.key!==tab.key){e.preventDefault();el.classList.add('dropPage');}
      };
      el.ondragleave=()=>el.classList.remove('dropPage');
      el.ondragend=()=>{dragging=null;el.classList.remove('dropPage');};
      el.ondrop=e=>{
        e.preventDefault();
        el.classList.remove('dropPage');
        if(dragging?.owner===current&&dragging.key!==tab.key)invoke('move',{key:dragging.key,target:tab.key});
        dragging=null;
      };
      el.onauxclick=e=>{
        if(e.button===1&&unlocked&&!tab.main){e.preventDefault();invoke('close',{key:tab.key});}
      };
      el.oncontextmenu=e=>{
        e.preventDefault();
        if(unlocked&&!s.overlay)invoke('tab-menu',{key:tab.key});
      };
      const label=tab.muted?'已静音 · '+tab.title:tab.title;
      const choose=btn(label,label,()=>invoke('select',{key:tab.key}));
      choose.setAttribute('role','tab');
      choose.setAttribute('aria-selected',String(tab.active));
      choose.tabIndex=tab.active?0:-1;
      choose.onkeydown=e=>{
        if(!e.ctrlKey&&!e.altKey&&['ArrowLeft','ArrowRight'].includes(e.key)){
          e.preventDefault();invoke(e.key==='ArrowRight'?'next':'prev');
        }
      };
      choose.disabled=!unlocked;
      el.append(choose);
      if(!tab.main){
        const close=btn('×','关闭网页 '+tab.title,()=>invoke('close',{key:tab.key}));
        close.className='closeWeb';
        close.disabled=!unlocked;
        el.append(close);
      }
      pageTabs.append(el);
    }
    if(!pages.length)pageTabs.append(node('span',a?.name||'打开账号后，可在这里添加网页'));
    // Keep a stable preferred width independent of whichever titles are loaded.
    pageTabs.style.width=pages.length?(pages.length*192+(pages.length-1)*5)+'px':'';
    fitTabs();
  }
  window.updateWebBar=update;
  update(state);
  const form=q('#newForm').elements;
  function mode(){
    const isDY=form.platform.value==='douyin';
    form.dataSaver.disabled=isDY;
    if(isDY)form.dataSaver.checked=false;
  }
  form.platform.addEventListener('change',mode);
  q('#newForm').addEventListener('reset',()=>queueMicrotask(mode));
  document.addEventListener('click',e=>{if(e.target.closest('[data-action=edit]'))queueMicrotask(mode);});
  mode();
  const css=node('style',[
    '#openingTab:not([hidden]){display:inline-flex;align-items:center;gap:7px;color:#d6e3f5;font-size:12px;white-space:nowrap;flex-shrink:0}#openingTab::before{content:"";width:10px;height:10px;border:2px solid #506483;border-top-color:#ffce6e;border-radius:50%;animation:webLoad .8s linear infinite}#webStrip #openingTab button{color:#ffce6e;border:1px solid #8b723d;font-size:12px}#webStrip #openingTab button:hover{background:#4b3a1d}#webStrip #openingTab button[hidden]{display:none}',
    '.top{height:144px;background:#141e30;box-shadow:none}.top button{box-shadow:none;font-size:13px;white-space:nowrap}',
    '.top .tabbar{height:45px;gap:6px;padding:0 0 0 13px;background:#0e1523}.top .brand{font-size:17px;gap:6px}.brand img{height:28px;width:28px}',
    '.top .window-controls,.top .window-controls button{height:45px}.top .window-controls button{font-size:16px;width:37px}',
    '.tabbar>button{height:30px;padding:0 11px;border-radius:6px}.top #newTab{color:#f3c56a}.top #quickLoginButton{background:none;color:#e7edf7;border-color:#334259}',
    '.top #tabs{gap:4px;min-width:78px;overflow-y:hidden;scrollbar-width:thin}.top .tab{min-width:96px;height:31px;border-radius:6px}.top .tab>button{padding-block:4px}.top .tab.selected{color:#ffdc96;background:#3a3226;border:1px solid #81643a;box-shadow:none}',
    '#webStrip,#webPages,.webPage,.webPage button{display:flex;align-items:center}#webStrip{height:33px;background:#0e1523;padding:0 12px;gap:6px}#webGroup{color:#a4b5cb;font-size:12px;margin:0 6px}',
    '#webPages{min-width:0;overflow:auto hidden;scrollbar-width:none;gap:3px}#webPages>span{font-size:12px;color:#a4b5cb;padding:0 9px}#webGroup{white-space:nowrap}',
    '#webStrip button,.activity-bar button{background:none;border:0;color:#b6c7dc;padding:2px 8px;min-height:22px;border-radius:5px}#webStrip button:hover,.activity-bar button:hover{background:#ffffff12;color:white}',
    '#webStrip>button{font-size:18px}#webStrip #reopenWeb{font-size:12px;white-space:nowrap;color:#f3c56a}#reopenWeb[hidden]{display:none}',
    '.webPage{height:32px;position:relative;border-radius:8px 8px 0 0;flex:0 0 auto;padding:0 5px 0 11px;background:#131f31;border-top:2px solid transparent}.webPage:hover{background:#19263b}',
    '.webPage:before{content:"";width:9px;height:11px;border:1px solid #93a6c3;border-radius:2px;flex:none;box-sizing:border-box}.webPage.mainPage:before{border-radius:50%;height:9px;border:2px solid #e4b65b}',
    '.webPage.activePage{background:#1c293e;border-top-color:#f3c56a}.webPage.dropPage{box-shadow:inset 3px 0 #f3c56a}.webPage.loading:before{height:10px;width:10px;border-radius:50%;border:2px solid #506483;border-top-color:#ffce6e;animation:webLoad .8s linear infinite}@keyframes webLoad{to{transform:rotate(1turn)}}',
    '#webStrip .webPage button[role=tab]{max-width:188px;min-width:112px;overflow:hidden;display:block;text-align:left;text-overflow:ellipsis;font-size:12px}#webStrip .webPage.activePage button{color:#fff}#webStrip .webPage button.closeWeb{font:16px "Segoe UI";width:22px;height:22px;justify-content:center;padding:0}',
    '.top .nav{height:43px;padding:4px 12px;background:#1c293e;gap:4px}.top .nav>button{min-height:30px;padding:4px 9px;border-radius:6px;border-color:transparent;background:transparent}.top .nav>button:hover:not(:disabled){background:#31455f}',
    '.top .nav>button:nth-child(-n+3){font-size:18px}.top #go{color:#f3c56a}.top #address{border-color:#384962;background:#101b2b;height:32px;border-radius:7px;padding:4px 12px;font-size:13px}.top #address:focus{border-color:#f3c56a}',
    '.top .activity-bar{height:23px;font-size:12px;min-height:0;background:#141e30}.activity-bar #routeBadge{margin-left:auto;max-width:32vw;text-overflow:ellipsis;overflow:hidden;white-space:nowrap}.activity-bar #dataSaverToggle{font-size:12px}.activity-bar #dataSaverToggle:disabled{opacity:1}',
    '.top #address.unsent{border-color:#e6b357;color:#ffdc96}#finder:not([hidden]){display:flex;align-items:center;gap:3px;flex-shrink:0}#findInWeb{color:white;background:#0e1523;height:21px;font-size:12px;border:1px solid #9aabc2;border-radius:4px;width:clamp(120px,17vw,220px);padding:0 7px}',
    '#findCount{color:#ffdc96;min-width:44px;text-align:center;font-variant-numeric:tabular-nums}#finder button{height:21px;padding:0 5px}#sessionTools{display:flex;gap:8px;clear:both;padding:14px 0}',
    '#activityText,#activityMessage{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-width:0}.top .activity-bar:has(#finder:not([hidden])) #routeBadge{max-width:18vw}',
    'body{background:#0e1523;font-family:"Segoe UI","Microsoft YaHei UI",sans-serif}main#workspace{padding-top:22px}.intro h1{font-size:24px;letter-spacing:0}.panel{border-radius:10px;background:#19263b;border-color:#2a3850;box-shadow:none}.panel h2{font-size:17px}',
    '@media(max-width:1070px){.top .tabbar>button{padding:0 6px}.top .brand{margin-right:0}.top .nav>button{padding:4px 6px}.top .window-controls button{width:32px}}'
  ].join('\n'));
  document.head.append(css);
})();
