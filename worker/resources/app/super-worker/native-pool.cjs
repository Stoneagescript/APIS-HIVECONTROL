// One Chromium session and renderer view per APIS tab, hosted in one native window.
const {session,WebContentsView}=require('electron');
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),{EventEmitter}=require('node:events');
const {BrowserPool,proxyOptions,validateCookies}=require('./browser-pool.cjs');
const delay=ms=>new Promise(r=>setTimeout(r,ms));
async function bounded(promise,ms,label){let timer;try{return await Promise.race([promise,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Object.assign(Error(label+' timeout'),{code:label==='renderer'?'renderer_timeout':'operation_timeout'})),ms);})]);}finally{clearTimeout(timer);}}
function allowedURL(url){if(url==='about:blank')return true;try{const u=new URL(url);return ['http:','https:'].includes(u.protocol)&&!u.username&&!u.password;}catch{return false;}}
function allowFacebookMediaResponse(d) {
  if(!/^https:\/\/(?:[a-z0-9-]+\.)*facebook\.com\//i.test(d.url))return false;
  if(d.resourceType==='mainFrame')return true;
  try {
    const origin=new URL(d.url).origin;
    let parent=d.frame?.parent;
    if(!parent)return false;
    for(;parent;parent=parent.parent)if(parent.origin!==origin)return false;
    return true;
  }catch{return false;}
}
class NativeLocator {
  constructor(page,expression){this.page=page;this.expression=expression;}
  first(){return this;}
  async waitFor({timeout=20000}={}){const end=Date.now()+timeout;while(Date.now()<end){if(await this.page.evaluateExpression(`!!(${this.expression})`))return;await delay(150);}throw Error('目标元素未出现');}
  async innerText(){await this.waitFor();return this.page.evaluateExpression(`(${this.expression}).innerText`);}
  async evaluate(fn){await this.waitFor();return this.page.evaluateExpression(`(${fn.toString()})(${this.expression})`);}
}
class NativePage {
  constructor(context,view,deferDebugger=false){this.context=context;this.view=view;this.wc=view.webContents;this.timeout=20000;if(!deferDebugger)this.wc.debugger.attach('1.3');
    if(context.zoneFrame){
      this.wc.ipc.on('apis-zone-document',(event,observed)=>{
        const valid=event.senderFrame===this.wc.mainFrame&&observed===context.zoneName;
        this.zoneChecked=valid?observed:null;
        event.returnValue=valid||!this.zoneFailure;
        if(!valid)this.zoneFailure?.();
      });
      this.wc.on('preload-error',(_event,file)=>{
        if(path.basename(file)==='zone-frame.cjs'){this.zoneChecked=null;this.zoneFailure?.();}
      });
    }
    if(context.privacyFrame){
      this.wc.ipc.on('apis-privacy-frame-ready',event=>{
        if(!this.wc.isDestroyed()&&event.senderFrame===this.wc.mainFrame)context.earlyPolicy=true;
      });
      this.wc.on('preload-error',()=>{context.earlyPolicy=false;});
    }
  }
  async preparePopup(zone){
    // Page.enable may wait for the first navigation on an opener-linked page.
    // The session's registered privacy preload protects its initial document.
    this.wc.debugger.attach('1.3');
    await this.wc.debugger.sendCommand('Emulation.setTimezoneOverride',{timezoneId:zone});
    this.configuredTimezone=zone;
  }
  async configure(){
    await this.wc.debugger.sendCommand('Page.enable');
    if(this.context.facebookWindow){
      await this.wc.debugger.sendCommand('Emulation.setUserAgentOverride',{userAgent:'',acceptLanguage:'zh-CN,zh'});
      await this.wc.debugger.sendCommand('Emulation.setLocaleOverride',{locale:'zh-CN'});
    }
    const zone=this.context.environment.timezoneId;
    if(this.popupZone){
      if(!await this.popupZone())throw Error('弹窗时区设置未确认');
    }else if(zone&&!(this.zoneNavigation&&zone===this.configuredTimezone))await this.wc.debugger.sendCommand('Emulation.setTimezoneOverride',{timezoneId:zone});
    this.configuredTimezone=zone;
    this.wc.setWebRTCIPHandlingPolicy('disable_non_proxied_udp');
    if(this.context.privacy.enabled){const guards=require('./privacy-module.cjs');const source=this.context.privacy.facebookMedia?guards.facebookGuardSource:guards.guardSource;await this.wc.debugger.sendCommand('Page.addScriptToEvaluateOnNewDocument',{source});await this.wc.executeJavaScript(source);}
  }
  setDefaultTimeout(ms){this.timeout=ms;}
  stopLoading(){this.pendingNavigation?.cancel();if(!this.wc.isDestroyed())this.wc.stop();}
  async evaluateExpression(code){if(this.wc.isDestroyed())throw Object.assign(Error('标签已关闭'),{code:'BROWSER_CLOSED'});const response=await bounded(this.wc.debugger.sendCommand('Runtime.evaluate',{expression:code,returnByValue:true,awaitPromise:false,timeout:10000}),15000,'renderer');if(response.exceptionDetails){const detail=response.exceptionDetails.exception?.description||'';const known=detail.match(/(?:Error: )?(target_[a-z_]+|file_input_invalid)/);throw Object.assign(Error('页面操作未完成'),{code:known?known[1]:'renderer_execution_failed'});}return response.result.value;}
  async goto(url,{timeout=45000,waitUntil='load'}={}){
    if(this.startup)throw Error('请从原新标签页打开网页');
    if(!allowedURL(url))throw Error('仅允许HTTP或HTTPS网页');
    if(!['load','domcontentloaded'].includes(waitUntil)||!Number.isFinite(timeout)||timeout<=0)throw Error('网页加载等待参数无效');
    this.pendingNavigation?.cancel();
    const started=Date.now();let status=null;
    await new Promise((resolve,reject)=>{
      let settled=false,committed=false,timer;const wc=this.wc;
      const finish=e=>{
        if(settled)return;settled=true;clearTimeout(timer);
        for(const [event,fn] of bindings)wc.removeListener(event,fn);
        if(this.pendingNavigation===pending)this.pendingNavigation=null;
        // Bounded local navigation summary only: no path, query, headers or credentials.
        if(this.context.navigationLog)try{const file=this.context.navigationLog;if(fs.existsSync(file)&&fs.statSync(file).size>2*1024*1024)fs.renameSync(file,file+'.previous');
          const code=e?String(e.code||'NETWORK_INTERRUPTED').replace(/^net::/,''):null;
          fs.appendFileSync(file,JSON.stringify({at:new Date().toISOString(),origin:new URL(url).origin,waitUntil,durationMs:Date.now()-started,outcome:e?'failed':'ready',committed,httpStatus:status,error:code&&/^[A-Z0-9_]+$/.test(code)?code:e?'NETWORK_INTERRUPTED':null})+'\n');
        }catch{}
        e?reject(e):resolve();
      };
      const pending={cancel:()=>finish(Object.assign(Error('网页导航已被替换'),{code:'ERR_ABORTED'}))};this.pendingNavigation=pending;
      const bindings=[
        ['did-navigate',(_e,_url,httpStatus)=>{committed=true;status=httpStatus>0?httpStatus:null;}],
        ['dom-ready',()=>{if(committed&&waitUntil==='domcontentloaded')finish();}],
        ['did-navigate-in-page',(_e,_url,isMainFrame)=>{if(isMainFrame)finish();}],
        ['destroyed',()=>finish(Object.assign(Error('标签已关闭'),{code:'BROWSER_CLOSED'}))]
      ];
      for(const [event,fn] of bindings)wc.on(event,fn);
      timer=setTimeout(()=>{finish(Object.assign(Error('网页加载超时'),{code:'NAVIGATION_TIMEOUT'}));if(!wc.isDestroyed())wc.stop();},timeout);
      try{wc.loadURL(url).then(()=>finish(),e=>finish(e));}catch(e){finish(e);}
    });
    if(status===429)throw Object.assign(Error('平台暂时限流，请稍后再试；未自动重试。'),{code:'HTTP_429',retry_after:60});
    return {status:()=>status};
  }
  locator(selector){return new NativeLocator(this,`document.querySelector(${JSON.stringify(selector)})`);}
  getByRole(role,{name}){
    const re=name instanceof RegExp?`new RegExp(${JSON.stringify(name.source)},${JSON.stringify(name.flags)})`:`new RegExp('^'+${JSON.stringify(String(name))}+'$')`;
    const selector=role==='button'?'button,[role="button"]':`[role="${role}"]`;
    return new NativeLocator(this,`[...document.querySelectorAll(${JSON.stringify(selector)})].find(el=>${re}.test(el.getAttribute('aria-label')||(el.getAttribute('aria-labelledby')||'').split(' ').map(id=>document.getElementById(id)?.textContent||'').join('').trim()||(el.innerText||'').trim()||[...el.querySelectorAll('img[alt]')].map(i=>i.alt).join(' ')||el.title||''))`);
  }
  async close(){
    if(this.closing)return this.closing;
    this.closing=(async()=>{
      this.stopLoading();
      if(!this.wc.isDestroyed()){
        let done;
        try{await bounded(new Promise((resolve,reject)=>{
          done=()=>resolve();this.wc.once('destroyed',done);
          try{this.wc.close({waitForBeforeUnload:false});if(this.wc.isDestroyed())resolve();}catch(error){reject(error);}
        }),8000,'page destroy');}finally{if(done)this.wc.removeListener('destroyed',done);}
      }
      this.context.items=this.context.items.filter(p=>p!==this);this.pendingNavigation=null;this.view=null;
    })();
    try{return await this.closing;}catch(error){this.closing=null;throw error;}
  }
}
class NativeContext extends EventEmitter {
  constructor(ses,environment,onView,onPopup,dataSaver=false,privacy={enabled:false}){
    super();this.ses=ses;this.environment=environment||{};this.onView=onView;this.onPopup=onPopup;this.items=[];this.closed=false;
    this.dataSaver=!!dataSaver;this.blocked={images:0,media:0};
    this.privacy=privacy;
    if(this.environment.timezoneId&&!this.facebookWindow&&typeof ses.registerPreloadScript==='function'){
      try{
        this.zoneName=new Intl.DateTimeFormat('en',{timeZone:this.environment.timezoneId}).resolvedOptions().timeZone;
        this.zoneFrame=ses.registerPreloadScript({type:'frame',filePath:path.join(__dirname,'zone-frame.cjs')});
      }catch{/* Fall back to a separately configured GET without native adoption. */}
    }
    if(privacy.enabled&&!privacy.facebookMedia&&typeof ses.registerPreloadScript==='function'){
      try{
        this.privacyFrame=ses.registerPreloadScript({type:'frame',filePath:path.join(__dirname,'privacy-frame.cjs')});
      }catch{/* Retain the original protected navigation path without native popups. */}
    }
    const eligible=d=>this.dataSaver&&['GET','HEAD'].includes(d.method)&&!['mainFrame','subFrame','stylesheet','script','font','webSocket'].includes(d.resourceType);
    const cancel=(kind,callback)=>{this.blocked[kind]++;callback({cancel:true});};
    // One Electron listener per event, owned by this account's isolated session.
    ses.webRequest.onBeforeRequest({urls:['http://*/*','https://*/*']},(d,callback)=>{
      if(d.resourceType==='mainFrame'){
        const page=this.items.find(item=>!item.wc.isDestroyed()&&item.wc.id===(d.webContentsId??d.webContents?.id));
        if(page)page.lastGet=d.method==='GET'?d.url:null;
        if(page?.beforeZoneNavigation)return page.beforeZoneNavigation(d,callback);
        if(page?.popupZone&&!page.zoneNavigation){
          return page.popupZone().then(ready=>{
            if(ready)page.zoneNavigation=true;
            callback({cancel:!ready});
          },()=>callback({cancel:true}));
        }
      }
      if(!eligible(d))return callback({});
      if(d.resourceType==='image')return cancel('images',callback);
      if(d.resourceType==='media')return cancel('media',callback);
      if(['xhr','other'].includes(d.resourceType)){
        const pathname=new URL(d.url).pathname;
        if(/\.(?:png|jpe?g|gif|webp|avif|bmp|ico|svg)$/i.test(pathname))return cancel('images',callback);
        if(/\.(?:mp4|webm|mov|m4v|mp3|m4a|aac|ogg|wav|flac|m3u8|mpd|m4s|ts)$/i.test(pathname))return cancel('media',callback);
      }
      callback({});
    });
    ses.webRequest.onHeadersReceived({urls:['http://*/*','https://*/*']},(d,callback)=>{
      if(eligible(d)&&['xhr','other'].includes(d.resourceType)){
        const key=Object.keys(d.responseHeaders||{}).find(k=>k.toLowerCase()==='content-type');
        const mime=String(key?d.responseHeaders[key]?.[0]||'':'').split(';')[0].trim().toLowerCase();
        if(mime.startsWith('image/'))return cancel('images',callback);
        if(/^(video|audio)\//.test(mime)||['application/vnd.apple.mpegurl','application/x-mpegurl','application/dash+xml'].includes(mime))return cancel('media',callback);
      }
      callback(this.privacy.enabled&&['mainFrame','subFrame'].includes(d.resourceType)?{responseHeaders:require('./privacy-module.cjs').responseHeaders(d.responseHeaders,true,this.privacy.facebookMedia&&allowFacebookMediaResponse(d))}:{});
    });
  }
  setDataSaver(enabled){this.dataSaver=!!enabled;return this.resourceStatus();}
  resourceStatus(){return {supported:true,enabled:this.dataSaver,blocked:{...this.blocked},reloadRecommended:true};}
  async newPage(visible=false,preparation=null){
    const view=new WebContentsView({webPreferences:{session:this.ses,nodeIntegration:false,contextIsolation:true,sandbox:true,backgroundThrottling:true,webSecurity:true,webgl:!this.privacy.enabled}});
    const page=new NativePage(this,view);this.items.push(page);if(this.proxyLogin)page.wc.on('login',this.proxyLogin);
    view.webContents.setWindowOpenHandler(({url})=>{if(visible&&allowedURL(url))this.onPopup?.(url);return {action:'deny'};});
    view.webContents.on('will-navigate',(event,url)=>{if(!allowedURL(url))event.preventDefault();});
    view.webContents.on('will-redirect',(event,url)=>{if(!allowedURL(url))event.preventDefault();});
    try{
      preparation?.bind(page);
      if(preparation?.kind==='start'){
        require('./page-preparation.cjs').beginStart(page);
        return page;
      }
      await page.wc.loadURL('about:blank');
      preparation?.check();
      await page.configure();
      preparation?.check();
      await this.networkDiagnostics?.attach(page);
      preparation?.check();
      if(visible)this.onView?.(view,page);
      return page;
    }catch(e){
      this.networkDiagnostics?.bindings?.delete(page);
      await page.close();
      throw e;
    }
  }
  pages(){return this.items.filter(p=>!p.wc.isDestroyed());}
  async cookies(){const data=await bounded(this.ses.cookies.get({}),8000,'cookie read');return data.map(c=>{const out=Object.fromEntries(['name','value','domain','path','httpOnly','secure','partitionKey'].filter(k=>c[k]!==undefined).map(k=>[k,c[k]]));out.expires=c.session?-1:c.expirationDate??-1;out.sameSite={no_restriction:'None',lax:'Lax',strict:'Strict',unspecified:'Lax'}[c.sameSite]||'Lax';return out;});}
  async addCookies(cookies){const p=this.pages()[0];await p.wc.debugger.sendCommand('Network.setCookies',{cookies:cookies.map(c=>{const out={...c};if(out.expires===-1)delete out.expires;if(typeof out.partitionKey==='string')out.partitionKey={topLevelSite:out.partitionKey,hasCrossSiteAncestor:false};return out;})});}
  async clearCookies(){await this.ses.clearStorageData({storages:['cookies']});}
  async storageState(){
    const origins=[];for(const p of this.pages()){
      if(!/^https?:/.test(p.wc.getURL()))continue;
      try{const origin=await bounded(p.evaluateExpression(`({origin:location.origin,localStorage:Object.entries(localStorage).map(([name,value])=>({name,value}))})`),3000,'storage read');if(!origins.some(o=>o.origin===origin.origin))origins.push(origin);}catch{}
    }
    return {cookies:await this.cookies(),origins};
  }
  async close(){
    if(require('./native-export.cjs').busy(this)||require('./download-list.cjs').busy(this))throw Error('下载尚未结束，请保留原窗口');
    if(this.closed)return this.releaseReport;if(this.closing)return this.closing;
    this.closing=(async()=>{
      const started=Date.now(),pages=[...this.items];this.networkDiagnostics?.close();
      // Persist login storage before releasing this account's renderer and extensions.
      this.ses.flushStorageData();await bounded(this.ses.cookies.flushStore(),8000,'cookie flush');
      await Promise.all(pages.map(p=>p.close()));
      let unloaded=0;for(const extension of this.ses.extensions.getAllExtensions()){this.ses.extensions.removeExtension(extension.id);unloaded++;}
      await Promise.all([bounded(this.ses.closeAllConnections(),8000,'connection close'),bounded(Promise.resolve(this.egress?.close()),8000,'proxy close')]);
      if(this.zoneFrame){
        this.ses.unregisterPreloadScript(this.zoneFrame);
        this.zoneFrame=null;
      }
      if(this.privacyFrame){
        this.ses.unregisterPreloadScript(this.privacyFrame);
        this.privacyFrame=null;
      }
      this.ses.webRequest.onBeforeRequest(null);this.ses.webRequest.onHeadersReceived(null);
      if(this.privacy.enabled)await bounded(this.ses.clearCache(),8000,'cache clear');
      this.proxyLogin=null;this.items=[];this.egress=null;this.networkDiagnostics=null;this.onView=null;this.onPopup=null;
      this.releaseReport={at:new Date().toISOString(),status:'released',pagesDestroyed:pages.length,extensionsUnloaded:unloaded,connectionsClosed:true,cookieStoreFlushed:true,durationMs:Date.now()-started,sharedBrowserProcessesRetained:true};
      this.closed=true;this.emit('close');this.removeAllListeners();return this.releaseReport;
    })();
    try{return await this.closing;}catch(error){this.closing=null;throw error;}
  }
}
class NativePool extends BrowserPool {
  constructor(config,{onOpen=()=>{},onClose=()=>{},onPopup=()=>{}}={}){super({...config,recoverStale:true});this.supportsDataSaver=true;this.onOpen=onOpen;this.onClose=onClose;this.onPopup=onPopup;}
  open(account){return this.serial(async()=>{
    if(this.closed||this.active.has(account.id))throw Error('账号环境已打开或管理器已关闭');

    require('./admission.cjs').admitWindow(this);
    let proxy=proxyOptions(account.proxy,account.proxyEnv||process.env),egress;
    const dir=path.join(this.root,'native',crypto.createHash('sha256').update(account.id).digest('hex'));fs.mkdirSync(dir,{recursive:true});
    const marker=path.join(dir,'.apis-initialized');const initial=!fs.existsSync(marker);
    const ses=session.fromPath(dir,{cache:true});
    // Keep login storage, but discard HTTP cache between protected visits.
    // Also clear on entry in case the previous process exited without cleanup.
    if(account.privacy?.enabled)await ses.clearCache();
    await ses.closeAllConnections();
    ses.setPermissionRequestHandler((_webContents,_permission,callback)=>callback(false));ses.setPermissionCheckHandler(()=>false);
    ses.setDevicePermissionHandler(()=>false);
    let context;
    try{
      const resolver=session.fromPartition('apis-system-proxy-resolver');await resolver.setProxy({mode:'system'});
      const guarded=await require('./egress-guard.cjs').accountGuard(account,{proxy,fixture:!!this.cfg.isolatedFixtureNetwork,logFile:path.join(dir,'egress.jsonl'),systemResolver:async url=>{const route=(await resolver.resolveProxy(url)).split(';')[0].trim();if(route==='DIRECT')return null;const match=route.match(/^(PROXY|HTTPS|SOCKS5|SOCKS) (.+)$/);if(!match)throw Error('system_proxy_configuration_unavailable');return ({PROXY:'http',HTTPS:'https',SOCKS5:'socks5',SOCKS:'socks5'}[match[1]])+'://'+match[2];}});egress=guarded.guard;proxy=guarded.proxy;await ses.setProxy({mode:'fixed_servers',proxyRules:proxy.server,proxyBypassRules:'<-loopback>'});
      context=new NativeContext(ses,account.environment,null,this.onPopup,account.dataSaver,account.privacy);
      context.facebookWindow=account.facebookWindow===true;

      context.egress=egress;context.navigationLog=path.join(dir,'navigation.jsonl');
      for(const extension of account.extensions||[])if(!ses.extensions.getExtension(extension.id))await ses.extensions.loadExtension(extension.path);
      context.networkDiagnostics=new (require('./network-diagnostics.cjs').NetworkDiagnostics)(context,path.join(dir,'network-diagnostics'));
      context.proxyLogin=(event,details,authInfo,callback)=>{
        if(authInfo.isProxy&&proxy?.username){event.preventDefault();callback(proxy.username,proxy.password||'');}
      };
      const page=await context.newPage();
      if(account.replaceCookies)await context.clearCookies();
      if(account.storageState?.cookies?.length){
        const existing=await context.cookies(),key=c=>JSON.stringify([c.domain,c.path,c.name,c.partitionKey||'']);
        const present=new Set(existing.map(key));const restore=account.storageState.cookies.filter(c=>(c.expires===-1||c.expires>Date.now()/1000)&&!present.has(key(c)));
        if(restore.length)await context.addCookies(restore);
      }
      if(account.cookies?.length)await context.addCookies(validateCookies(account.cookies,account.cookieDomains));
      if((initial||account.replaceCookies)&&account.storageState?.origins?.length){
        const scripts=new Map();
        for(const origin of account.storageState.origins){
          const source=`if(location.origin===${JSON.stringify(origin.origin)}){for(const item of ${JSON.stringify(origin.localStorage||[])})localStorage.setItem(item.name,item.value);}`;
          const {identifier}=await page.wc.debugger.sendCommand('Page.addScriptToEvaluateOnNewDocument',{source});scripts.set(origin.origin,identifier);
        }
        page.wc.on('dom-ready',async()=>{try{const origin=new URL(page.wc.getURL()).origin,identifier=scripts.get(origin);if(identifier){await page.wc.debugger.sendCommand('Page.removeScriptToEvaluateOnNewDocument',{identifier});scripts.delete(origin);}}catch{}});
      }
      if(context.facebookWindow){
        // Apply the site's language preference after restoring this account's saved cookies.
        await ses.cookies.set({url:'https://www.facebook.com/',domain:'.facebook.com',path:'/',name:'locale',value:'zh_CN',secure:true});
      }
      if(initial)fs.writeFileSync(marker,'1');
      const s={context,page,view:page.view,accountId:account.id,identity:'unknown',egress:'unknown'};
      context.on('close',()=>{s.contextClosed=true;this.onClose(account.id);});
      page.wc.on('destroyed',()=>{s.contextClosed=true;});
      page.wc.setWindowOpenHandler(({url})=>{if(allowedURL(url))this.onPopup(url);return {action:'deny'};});
      this.active.set(account.id,s);this.onOpen(account.id,s);return s;
    }catch(e){if(context)await context.close();else if(egress)await egress.close();throw Error(/^[\u4e00-\u9fff]/.test(e.message)?e.message:'独立标签初始化失败');}
  });}
}
module.exports={NativePool,NativeContext,NativePage,allowedURL};
