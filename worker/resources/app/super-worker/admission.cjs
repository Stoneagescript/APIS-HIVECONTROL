const {reject,SecurityError}=require('./security-store.cjs');
class Admission{
 constructor({maxActive=3,maxQueue=8,maxPerCaller=2,maxExpensive=2,queueMs=20000,rate=60,operationRate=30,windowMs=60000}={}){Object.assign(this,{maxActive,maxQueue,maxPerCaller,maxExpensive,queueMs,rate,operationRate,windowMs});this.active=new Map();this.queue=[];this.rates=new Map();}
 throttle(principal,operation){const now=Date.now();for(const [key,r] of this.rates)if(r.until<=now)this.rates.delete(key);for(const [key,limit] of [[principal,this.rate],[principal+'|'+operation,this.operationRate]]){const r=this.rates.get(key)||{count:0,until:now+this.windowMs};if(++r.count>limit)reject('rate_limited',{retry_after:Math.max(1,Math.ceil((r.until-now)/1000))});this.rates.set(key,r);}}
 available(job){return this.active.size<this.maxActive&&[...this.active.values()].filter(j=>j.principal===job.principal).length<this.maxPerCaller&&(!job.expensive||[...this.active.values()].filter(j=>j.expensive).length<this.maxExpensive);}
 run(key,principal,operation,fn){const job={key,principal,operation,expensive:['cookies.import','cookies.export','account.create','account.update','account.open','node.check','publish.upload'].includes(operation),fn};if(operation==='account.open'&&!this.available(job))reject('capacity_exceeded',{reason:'operation_limit',active:this.active.size,max:this.maxActive});if(!this.available(job)&&this.queue.length>=this.maxQueue)reject('queue_full',{retry_after:2});return new Promise((resolve,rejectPromise)=>{Object.assign(job,{resolve,reject:rejectPromise});if(this.available(job))this.start(job);else{job.timer=setTimeout(()=>{this.queue=this.queue.filter(j=>j!==job);job.reject(new SecurityError('queue_timeout',{retry_after:2}));},this.queueMs);this.queue.push(job);}});}
 start(job){clearTimeout(job.timer);this.active.set(job.key,job);Promise.resolve().then(job.fn).then(job.resolve,job.reject).finally(()=>{this.active.delete(job.key);this.drain();});}
 drain(){for(const job of [...this.queue])if(this.available(job)){this.queue=this.queue.filter(j=>j!==job);this.start(job);}}
 cancel(key){const job=this.queue.find(j=>j.key===key);if(job){this.queue=this.queue.filter(j=>j!==job);clearTimeout(job.timer);job.reject(new SecurityError('request_cancelled'));return {cancelled:true,state:'cancelled_before_execution'};}return this.active.has(key)?{cancelled:false,state:'active_cannot_safely_cancel',submission_state:'unknown'}:{cancelled:false,state:'not_queued'};}
 status(){return {active:this.active.size,queued:this.queue.length,limits:{active:this.maxActive,queue:this.maxQueue,perCaller:this.maxPerCaller,expensive:this.maxExpensive,queueMs:this.queueMs}};}
}
function boundedLog(file,value,maxBytes=1024*1024){const fs=require('node:fs');try{if(fs.existsSync(file)&&fs.statSync(file).size>=maxBytes)fs.renameSync(file,file+'.previous');fs.appendFileSync(file,JSON.stringify(value)+'\n');return true;}catch{return false;}}
const path=require('node:path');
function options(input={}){
 const cfg={maxActive:null,reserveGiB:400/1024,admissionMaxActive:3,idleMinutes:15,...input};
 for(const key of ['maxActive','admissionMaxActive'])if(!(key==='maxActive'&&cfg[key]===null))if(!Number.isInteger(cfg[key])||cfg[key]<1||cfg[key]>100)throw Error('invalid resource limit '+key);
 if(!Number.isFinite(cfg.reserveGiB)||cfg.reserveGiB<0||!Number.isFinite(cfg.idleMinutes)||cfg.idleMinutes<1)throw Error('invalid resource reserve/idle limit');
 return cfg;
}
function capacity(pool,reason,active=pool.active.size,sample=pool.sample()){return new SecurityError('capacity_exceeded',{reason,free_gib:sample.freeGiB,active,max:pool.cfg.maxActive,reserve_gib:pool.cfg.reserveGiB});}
const OBSERVE=new Set(['resources.status','network.status','recording.status','login.status','publish.status']);
class ResourcePolicy{
 constructor(service,config,{now=Date.now,log=boundedLog}={}){this.s=service;this.config=options(config);this.now=now;this.log=log;this.used=new Map();this.inflight=new Map();this.closing=new Set();this.reaped=0;this.stopped=false;this.scan=null;}
 touch(id){if(id)this.used.set(id,this.now());}
 begin(id,operation){if(!id)return ()=>{};if(this.closing.has(id))throw new SecurityError('account_busy');this.inflight.set(id,(this.inflight.get(id)||0)+1);if(!OBSERVE.has(operation))this.touch(id);let done=false;return ()=>{if(done)return;done=true;const n=this.inflight.get(id)-1;if(n)this.inflight.set(id,n);else this.inflight.delete(id);if(!OBSERVE.has(operation))this.touch(id);};}
 status(){const s=this.s,p=s.pool,sample=p.sample();return {capacity:{active:p.active.size+(s.leanPool?.active.size||0),opening:s.opening.size,max:this.config.maxActive,free_gib:sample.freeGiB,reserve_gib:this.config.reserveGiB,admission_max:this.config.admissionMaxActive},reaper:{idle_minutes:this.config.idleMinutes,reaped_total:this.reaped,protected_foreground:true},idle_minutes:this.config.idleMinutes,reaped_total:this.reaped};}
 eligible(id,closingCheck=false){
  const s=this.s,r=s.records.find(r=>r.id===id),session=s.pool.active.get(id)||s.leanPool?.active.get(id);
  if(this.stopped||!r||!session||r.hive_owner||r.loginPending||r.automationPaused||r.keepOpen||s.pluginBusy?.()||s.busy.has(id)||s.opening.has(id)||s.openTasks.has(id)||this.inflight.has(id)||(!closingCheck&&this.closing.has(id)))return false;
  // Unknown execution/publication state never implies idle. Keep inspection evidence intact.
  if(Object.values(s.agent?.journal||{}).some(e=>e.account_id===id&&['running','unknown'].includes(e.state)))return false;
  if(session.contextClosed||session.quarantined||session.page?.pendingNavigation)return false;
  // Only native tabs with a host-provided foreground guard are automatically reclaimed.
  if(!s.canReapSession||!s.canReapSession(id,session))return false;
  return this.used.has(id)&&this.now()-this.used.get(id)>this.config.idleMinutes*60000;
 }
 async sweep(){if(this.scan)return this.scan;if(this.stopped)return;
  this.scan=(async()=>{for(const id of new Set([...this.s.pool.active.keys(),...(this.s.leanPool?.active.keys()||[])])){
   if(!this.used.has(id)){this.touch(id);continue;}if(!this.eligible(id))continue;
   const idleSeconds=Math.floor((this.now()-this.used.get(id))/1000);this.closing.add(id);
   try{await this.s.action(id,'close',false,true);this.reaped++;this.used.delete(id);this.log(path.join(this.s.root,'events.jsonl'),{event:'environment_reaped',accountId:id,idleSeconds,reason:'unowned_background_idle',at:new Date(this.now()).toISOString()});}
   catch{this.touch(id);this.log(path.join(this.s.root,'events.jsonl'),{event:'environment_reap_failed',accountId:id,reason:'normal_close_failed',at:new Date(this.now()).toISOString()});}
   finally{this.closing.delete(id);}
  }})().finally(()=>{this.scan=null;});return this.scan;
 }
 start(){if(!this.timer&&!this.stopped){this.timer=setInterval(()=>this.sweep().catch(()=>{}),60000);this.timer.unref?.();}}
 async stop(){this.stopped=true;clearInterval(this.timer);this.timer=null;await this.scan;}
}
function admitWindow(pool,active=pool.active.size,cfg=pool.cfg){
 const limit=cfg.maxActive;
 if(limit!=null&&active>=limit)throw capacity(pool,'environment_limit',active);
 const sample=pool.sample();
 if(!Number.isFinite(sample.freeGiB)||sample.freeGiB<cfg.reserveGiB)throw capacity(pool,'memory_reserve',active,sample);
}
module.exports={admitWindow,Admission,boundedLog,ResourcePolicy,options,capacity};
