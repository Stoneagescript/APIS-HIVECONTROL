'use strict';
// One long-running executor for a single workpack. Only the main process owns accounts,
// page handles, transport routes, protected credentials, or the APIS request ledger.
const {openRegistry}=require('./core/loader.cjs');
let registry,name,ordinal=0,ready=false;
const pending=new Map();
const send=(obj)=>{if(process.connected)process.send(obj);};
function safeCode(err){
  return /^[a-z0-9_]{1,80}$/.test(err?.message)?err.message:'pack_execution_failed';
}
process.on('message',async m=>{
  try{
    if(m.op==='start'){
      if(registry)throw Error('already_started');
      registry=openRegistry(m.config);
      name=m.name;
      const candidate=m.envelope?registry.preview(m.envelope):registry.head(name);
      if(!candidate||candidate.name!==name)throw Error('name_mismatch');
      ready=true;
      return send({op:'ready',pid:process.pid,...candidate});
    }
    if(!ready)throw Error('worker_not_ready');
    if(m.op==='stop'){
      registry.close();registry=null;
      process.disconnect();return;
    }
    if(m.op==='receipt'){
      const entry=pending.get(m.call);
      if(!entry||entry.run!==m.run)throw Error('unknown_step');
      pending.delete(m.call);
      if(m.error)entry.reject(Error(m.error));else entry.resolve(m.reply);
      return;
    }
    if(m.op!=='run'||m.input.name!==name)throw Error('invalid_request');
    const result=await registry.run({...m.input,dispatch:step=>new Promise((resolve,reject)=>{
      const call=++ordinal;
      pending.set(call,{resolve,reject,run:m.run});
      send({op:'dispatch',run:m.run,call,step});
    })});
    send({op:'result',run:m.run,result});
  }catch(e){send({op:'error',run:m.run,error:safeCode(e)});}
});
process.on('disconnect',()=>{registry?.close();process.exit(0);});
