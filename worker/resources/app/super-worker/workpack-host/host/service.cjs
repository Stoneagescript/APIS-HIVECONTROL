'use strict';
const {makeHost}=require('./ipc.cjs');

// Called only by the trusted APIS main process after Desktop's AgentAPI is ready.
// The installer supplies a protected registry and credential/registration reader.
async function startWorkpackHost({service,registry,authorizeRun,collectReceipt,fillTopics,port=0}){
  if(service?.agent?.service!==service || typeof service.security?.authenticate!=='function' ||
     typeof service.agent.command!=='function')throw Error('original_agent_required');
  const http=makeHost({registry,authorizeRun,collectReceipt,fillTopics,server:service.agent,store:service.security});
  await new Promise((ok,bad)=>{http.once('error',bad);http.listen(port,'127.0.0.1',()=>{http.removeListener('error',bad);ok();});});
  let closing;
  return {endpoint:'http://127.0.0.1:'+http.address().port+'/v1/workpack/run',
    stop(){return closing??=new Promise((resolve,reject)=>http.close(e=>e?reject(e):resolve())).then(()=>registry.close());}};
}
module.exports={startWorkpackHost};
