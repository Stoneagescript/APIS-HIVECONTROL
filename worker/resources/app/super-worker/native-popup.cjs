'use strict';
// Adopt the original browser context wherever it has an opener. A destination
// without a renderer must be configured before sending its first request.
const {NativePage,allowedURL}=require('./native-pool.cjs');
const {WebContentsView}=require('electron');

function preferences(ctx){
  return {session:ctx.ses,nodeIntegration:false,nodeIntegrationInWorker:false,nodeIntegrationInSubFrames:false,
    sandbox:true,contextIsolation:true,webSecurity:true,webviewTag:false,backgroundThrottling:true,webgl:!ctx.privacy?.enabled};
}

function canAdopt(ctx,opener){
  const zone=ctx.environment?.timezoneId;
  return (!ctx.privacy?.enabled||!!(ctx.privacyFrame&&ctx.earlyPolicy))&&!ctx.facebookWindow&&
    (!zone||!!ctx.zoneFrame&&opener?.configuredTimezone===zone&&opener?.zoneChecked===ctx.zoneName);
}
function protectZone(group,page){
  page.zoneFailure=()=>{
    if(page.wc.isDestroyed()||group.disposed||page.zoneFailed)return;
    page.zoneFailed=true;
    if(group.selected())group.report(Error(page.formPopup?
      '表单可能已经发送，弹窗时区未确认。请在原网页核查结果，勿重复提交。':
      '弹窗时区未确认，已保留原网页。'));
    setImmediate(()=>{if(!page.wc.isDestroyed())page.close().catch(()=>{});});
  };
}

function zoneGate(group,page,zone){
  const {wc}=page;
  // WebRequest waits only for the debugger command. Waiting for load or for
  // executeJavaScript here would deadlock navigation to the first document.
  const ready=new Promise(resolve=>{
    const timeout=setTimeout(()=>finish(false),5500);
    const stopped=()=>finish(false);
    function finish(ok){
      clearTimeout(timeout);
      wc.removeListener('destroyed',stopped);
      resolve(ok);
    }
    wc.once('destroyed',stopped);
    try{
      wc.debugger.sendCommand('Emulation.setTimezoneOverride',{timezoneId:zone})
        .then(()=>finish(true),()=>finish(false));
    }catch{finish(false);}
  });
  return async()=>{
    if(!await ready)return false;
    if(group.disposed||group.ctx.closing||group.ctx.closed||wc.isDestroyed()||page.zoneFailed||
       group.ctx.environment.timezoneId!==zone||group.owner()||page.requestedClose||
       group.pages.get(wc.id)!==page)return false;
    try{group.guard();}catch{return false;}
    return true;
  };
}

// For a fresh renderer, wait for the start of its main navigation. Attaching
// in createWindow can address the initial document, while waiting until a PID
// is visible can miss the first script of a service-worker response.
// Hold Chromium's own request, with its original initiator, body and headers.
// The account never reconstructs, reads from disk or resubmits a form.
function holdNavigation(group,opener,page,url,background,valid){
  const {wc}=page,ctx=group.ctx,zone=ctx.environment.timezoneId;
  const ref=group.tasks.ref,zoneName=ctx.zoneName,privacy=ctx.privacy?.enabled;
  const policy=ctx.privacyFrame,zoneFrame=ctx.zoneFrame;
  const expected=new URL(url);
  const href=expected.href;
  expected.hash='';
  const budget=opener.timeout??20000,started=performance.now();
  const form=page.formPopup;
  // A service worker can handle a navigation without ever exposing a
  // main-frame request to WebRequest. Only an intercepted request can wait
  // for cancellation. Until then do not promise that nothing was sent.
  const slot={id:require('node:crypto').randomUUID(),kind:form?'form-result':'tab-result',manual:true,cancel};
  const stopped=()=>cancel('closed');
  const failed=(_e,_code,_text,_url,main)=>{if(main)cancel('navigation');};
  const permit=()=>!group.owner()&&valid()&&group.tasks.ref===ref&&ctx.zoneName===zoneName&&
    ctx.environment.timezoneId===zone&&ctx.zoneFrame===zoneFrame&&ctx.privacy?.enabled===privacy&&
    ctx.privacyFrame===policy&&canAdopt(ctx,opener)&&!wc.isDestroyed()&&
    !page.requestedClose&&!page.zoneFailed&&wc.session===ctx.ses;
  let reply,readyPid,finished=false,committed=false;
  const documentReady=()=>{
    if(finished||reply||wc.isDestroyed())return;
    if(page.zoneChecked!==zoneName||!allowedURL(wc.getURL())||wc.getURL()==='about:blank'){
      cancel('unconfirmed');
      return;
    }
    committed=true;
    resume();
  };
  const expired=()=>performance.now()-started>=budget;
  const deadline=setTimeout(()=>cancel('tab_prepare_timeout'),budget);
  const progress=setTimeout(()=>{if(!finished&&valid())group.notify();},200);
  function clear(){
    finished=true;
    clearTimeout(deadline);clearTimeout(progress);
    wc.removeListener('destroyed',stopped);
    wc.removeListener('did-fail-load',failed);
    wc.removeListener('dom-ready',documentReady);
    wc.removeListener('did-start-navigation',startedNavigation);
    if(group.preparation===slot){group.preparation=null;group.opening=false;}
  }
  function cancel(reason){
    if(finished)return false;
    const intercepted=!!reply;
    clear();
    // A delayed interceptor may still run before close completes.
    page.beforeZoneNavigation=(_d,done)=>done({cancel:true});
    try{reply?.({cancel:true});}catch{/* A destroyed renderer can release its request first. */}finally{
      reply=null;
      page.close().catch(()=>{});
      if(!group.disposed&&group.selected()&&!group.owner()){
        const cause=reason==='tab_prepare_timeout'?'准备超时':reason==='navigation'?'网页准备失败':'已取消打开';
        if(!page.zoneFailed){
          if(!intercepted)group.report(Error(form?
            '表单可能已经发送，未能确认结果。请在原网页核查，勿重复提交。':'网页加载结果未确认。原网页已保留。'));
          else group.report(Error(cause+(form?'，已取消等待中的表单请求。原网页已保留。':'，已取消等待中的网页请求。')));
        }
        group.notify();
      }
    }
    return true;
  }
  function resume(){
    if(finished||(!reply&&!committed)||!readyPid)return;
    if(expired())return cancel('tab_prepare_timeout');
    try{
      if(!permit()||group.preparation!==slot||page.configuredTimezone!==zone||
         !wc.debugger.isAttached()||wc.getOSProcessId()!==readyPid)return cancel('changed');
      group.guard();
      group.attach(page);
      if(!permit())return cancel('changed');
      group.guard();
    }catch{return cancel('changed');}
    // Dispatch exactly once. No await, focus change or renderer event between
    // the last permission check and releasing the intercepted navigation.
    clear();
    delete page.beforeZoneNavigation;
    page.zoneNavigation=true;
    const dispatch=reply;reply=null;
    try{
      if(dispatch)dispatch({});
      if(background)group.notify();else group.activate(page);
      page.configure().then(()=>{
        if(!wc.isDestroyed()&&!ctx.closing&&!group.disposed)return ctx.networkDiagnostics?.attach(page);
      }).catch(()=>{
        if(!wc.isDestroyed()&&!group.disposed&&group.selected())group.report(Error(form?
          '表单可能已经发送，弹窗初始化未完成。请核对原请求，勿重复提交。':'弹窗初始化未完成，请检查当前网页。'));
      });
    }catch{
      if(!group.disposed&&group.selected())group.report(Error(form?
        '表单结果未确认，请核对原请求，勿重复提交。':'网页加载结果未确认。'));
    }
  }
  group.opening=true;
  group.preparation=slot;
  wc.once('destroyed',stopped);
  wc.on('did-fail-load',failed);
  wc.on('dom-ready',documentReady);
  page.beforeZoneNavigation=(d,done)=>{
    if(finished||reply||committed||d.method!==(form?'POST':'GET')||(d.url!==expected.href&&d.url!==href)){
      done({cancel:true});
      cancel('navigation');
      return;
    }
    reply=done;
    slot.kind=form?'form':'tab';
    if(!readyPid&&performance.now()-started>=200&&valid())group.notify();
    resume();
  };
  async function prepare(){
    const delay=require('node:timers/promises').setTimeout;
    if(finished)return;
    if(expired())return cancel('tab_prepare_timeout');
    if(!permit())return cancel('changed');
    group.guard();
    const initial=wc.getOSProcessId();
    await page.preparePopup(zone);
    while(!finished&&permit()&&!wc.getOSProcessId()&&!expired())await delay(10);
    if(finished)return;
    if(expired())return cancel('tab_prepare_timeout');
    if(!permit())return cancel('changed');
    readyPid=wc.getOSProcessId();
    if(!readyPid||initial&&initial!==readyPid)return cancel('changed');
    resume();
  }
  function startedNavigation(_event,details,_same,main){
    if(finished||!(main||details?.isMainFrame))return;
    wc.removeListener('did-start-navigation',startedNavigation);
    // Let Chromium finish dispatching the start event before attaching.
    Promise.resolve().then(prepare).catch(()=>cancel('navigation'));
  }
  if(wc.getOSProcessId())prepare().catch(()=>cancel('navigation'));
  else wc.on('did-start-navigation',startedNavigation);
}

function openPopup(group,opener,details,refresh){
  const deny={action:'deny'};
  const {ctx}=group;
  const startZone=ctx.environment?.timezoneId;
  const {postBody,disposition}=details;
  const url=details.url||'about:blank';
  const report=error=>{if(!group.disposed&&group.selected())group.report(error);};
  const valid=()=>!group.disposed&&!ctx.closed&&!ctx.closing&&group.selected()&&group.visible()&&
    opener===group.current&&!opener.requestedClose&&!opener.wc.isDestroyed()&&group.pages.get(opener.wc.id)===opener;
  if(group.owner()){
    if(group.tasks.offer(opener,url,postBody))refresh();
    return deny;
  }
  if(!valid())return deny;
  try{group.guard();}catch{return deny;}
  if(!allowedURL(url)){
    group.report(Error('已拦截不支持的弹窗地址，原网页已保留。'));
    return deny;
  }
  if(!canAdopt(ctx,opener)){
    if(url!=='about:blank'&&!postBody){
      group.run({op:'new',url,source:opener.wc.id,popup:true}).catch(report);
    }else group.report(Error('当前环境要求先加载保护设置，已保留原网页，未转发表单。'));
    return deny;
  }
  if(ctx.environment?.timezoneId&&(group.opening||group.preparation||postBody&&url==='about:blank')){
    group.report(Error(postBody&&url==='about:blank'?'表单地址无效，未发送。':'新网页正在打开，请等待本次准备完成。'));
    return deny;
  }
  const background=disposition==='background-tab';
  return {action:'allow',outlivesOpener:true,overrideBrowserWindowOptions:{show:false,webPreferences:preferences(ctx)},
    createWindow(options){
      const wc=options.webContents;
      let page;
      try{
        if(!valid()||group.owner()||!wc||wc.isDestroyed()||wc.session!==ctx.ses||
           startZone!==ctx.environment?.timezoneId||!canAdopt(ctx,opener)||
           startZone&&(group.opening||group.preparation))throw Error('弹窗所属页面已切换');
        group.guard();
        const zone=ctx.environment?.timezoneId;
        if(zone&&url==='about:blank'){
          const pid=opener.wc.getOSProcessId();
          if(!pid||wc.getOSProcessId()!==pid)throw Error('空白网页未继承原时区');
        }
        const view=new WebContentsView({webContents:wc,webPreferences:preferences(ctx)});
        if(view.webContents!==wc)throw Error('弹窗所属网页不匹配');
        wc.setWebRTCIPHandlingPolicy('disable_non_proxied_udp');
        const check=(event,target)=>{if(!allowedURL(target))event.preventDefault();};
        wc.on('will-navigate',check);
        wc.on('will-redirect',check);
        if(ctx.proxyLogin)wc.on('login',ctx.proxyLogin);
        const hold=!!zone&&url!=='about:blank'&&(!!postBody||!wc.getOSProcessId());
        if(hold)wc.setWindowOpenHandler(()=>({action:'deny'}));
        page=new NativePage(ctx,view,hold);
        page.openerId=opener.wc.id;
        page.formPopup=!!postBody;
        if(zone){
          if(!hold)page.popupZone=zoneGate(group,page,zone);
          protectZone(group,page);
        }
        ctx.items.push(page);
        if(hold){
          holdNavigation(group,opener,page,url,background,valid);
          return wc;
        }
        group.attach(page);
        if(background)refresh();else group.activate(page);
        const configure=page.configure();
        configure.then(()=>{
          if(!wc.isDestroyed()&&!ctx.closing&&!group.disposed)return ctx.networkDiagnostics?.attach(page);
        }).catch(()=>{
          if(!wc.isDestroyed()&&!group.disposed){
            if(page.zoneFailure){page.zoneFailure();return;}
            group.report(Error('弹窗初始化未完成，请在原页面检查。'));
            page.close().catch(()=>{});
          }
        });
        return wc;
      }catch{
        if(wc&&!wc.isDestroyed())wc.close({waitForBeforeUnload:false});
        if(!group.disposed)group.report(Error('弹窗未能打开，已保留原网页。'));
        // Returning a different webContents would risk displaying another account.
        return wc;
      }
    }
  };
}
module.exports={openPopup,canAdopt};
