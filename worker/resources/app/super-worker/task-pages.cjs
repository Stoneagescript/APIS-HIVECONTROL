'use strict';
// The account's primary page stays in its original pool entry. Only the visible
// page of that same account can be the target of a selected-page operation.
const crypto=require('node:crypto');
const {SecurityError}=require('./security-store.cjs');
const {prepareBlank}=require('./page-preparation.cjs');
const id=()=>crypto.randomBytes(16).toString('hex');
const check=(ok,code)=>{if(!ok)throw new SecurityError(code);};
const validId=value=>typeof value==='string'&&/^[a-f0-9]{32}$/.test(value);
const commands=new Set(['tab.list','tab.open','tab.select','tab.move','tab.mute','tab.close','page.history','page.find','page.zoom','page.scroll','page.wait_for']);
const references=new Set([...commands,'page.navigate','page.read','page.click','page.fill','page.press','page.screenshot',
  'publish.upload','publish.submit_once','download.capture']);
const writes=new Set(['tab.open','tab.close','page.click','page.fill','page.press','publish.upload','publish.submit_once','download.capture']);
const changesPage=new Set(['tab.open','tab.select','tab.close','page.history','page.navigate']);
const needsRead=new Set([...commands]);
const pausedReads=new Set(['page.read','page.screenshot','tab.list','recording.status']);
function origin(raw){
  try{const u=new URL(raw);return ['http:','https:'].includes(u.protocol)?u.origin:null;}catch{return null;}
}
function urlAllowed(raw){
  if(typeof raw!=='string'||raw.length>8192)return false;
  try{const u=new URL(raw);return ['http:','https:'].includes(u.protocol)&&!u.username&&!u.password;}catch{return false;}
}
function ownerKey(owner){
  return owner&&JSON.stringify([owner.principal_id,owner.task_id,owner.epoch]);
}
function loading(group){
  return group.opening||group.pages.size>1||require('./native-export.cjs').busy(group.ctx)||require('./download-list.cjs').busy(group.ctx);
}
function moveTab(group,key,to){
  const items=[...group.pages];
  const from=items.findIndex(([id])=>id===key);
  if(from<0||!Number.isSafeInteger(to)||to<0||to>=items.length)return false;
  if(from!==to){
    const [item]=items.splice(from,1);
    items.splice(to,0,item);
    group.pages=new Map(items);
  }
  return true;
}
function preflight(session,cmd){
  const tabs=session?.taskPages,args=cmd.args||{},op=cmd.operation;
  if(op==='account.close'||op==='account.release'){
    if(tabs)check(!loading(tabs.group),'additional_tabs_or_downloads');
    return;
  }
  if(!references.has(op))return;
  if(!tabs){
    check(!commands.has(op)&&args.page_ref===undefined,'native_tabs_unavailable');
    return;
  }
  const g=tabs.group;
  check(!g.disposed&&!g.ctx.closing&&!g.current.wc.isDestroyed(),'tab_closed');
  tabs.assertOwner(tabs.owner());
  if(op==='tab.list')return;
  if(commands.has(op)||g.pages.size>1||g.current!==g.base)check(validId(args.page_ref),'page_ref_required');
  if(args.page_ref!==undefined)check(args.page_ref===tabs.ref,'page_changed');
  if(args.tab_id!==undefined)check(validId(args.tab_id)&&tabs.lookup(args.tab_id),'tab_not_found');
  if(['tab.close','tab.mute','tab.move'].includes(op)){
    check(g.current===tabs.lookup(args.tab_id),'tab_not_selected');
    check(!g.current.requestedClose,'tab_busy');
  }
  if(op==='tab.close')check(g.current!==g.base,'primary_tab_protected');
  if(op==='tab.move'){
    check(!g.opening&&![...g.pages.values()].some(t=>t.requestedClose||t.wc.isDestroyed()),'tab_busy');
    check(Number.isSafeInteger(args.position)&&args.position>0&&args.position<=g.pages.size,'tab_position_invalid');
  }
  if(op==='tab.mute')check(typeof args.muted==='boolean','invalid_args');
  if(op==='tab.open'){
    check(!(args.url!==undefined&&args.popup_id!==undefined),'ambiguous_tab_target');
    if(args.url!==undefined)check(urlAllowed(args.url),'invalid_url');
    if(args.popup_id!==undefined)check(validId(args.popup_id)&&tabs.pending(args.popup_id),'popup_expired');
  }
  if(op==='page.find')check(args.text.length<=500,'invalid_args');
  if(op==='page.wait_for')check(args.selector.trim()&&args.selector.length<=2000,'invalid_selector');
  if(changesPage.has(op)){
    check(!g.opening&&!g.current.requestedClose,'tab_busy');
    check(!require('./native-export.cjs').busy(g.ctx)&&!require('./download-list.cjs').busy(g.ctx),'download_active');
  }
}
function bind(service,record,cmd,principal,session){
  const tabs=session.taskPages;
  // Recording and other session-level commands can be the first request
  // after a handoff. Rebind before snapshotting the selection.
  tabs?.assertOwner(record.hive_owner);
  preflight(session,cmd);
  const ref=tabs?.ref,page=tabs?.group.current||session.page;
  const op=cmd.operation;
  const verify=(same=true)=>{
    const live=service.pool.active.get(record.id)||service.leanPool?.active.get(record.id);
    const owner=record.hive_owner;
    check(service.records.includes(record)&&session===live&&!session.contextClosed&&!session.context?.closing&&
      owner?.principal_id===principal.id&&owner?.task_id===cmd.task_id&&owner?.epoch===cmd.epoch&&
      record.id===cmd.account_id&&(record.revision||1)===cmd.binding_revision,'owner_conflict');
    check(!record.automationPaused||pausedReads.has(op),'account_verification_required');
    service.security.authorize(principal,cmd);
    if(writes.has(op))service.security.requireGrant(principal,cmd);
    if(needsRead.has(op))service.security.permits(principal,'page.read',record.id);
    if(op==='tab.open'||op==='page.history')service.security.permits(principal,'page.navigate',record.id);
    if(tabs)tabs.assertOwner(owner);
    if(same)check(!page.wc?.isDestroyed()&&(!tabs||tabs.ref===ref&&tabs.group.current===page),'page_changed');
  };
  verify();
  return {tabs,page,verify};
}
function eventResult(wc,events,begin,timeout=10000){
  return new Promise((resolve,reject)=>{
    const listeners=[];
    const timer=setTimeout(()=>finish(null,new SecurityError('tab_result_unknown')),timeout);
    function finish(result,error){
      clearTimeout(timer);
      for(const [event,fn] of listeners)wc.removeListener(event,fn);
      if(error)reject(error);else resolve(result);
    }
    for(const [event,read] of Object.entries(events)){
      const listener=(...data)=>{
        try{const result=read(...data);if(result!==undefined)finish(result);}catch(error){finish(null,error);}
      };
      listeners.push([event,listener]);
      wc.on(event,listener);
    }
    try{begin();}catch(error){finish(null,error);}
  });
}
async function moveHistory(wc,action){
  const history=wc.navigationHistory;
  if(action==='stop'){wc.stop();return {action,stop_requested:true};}
  if(action==='back')check(history.canGoBack(),'no_previous_entry');
  if(action==='forward')check(history.canGoForward(),'no_next_entry');
  let committed=false;
  return eventResult(wc,{
    'did-navigate-in-page':(_e,url,isMainFrame)=>(isMainFrame||url?.isMainFrame)?{action,committed:true}:undefined,
    'did-navigate':()=>{committed=true;},
    'dom-ready':()=>committed?{action,committed:true}:undefined,
    'will-prevent-unload':()=>({action,committed:false,reason:'before_unload'}),
    'did-fail-load':(_e,code,_reason,_url,main)=>{if(main&&code!==-3)throw new SecurityError('navigation_failed');},
    destroyed:()=>{throw new SecurityError('tab_closed');}
  },()=>{
    if(action==='back')history.goBack();
    else if(action==='forward')history.goForward();
    else wc.reload();
  },30000);
}
const searches=new WeakMap();
function stopSearch(wc){
  const entry=searches.get(wc);
  if(!entry)return;
  searches.delete(wc);
  entry.cancel?.();
  if(!wc.isDestroyed())wc.stopFindInPage('clearSelection');
}
async function findText(wc,args){
  if(!args.text){stopSearch(wc);return {matches:0,stopped:true};}
  const previous=searches.get(wc);
  const continued=args.next===true&&previous?.text===args.text&&previous.match===!!args.match_case;
  if(continued)previous.cancel?.();
  else stopSearch(wc);
  const entry={text:args.text,match:!!args.match_case};
  searches.set(wc,entry);
  return new Promise((resolve,reject)=>{
    let request;
    const clean=()=>{
      clearTimeout(timer);
      wc.removeListener('found-in-page',found);
      wc.removeListener('destroyed',destroyed);
      entry.cancel=null;
    };
    function finish(result){clean();resolve(result);}
    function fail(error){
      clean();
      if(searches.get(wc)===entry)searches.delete(wc);
      reject(error);
    }
    function found(_event,result){
      if(result.requestId===request&&result.finalUpdate){
        finish({matches:result.matches,index:result.activeMatchOrdinal});
      }
    }
    const destroyed=()=>fail(new SecurityError('tab_closed'));
    const timer=setTimeout(()=>fail(new SecurityError('tab_result_unknown')),5000);
    entry.cancel=()=>finish({stopped:true});
    wc.on('found-in-page',found);
    wc.once('destroyed',destroyed);
    try{request=wc.findInPage(entry.text,{forward:!args.backward,findNext:!continued,matchCase:entry.match});}
    catch(error){fail(error);}
  });
}
function measure({selector}){
  const nodes=document.querySelectorAll(selector);
  const visible=[...nodes].filter(el=>el.getClientRects().length&&getComputedStyle(el).visibility==='visible'&&
    !el.closest('[hidden],[aria-hidden=true]'));
  return {count:nodes.length,visible:visible.length};
}
function scroll({x=0,y}){
  window.scrollBy({left:x,top:y,behavior:'instant'});
  return {x:window.scrollX,y:window.scrollY,width:window.innerWidth,height:window.innerHeight};
}
async function evaluate(page,fn,args){
  return page.evaluateExpression('('+fn.toString()+')('+JSON.stringify(args)+')');
}
async function waitFor(page,args,verify){
  const deadline=Date.now()+(args.timeout_ms??5000);
  for(;;){
    verify();
    const seen=await evaluate(page,measure,{selector:args.selector});
    const matched=args.state==='hidden'?seen.visible===0:args.state==='attached'?seen.count>0:
      args.state==='detached'?seen.count===0:seen.visible>0;
    if(matched||Date.now()>=deadline)return {...seen,matched,timed_out:!matched};
    await new Promise(ok=>setTimeout(ok,Math.min(100,deadline-Date.now())));
  }
}
class TaskPages{
  constructor(group,owner){
    this.group=group;
    this.owner=owner;
    this.ids=new WeakMap();
    this.popups=new Map();
    this.ref=id();
    this.scope=ownerKey(owner());
  }
  assertOwner(owner){
    check(!this.group.disposed&&ownerKey(this.owner())===ownerKey(owner),'owner_conflict');
    if(this.scope!==ownerKey(owner)&&this.group.pages.size===1&&this.group.current===this.group.base){
      this.changed();
      this.scope=ownerKey(owner);
      this.ids.set(this.group.base,id());
    }
    check(this.scope===ownerKey(owner),'tab_owner_changed');
  }
  changed(){this.group.preparation?.cancel();this.ref=id();this.popups.clear();}
  observe(page){
    this.ids.set(page,id());
    const changed=()=>{if(page===this.group.current)this.changed();};
    page.wc.on('did-start-navigation',(_event,details,_inPlace,main)=>{if(main||details?.isMainFrame)changed();});
    page.wc.on('did-navigate',changed);
    page.wc.on('did-navigate-in-page',(_event,details,main)=>{if(main||details?.isMainFrame)changed();});
    page.wc.on('render-process-gone',changed);
  }
  lookup(key){
    return [...this.group.pages.values()].find(p=>!p.wc.isDestroyed()&&this.ids.get(p)===key);
  }
  offer(page,url,postBody){
    const owner=this.owner();
    if(!owner||page!==this.group.current||postBody||!urlAllowed(url))return false;
    if(this.popups.size>=8)this.popups.delete(this.popups.keys().next().value);
    this.popups.set(id(),{url,expires:Date.now()+60000,owner:ownerKey(owner)});
    return true;
  }
  pending(key){
    const row=this.popups.get(key);
    if(row&&row.expires>Date.now()&&row.owner===ownerKey(this.owner()))return row;
    this.popups.delete(key);
    return null;
  }
  state(){
    const g=this.group;
    const tabs=g.status().map(({key,active,main,title,canBack,canForward,loading,zoom,muted,failure},index)=>{
      const page=g.pages.get(key);
      return {tab_id:this.ids.get(page),position:index+1,muted,active,primary:main,title:title.slice(0,300),origin:origin(page.wc.getURL()),
        can_back:canBack,can_forward:canForward,loading,zoom,failure};
    });
    return {page_ref:this.ref,tab_id:this.ids.get(g.current),tabs,untrusted_content:true,
      pending_popups:[...this.popups.keys()].filter(k=>this.pending(k)).map(k=>({popup_id:k,origin:origin(this.popups.get(k).url)}))};
  }
  async execute(cmd,args,verify){
    const g=this.group,page=g.current,wc=page.wc,operation=cmd.operation;
    verify();
    g.touch();
    let detail={};
    switch(operation){
      case 'tab.list':break;
      case 'tab.open':{
        const url=args.popup_id?this.pending(args.popup_id)?.url:args.url;
        if(args.popup_id)check(url,'popup_expired');
        g.opening=true;
        let added;
        try{
          const timeout=args.timeout_ms??30000,deadline=performance.now()+timeout;
          added=await prepareBlank(g,'task',timeout);
          verify();
          if(args.popup_id)check(this.pending(args.popup_id)?.url===url,'popup_expired');
          const left=Math.ceil(deadline-performance.now());
          check(left>0,'tab_prepare_timeout');
          g.attach(added);
          g.activate(added);
          if(url)await added.goto(url,{waitUntil:'domcontentloaded',timeout:left});
          check(g.current===added&&!added.wc.isDestroyed(),'page_changed');
        }catch(error){
          if(added&&!added.wc.isDestroyed()&&!g.pages.has(added.wc.id))await added.close();
          throw error;
        }finally{g.opening=false;}
        break;
      }
      case 'tab.select':g.activate(this.lookup(args.tab_id));break;
      case 'tab.move':
        check(moveTab(g,wc.id,args.position-1),'tab_position_invalid');
        break;
      case 'tab.mute':
        if(wc.isAudioMuted()!==args.muted)wc.setAudioMuted(args.muted);
        check(wc.isAudioMuted()===args.muted,'tab_audio_unconfirmed');
        break;
      case 'tab.close':
        detail=await eventResult(wc,{
          destroyed:()=>({closed:true}), 'will-prevent-unload':()=>({closed:false,reason:'before_unload'})
        },()=>{page.requestedClose=true;try{wc.close({waitForBeforeUnload:true});}catch(e){page.requestedClose=false;throw e;}});
        break;
      case 'page.history':detail=await moveHistory(wc,args.action);break;
      case 'page.find':detail=await findText(wc,args);break;
      case 'page.zoom':wc.setZoomFactor(args.percent/100);break;
      case 'page.scroll':detail=await evaluate(page,scroll,args);break;
      case 'page.wait_for':detail=await waitFor(page,args,verify);break;
      default:throw new SecurityError('unsupported_tab_operation');
    }
    verify(!changesPage.has(operation));
    if(!g.disposed)g.notify();
    return {...this.state(),...detail};
  }
}
module.exports={TaskPages,preflight,bind,commands,findText,stopSearch,moveTab};
