'use strict';
const childProcess=require('node:child_process');
const path=require('node:path');
const {setTimeout:delay}=require('node:timers/promises');
const {openRegistry}=require('./core/loader.cjs');
const desktopOptions=Object.freeze({onDemand:true,idleMs:120000});

function check(value,code){if(!value)throw Error(code);}
const safeCode=e=>/^[a-z0-9_]{1,80}$/.test(e?.message)?e.message:'reconcile_original_request';
// Retry only a synchronous "could not begin" signal from the local registry.
// Never put an awaited operation or a browser dispatch inside the catch.
async function writable(attempt){
  const end=performance.now()+10000;
  let wait=5;
  for(;;){
    try{return attempt();}
    catch(error){
      if(!error?.beforeWrite||error.message!=='registry_write_busy'||performance.now()>=end)throw error;
    }
    await delay(wait);
    wait=Math.min(100,wait*2);
  }
}
// Site credentials stay in the browser. Preflight uses only the same interpreter
// and the exact content-addressed files used by the topic adapter.
const {verifyBundle,files:sdkFiles}=require('./packs/topic-host.cjs');
const sdkRoot=path.join(__dirname,'sdk');
const delivery=require('./sdk-delivery.cjs');
const metricCode=require('./metric-code.cjs');
check(JSON.stringify(delivery.FILES)===JSON.stringify(sdkFiles),'sdk_files_changed');
function dependencies(steps){
  return [...new Set(steps.filter(s=>s.operation==='workflow.fill_topics').map(s=>s.args.sdk_sha256))];
}
function verifySdk(digest){
  try{
    if(require('node:fs').realpathSync(sdkRoot)!==sdkRoot)throw Error('sdk_link');
    return verifyBundle(sdkRoot,digest);
  }catch(e){
    if(['sdk_digest_required','sdk_index_changed','sdk_link','sdk_files_changed','sdk_changed'].includes(e.message))throw e;
    throw Error('sdk_unavailable');
  }
}
async function compileSdk(python,digest,dir=verifySdk(digest)){
  check(typeof python==='string'&&path.isAbsolute(python),'sdk_interpreter_unavailable');
  const source=[
    'import sys',
    'for name in sys.argv[1:]:',
    '    with open(name, "rb") as src:',
    '        compile(src.read(), name, "exec", dont_inherit=True)'
  ].join('\n');
  const env={};
  if(process.platform==='win32')env.SystemRoot=process.env.SystemRoot;
  await new Promise((resolve,reject)=>{
    childProcess.execFile(python,['-I','-S','-B','-c',source,...sdkFiles],
      {cwd:dir,windowsHide:true,env,timeout:12000,maxBuffer:65536},
      error=>error?reject(Error('sdk_compile_failed')):resolve());
  });
}
function launch(config){
  const entry=path.join(__dirname,'child.cjs'),loader=path.join(__dirname,'core','loader.cjs');
  const db=path.resolve(config.database),env={ELECTRON_RUN_AS_NODE:'1'};
  if(process.platform==='win32')env.SystemRoot=process.env.SystemRoot;
  return childProcess.fork(entry,[],{
    cwd:__dirname,windowsHide:true,env,stdio:['ignore','ignore','ignore','ipc'],
    execArgv:['--permission',...[entry,loader,path.resolve(config.trustFile),db,db+'-wal',db+'-shm',db+'-journal']
      .map(f=>'--allow-fs-read='+f),...[db,db+'-wal',db+'-shm',db+'-journal'].map(f=>'--allow-fs-write='+f)]
  });
}

function channel(config,target,envelope,retire){
  const child=launch(config);
  const jobs=new Map();
  const record={child,target,pid:child.pid,jobs,draining:false,exited:false};
  let resolveBoot,rejectBoot,resolveExit,stopTimer;
  record.ready=new Promise((ok,bad)=>{resolveBoot=ok;rejectBoot=bad;});
  record.exit=new Promise(ok=>{resolveExit=ok;});
  const bootTimer=setTimeout(()=>{rejectBoot(Error('worker_boot_timeout'));record.drain();},12000);
  function send(msg){
    if(!child.connected)return false;
    try{child.send(msg,e=>{if(e&&!record.exited)child.kill();});return true;}catch{return false;}
  }
  function stopIfIdle(){
    if(record.draining&&!jobs.size&&!record.exited&&!stopTimer){
      send({op:'stop'});
      stopTimer=setTimeout(()=>{if(!record.exited)child.kill();},4000);
    }
  }
  record.drain=()=>{record.draining=true;stopIfIdle();return record.exit;};
  function failed(){
    if(record.exited)return;
    clearTimeout(bootTimer);
    clearTimeout(stopTimer);
    record.exited=true;
    rejectBoot(Error('worker_did_not_start'));
    for(const job of jobs.values()){
      clearTimeout(job.timeout);
      job.reject(Error('reconcile_original_request'));
    }
    jobs.clear();
    retire(record);
    resolveExit();
  }
  child.once('exit',failed);
  child.on('error',()=>{if(!child.pid)failed();else if(!record.exited)child.kill();});
  let seq=0;
  record.run=(request,dispatch,control)=>new Promise((resolve,reject)=>{
    check(!record.draining&&!record.exited,'worker_unavailable');
    const run=++seq;
    const timeout=setTimeout(()=>{
      if(!jobs.delete(run))return;
      reject(Error('reconcile_original_request'));
      record.drain();
    },request.name==='topic-fill'?600000:150000);
    jobs.set(run,{resolve,reject,dispatch,control,timeout,replies:new Map()});
    if(!send({op:'run',run,input:request})){
      clearTimeout(timeout);jobs.delete(run);
      reject(Error('reconcile_original_request'));record.drain();
    }
  });
  child.on('message',async m=>{
    if(m.op==='ready'){
      clearTimeout(bootTimer);
      if(m.pid!==child.pid||m.name!==target.name||m.version!==target.version||m.generation!==target.generation){
        rejectBoot(Error('worker_version_changed'));record.drain();
      }else resolveBoot(record);
      return;
    }
    const job=jobs.get(m.run);
    if(!job){
      if(!m.run&&m.op==='error')rejectBoot(Error(m.error));
      return;
    }
    if(m.op==='dispatch'){
      const {step}=m;
      try{
        // Never pass an account credential, page body, or original reply to the child.
        const work=writable(()=>{
          check(jobs.get(m.run)===job&&!record.exited,'reconcile_original_request');
          job.control.validate(step);
        }).then(()=>{
          check(jobs.get(m.run)===job&&!record.exited,'reconcile_original_request');
          return job.dispatch(step);
        }).then(async reply=>{
          // The external action may have completed even when the local receipt
          // cannot be stored. Never surface that as a clean failure to execute.
          try{await writable(()=>job.control.settle(step,reply));}
          catch{throw Error('reconcile_original_request');}
          return reply;
        });
        job.control.track(work);
        const reply=await work;
        job.replies.set(step.requestId,reply);
        send({op:'receipt',call:m.call,run:m.run,reply:{status:reply.status,request_id:reply.request_id}});
      }catch(e){send({op:'receipt',call:m.call,run:m.run,error:safeCode(e)});}
      return;
    }
    clearTimeout(job.timeout);
    jobs.delete(m.run);
    if(m.op==='result'){
      try{
        for(const step of m.result.steps){
          if(!step.reused){
            check(job.replies.has(step.requestId),'missing_original_reply');
            step.reply=job.replies.get(step.requestId);
          }
        }
        job.resolve(m.result);
      }catch(e){job.reject(e);}
    }else job.reject(Error(m.error||'worker_bad_reply'));
    stopIfIdle();
  });
  if(!send({op:'start',name:target.name,config,envelope}))rejectBoot(Error('worker_unavailable'));
  return record;
}

async function openHotRegistry(options){
  const {database,trustFile,trustSha256}=options;
  const config={database,trustFile,trustSha256};
  const registry=await writable(()=>openRegistry({...config,interactive:true}));
  const live=new Map(),all=new Set(),inFlight=new Set(),starting=new Map();
  const changes=new Set(),failures=new Map(),standby=new Map();
  let closed=false;
  // Registry, authorization and receipts remain in the main process. An
  // idle executor can be discarded only after the last pinned run ends.
  function arm(worker){
    if(!worker||!options.idleMs||closed||worker.draining||worker.exited||worker.leases||
        live.get(worker.target.name)!==worker)return;
    clearTimeout(worker.idle);
    worker.idle=setTimeout(()=>{
      const {name,version,generation}=worker.target;
      if(closed||worker.draining||live.get(name)!==worker||changes.has(name)||worker.leases||worker.jobs.size)return;
      live.delete(name);
      standby.set(name,{name,version,generation});
      worker.drain();
    },options.idleMs);
    worker.idle.unref();
  }
  // One immediate, demand-driven restart after a crash. A generation that
  // repeatedly exits gets progressively more time before the next attempt.
  // There is no retry timer or automatic replay of the failed request.
  function lost({name,generation,version},reason){
    if(closed)return;
    standby.delete(name);
    const now=performance.now(),prev=failures.get(name);
    const count=prev?.generation===generation&&now-prev.at<60000?prev.count+1:1;
    const pause=count===1?0:Math.min(30000,1000*2**Math.min(count-2,5));
    failures.set(name,{name,generation,version,reason,count,at:now,until:now+pause});
  }
  function retire(worker){
    clearTimeout(worker.idle);
    all.delete(worker);
    if(live.get(worker.target.name)===worker){
      live.delete(worker.target.name);
      if(!worker.draining)lost(worker.target,'worker_exited');
    }
  }
  async function boot(target,envelope){
    const worker=channel(config,target,envelope,retire);
    all.add(worker);
    try{return await worker.ready;}
    catch(e){await worker.drain();throw e;}
  }
  function select(worker){
    check(!closed&&!worker.exited&&worker.child.connected,'worker_unavailable');
    const prev=live.get(worker.target.name);
    live.set(worker.target.name,worker);
    standby.delete(worker.target.name);
    if(failures.get(worker.target.name)?.generation!==worker.target.generation)failures.delete(worker.target.name);
    if(prev&&prev!==worker)prev.drain();
    arm(worker);
  }
  async function ensure(name){
    check(!closed,'worker_closed');
    const active=live.get(name);
    const head=registry.head(name);
    check(head,'no_active_package');
    if(active&&active.child.connected&&!active.draining&&active.target.generation===head.generation)return active;
    const previous=failures.get(name);
    if(previous?.generation===head.generation)check(performance.now()>=previous.until,'worker_restart_backoff');
    if(starting.get(name)?.generation!==head.generation){
      const launch={generation:head.generation};
      launch.ready=boot(head).then(worker=>{
        try{
          check(!closed&&registry.head(name)?.generation===head.generation,'generation_conflict');
          select(worker);
          return worker;
        }catch(error){worker.drain();throw error;}
      }).catch(error=>{
        if(!closed&&!live.has(name)&&registry.head(name)?.generation===head.generation)
          lost(head,'worker_did_not_start');
        throw error;
      }).finally(()=>{if(starting.get(name)===launch)starting.delete(name);});
      starting.set(name,launch);
    }
    return starting.get(name).ready;
  }
  async function change(envelope){
    check(!closed,'worker_closed');
    let worker,staged,changing;
    try{
      // The caller can retain its object while the worker is starting.
      // Both validations, the worker and COMMIT must see the same signed bytes.
      envelope=structuredClone(envelope);
      const attachment=envelope&&Object.hasOwn(envelope,'format')?envelope:null;
      if(attachment)envelope=attachment.change;
      let digests,document;
      const target=registry.preview(envelope,(pack,signed)=>{
        digests=dependencies(pack.steps);
        document=signed;
      });
      check(!changes.has(target.name),'worker_change_busy');
      changing=target.name;
      changes.add(changing);
      if(attachment){
        check(target.action==='activate'&&target.name==='topic-fill'&&digests.length===1,'sdk_patch_target');
        staged=delivery.stage(attachment,options.sdkTrust,sdkRoot,digests[0]);
      }
      const projection=metricCode.verify(document,options.sdkTrust,config.trustSha256);
      if(projection)await metricCode.preflight(projection);
      for(const digest of digests)await compileSdk(options.python,digest,staged?.dir);
      check(!closed,'worker_closed');
      worker=await boot(target,envelope);
      // Files can change during compilation or child startup. Keep the active
      // generation and its PID until a final synchronous check has succeeded.
      return await writable(()=>{
        check(!worker.exited&&worker.child.connected&&!closed,'worker_unavailable');
        if(projection)metricCode.verify(document,options.sdkTrust,config.trustSha256);
        staged?.publish();
        for(const digest of digests)verifySdk(digest);
        // No await between the durable COMMIT, the new route and old-worker drain.
        const result=registry[target.action](envelope);
        select(worker);
        return {...result,pid:worker.pid,hostPid:process.pid,
          ...(projection?{metricParserSha256:projection.parser.sha256}:{}),
          ...(staged?{component:{sha256:digests[0],reused:staged.existing}}:{})};
      });
    }catch(e){
      if(worker)await worker.drain();
      throw e;
    }finally{
      if(changing){changes.delete(changing);arm(live.get(changing));}
      staged?.discard();
    }
  }
  async function run({...request}){
    check(typeof request.dispatch==='function','dispatch_missing');
    const worker=await ensure(request.name);
    clearTimeout(worker.idle);
    worker.leases=(worker.leases||0)+1;
    try{return await execute(worker,request);}
    finally{worker.leases--;arm(worker);}
  }
  async function execute(worker,{name,taskId,context,input={},requestIds={},dispatch,expectedVersion=null,registeredOperations}){
    const pin=await writable(()=>{
      check(!closed&&live.get(name)===worker&&!worker.draining,'worker_changed');
      return registry.pin(name,taskId,expectedVersion,name==='topic-fill'?steps=>{
        for(const digest of dependencies(steps))verifySdk(digest);
      }:name==='work-collection'?(steps,document)=>{
        if(steps.some(s=>s.projection?.schema===2))
          metricCode.verify(document,options.sdkTrust,config.trustSha256);
      }:undefined);
    });
    check(!closed&&live.get(name)===worker&&!worker.draining,'worker_changed');
    const registered=registry.plan(name,pin.version,input);
    if(registeredOperations){
      check(registered.length===Object.keys(registeredOperations).length&&registered.length===Object.keys(requestIds).length&&
        registered.every(s=>Object.hasOwn(registeredOperations,s.id)&&registeredOperations[s.id]===s.operation&&
          Object.hasOwn(requestIds,s.id)&&/^[a-f0-9]{32}$/.test(requestIds[s.id])),'registered_plan_changed');
    }
    let previous=-1;
    const binding=Object.fromEntries(['account','principal','task','epoch','revision','publication'].map(k=>[k,context?.[k]??null]));
    return worker.run({name,taskId,context:binding,input,requestIds,expectedVersion:pin.version},step=>dispatch(step,context),{
      validate(step){
        const index=registered.findIndex(p=>p.id===step.stepId);
        const expected=registered[index];
        check(index>previous&&expected&&expected.operation===step.operation&&
          JSON.stringify(expected.args)===JSON.stringify(step.args)&&
          JSON.stringify(expected.projection)===JSON.stringify(step.projection)&&
          (!Object.hasOwn(requestIds,step.stepId)||requestIds[step.stepId]===step.requestId),'unexpected_worker_step');
        // Once intent exists the pending list may be empty. Recheck the full
        // signed document at dispatch, even when an update raced the pin.
        registry.pin(name,taskId,pin.version,step.projection?.schema===2?(_,document)=>{
          const projection=metricCode.verify(document,options.sdkTrust,config.trustSha256);
          check(projection&&JSON.stringify(projection)===JSON.stringify(step.projection),'unexpected_worker_step');
        }:undefined);
        previous=index;
      },
      settle(step,reply){
        registry.settle(name,taskId,pin.version,binding,step,reply);
      },
      track(work){
        inFlight.add(work);
        work.then(()=>inFlight.delete(work),()=>inFlight.delete(work));
      }
    });
  }
  function status(){
    const unavailable=[...failures.values()].filter(f=>!live.has(f.name)).map(({at,until,...f})=>({
      ...f,retryAfterMs:Math.max(0,Math.ceil(until-performance.now()))
    }));
    return {hostPid:process.pid,updating:changes.size>0,changing:[...changes],unavailable,
      standby:[...standby.values()].filter(h=>!starting.has(h.name)).map(h=>({...h})),
      inFlight:inFlight.size,workers:[...all].map(w=>({
      name:w.target.name,version:w.target.version,pid:w.pid,generation:w.target.generation,jobs:w.jobs.size,
      phase:w.draining?'draining':live.get(w.target.name)===w?'active':'starting'
    }))};
  }
  async function close(){
    if(closed)return;
    closed=true;
    await Promise.all([...all].map(w=>w.drain()));
    await Promise.allSettled([...inFlight]);
    registry.close();
  }
  try{
    const names=registry.names();
    // Validate durable package records first. Failure to start one validated
    // executor must not remove the signed repair path or healthy siblings.
    for(const name of names){
      const head=registry.head(name);
      if(options.onDemand)standby.set(name,head);
    }
    if(!options.onDemand){
      const warm=Promise.allSettled(names.map(name=>ensure(name)));
      if(!options.backgroundStart)await warm;
    }
  }
  catch(e){await close();throw e;}
  return {change,run,status,close};
}
module.exports={openHotRegistry,desktopOptions};
