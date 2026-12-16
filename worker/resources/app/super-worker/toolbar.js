'use strict';
(()=>{
  const byId=id=>document.getElementById(id);
  const top=document.querySelector('.top'),nav=top.querySelector('.nav');
  const accountActions=['accountDirectoryButton','quickLoginButton','facebookMode'];
  byId('queenConsole').hidden=true;
  const browserActions=['libraryToggle','zoomIn','zoomOut','zoomReset','reopenWeb','extensions'];
  const hidden=document.createElement('div');
  hidden.id='overflowActions';hidden.hidden=true;
  for(const id of new Set([...accountActions,...browserActions]))hidden.append(byId(id));
  top.append(hidden);
  const icon=(id,d,title)=>{
    const b=byId(id);
    const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');
    const path=document.createElementNS(svg.namespaceURI,'path');
    svg.setAttribute('viewBox','0 0 24 24');
    svg.setAttribute('aria-hidden','true');
    path.setAttribute('d',d);
    svg.append(path);
    b.replaceChildren(svg);
    if(title)b.title=title;
    b.setAttribute('aria-label',b.title);
    b.classList.add('browserIcon');
  };
  icon('back','M20 12H4m7 7-7-7 7-7');
  icon('forwardPage','M4 12h16m-7-7 7 7-7 7');
  icon('findPage','M17 10.5a6.5 6.5 0 1 1-13 0 6.5 6.5 0 1 1 13 0ZM15 15l6 6');
  icon('downloadsToggle','M12 3v12m-5-5 5 5 5-5M4 15v4q0 1 1 1h14q1 0 1-1v-4');
  icon('siteAccess','M3 7h3m5 0h10M3 17h10m5 0h3M11 7a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0Zm7 10a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0Z');
  icon('appMenu','M4 6h16M4 12h16M4 18h16');
  const field=document.createElement('div');field.id='addressGroup';
  byId('siteAccess').before(field);
  for(const id of ['siteAccess','address','bookmarkPage','go'])field.append(byId(id));
  function dropdown(kind,label,entries){
    const chooser=kind==='pages',sessions=kind==='sessions';
    const b=chooser?byId('webGroup'):document.createElement('button');
    b.type='button';
    if(!chooser){
      b.id=sessions?'sessionGroup':kind==='tools'?'webOptions':'accountOptions';
      b.textContent=label;
      b.title=sessions?'切换已打开的账号':kind==='tools'?'历史记录、收藏夹、恢复网页、缩放与扩展':'账号库、登录凭据与 Facebook 模式';
    }
    b.classList.add('dropControl');
    b.setAttribute('aria-haspopup','menu');
    b.setAttribute('aria-expanded','false');
    const active=()=>state.webTabs?.find(t=>t.active)?.key??null;
    b.onclick=async()=>{
      if(b.disabled||b.getAttribute('aria-expanded')==='true')return;
      const r=b.getBoundingClientRect(),id=state.selectedId??null,source=active();
      b.setAttribute('aria-expanded','true');
      try{
        const action=await call('toolbar-menu',{kind,x:chooser||sessions?r.left:Math.max(0,r.right-226),y:r.bottom+5,id,source});
        if(!entries.includes(action)||id!==(state.selectedId??null)||source!==active())return;
        const target=byId(action);
        if(!target.disabled&&!target.hidden)target.click();
      }catch{/* The existing shell reports command errors. */}
      finally{b.setAttribute('aria-expanded','false');}
    };
    b.onkeydown=event=>{
      if(event.key==='ArrowDown'){event.preventDefault();b.click();}
    };
    return b;
  }
  dropdown('pages',null,[]);
  byId('appMenu').before(dropdown('accounts','主控台',accountActions));
  nav.append(dropdown('tools','更多',browserActions));
  const rail=document.createElement('div'),list=byId('tabs');
  const sessions=dropdown('sessions','账号',[]);
  sessions.hidden=true;
  rail.className='sessionRail';
  list.before(rail);
  rail.append(sessions,list);
  // Compare the full row with the space it would have without a picker.
  // Measuring the folded row itself makes the button flicker near the cutoff.
  function fitSessions(){
    const count=list.childElementCount;
    rail.classList.remove('reduced');
    const fold=count>1&&list.scrollWidth>rail.clientWidth;
    rail.classList.toggle('reduced',fold);
    if(fold){
      const text='账号 '+count;
      if(sessions.textContent!==text){
        sessions.textContent=text;
        sessions.setAttribute('aria-label','切换账号，共 '+count+' 个已打开的账号');
      }
    }
    sessions.hidden=!fold;
    list.scrollLeft=0;
  }
  new MutationObserver(()=>{
    for(const b of list.querySelectorAll('button[data-action=activate]'))b.title=b.textContent;
    fitSessions();
  }).observe(list,{childList:true});
  new ResizeObserver(fitSessions).observe(rail);
  document.fonts.ready.then(fitSessions);
  const sync=s=>{
    const empty=!s.webTabs?.length&&s.overlay;
    document.body.classList.toggle('noBrowser',!!empty);
  };
  window.apis.onState(sync);
  sync(state);
  const style=document.createElement('style');
  style.textContent=`
    :root{--chrome-height:168px}
    body.noBrowser{--chrome-height:78px}
    body.noBrowser .top :is(.nav,#webStrip){display:none}
    body .top{height:var(--chrome-height);border-bottom:0;background:#101929}
    body main#workspace{margin-top:var(--chrome-height)}
    #overflowActions{display:none!important}
    .top .tabbar{height:52px;gap:12px;padding-left:18px;background:#101929}
    .top .brand{font-size:18px;gap:8px;margin-right:6px}
    .top .brand img{height:30px;width:30px}
    .top .window-controls,.top .window-controls button{height:52px}
    .top .window-controls{position:relative;margin-left:0}
    .top .window-controls::before{content:'';height:20px;width:1px;background:#30405a;position:absolute;left:-4px;top:16px}
    .top .window-controls button{width:40px}
    .top .tabbar>button{height:34px;padding:0 12px;border-radius:8px}
    .top .sessionRail{flex:1 1 0;min-width:0;display:flex;align-items:center;gap:10px}
    .top #sessionGroup[hidden]{display:none}
    .top #sessionGroup{height:34px;gap:9px;padding-inline:10px;border-radius:8px;background:#1c2a40;color:#d8e6fb;border:1px solid #33465f}
    .top #sessionGroup:is(:hover,[aria-expanded=true]){background:#2b405c;color:white;border-color:#607b9d}
    .top .sessionRail.reduced .tab:not(.selected){display:none}
    .top #tabs{gap:8px;scrollbar-width:none;overflow:hidden;min-width:0}
    .top .tab{height:34px;border-radius:8px;min-width:126px;max-width:215px;flex:0 0 auto}
    .top .tab>button[data-action=activate]{flex:1 1 auto;min-width:0;max-width:178px;padding:6px 12px}
    .top .tab>:is(.spinner,button[data-action=close]){flex:none}
    .top .tab>button:last-child{padding:5px 9px;color:#a9b9cd}
    .top .tab.selected{border:1px solid #52617a;background:#283851;color:#f4f7ff}
    .top .tab.selected:before{flex:none;content:'';height:6px;width:6px;margin-left:12px;background:#ffcb66;border-radius:50%}
    .top #newTab{background:#3a3020;color:#ffda8e;border:1px solid #695332}
    .top #newTab:hover{background:#51402a}
    .top #appMenu{width:34px;padding:0;display:grid;place-items:center;background:transparent;border:0}
    .top .tabbar #appMenu:hover{background:#25344b}
    .top .browserIcon svg{width:18px;height:18px;fill:none;stroke:currentColor;stroke-width:1.75;stroke-linecap:round;stroke-linejoin:round;display:block;margin:auto}
    .top .dropControl{display:inline-flex;align-items:center;gap:11px;justify-content:center;white-space:nowrap;flex:none}
    .top .dropControl:after{content:'';width:6px;height:6px;border:solid currentColor;border-width:0 1.5px 1.5px 0;transform:translateY(-2px) rotate(45deg)}
    .top #accountOptions{background:transparent;border-color:#34465e;color:#dae5f6}
    .top #accountOptions:hover,.top #accountOptions[aria-expanded=true],.top #webOptions[aria-expanded=true]{background:#2c405c;color:white}
    .top #webStrip{height:38px;align-items:end;padding:0 18px;gap:10px;background:#101929}
    .top #webStrip>:not(#webPages){align-self:center}
    .top #webGroup{height:29px;padding:0 10px;margin:0;font-size:13px;font-weight:500;color:#d8e6fb;background:#1c2a40;border:1px solid #33465f;border-radius:7px;gap:9px}
    .top #webGroup:enabled:is(:hover,[aria-expanded=true]){background:#2b405c;border-color:#607b9d;color:white}
    .top #webGroup:disabled{padding:0 4px;color:#b7c8dd;border-color:transparent;background:transparent;opacity:1;cursor:default}
    .top #webGroup:disabled::after{display:none}
    #webStrip #webPages{gap:5px;flex:0 1 auto;scroll-snap-type:x mandatory;overscroll-behavior-x:contain}
    #webStrip .webPage{height:36px;padding-left:13px;box-sizing:border-box;flex:0 0 var(--page-width,192px);min-width:0;scroll-snap-align:start}
    #webStrip .webPage button[role=tab]{min-width:0;max-width:none;flex:1 1 auto;padding-inline:10px;font-size:13px}
    #webStrip .webPage button.closeWeb{flex:none}
    #webStrip .webPage.activePage{background:#1c2a40;border-color:#f3c56a}
    .top .nav{height:52px;padding:7px 16px;background:#1c2a40;gap:6px}
    .top .nav>.browserIcon,.top #reload{width:34px;height:34px;padding:0;flex:none;color:#dce7f6}
    .top .nav #reload{font-size:19px}
    .top #addressGroup{display:flex;align-items:center;gap:3px;flex:1;min-width:130px;height:38px;padding:0 5px;margin:0 8px;border-radius:10px;border:1px solid #364a65;background:#101b2b}
    .top #addressGroup:focus-within{border-color:#eabe65;box-shadow:0 0 0 2px #ffc75c18}
    .top #addressGroup #address{border:0;outline:0;box-shadow:none;background:transparent;height:34px;padding:4px 6px;flex:1;min-width:0;font-size:14px}
    .top #addressGroup button{background:transparent;border:0;min-height:28px;border-radius:6px;padding:0 8px;white-space:nowrap;flex:none}
    .top #addressGroup #siteAccess{padding:0;width:28px;color:#adc3de}
    .top #addressGroup #siteAccess.siteDenied{color:#f3c56a}
    .top #addressGroup #bookmarkPage{font-size:19px;line-height:1}
    .top #addressGroup #go{font-size:13px;padding:0 10px}
    .top #addressGroup button:enabled:hover{background:#293b55}
    .top .nav #webOptions{font-size:13px;height:34px;padding:0 10px}
    .top .activity-bar{height:26px;padding:0 18px;background:#152237;gap:12px}
    .top .activity-bar #activityMessage{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    .top button:focus-visible{outline:2px solid #ffd481;outline-offset:-2px}
    @media(max-width:1040px){
      .top .tabbar{gap:8px;padding-left:14px}.top .nav{padding-inline:12px;gap:4px}
      .top .window-controls button{width:34px}.top #addressGroup{margin-inline:4px}
    }
  `;
  document.head.append(style);
})();
