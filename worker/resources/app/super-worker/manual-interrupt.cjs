'use strict';
// The only initiator is the trusted desktop shell, after a native confirmation.
// Ownership, the caller's grants and all previous publication keys survive.
const {SecurityError}=require('./security-store.cjs');
const sessions=new WeakMap();
const readable=new Set(['status','publish.status','request.get','login.status','resources.status']);
const cancellable=new Set(['page.read','page.screenshot','page.navigate','page.wait_for','tab.list']);
function slot(record){
  let value=sessions.get(record);
  if(!value){value={prompt:false,closing:false,version:0,writes:new Set()};sessions.set(record,value);}
  return value;
}
function ticket(record){return record?slot(record).version:0;}
function permitted(record,op,version){
  if(!record||readable.has(op))return;
  const signal=slot(record);
  if(signal.closing||signal.version!==version)throw new SecurityError('manual_interruption');
}
// Track actual work, not old on-disk intents. A read stalled by the proxy can
// be interrupted. A dispatched write must settle before its window disappears.
function begin(record,operation){
  if(!record||readable.has(operation)||cancellable.has(operation))return;
  const {writes}=slot(record);
  const {promise,resolve}=Promise.withResolvers();
  writes.add(promise);
  return ()=>{writes.delete(promise);resolve();};
}
function match(record,owner){
  const current=record?.hive_owner;
  return !!current&&!!owner&&typeof current.principal_id==='string'&&!!current.principal_id&&
    typeof current.task_id==='string'&&!!current.task_id&&Number.isInteger(current.epoch)&&
    current.principal_id===owner.principal_id&&current.task_id===owner.task_id&&current.epoch===owner.epoch;
}
function pending(s,r){
  const owner=r.hive_owner;
  return Object.values(s.agent.publications).some(row=>row.account_id===r.id&&row.task_id===owner.task_id&&
    row.epoch===owner.epoch&&row.side_effect_state!=='not_started')||
    Object.values(s.agent.journal).some(row=>row.account_id===r.id&&row.operation==='publish.submit_once'&&
      ['running','unknown'].includes(row.state));
}
function restartable(s,r,c,principal){
  const m=r.manualInterruption;
  return !!m&&c.operation==='account.open'&&m.mode==='restart'&&m.revision===(r.revision||1)&&
    !r.automationPaused&&!r.loginPending&&!s.pool.active.has(r.id)&&!s.leanPool?.active.has(r.id)&&
    !s.resources?.inflight?.has(r.id)&&!s.opening.has(r.id)&&match(r,m)&&
    match(r,{principal_id:principal.id,task_id:c.task_id,epoch:c.epoch})&&!pending(s,r);
}
function canClose(r,session,request){
  return !!session&&request===session&&sessions.get(r)?.closing===session;
}
async function interrupt({service:s,window,dialog,notify,send},data){
  const id=data.id,r=s.records.find(row=>row.id===id);
  const session=s.pool.active.get(id);
  const stale=()=>Error('账号窗口或任务归属已改变，请重新确认。');
  if(!session||data.windowKey!==session.page.wc.id||!match(r,data.owner)||data.revision!==(r.revision||1))throw stale();
  const signal=slot(r),owner=r.hive_owner,old={principal_id:owner.principal_id,task_id:owner.task_id,epoch:owner.epoch},revision=r.revision||1;
  const pages=()=>[...(session.taskPages?.group.pages.keys()||[session.page.wc.id])].join(',');
  const frozen=pages();
  const check=()=>{
    if(!s.records.includes(r)||r.hive_owner!==owner||!match(r,old)||s.pool.active.get(id)!==session||
      (r.revision||1)!==revision||session.contextClosed||session.context.closing||s.updateGate||
      s.resources?.closing.has(id)||pages()!==frozen||session.page.wc.isDestroyed())throw stale();
    if(r.loginPending||r.automationPaused)throw Error('正在登录或等待人工验证，请先处理原窗口。');
    if(session.taskPages?.group.opening||require('./native-export.cjs').busy(session.context)||
      require('./download-list.cjs').busy(session.context))throw Error('正在打开附加页或下载文件，请稍后再关闭。');
  };
  if(signal.prompt||signal.closing)throw Error('窗口正在处理中。');
  check();
  signal.prompt=true;
  try{
    const count=frozen.split(',').length;
    const answer=await dialog.showMessageBox(window,{
      type:'warning',title:'中断 HIVE 任务',buttons:['继续任务','中断并关闭'],defaultId:0,cancelId:0,
      message:'关闭「'+r.name+'」的 '+count+' 个网页并中断当前任务？',
      detail:'未保存的网页编辑会丢失。保留登录状态和原任务归属。原任务可重新开窗从头执行，已经提交或结果不明的操作须先核对。'
    });
    if(answer.response!==1)return {interrupted:false};
    check();
    signal.closing=session;
    signal.version++;
    // Stop further admissions before draining calls. Never replay a write.
    if(s.openTasks?.has(id))await s.cancelOpening(id);
    check();
    if(s.busy.has(id))throw Error('账号正在保存或执行其他操作，请稍后再关闭。');
    if(signal.writes.size){
      send('apis-message','已暂停后续步骤，等待当前操作结束再关窗。');
      await Promise.all(signal.writes);
      check();
    }
    await s.agentHooks?.stopRecording?.(id);
    check();
    const mode=pending(s,r)?'reconcile':'restart';
    await s.action(id,'close',true,false,{manualSession:session});
    if(s.pool.active.has(id)||!s.records.includes(r)||owner!==r.hive_owner||!match(r,old)||
      (r.revision||1)!==revision)throw stale();
    r.manualInterruption={...old,revision,mode,at:new Date().toISOString()};
    try{s.save();}catch{delete r.manualInterruption;throw Error('窗口已关闭，未能记录中断状态，请先核对原任务。');}
    send('apis-message',mode==='restart'?'已中断并关闭，原任务可从头重开。':'已关闭，发布结果需要按原请求核对。');
    return {interrupted:true,mode};
  }finally{
    signal.closing=false;
    signal.prompt=false;
    notify();
  }
}
async function openOwned(s,r,claim,policy,options){
  const policies=s.agentNetworkPolicies,id=r.id;
  const owner=r.hive_owner,marker=r.manualInterruption,previous=policies.get(id),revision=r.revision;
  const undo=()=>{
    if(owner===undefined)delete r.hive_owner;else r.hive_owner=owner;
    if(marker!==undefined)r.manualInterruption=marker;
    if(previous===undefined)policies.delete(id);else policies.set(id,previous);
  };
  policies.set(id,policy);
  delete r.manualInterruption;
  r.hive_owner=claim;
  try{s.save();}catch(e){undo();throw e;}
  try{return await s.action(id,'open',true,false,options);}
  catch(e){
    // A later memory sample may refuse an open after the claim was saved.
    // Only reverse our own unconsumed claim, never a replacement or a live session.
    if(e.code==='capacity_exceeded'&&e.reason==='memory_reserve'&&
       s.records.includes(r)&&r.revision===revision&&r.hive_owner===claim&&!r.manualInterruption&&
       policies.get(id)===policy&&!s.opening.has(id)&&!s.pool.active.has(id)&&!s.leanPool?.active.has(id)){
      undo();
      s.save();
    }
    throw e;
  }
}
module.exports={ticket,permitted,begin,restartable,canClose,interrupt,openOwned};
