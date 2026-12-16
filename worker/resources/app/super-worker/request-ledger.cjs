'use strict';
// Mutate the visible snapshot only after its replacement is durable. Preparing
// a high-watermark eviction must not delete receipts from the live object.
const {atomic}=require('./standard-policy.cjs');
const pending=new WeakMap();
function save(agent,key,entry){
  const next=Object.assign(Object.create(null),agent.journal);
  if(key!==undefined)next[key]=entry;
  const limits=agent.ledgerLimits;
  let size=Buffer.byteLength(JSON.stringify(next));
  if(size>limits.receipt_high_watermark_bytes){
    for(const id of Object.keys(next)){
      const row=next[id];
      if(!row.receipt)continue;
      size-=Buffer.byteLength(row.receipt);
      const archived={...row,archived:true};
      delete archived.receipt;
      next[id]=archived;
      if(size<limits.receipt_low_watermark_bytes)break;
    }
  }
  atomic(agent.file,next,limits.journal_snapshot_bytes);
  agent.journal=next;
}
function publication(agent,key,row){
  const next={...agent.publications,[key]:row};
  atomic(agent.publishFile,next,agent.ledgerLimits.publication_snapshot_bytes);
  agent.publications=next;
}
function uncertain(request_id,operation,error){
  const codes=['storage_full','storage_capacity','storage_write_failed'];
  const code=codes.includes(error?.code)?error.code:'receipt_not_persisted';
  return {api_version:1,request_id,status:'unknown',code,error_code:code,stage:'storage',retryable:false,
    reconcile_original_request:true,evidence:'request:'+request_id,
    ...(operation==='publish.submit_once'?{submission_state:'unknown'}:{})};
}
function settle(agent,key,reply){
  const running=agent.journal[key];
  let sealed;
  try{
    sealed=agent.seal(JSON.stringify(reply));
    if(typeof sealed!=='string'||!sealed)throw Error('empty_receipt');
    save(agent,key,{...running,state:reply.status,receipt:sealed});
    return reply;
  }catch(error){
    // On disk the original running intent remains the replay barrier. On a
    // fresh process the loader interprets it as unknown. Mirror that here.
    const marker={...running,state:'unknown'};
    agent.journal[key]=marker;
    const response=uncertain(reply.request_id,running.operation,error);
    if(typeof sealed==='string'&&sealed){
      // Only ciphertext is retained. Capacity exhaustion must not allow
      // another dispatch, even when the reply cannot be kept for recovery.
      const size=Buffer.byteLength(sealed);
      const queue=pending.get(agent)||{size:0,items:new Map()};
      if(size<=agent.ledgerLimits.receipt_high_watermark_bytes-queue.size){
        queue.items.set(key,{marker,sealed,size,state:reply.status});
        queue.size+=size;
        pending.set(agent,queue);
      }
    }
    return response;
  }
}
// Called only after the original principal, operation, account and output
// permissions have been checked. No page, worker or business handler is called.
function reconcile(agent,key,entry,id){
  const queue=pending.get(agent);
  const item=queue?.items.get(key);
  if(!item)return null;
  if(item.marker!==entry||entry.state!=='unknown'||entry.receipt){
    return uncertain(id,entry.operation);
  }
  try{
    const original=JSON.parse(agent.unseal(item.sealed));
    if(original.request_id!==id||original.status!==item.state)throw Error('changed_receipt');
    save(agent,key,{...entry,state:item.state,receipt:item.sealed});
    queue.items.delete(key);
    queue.size-=item.size;
    if(!queue.items.size)pending.delete(agent);
    return original;
  }catch(error){
    return uncertain(id,entry.operation,error);
  }
}
module.exports={save,publication,settle,reconcile};
