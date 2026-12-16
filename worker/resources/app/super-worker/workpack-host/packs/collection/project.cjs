'use strict';
const {spawn}=require('node:child_process');
const path=require('node:path');
const worker=path.join(__dirname,'collection.cjs');

// Only this fixed worker is executable. Signed packages supply bounded JSON rules.
function projectReceipt(r,projection){
  if(r?.status!=='completed'||typeof r.request_id!=='string'||typeof r.result?.text!=='string'||
     r.result.text.length>256000)return Promise.reject(Error('collection_receipt_required'));
  const data=JSON.stringify({receipt:{status:r.status,request_id:r.request_id,completed_at:r.completed_at,
    result:{url:r.result.url,text:r.result.text,truncated:r.result.truncated}},projection});
  return new Promise((resolve,reject)=>{
    const env=process.versions.electron?{ELECTRON_RUN_AS_NODE:'1'}:{};
    if(process.platform==='win32'&&process.env.SystemRoot)env.SystemRoot=process.env.SystemRoot;
    const child=spawn(process.execPath,['--permission','--allow-fs-read='+worker,'--allow-fs-read='+path.resolve(__dirname,'../../metric-engine.cjs'),worker],
      {env,windowsHide:true,cwd:__dirname,stdio:['pipe','pipe','ignore']});
    let out='',oversize=false;
    const timer=setTimeout(()=>{child.kill();},15000);
    child.stdout.setEncoding('utf8');
    child.stdout.on('data',s=>{out+=s;if(out.length>512000){oversize=true;child.kill();}});
    child.stdin.on('error',()=>{});
    child.on('error',()=>{clearTimeout(timer);reject(Error('collection_worker_start_failed'));});
    child.on('close',code=>{clearTimeout(timer);
      if(code!==0||oversize)return reject(Error('collection_projection_failed'));
      try{const reply=JSON.parse(out);
        if(reply.request_id!==r.request_id||reply.status!=='completed'||!Array.isArray(reply.result?.rows))throw Error();
        resolve(reply);
      }catch{reject(Error('collection_projection_invalid'));}
    });
    child.stdin.end(data);
  });
}
module.exports={projectReceipt};
