'use strict';
const {randomUUID}=require('node:crypto');
const {SecurityError}=require('./security-store.cjs');

// A preparation owns one new, detached blank page. It never owns a document
// that has already been handed to a tab or started a site navigation.
async function prepareBlank(group,kind,timeout){
  if(group.preparation)throw new SecurityError('tab_busy');
  const source=group.current;
  const manual=kind!=='task',ref=group.tasks.ref,started=performance.now();
  const budget=timeout??source.timeout??20000;
  const {promise:stopped,reject}=Promise.withResolvers();
  let child,failure,settled=false;
  const error=reason=>manual?Object.assign(Error(reason==='tab_prepare_timeout'?
    '新网页准备超时，原网页已保留。':'已取消打开新网页。'),{code:reason}):new SecurityError(reason);
  const slot={
    manual,kind,id:randomUUID(),
    cancel(reason='page_changed'){
      if(failure||settled)return false;
      failure=error(reason);
      reject(failure);
      return true;
    },
    check(){
      if(failure)throw failure;
      if(group.disposed||group.ctx.closed||group.ctx.closing||group.current!==source||
         source.requestedClose||source.wc.isDestroyed()||group.tasks.ref!==ref)throw error('page_changed');
      if(performance.now()-started>=budget)throw error('tab_prepare_timeout');
    },
    bind(page){
      if(page===source||page===group.base||group.pages.has(page.wc.id)||child)throw error('tab_busy');
      child=page;
      this.check();
    }
  };
  group.preparation=slot;
  const deadline=setTimeout(()=>slot.cancel('tab_prepare_timeout'),budget);
  const progress=manual?setTimeout(()=>{
    if(!group.disposed&&group.preparation===slot&&group.selected())group.notify();
  },200):null;
  const release=async page=>{
    if(!page||page===group.base||page===source||page.wc.isDestroyed()||group.pages.has(page.wc.id))return;
    group.ctx.networkDiagnostics?.bindings?.delete(page);
    await page.close();
  };
  const work=Promise.resolve().then(()=>{
    slot.check();
    return group.ctx.newPage(false,slot);
  });
  try{
    const prepared=await Promise.race([work,stopped]);
    if(!child)slot.bind(prepared);
    slot.check();
    if(prepared!==child||prepared.wc.isDestroyed())throw error('tab_closed');
    settled=true;
    return prepared;
  }catch(err){
    failure??=err;
    // A creator may still resolve after cancellation. Never attach its late
    // result. NativeContext.bind normally allows immediate cancellation instead.
    work.then(late=>{if(late!==child)return release(late);},()=>{}).catch(()=>{});
    await release(child);
    throw failure;
  }finally{
    settled=true;
    clearTimeout(deadline);
    clearTimeout(progress);
    if(group.preparation===slot)group.preparation=null;
    if(manual&&!group.disposed&&group.selected())group.notify();
  }
}
// A manual start page is drawn by the shell. Its hidden contents can start in
// parallel. Only the shell's address bar and local library may call visitStart.
function beginStart(page){
  const {wc,context:ctx}=page;
  const zone=ctx.environment.timezoneId,privacy=ctx.privacy.enabled;
  wc.setWebRTCIPHandlingPolicy('disable_non_proxied_udp');
  const direct=()=>!zone&&!ctx.environment.timezoneId&&privacy===false&&ctx.privacy.enabled===false&&
    !ctx.facebookWindow&&!ctx.privacy.facebookMedia&&!ctx.networkDiagnostics?.enabled;
  const gate=page.startup={phase:'empty',ready:null};
  let timeout;
  const stop=()=>{
    clearTimeout(timeout);
    gate.cancel?.();
    gate.fail?.();
  };
  wc.once('destroyed',stop);
  const warm=()=>{
    if(gate.phase!=='empty'||wc.isDestroyed()||page.requestedClose||ctx.closing||ctx.closed)return;
    gate.phase='preparing';
    const {promise,resolve}=Promise.withResolvers();
    gate.ready=promise;
    const finish=ok=>{
      if(gate.phase!=='preparing')return;
      clearTimeout(timeout);
      gate.phase=ok?'ready':'failed';
      delete gate.fail;
      resolve(ok);
    };
    gate.fail=()=>finish(false);
    timeout=setTimeout(gate.fail,page.timeout);
    (async()=>{
      await wc.loadURL('about:blank');
      if(gate.phase!=='preparing'||wc.isDestroyed()||page.requestedClose||ctx.closing||ctx.closed)return false;
      await page.configure();
      if(gate.phase!=='preparing'||wc.isDestroyed()||page.requestedClose||ctx.closing||ctx.closed)return false;
      await ctx.networkDiagnostics?.attach(page);
      return !wc.isDestroyed()&&page.configuredTimezone===zone&&wc.getURL()==='about:blank';
    })().then(finish,()=>finish(false));
  };
  // The shell already draws the start page. A plain tab needs no hidden
  // about:blank renderer. Protected contexts still configure before navigation.
  if(!direct())warm();
  gate.prepare=()=>{
    if(gate.phase==='empty'&&!direct())warm();
    return gate.ready;
  };
  gate.launch=url=>{
    if(privacy!==ctx.privacy.enabled||zone!==ctx.environment.timezoneId||
       wc.getWebRTCIPHandlingPolicy()!=='disable_non_proxied_udp')throw Error('网页设置已变更，请重新打开标签页');
    const first=gate.phase==='empty'&&direct();
    if(!first&&gate.phase!=='ready')throw Error('网页准备未完成，未发送请求');
    stop();
    wc.removeListener('destroyed',stop);
    delete page.startup;
    if(!first)return page.goto(url,{waitUntil:'domcontentloaded'});
    // Page.enable needs a renderer. The ordinary tab has no overrides or
    // scripts to install. Register the observer now, then load exactly one URL.
    const configured=page.configure().then(()=>true,()=>false);
    const tracked=Promise.resolve(ctx.networkDiagnostics?.attach(page)).then(()=>true,()=>false);
    const navigation=page.goto(url,{waitUntil:'domcontentloaded'});
    return navigation.then(async result=>{
      const {promise,resolve}=Promise.withResolvers();
      const expired=()=>resolve(false);
      const timer=setTimeout(expired,page.timeout);
      wc.once('destroyed',expired);
      try{
        const completed=Promise.all([configured,tracked]).then(flags=>flags.every(Boolean));
        if(wc.isDestroyed()||!await Promise.race([completed,promise]))throw Error('已开始导航，网页初始化未确认，请检查当前标签页');
        return result;
      }finally{clearTimeout(timer);wc.removeListener('destroyed',expired);}
    });
  };
}

async function visitStart(group,page,url){
  const gate=page.startup;
  if(!gate)return page.goto(url,{waitUntil:'domcontentloaded'});
  const verify=()=>{
    if(group.disposed||group.ctx.closed||group.ctx.closing||page.requestedClose||page.wc.isDestroyed()||
       !group.visible()||!group.selected()||group.current!==page||group.owner()||!page.startPage||
       group.pages.get(page.wc.id)!==page||page.startup!==gate)throw Error('新标签页已切换');
    group.guard();
  };
  verify();
  if(gate.cancel)throw Error('正在等待网页准备，请勿重复打开');
  const ready=gate.prepare();
  if(ready){
    const aborted=Promise.withResolvers();
    let cancelled=false;
    gate.cancel=()=>{
      if(cancelled)return false;
      cancelled=true;
      aborted.resolve(null);
      return true;
    };
    const delay=setTimeout(()=>{
      if(cancelled||group.disposed||group.current!==page||!group.visible()||group.owner())return;
      gate.intent={manual:true,kind:'start',id:randomUUID(),cancel:gate.cancel};
      group.notify?.();
    },200);
    let ok;
    try{ok=await Promise.race([ready,aborted.promise]);}
    finally{
      clearTimeout(delay);
      delete gate.cancel;
      if(gate.intent){
        delete gate.intent;
        if(!group.disposed&&group.current===page)group.notify?.();
      }
    }
    if(cancelled||ok===null)throw Error('已取消打开网页，未发送请求');
    if(!ok)throw Error('网页准备失败，未发送请求，请重新打开标签页');
    verify();
  }
  return gate.launch(url);
}
module.exports={prepareBlank,beginStart,visitStart};
