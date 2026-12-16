'use strict';
// Resolve through the selected egress, then pin validated public addresses.
// No OS DNS fallback for proxied public sites; credentials stay in the proxy handshake.
const https=require('node:https'),tls=require('node:tls'),net=require('node:net');
const {SecurityError}=require('./security-store.cjs');
const RESOLVERS=[{host:'cloudflare-dns.com',address:'1.1.1.1',path:'/dns-query'},{host:'dns.google',address:'8.8.8.8',path:'/resolve'}];
function parseAnswer(body,host){
 let data;try{data=JSON.parse(body);}catch{throw new SecurityError('dns_response_invalid');}
 const normalize=s=>String(s||'').toLowerCase().replace(/\.$/,'');
 const questions=Array.isArray(data.Question)?data.Question:[data.Question];
 if(data.Status!==0||data.TC||questions.length!==1||!questions[0]||normalize(questions[0].name)!==normalize(host)||questions[0].type!==1||!Array.isArray(data.Answer)||data.Answer.length>64)throw new SecurityError('dns_response_invalid');
 const allowed=new Set([normalize(host)]);for(let i=0;i<16;i++){let changed=false;for(const r of data.Answer)if(r.type===5&&allowed.has(normalize(r.name))&&!allowed.has(normalize(r.data))){allowed.add(normalize(r.data));changed=true;}if(!changed)break;}
 const rows=data.Answer.filter(r=>r.type===1&&allowed.has(normalize(r.name)));
 if(!rows.length||rows.some(r=>net.isIP(r.data)!==4||!Number.isFinite(r.TTL)||r.TTL<0))throw new SecurityError('dns_response_invalid');
 return {answers:[...new Set(rows.map(r=>r.data))].map(address=>({address,family:4})),ttl:Math.min(300,...rows.map(r=>r.TTL))};
}
async function query(host,upstream,resolver){
 const {tunnel}=require('./egress-guard.cjs');let raw,secure,request,agent,timer,expired=false;
 try{return await Promise.race([(async()=>{
  raw=await tunnel({address:resolver.address,port:443},upstream);if(expired){raw.destroy();throw new SecurityError('dns_timeout');}
  return await new Promise((resolve,reject)=>{
   agent=new https.Agent({keepAlive:false});
   agent.createConnection=(_options,callback)=>{secure=tls.connect({socket:raw,servername:resolver.host,rejectUnauthorized:true});secure.once('secureConnect',()=>callback(null,secure));secure.once('error',()=>reject(new SecurityError('dns_tls_failed')));};
   request=https.get({hostname:resolver.host,path:resolver.path+'?name='+encodeURIComponent(host)+'&type=A',headers:{Accept:'application/dns-json','Accept-Encoding':'identity',Connection:'close'},agent},response=>{
    if(response.statusCode!==200){response.destroy();reject(new SecurityError('dns_service_unavailable'));return;}
    let body='',bytes=0;response.on('data',chunk=>{bytes+=chunk.length;if(bytes>65536){response.destroy();reject(new SecurityError('dns_response_too_large'));}else body+=chunk;});
    response.once('error',()=>reject(new SecurityError('dns_service_unavailable')));response.once('end',()=>{try{resolve(parseAnswer(body,host));}catch(e){reject(e);}});
   });request.once('error',()=>reject(new SecurityError('dns_service_unavailable')));
  });
 })(),new Promise((_,reject)=>{timer=setTimeout(()=>{expired=true;reject(new SecurityError('dns_timeout'));},5000);})]);}
 finally{clearTimeout(timer);request?.destroy();agent?.destroy();secure?.destroy();raw?.destroy();}
}
class ProxyDNS{
 constructor({queryFn=query,now=Date.now,region=""}={}){this.resolvers=region==="CN"?[{host:"dns.alidns.com",address:"223.5.5.5",path:"/resolve"},...RESOLVERS]:RESOLVERS;this.queryFn=queryFn;this.now=now;this.cache=new Map();this.pending=new Map();}
 async lookup(host,upstream){
  if(!upstream)throw new SecurityError('proxy_configuration_invalid');const key=upstream+'\0'+host.toLowerCase(),old=this.cache.get(key);if(old&&old.until>this.now())return old.answers.map(a=>({...a}));
  if(this.pending.has(key))return this.pending.get(key);if(this.pending.size>=32)throw new SecurityError('dns_busy');
  const job=(async()=>{let last;for(const resolver of this.resolvers){try{
   const result=await this.queryFn(host,upstream,resolver);
   if(!result.answers.length||result.answers.some(a=>!require('./egress-guard.cjs').publicIP(a.address)))throw new SecurityError('private_destination_forbidden');
   if(this.cache.size>=512)this.cache.delete(this.cache.keys().next().value);
   this.cache.set(key,{answers:result.answers,until:this.now()+Math.max(0,Math.min(300,result.ttl))*1000});return result.answers.map(a=>({...a}));
  }catch(e){if(e.code==='private_destination_forbidden')throw e;last=e;}}throw last||new SecurityError('dns_failed');})();
  this.pending.set(key,job);try{return await job;}finally{this.pending.delete(key);}
 }
}
module.exports={ProxyDNS,parseAnswer};
