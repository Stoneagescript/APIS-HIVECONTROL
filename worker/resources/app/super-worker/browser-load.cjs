// Real isolated Chromium contexts, local cookie/storage checks and real HTTP uploads.
const {BrowserPool}=require('./browser-pool.cjs');
const http=require('node:http'),fs=require('node:fs'),path=require('node:path');
async function main(){
 const count=Number(process.argv[2]||15),seconds=Number(process.argv[3]||120);
 if(!Number.isInteger(count)||count<1||count>15||!Number.isInteger(seconds)||seconds<1||seconds>1800)throw Error('invalid test arguments');
 let uploaded=0;
 const server=http.createServer(async(req,res)=>{
  if(req.url==='/upload'){
   let bytes=0;for await(const chunk of req){bytes+=chunk.length;if(bytes>1048576){res.writeHead(413);res.end();return;}}
   uploaded+=bytes;res.setHeader('Content-Type','application/json');res.end(JSON.stringify({bytes,cookie:req.headers.cookie||''}));
  }else{res.setHeader('Content-Type','text/html');res.end('<h1>Local upload fixture</h1><canvas width="640" height="360"></canvas><script>let n=0;const c=document.querySelector("canvas").getContext("2d");setInterval(()=>{c.fillStyle=`hsl(${n++%360} 50% 50%)`;c.fillRect(0,0,640,360)},100)</script>')}
 });
 await new Promise(r=>server.listen(0,'127.0.0.1',r));const url=`http://127.0.0.1:${server.address().port}`;
 const dataRoot=process.env.APIS_CAPACITY_ROOT||__dirname;fs.mkdirSync(path.join(dataRoot,'evidence'),{recursive:true});
 const pool=new BrowserPool({root:path.join(dataRoot,'.runtime','load-'+Date.now()),mode:'pooled',groupSize:15,maxActive:count,
  channel:'headless-shell',headless:true,softwareRendering:true,reserveGiB:.5});
 const report={at:new Date().toISOString(),kind:'local-isolated-http-upload',platformCalls:0,reserveGiB:.5,requested:count,opened:0,samples:[]},latencies=[];
 try{
  for(let i=0;i<count;i++){
   const s=await pool.open({id:String(i),proxy:{direct:true}});
   await s.context.addCookies([{name:'fixture_id',value:String(i),url}]);await s.page.goto(url);
   await s.page.evaluate(id=>{localStorage.setItem('fixture_id',id);globalThis.fixtureFile=new File([new Uint8Array(256*1024)],'fixture.bin',{type:'application/octet-stream'})},String(i));report.opened++;
  }
  const start=performance.now();let lowSince=null;
  while(performance.now()-start<seconds*1000){
   const sample=pool.sample();report.samples.push(sample);
   if(sample.freeGiB<.5){lowSince??=performance.now();if(performance.now()-lowSince>5000)throw Error('sustained_low_memory');}else lowSince=null;
   await Promise.all([...pool.active.values()].map(async s=>{
    const start=performance.now();
    let timer;
    const result=await Promise.race([s.page.evaluate(async()=>{
     const body=new FormData();body.append('video',globalThis.fixtureFile);
     const r=await fetch('/upload',{method:'POST',body});
     return {...await r.json(),storage:localStorage.getItem('fixture_id')};
    }),new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('upload_timeout')),10000)})]).finally(()=>clearTimeout(timer));
    if(result.storage!==s.accountId||result.cookie!==`fixture_id=${s.accountId}`||result.bytes<256*1024||result.bytes>256*1024+1024)throw Error('isolation_or_upload_mismatch');
    latencies.push(performance.now()-start);
   }));await new Promise(r=>setTimeout(r,1000));
  }
  latencies.sort((a,b)=>a-b);report.uploadP95Ms=latencies[Math.floor(latencies.length*.95)];report.requests=latencies.length;
  report.steadySeconds=(performance.now()-start)/1000;report.status=report.uploadP95Ms<1000?'passed':'latency_degraded';
 }catch(e){report.status='incomplete';report.reason=e.message}
 finally{
  report.uploadedBytes=uploaded;await pool.shutdown();await new Promise(r=>server.close(r));report.cleanup='closed';
  fs.writeFileSync(path.join(dataRoot,'evidence','browser-load-result.json'),JSON.stringify(report,null,2));
  if(report.status!=='passed')process.exitCode=1;
  console.log(JSON.stringify({...report,samples:undefined,minFreeGiB:Math.min(...report.samples.map(s=>s.freeGiB))},null,2));
 }
}
main().catch(()=>{console.error('load test setup failed');process.exitCode=1});
