'use strict';
const path = require('node:path');
const fs = require('node:fs');
const {pathToFileURL} = require('node:url');
const {BrowserWindow, ipcMain, dialog} = require('electron');
const shellFile = path.join(__dirname, 'facebook-browser.html');
const shellURL = pathToFileURL(shellFile).href;
const windows = new Map();
const senders = new Map();

function webURL(value) {
  const url = new URL(value);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw Error('无效的网址');
  return url.href;
}

ipcMain.handle('facebook-browser:action', (event, data) => {
  const entry = senders.get(event.sender);
  if (!entry || event.senderFrame !== event.sender.mainFrame || event.senderFrame.url !== shellURL) throw Error('Untrusted renderer');
  return entry.run(data);
});

function facebookOrigin(value) {
  try {
    const url = new URL(value);
    if (url.protocol==='https:' && !url.port && !url.username && !url.password &&
        (url.hostname==='facebook.com' || url.hostname.endsWith('.facebook.com'))) return url.origin;
  } catch {}
  return null;
}

// Grants belong to one document in this account window. Navigation invalidates
// both existing grants and outstanding prompts, even on a same-origin reload.
function mediaPermissions(win, ses, current, guard) {
  const pages = new WeakMap();
  const decisions=[];
  let writePending=false, revision=0;
  let prompting = false;
  async function flushDecisions(){
    if(writePending||!ses.storagePath)return;
    writePending=true;
    const version=revision;
    const target=path.join(ses.storagePath,'facebook-media-decisions.json');
    const tmp=target+'.'+require('node:crypto').randomUUID()+'.tmp';
    try{
      await fs.promises.writeFile(tmp,JSON.stringify({schema:1,decisions}),{mode:0o600});
      await fs.promises.rename(tmp,target);
    }catch{await fs.promises.unlink(tmp).catch(()=>{});}
    finally{writePending=false;if(version!==revision)void flushDecisions();}
  }
  function record(row) {
    decisions.push({at:new Date().toISOString(),...row});
    if(decisions.length>32)decisions.shift();
    revision++;
    void flushDecisions();
  }
  function observe(wc) {
    pages.set(wc,new WeakMap());
    wc.on('did-start-navigation', (event, details, inPlace) => {
      const nav=typeof event.isSameDocument==='boolean'?event:details;
      if (typeof nav==='object' ? nav.isSameDocument : inPlace) return;
      if (!nav?.frame || nav.isMainFrame) pages.set(wc,new WeakMap());
      else for (const frame of nav.frame.framesInSubtree) pages.get(wc)?.delete(frame);
    });
  }
  function documentFor(wc,origin,details) {
    if (!wc || wc.isDestroyed() || win.isDestroyed()) return {check:'window_gone'};
    if(wc!==current() || !pages.has(wc))return {check:'not_active_tab'};
    if(!origin || facebookOrigin(wc.getURL())!==origin || facebookOrigin(details.requestingUrl)!==origin ||
      (details.securityOrigin!==undefined&&facebookOrigin(details.securityOrigin)!==origin))return {check:'origin_mismatch'};
    try {
      try{guard();}catch{return {check:'owner_guard_denied'};}
      const top=wc.mainFrame;
      const matches=details.isMainFrame?[top]:top.framesInSubtree.filter(f=>f!==top&&f.url===details.requestingUrl);
      if(matches.length!==1)return {check:'frame_missing_or_ambiguous'};
      const frame=matches[0];
      if(frame.url!==details.requestingUrl)return {check:'frame_url_changed'};
      for(let parent=frame;parent;parent=parent.parent){
        if(parent.origin!==origin || facebookOrigin(parent.url)!==origin)return {check:'frame_origin_mismatch'};
      }
      const docs=pages.get(wc);
      if(!docs.has(frame))docs.set(frame,{granted:new Set()});
      return {check:'eligible',doc:docs.get(frame)};
    }catch{return {check:'frame_unavailable'};}
  }
  ses.setPermissionCheckHandler((wc, permission, requestingOrigin, details) => {
    if (permission!=='media') return false;
    return !!documentFor(wc,facebookOrigin(requestingOrigin),details).doc?.granted.has(details.mediaType);
  });
  ses.setPermissionRequestHandler((wc, permission, done, details) => {
    if(permission!=='media')return done(false);
    const origin = facebookOrigin(details.requestingUrl);
    const types = details.mediaTypes;
    const before=documentFor(wc,origin,details), doc=before.doc;
    const row={main_frame:details.isMainFrame===true,audio:Array.isArray(types)&&types.includes('audio'),
      video:Array.isArray(types)&&types.includes('video'),before:before.check};
    const finish=(value,extra)=>{record({...row,...extra,callback:value});done(value);};
    if (!doc || prompting || !Array.isArray(types) ||
        !types.length || types.some(type=>type!=='audio'&&type!=='video')){
      return finish(false,{stage:!doc?'request_guard':prompting?'prompt_busy':'unsupported_media'});
    }
    const names=types.map(t=>t==='audio'?'麦克风':'相机').join('和');
    prompting=true;
    dialog.showMessageBox(win,{type:'question',title:'Facebook 设备权限',
      message:origin+' 请求使用'+names,detail:'允许此页面使用所选设备，直至离开页面或关闭标签。',
      buttons:['拒绝','允许'],defaultId:0,cancelId:0,noLink:true}).then(({response})=>{
      const after=documentFor(wc,origin,details);
      const same=after.doc===doc;
      const ok=response===1 && same;
      if(ok) for(const type of types)doc.granted.add(type);
      finish(ok,{stage:'dialog_returned',response:response===1?'allow':'deny',after:after.check,same_document:same});
    },()=>finish(false,{stage:'dialog_failed'})).finally(()=>{prompting=false;});
  });
  function reset() {
    ses.setPermissionRequestHandler((_wc,_p,done)=>done(false));
    ses.setPermissionCheckHandler(()=>false);
  }
  return {observe,reset,decisions};
}

function open(id, session, options) {
  if (focus(id)) return;
  const win = new BrowserWindow({width:1280,height:860,minWidth:640,minHeight:360,show:false,
    title:'Facebook · APIS',autoHideMenuBar:true,webPreferences:{
      preload:path.join(__dirname,'facebook-preload.cjs'),sandbox:true,contextIsolation:true,nodeIntegration:false}});
  const shell = win.webContents;
  const tabs = new Map();
  let active, closing = false;
  const media = mediaPermissions(win,session.context.ses,()=>closing?null:tabs.get(active)?.wc,options.guard);
  function state() {
    const wc = tabs.get(active)?.wc;
    return {tabs:[...tabs].filter(([,p])=>!p.wc.isDestroyed()).map(([id,p])=>({id,title:p.wc.getTitle(),url:p.wc.getURL()})),
      activeId:active,canGoBack:!!wc&&!wc.isDestroyed()&&wc.canGoBack(),canGoForward:!!wc&&!wc.isDestroyed()&&wc.canGoForward(),loading:!!wc&&!wc.isDestroyed()&&wc.isLoading()};
  }
  function notify() { if (!shell.isDestroyed()) shell.send('facebook-browser:state',state()); }
  function layout() {
    const [width,height] = win.getContentSize();
    for (const [key,page] of tabs) {
      page.view.setBounds({x:0,y:88,width,height:Math.max(0,height-88)});
      page.view.setVisible(key===active);
    }
    notify();
  }
  function select(key) {
    const page=tabs.get(key);
    if (!page || page.wc.isDestroyed()) throw Error('标签已关闭');
    active=key; layout(); page.wc.focus();
  }
  function report(error) { options.message(error.message || '浏览器操作未完成'); }
  function attach(page) {
    const wc=page.wc;
    media.observe(wc);
    win.contentView.addChildView(page.view);
    tabs.set(wc.id,page);
    wc.setWindowOpenHandler(({url})=>{
      try { const target=webURL(url); run({action:'new',url:target}).catch(report); } catch {}
      return {action:'deny'};
    });
    for (const event of ['did-start-loading','did-stop-loading','did-navigate','did-navigate-in-page','page-title-updated']) wc.on(event,notify);
    wc.on('before-input-event',(event,input)=>{
      options.touch();
      if(input.type!=='keyDown')return;
      const key=input.key.toLowerCase();
      if(input.control && key==='l'){
        event.preventDefault();shell.focus();shell.send('facebook-browser:focus-address');return;
      }
      const keys=[...tabs.keys()], offset=input.shift?-1:1;
      const cmd=input.control?({t:{action:'new'},w:{action:'close',id:active},r:{action:'reload'},tab:{action:'select',id:keys[(keys.indexOf(active)+offset+keys.length)%keys.length]}})[key]:
        input.alt&&key==='arrowleft'?{action:'back'}:input.alt&&key==='arrowright'?{action:'forward'}:key==='f5'?{action:'reload'}:null;
      if(cmd){event.preventDefault();run(cmd).catch(report);}
    });
    select(wc.id);
  }
  async function run(data) {
    if(data.action==='state')return state();
    options.guard();
    if(closing || win.isDestroyed()) throw Error('窗口正在关闭');
    const page=tabs.get(active), wc=page?.wc;
    switch(data.action) {
      case 'new': {
        const url=webURL(data.url || 'https://www.facebook.com/');
        const tab=await session.context.newPage(false);
        if(closing || win.isDestroyed()){await tab.close();break;}
        attach(tab); await tab.wc.loadURL(url); break;
      }
      case 'select': select(data.id); break;
      case 'close': {
        const tab=tabs.get(data.id); if(!tab)break;
        if(tabs.size===1){win.close();break;}
        tabs.delete(data.id);
        win.contentView.removeChildView(tab.view);
        if(active===data.id)select([...tabs.keys()].at(-1));
        if(tab===session.page)await tab.wc.loadURL('about:blank');
        else await tab.close();
        break;
      }
      case 'navigate': await wc.loadURL(webURL(data.url)); break;
      case 'back': if(wc.canGoBack())wc.goBack();break;
      case 'forward': if(wc.canGoForward())wc.goForward();break;
      case 'reload': wc.reload();break;
      case 'stop': wc.stop();break;
      default: throw Error('未知的浏览器操作');
    }
    notify(); return state();
  }
  const entry={win,run,media};
  windows.set(id,entry);senders.set(shell,entry);
  shell.setWindowOpenHandler(()=>({action:'deny'}));
  shell.on('will-navigate',e=>e.preventDefault());
  win.on('resize',layout);
  win.on('close',e=>{
    e.preventDefault();
    if(closing)return;
    closing=true;
    Promise.resolve().then(()=>{options.guard();return options.close();}).catch(error=>{closing=false;report(error);});
  });
  win.once('closed',()=>{media.reset();windows.delete(id);senders.delete(shell);});
  attach(session.page);
  win.loadFile(shellFile).then(()=>{if(!win.isDestroyed()){layout();win.show();}}).catch(report);
}
function focus(id){const win=windows.get(id)?.win;if(!win||win.isDestroyed())return false;if(win.isMinimized())win.restore();win.show();win.focus();return true;}
function dispose(id){const win=windows.get(id)?.win;if(win&&!win.isDestroyed())win.destroy();}
function mediaDecisions(id){return windows.get(id)?.media.decisions.map(row=>({...row}))||[];}
module.exports={open,focus,dispose,mediaDecisions};
