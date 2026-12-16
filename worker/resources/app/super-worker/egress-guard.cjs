'use strict';
// Local HTTP tunnel: resolve once, reject private destinations, connect to that literal IP.
// Explicit proxy transport endpoints are separately trusted; URL destinations are not.
const http=require('node:http'),net=require('node:net'),tls=require('node:tls'),dns=require('node:dns').promises,crypto=require('node:crypto');
const {SecurityError,reject}=require('./security-store.cjs'),{boundedLog}=require('./admission.cjs');
const cleanHost=h=>h.replace(/^\[|\]$/g,'');
function publicIP(ip){ip=cleanHost(ip).toLowerCase();if(net.isIP(ip)===4){const [a,b,c]=ip.split('.').map(Number);return a>0&&a<224&&a!==10&&a!==127&&!(a===100&&b>=64&&b<=127)&&!(a===169&&b===254)&&!(a===172&&b>=16&&b<=31)&&!(a===192&&(b===168||b===0||b===88&&c===99))&&!(a===198&&(b===18||b===19||b===51&&c===100))&&!(a===203&&b===0&&c===113);}if(net.isIP(ip)===6){const first=parseInt(ip.split(':')[0],16),second=parseInt(ip.split(':')[1]||'0',16);return first>=0x2000&&first<=0x3fff&&first!==0x2002&&!(first===0x2001&&(second<0x200||second===0xdb8));}return false;}
async function deadline(promise,ms,code){let timer;try{return await Promise.race([promise,new Promise((_,r)=>{timer=setTimeout(()=>r(new SecurityError(code)),ms);})]);}finally{clearTimeout(timer);}}
async function destination(value,policy={},lookup=dns.lookup){let url;try{url=new URL(value);}catch{reject('invalid_url');}if(!['http:','https:'].includes(url.protocol)||url.username||url.password)reject('destination_protocol_forbidden');
 if(policy.origins?.length&&!policy.origins.includes(url.origin)&&!policy.privateOrigins?.includes(url.origin))reject('destination_origin_forbidden');
 const host=cleanHost(url.hostname),allowedPrivate=!!policy.allowPrivateFixture||!!policy.privateOrigins?.includes(url.origin);
 const answers=net.isIP(host)?[{address:host}]:await deadline(lookup(host,{all:true,verbatim:true}),lookup.proxyDNS?12000:5000,'dns_timeout').catch(e=>reject(['private_destination_forbidden','dns_timeout','dns_busy'].includes(e.code)?e.code:'dns_failed'));
 if(!answers.length||answers.length>64||answers.some(a=>!net.isIP(a.address)||!allowedPrivate&&!publicIP(a.address)))reject('private_destination_forbidden');
 return {url,host,address:answers[0].address,port:Number(url.port)||(url.protocol==='https:'?443:80)};
}
function read(socket,complete,max=16384){return new Promise((resolve,rejectPromise)=>{let buffer=Buffer.alloc(0);const timer=setTimeout(()=>finish(new SecurityError('proxy_timeout')),8000);
 const cleanup=()=>{clearTimeout(timer);socket.off('data',data);socket.off('error',error);socket.off('end',end);};const finish=(e,n)=>{cleanup();socket.pause();if(e){socket.destroy();rejectPromise(e);}else{if(buffer.length>n)socket.unshift(buffer.subarray(n));resolve(buffer.subarray(0,n));}};
 const error=()=>finish(new SecurityError('proxy_unreachable')),end=()=>finish(new SecurityError('proxy_disconnected')),data=chunk=>{buffer=Buffer.concat([buffer,chunk]);if(buffer.length>max)return finish(new SecurityError('proxy_response_too_large'));const n=complete(buffer);if(n)finish(null,n);};socket.on('data',data);socket.once('error',error);socket.once('end',end);socket.resume();});}
async function socketConnect(host,port,secure=false){const socket=secure?tls.connect({host,port,servername:net.isIP(host)?undefined:host,rejectUnauthorized:true}):net.connect({host,port});return new Promise((resolve,rejectPromise)=>{const timer=setTimeout(()=>{socket.destroy();rejectPromise(new SecurityError('proxy_timeout'));},8000);socket.once(secure?'secureConnect':'connect',()=>{clearTimeout(timer);socket.pause();resolve(socket);});socket.once('error',()=>{clearTimeout(timer);rejectPromise(new SecurityError(secure?'tls_failed':'connection_failed'));});});}
async function tunnel(target,upstream){
 if(!upstream)return socketConnect(target.address,target.port);
 const proxy=new URL(upstream);if(!['http:','https:','socks5:'].includes(proxy.protocol))reject('proxy_configuration_invalid');
 const socket=await socketConnect(cleanHost(proxy.hostname),Number(proxy.port)||(proxy.protocol==='https:'?443:proxy.protocol==='socks5:'?1080:80),proxy.protocol==='https:');
 try{
  if(proxy.protocol==='socks5:'){
   const auth=!!proxy.username;socket.write(Buffer.from([5,1,auth?2:0]));const hello=await read(socket,b=>b.length>=2?2:0);if(hello[0]!==5||hello[1]!== (auth?2:0))reject('proxy_auth_failed');
   if(auth){const user=Buffer.from(decodeURIComponent(proxy.username)),pass=Buffer.from(decodeURIComponent(proxy.password));if(user.length>255||pass.length>255)reject('proxy_auth_failed');socket.write(Buffer.concat([Buffer.from([1,user.length]),user,Buffer.from([pass.length]),pass]));const reply=await read(socket,b=>b.length>=2?2:0);if(reply[1]!==0)reject('proxy_auth_failed');}
   // A numeric address string, never the original domain: no second DNS resolution.
   const address=Buffer.from(target.address);socket.write(Buffer.concat([Buffer.from([5,1,0,3,address.length]),address,Buffer.from([target.port>>8,target.port&255])]));const head=await read(socket,b=>b.length>=4?4:0);if(head[0]!==5||head[1]!==0)reject('proxy_connect_failed');const count=head[3]===1?4:head[3]===4?16:head[3]===3?(await read(socket,b=>b.length>=1?1:0))[0]:0;if(!count)reject('proxy_response_invalid');await read(socket,b=>b.length>=count+2?count+2:0);
  }else{
   const host=net.isIP(target.address)===6?'['+target.address+']':target.address,authority=host+':'+target.port;let header=`CONNECT ${authority} HTTP/1.1\r\nHost: ${authority}\r\n`;
   if(proxy.username)header+='Proxy-Authorization: Basic '+Buffer.from(decodeURIComponent(proxy.username)+':'+decodeURIComponent(proxy.password)).toString('base64')+'\r\n';socket.write(header+'\r\n');const response=(await read(socket,b=>{const i=b.indexOf('\r\n\r\n');return i>=0?i+4:0;})).toString('latin1');const code=Number(response.split(' ')[1]);if(code===407)reject('proxy_auth_failed');if(code!==200)reject('proxy_connect_failed');
  }return socket;
 }catch(e){socket.destroy();throw e;}
}
class EgressGuard{
 constructor({policy=()=>({}),upstream=async()=>null,logFile,lookup,resolverRegion=""}={}){this.resolverRegion=resolverRegion;this.policy=policy;this.upstream=upstream;this.logFile=logFile;this.lookup=lookup;this.sockets=new Set();this.password=crypto.randomBytes(24).toString('base64url');this.authorization='Basic '+Buffer.from('apis:'+this.password).toString('base64');this.server=http.createServer((req,res)=>this.request(req,res));this.server.on('connect',(req,client,head)=>this.connect(req,client,head));this.server.on('upgrade',(_req,socket)=>socket.destroy());this.server.on('clientError',(_err,socket)=>socket.destroy());this.server.on('connection',socket=>this.track(socket));this.server.maxConnections=96;this.server.headersTimeout=10000;this.server.requestTimeout=30000;this.server.keepAliveTimeout=5000;}
 track(socket){if(this.sockets.size>=192){socket.destroy();return;}this.sockets.add(socket);socket.on('error',()=>{});socket.once('close',()=>this.sockets.delete(socket));}
 authenticate(req){const given=Buffer.from(req.headers['proxy-authorization']||''),wanted=Buffer.from(this.authorization);return given.length===wanted.length&&crypto.timingSafeEqual(given,wanted);}
 event(code){if(this.logFile)boundedLog(this.logFile,{at:new Date().toISOString(),stage:'egress',error_code:/^[a-z_]+$/.test(code||'')?code:'network_interrupted'});}
 async target(value){
  const policy=await this.policy();let parsed;try{parsed=new URL(value);}catch{reject('invalid_url');}
  if(!['http:','https:'].includes(parsed.protocol)||parsed.username||parsed.password)reject('destination_protocol_forbidden');
  if(policy.origins?.length&&!policy.origins.includes(parsed.origin)&&!policy.privateOrigins?.includes(parsed.origin))reject('destination_origin_forbidden');
  const upstream=await this.upstream(value);if(policy.profile==='publication-business-v1')await this.policy();let lookup=this.lookup;
  if(!lookup&&upstream&&!policy.allowPrivateFixture&&!policy.privateOrigins?.includes(parsed.origin)){
   this.proxyDNS??=new (require('./proxy-dns.cjs').ProxyDNS)({region:this.resolverRegion});lookup=host=>this.proxyDNS.lookup(host,upstream);lookup.proxyDNS=true;
  }
  const target={...await destination(value,policy,lookup),upstream};if(policy.profile==='publication-business-v1'){await this.policy();this.businessTargets??=new WeakSet();this.businessTargets.add(target);}return target;
 }
 async dial(target){const business=this.businessTargets?.has(target)===true;if(business)await this.policy();const socket=await tunnel(target,target.upstream);try{if(business)await this.policy();this.track(socket);return socket;}catch(e){socket.destroy();throw e;}}
 async connect(req,client,head){if(!this.authenticate(req)){client.end('HTTP/1.1 407 Proxy Authentication Required\r\nProxy-Authenticate: Basic realm="APIS"\r\nContent-Length: 0\r\n\r\n');return;}let remote;try{
  if(!/^(\[[0-9a-fA-F:]+\]|[^\s/:?#@]+):[0-9]+$/.test(req.url))reject('destination_protocol_forbidden');const target=await this.target('https://'+req.url+'/');remote=await this.dial(target);if(client.destroyed){remote.destroy();return;}client.write('HTTP/1.1 200 Connection Established\r\n\r\n');if(head.length)remote.write(head);client.pipe(remote);remote.pipe(client);client.once('close',()=>remote.destroy());remote.once('close',()=>client.destroy());remote.resume();
 }catch(e){this.event(e.code);remote?.destroy();client.end('HTTP/1.1 502 Bad Gateway\r\nContent-Length: 0\r\n\r\n');}}
 async request(req,res){if(!this.authenticate(req)){res.writeHead(407,{'Proxy-Authenticate':'Basic realm="APIS"'});res.end();return;}try{
  const target=await this.target(req.url);if(target.url.protocol!=='http:')reject('destination_protocol_forbidden');const socket=await this.dial(target);if(req.destroyed||res.destroyed){socket.destroy();return;}const headers={...req.headers,host:target.url.host};delete headers['proxy-authorization'];delete headers['proxy-connection'];headers.connection='close';
  const agent=new http.Agent({keepAlive:false});agent.createConnection=()=>socket;
  const outgoing=http.request({method:req.method,host:target.address,port:target.port,path:target.url.pathname+target.url.search,headers,agent},response=>{res.writeHead(response.statusCode,response.headers);response.pipe(res);});outgoing.on('error',()=>{this.event('network_interrupted');res.destroy();});req.once('aborted',()=>outgoing.destroy());res.once('close',()=>{outgoing.destroy();agent.destroy();});req.pipe(outgoing);socket.resume();
 }catch(e){this.event(e.code);res.writeHead(502);res.end();}}
 async start(){await new Promise((resolve,rejectPromise)=>{this.server.once('error',rejectPromise);this.server.listen(0,'127.0.0.1',resolve);});return {server:'http://127.0.0.1:'+this.server.address().port,username:'apis',password:this.password,bypass:'<-loopback>'};}
 async close(){for(const socket of this.sockets)socket.destroy();if(this.server.listening)await new Promise(r=>this.server.close(r));}
}
async function systemProxy(){const {spawn}=require('node:child_process'),path=require('node:path');return new Promise((resolve,rejectPromise)=>{const child=spawn('python',[path.join(__dirname,'system-proxy.py')],{windowsHide:true,stdio:['ignore','pipe','ignore']});let text='';const timer=setTimeout(()=>{child.kill();rejectPromise(new SecurityError('system_proxy_configuration_unavailable'));},5000);child.stdout.on('data',b=>{text+=b;if(text.length>8192)child.kill();});child.once('error',()=>{clearTimeout(timer);rejectPromise(new SecurityError('system_proxy_configuration_unavailable'));});child.once('exit',code=>{clearTimeout(timer);try{const result=JSON.parse(text);if(code||result.error_code)throw Error();resolve(result.proxy);}catch{rejectPromise(new SecurityError('system_proxy_configuration_unavailable'));}});});}
async function accountGuard(account,{proxy,fixture=false,logFile,systemResolver}={}){
 let fixed=null;if(proxy?.server){const u=new URL(proxy.server);if(proxy.username){u.username=encodeURIComponent(proxy.username);u.password=encodeURIComponent(proxy.password||'');}fixed=u.href;}
 const guard=new EgressGuard({logFile,resolverRegion:account.proxyRegion||"",policy:()=>account.networkPolicy?account.networkPolicy():{allowPrivateFixture:fixture},upstream:async url=>account.proxy?.system?(systemResolver?systemResolver(url):systemProxy()):fixed});
 return {guard,proxy:await guard.start()};
}
module.exports={EgressGuard,publicIP,destination,tunnel,accountGuard};
