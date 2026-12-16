'use strict';
const http=require('node:http'), crypto=require('node:crypto');
const hash=value=>crypto.createHash('sha256').update(value).digest();
function makeHost({registry,authorizeRun,server,store,fillTopics,collectReceipt}) {
  if(typeof authorizeRun!=='function')throw Error('registration_required');
  return http.createServer(async(req,res)=>{
    const finish=(status,body)=>{res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(JSON.stringify(body));};
    try{
      if(req.method!=='POST'||req.url!=='/v1/workpack/run'||req.headers.origin||req.headers['content-type']?.split(';')[0]!=='application/json')return finish(403,{ok:false,error:'endpoint_denied'});
      const bearer=req.headers.authorization?.match(/^Bearer ([A-Za-z0-9_-]{32,128})$/)?.[1];
      if(!bearer)return finish(403,{ok:false,error:'connection_denied'});
      let raw='';for await(const chunk of req){raw+=chunk;if(Buffer.byteLength(raw)>12000)return finish(413,{ok:false,error:'size'});}
      const q=JSON.parse(raw);
      if(Object.keys(q).sort().join()!=='input,name,requestIds,runId,taskId')throw Error('bad_fields');
      // Trusted registration fixes both the IPC recipient and every operation RID.
      const s=structuredClone(await authorizeRun(q.taskId,q.runId));
      const revalidate=async()=>{
        const fresh=await authorizeRun(q.taskId,q.runId);
        if(!fresh||!require('node:util').isDeepStrictEqual(s,fresh))throw Error('registration_denied');
      };
      if(!s||!crypto.timingSafeEqual(hash(bearer),hash(s.ipcToken))||q.name!==s.name||
         q.taskId!==s.task||!q.input||typeof q.input!=='object'||Array.isArray(q.input)||Object.keys(q.input).length||
         !q.requestIds||Object.keys(q.requestIds).length!==Object.keys(s.requestIds).length||
         Object.entries(s.requestIds).some(([k,v])=>q.requestIds[k]!==v))throw Error('registration_denied');
      function gate(operation){
        const principal=store.authenticate(s.token);
        const record=server.service.records.find(a=>a.id===s.account);
        if(principal.id!==s.principal||record?.revision!==s.revision||record.hive_owner?.principal_id!==principal.id||
           record.hive_owner?.task_id!==s.task||record.hive_owner?.epoch!==s.epoch)throw Error('owner_conflict');
        const scope={api_version:1,task_id:s.task,epoch:s.epoch,account_id:s.account,binding_revision:s.revision,operation,args:{authorization_ref:s.grant,publication_id:s.publication}};
        store.authorize(principal,scope);
        store.requireGrant(principal,scope);
        return principal;
      }
      function checkStep(id){
        const operation=s.operations?.[id] || (q.name==='page-diagnose'&&id==='read'?'page.read':undefined);
        if(operation==='workflow.fill_topics'&&q.name==='topic-fill'&&fillTopics){
          for(const op of ['page.read','page.fill','page.press','page.click'])gate(op);
        }else if(['page.read','network.status'].includes(operation))gate(operation);
        else throw Error('operation_denied');
        return operation;
      }
      for(const id of Object.keys(s.requestIds))checkStep(id);
      const dispatch=async(step)=>{
        await revalidate();
        if(!Object.hasOwn(s.requestIds,step.stepId)||step.requestId!==s.requestIds[step.stepId]||checkStep(step.stepId)!==step.operation)throw Error('unknown_step');
        if(step.operation==='workflow.fill_topics'&&q.name==='topic-fill'&&fillTopics){
          for(const op of ['page.read','page.fill','page.press','page.click'])gate(op);
          const business=gate('page.read').profile==='publication-business-v1';
          return fillTopics(step,{...s,runId:q.runId,business});
        }
        if(!['page.read','network.status'].includes(step.operation))throw Error('operation_denied');
        if(q.name==='work-collection'&&(step.operation!=='page.read'||typeof collectReceipt!=='function'))throw Error('collection_adapter_required');
        const principal=gate(step.operation);
        let args=step.args;
        if(principal.profile==='publication-business-v1'){
          if(step.operation!=='page.read'||Object.hasOwn(args,'authorization_ref')||
             Object.hasOwn(args,'publication_id'))throw Error('registered_scope_changed');
          args={...args,authorization_ref:s.grant,publication_id:s.publication};
        }
        const r=await server.command({api_version:1,operation:step.operation,request_id:step.requestId,
          account_id:s.account,binding_revision:s.revision,task_id:s.task,epoch:s.epoch,args},principal);
        if(r.status!=='completed')throw Error(r.code||'apis_incomplete');
        return q.name==='work-collection'?await collectReceipt(r,step.projection):r;
      };
      const result=await registry.run({name:q.name,taskId:q.runId,context:{account:s.account,task:s.task,epoch:s.epoch,principal:s.principal,publication:s.publication,revision:s.revision},input:q.input,requestIds:s.requestIds,dispatch});
      // A completed original remains in the ledger. Recheck authorization
      // before disclosing a result, including a cached reply.
      await revalidate();
      for(const id of Object.keys(s.requestIds))checkStep(id);
      finish(200,{ok:true,result});
    }catch(e){finish(409,{ok:false,error:/^[a-z0-9_]{1,80}$/.test(e.message)?e.message:'workpack_refused'});}
  });
}
module.exports={makeHost};
