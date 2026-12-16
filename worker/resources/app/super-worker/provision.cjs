// Cross-machine bootstrap: encrypted transport, fresh DPAPI protection at destination.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const transfer=require('./cookie-transfer.cjs');
function atomic(file,data){fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file+'.tmp',JSON.stringify(data,null,2));fs.renameSync(file+'.tmp',file);}
function recover(root){
 const file=path.join(root,'provision-pending.json');if(!fs.existsSync(file))return;
 const data=JSON.parse(fs.readFileSync(file,'utf8'));
 atomic(path.join(root,'nodes.json'),data.nodes);atomic(path.join(root,'accounts.json'),data.accounts);
 atomic(path.join(root,'provisioned.json'),{at:new Date().toISOString(),bundleId:data.bundleId,accounts:data.accounts.length});fs.unlinkSync(file);
}
function status(root){return {available:!!process.env.APIS_PROVISION_FILE&&fs.existsSync(process.env.APIS_PROVISION_FILE),imported:fs.existsSync(path.join(root,'provisioned.json'))};}
async function install(service,password,file=process.env.APIS_PROVISION_FILE){
 if(!file||!fs.existsSync(file)||fs.statSync(file).size>2*1024*1024)throw Error('随包迁移数据不存在或过大');
 if(service.records.length||service.nodes.records.length)throw Error('首次迁移仅用于空环境；已有账号请使用单独的 Cookie 导入');
 const data=await transfer.read(fs.readFileSync(file,'utf8'),password);
 if(data.kind!=='worker-provision'||!Array.isArray(data.accounts)||!Array.isArray(data.nodes)||data.accounts.length>100||data.nodes.length>100)throw Error('部署数据格式无效');
 const {Desktop}=require('./desktop.cjs');
 const stage=new Desktop({root:path.join(service.root,'provision-staging',crypto.randomUUID())});
 try{
  const nodes=new Map();for(const node of data.nodes){const n=stage.nodes.add({name:node.name,region:node.region,routeMode:node.routeMode,proxyUrl:node.proxyUrl});nodes.set(node.sourceId,n.id);}
  for(const account of data.accounts){const {sourceNodeId,...input}=account;stage.add({...input,...(sourceNodeId&&nodes.has(sourceNodeId)?{nodeId:nodes.get(sourceNodeId),proxyUrl:undefined}:{})});}
  atomic(path.join(service.root,'provision-pending.json'),{bundleId:data.bundleId,accounts:stage.records,nodes:{nodes:stage.nodes.records,monitor:{enabled:false,intervalSeconds:60}}});
  recover(service.root);service.records=stage.records;service.nodes.records=stage.nodes.records;service.nodes.monitor={enabled:false,intervalSeconds:60};
  return {accounts:stage.records.length,nodes:stage.nodes.records.length};
 }finally{await stage.shutdown();}
}
async function exportBundle(service,password){
 if(service.list().some(a=>a.active||a.busy||a.hive_owner))throw Error('先关闭并释放全部账号，再生成迁移包');
 const {protect}=require('./desktop.cjs');
 const accounts=service.records.map(r=>{const secret=JSON.parse(protect('open',r.secret));const scope=(()=>{try{return [new URL(r.startURL).hostname]}catch{return []}})();
  const cookies=(secret.storageState?.cookies||secret.cookies).filter(c=>transfer.scoped(c.domain||new URL(c.url).hostname,r.platform,scope));
  const origins=(secret.storageState?.origins||[]).filter(o=>{try{return transfer.scoped(new URL(o.origin).hostname,r.platform,scope)}catch{return false}});
  return {name:r.name,platform:r.platform,expectedUsername:r.expectedUsername,expectedIP:r.expectedIP,startURL:r.startURL,environment:r.environment,mode:'persistent',proxyUrl:secret.proxyUrl,systemProxy:!!r.systemProxy,upstreamMode:r.upstreamMode,direct:!secret.proxyUrl&&!r.systemProxy,sourceNodeId:r.nodeId&&service.nodes.resolve(r.nodeId)===secret.proxyUrl?r.nodeId:undefined,...(cookies.length?{storageState:{cookies,origins}}:{})};});
 return transfer.encrypt({format:'apis-cookie-transfer',version:1,kind:'worker-provision',bundleId:crypto.randomUUID(),createdAt:new Date().toISOString(),accounts,nodes:service.nodes.records.map(n=>({sourceId:n.id,name:n.name,region:n.region,routeMode:n.routeMode,proxyUrl:service.nodes.resolve(n.id)}))},password);
}
module.exports={install,status,recover,exportBundle};
