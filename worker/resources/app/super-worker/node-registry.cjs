const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),{spawn}=require('node:child_process');
function autoName(record){let country='地区待检测';if(record.geography?.status==='detected'){try{country=new Intl.DisplayNames(['zh-CN'],{type:'region'}).of(record.geography.countryCode);}catch{country=record.geography.countryCode;}}return country+' · '+String(record.proxyLabel||'').replace(/^socks5:\/\//,'');}
function freshGeography(record){return record.geography?.status==='detected'&&/^[A-Z]{2}$/.test(record.geography.countryCode)&&Date.now()-Date.parse(record.geography.checkedAt)<86400000;}
function normalizeURL(value){
 let raw=String(value||'').trim();if(!raw.includes('://')&&raw.includes('|')){const parts=raw.split('|');if(parts.length!==4)throw Error('节点格式需要 IP|端口|用户名|密码');const [host,port,user,pass]=parts;raw=`socks5://${encodeURIComponent(user)}:${encodeURIComponent(pass)}@${host.includes(':')?'['+host+']':host}:${port}`;}
 let u;try{u=new URL(raw)}catch{throw Error('节点链接无效')}
 if(u.protocol!=='socks5:'||!u.hostname||!u.port||u.search||u.hash||!['','/'].includes(u.pathname))throw Error('节点库使用 socks5://主机:端口，可带认证');
 if(!!u.username!==!!u.password)throw Error('认证节点需要同时填写用户名和密码');return u.toString();
}
class NodeRegistry{
 constructor({root,seal,unseal,onChange=()=>{},autoDetect=true}){this.file=path.join(root,'nodes.json');this.seal=seal;this.unseal=unseal;this.onChange=onChange;this.autoDetect=autoDetect;this.savedBytes=this.sourceBytes();
  const data=this.savedBytes===null?{}:JSON.parse(this.savedBytes);this.records=(data.nodes||[]).map(n=>({...n,notes:n.notes??n.name??'',legacyRegion:n.legacyRegion??n.region??'',region:n.geography?.status==='detected'?n.geography.countryCode:'',name:autoName(n)}));this.monitor={enabled:false,intervalSeconds:60,...data.monitor};this.checking=new Set();this.children=new Set();this.queue=Promise.resolve();this.closed=false;this.nextCheck=0;}
 sourceBytes(){
  try{return fs.readFileSync(this.file,'utf8');}catch(e){if(e.code==='ENOENT')return null;throw e;}
 }
 save(){
  const file=this.file+'.'+crypto.randomUUID()+'.tmp';
  const bytes=JSON.stringify({nodes:this.records,monitor:this.monitor},null,2);
  let fd,owned=false;
  try{
   fd=fs.openSync(file,'wx',0o600);
   owned=true;
   fs.writeFileSync(fd,bytes);
   fs.fsyncSync(fd);
   fs.closeSync(fd);
   fd=undefined;
   // Retry the same local rename only. Never rerun a route check or overwrite
   // a newer configuration observed while Windows had the file locked.
   for(let i=0;;i++){
    if(this.sourceBytes()!==this.savedBytes)throw Object.assign(Error('节点配置已变化，请重新载入'),{code:'node_list_changed'});
    try{
     fs.renameSync(file,this.file);
     owned=false;
     this.savedBytes=bytes;
     break;
    }catch(error){
     if(i>=2||!['EPERM','EBUSY'].includes(error.code))throw error;
     Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,i===0?5:15);
    }
   }
  }finally{
   if(fd!==undefined)try{fs.closeSync(fd);}catch{}
   if(owned)try{fs.unlinkSync(file);}catch{}
  }
  this.onChange();
 }
 list(){return {nodes:this.records.map(({secret,fingerprint,...n})=>({...n,checking:this.checking.has(n.id)})),monitor:{...this.monitor,running:!!this.timer}};}
 get(id){const n=this.records.find(n=>n.id===id);if(!n)throw Error('节点不存在');return n;}
 resolve(id){return this.unseal(this.get(id).secret);}
 async preview(value){
  if(this.closed)return {status:'failed',code:'preview_unavailable',stage:'shutdown',duration_ms:0};
  const url=normalizeURL(value),key=crypto.createHash('sha256').update(url).digest('hex');
  this.previews??=new Map();const old=this.previews.get(key);
  if(old&&Date.now()-old.at<300000)return {...old.result,cached:true};
  if(this.previewJob?.key===key)return this.previewJob.promise;
  this.previewJob?.cancel();
  const start=performance.now(),deadline=Date.now()+6000;
  const child=spawn('python',[path.join(__dirname,'node-geography.py')],{env:{...process.env,PYTHONIOENCODING:'utf-8'},windowsHide:true,stdio:['pipe','pipe','pipe']});this.children.add(child);
  let cancel;const promise=new Promise(resolve=>{let out='',finished=false;
   const finish=result=>{
    if(finished)return;
    finished=true;clearTimeout(timer);
    const geo=result?.geography;
    if(result?.status==='detected'){
      const mode=geo?.countryCode==='CN'?'direct':'system';
      if(geo?.status!=='detected'||!/^[A-Z]{2}$/.test(geo.countryCode)||geo.countryCode==='XX'||
         typeof geo.ip!=='string'||!require('node:net').isIP(geo.ip)||!Number.isFinite(Date.parse(geo.checkedAt))||
         result.upstreamMode!==mode||result.route!==mode+'-to-socks')result=null;
    }
    if(!result||!['detected','failed'].includes(result.status))result={status:'failed',code:'preview_invalid'};
    if(result.status==='failed')result={stage:'child',...result,duration_ms:result.duration_ms??Math.round(performance.now()-start)};
    this.children.delete(child);if(child.exitCode===null)child.kill();if(result.status==='detected'){if(this.previews.size>=32)this.previews.delete(this.previews.keys().next().value);this.previews.set(key,{at:Date.now(),result});}resolve(result);};
   const timer=setTimeout(()=>finish({status:'failed',code:'preview_process_deadline',stage:'parent'}),Math.max(1,6500-(performance.now()-start)));cancel=()=>finish({status:'failed',code:'preview_superseded'});
   child.stdout.setEncoding('utf8');child.stdout.on('data',b=>{out+=b;if(out.length>32768)finish({status:'failed',code:'preview_invalid'});else if(out.includes('\n')){try{finish(JSON.parse(out.split('\n')[0]))}catch{finish({status:'failed',code:'preview_invalid'})}}});
   child.stderr.resume();child.on('error',()=>finish({status:'failed',code:'probe_start_failed'}));child.on('close',()=>{if(!finished)finish({status:'failed',code:'preview_unavailable'})});child.stdin.on('error',()=>{});child.stdin.end(JSON.stringify({proxyUrl:url,deadline_ms:deadline})+'\n');
  });this.previewJob={key,promise,cancel};try{return await promise}finally{if(this.previewJob?.promise===promise)this.previewJob=null;}
 }
 cachedPreview(value){try{const key=crypto.createHash('sha256').update(normalizeURL(value)).digest('hex'),entry=this.previews?.get(key);return entry&&Date.now()-entry.at<300000?entry.result:null;}catch{return null;}}
 rememberLogin(proxyUrl,{routeMode='auto',geography=null}={}){
  const url=normalizeURL(proxyUrl),identity=value=>{const u=new URL(normalizeURL(value));return JSON.stringify([u.hostname.toLowerCase(),u.port,decodeURIComponent(u.username),decodeURIComponent(u.password)]);},key=identity(url);
  const old=this.records.find(n=>identity(this.resolve(n.id))===key);
  if(old)return {created:false,nodeId:old.id};
  const node=this.add({proxyUrl:url,routeMode},null,{geography,probe:false});
  return {created:true,nodeId:node.id};
 }
 add(input,id=null,{geography:loginGeography=null,probe=true}={}){const old=id?this.get(id):null;if(old&&input.revision!==old.revision)throw Error('节点版本已变化，请刷新');if(old&&this.checking.has(id))throw Error('节点正在检测，请稍后修改');const notes=String(input.notes??input.name??old?.notes??'').trim();if(notes.length>160)throw Error('节点备注最多160字');const url=input.proxyUrl?normalizeURL(input.proxyUrl):old?this.resolve(id):normalizeURL('');const u=new URL(url);
  const routeMode=input.routeMode??old?.routeMode??'auto';if(!['auto','direct','system'].includes(routeMode))throw Error('连接方式无效');const fingerprint=crypto.createHash('sha256').update(url).digest('hex');if(this.records.some(n=>n.id!==id&&n.fingerprint===fingerprint))throw Error('此节点已存在，请从下拉框选择');
  const detected=this.cachedPreview(url),compatible=detected&&(routeMode==='auto'||routeMode===detected.upstreamMode);const changed=!old||old.fingerprint!==fingerprint||(old.routeMode??'auto')!==routeMode,geography=compatible?detected.geography:changed?(freshGeography({geography:loginGeography})?loginGeography:null):old.geography;
  const record={id:id||crypto.randomUUID(),revision:old?old.revision+1:1,notes,region:geography?.status==='detected'?geography.countryCode:'',geography,routeMode,proxyLabel:`socks5://${u.host}`,hasCredentials:!!u.username,fingerprint,secret:this.seal(url),last:changed?null:old?.last||null};record.name=autoName(record);const before=[...this.records];if(old)this.records[this.records.indexOf(old)]=record;else this.records.push(record);try{this.save();}catch(error){this.records=before;throw error;}if(probe&&changed&&this.autoDetect&&!freshGeography(record))this.check(record.id,{refreshRegion:true}).catch(()=>{});return this.list().nodes.find(n=>n.id===record.id);
 }
 setMonitor({enabled,intervalSeconds=60}){if(typeof enabled!=='boolean'||!Number.isInteger(intervalSeconds)||intervalSeconds<30||intervalSeconds>3600)throw Error('监控间隔需为30至3600秒');const previous=this.monitor,next=this.nextCheck;this.monitor={enabled,intervalSeconds};this.nextCheck=0;
  try{this.save();}catch(e){this.monitor=previous;this.nextCheck=next;throw e;}return this.list().monitor;}
 start(){if(this.timer)return;this.timer=setInterval(()=>{if(this.closed||!this.monitor.enabled||Date.now()<this.nextCheck)return;this.nextCheck=Date.now()+this.monitor.intervalSeconds*1000;for(const n of this.records)if(!this.checking.has(n.id))this.check(n.id,{bandwidth:false}).catch(()=>{});},1000);this.timer.unref();}
 check(id,{bandwidth=false,refreshRegion=false}={}){if(this.closed)throw Error('节点监控已关闭');if(typeof bandwidth!=='boolean'||typeof refreshRegion!=='boolean')throw Error('测速选项无效');const record=this.get(id);if(this.checking.has(id))throw Error('节点检测已在进行');this.checking.add(id);this.onChange();
  const job=this.queue.then(async()=>{
   if(this.closed)return;
   const result=await new Promise(resolve=>{const child=spawn('python',[path.join(__dirname,'node-probe.py')],{windowsHide:true,stdio:['pipe','pipe','pipe']});this.children.add(child);let out='',finished=false;const finish=v=>{if(finished)return;finished=true;clearTimeout(timer);this.children.delete(child);resolve(v)};const timer=setTimeout(()=>{child.kill();finish({status:'failed',code:'probe_deadline'});},45000);child.stdout.on('data',b=>{if(out.length<65536)out+=b.toString()});child.stderr.resume();child.on('error',()=>finish({status:'failed',code:'probe_start_failed'}));child.on('exit',()=>{try{finish(JSON.parse(out))}catch{finish({status:'failed',code:'probe_output_invalid'})}});child.stdin.on('error',()=>{});child.stdin.end(JSON.stringify({proxyUrl:this.resolve(id),bandwidth,region:record.region,discoverRegion:refreshRegion||this.autoDetect&&!freshGeography(record),geography:record.geography,upstreamMode:record.routeMode||'auto',historyRoot:path.dirname(this.file),nodeId:id,nodeName:record.name,nodeRevision:record.revision}));});
   if(result.geography?.status==='detected'){record.geography=result.geography;record.region=result.geography.countryCode;record.name=autoName(record);}
   record.last={...result,checkedAt:result.checkedAt||new Date().toISOString(),revision:record.revision};if(!record.last.historySaved)await this.archive(record);this.save();return {...record.last,nodeId:id};
  }).finally(()=>{this.checking.delete(id);this.onChange()});this.queue=job.catch(()=>{});return job;
 }
 async archive(record){
  const result=await new Promise(resolve=>{const child=spawn('python',[path.join(__dirname,'node-history.py'),'record','--root',path.dirname(this.file)],{windowsHide:true,stdio:['pipe','pipe','pipe']});let output='',settled=false;const finish=value=>{if(settled)return;settled=true;clearTimeout(timer);resolve(value)};const timer=setTimeout(()=>{child.kill();finish(null)},20000);child.stdout.on('data',b=>{if(output.length<65536)output+=b});child.stderr.resume();child.on('error',()=>finish(null));child.on('exit',code=>{try{finish(code===0?JSON.parse(output):null)}catch{finish(null)}});child.stdin.on('error',()=>{});child.stdin.end(JSON.stringify({nodeId:record.id,nodeName:record.name,revision:record.revision,result:record.last}));});
  if(result?.probe_id){Object.assign(record.last,{historySaved:true,reason:result.reason,incidentSince:result.incidentSince});return;}
  record.last.historySaved=false;record.last.historyCode='history_write_failed';
  // If Python itself is unavailable, preserve a minimal credential-free fallback.
  const folder=path.join(path.dirname(this.file),'node-monitor');fs.mkdirSync(folder,{recursive:true});
  require('./admission.cjs').boundedLog(path.join(folder,'emergency.jsonl'),{nodeId:record.id,nodeName:record.name,revision:record.revision,result:{checkedAt:record.last.checkedAt,status:record.last.status,code:['probe_start_failed','probe_deadline','probe_output_invalid'].includes(record.last.code)?record.last.code:'network_interrupted'},source:'parent'});
 }
 async stop(){this.closed=true;this.previewJob?.cancel();clearInterval(this.timer);this.timer=null;for(const child of this.children)child.kill();await this.queue;}
}
module.exports={NodeRegistry,normalizeURL,autoName,freshGeography};
