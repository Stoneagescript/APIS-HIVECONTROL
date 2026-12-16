const http=require('node:http'),{diagnostic}=require('./diagnostics.cjs');
module.exports=async function start(service,port){
 const server=http.createServer(async(req,res)=>{
  res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('Referrer-Policy','no-referrer');res.setHeader('X-Frame-Options','DENY');res.setHeader('Cache-Control','no-store');
  const send=(code,value)=>{if(res.destroyed||res.writableEnded)return;res.writeHead(code,{'Content-Type':'application/json; charset=utf-8'});res.end(JSON.stringify(value));};
  if(req.headers.host!==`127.0.0.1:${service.port}`||req.headers.origin&&req.headers.origin!==`http://127.0.0.1:${service.port}`){send(403,{error_code:'origin_rejected'});return;}
  if(req.url==='/api/agent/mcp'){
    if(!service.mcpDiscovery)return send(503,{error_code:'mcp_unavailable'});
    return service.mcpDiscovery(req,send);
  }
  if(req.url==='/'&&req.method==='GET'){send(200,{product:'APIS',version:'0.5.7',interface:'Use the APIS desktop window or an individually provisioned Agent API credential. Anonymous token bootstrap and legacy endpoints are disabled.'});return;}
  if(!['/api/agent/command','/api/agent/schema','/api/updates'].includes(req.url)){send(410,{error_code:'legacy_endpoint_disabled'});return;}
  let principal;
  try{const auth=req.headers.authorization||'';principal=service.security.authenticate(auth.startsWith('Bearer ')?auth.slice(7):null);}catch(e){send(401,{status:'rejected',...diagnostic(e)});return;}
  try{
   if(req.url==='/api/agent/schema'&&req.method==='GET'){service.security.permits(principal,'capabilities');send(200,require('./agent-api.cjs').schema());return;}
   if(req.method!=='POST'){send(405,{error_code:'method_not_allowed'});return;}
   const chunks=[];let bytes=0;for await(const b of req){bytes+=b.length;if(bytes>2*1024*1024){send(413,{error_code:'input_too_large'});req.destroy();return;}chunks.push(b);}
   const body=JSON.parse(Buffer.concat(chunks).toString('utf8'));
   if(req.url==='/api/updates'){service.security.permits(principal,'updates.manage');if(req.headers.origin)throw Object.assign(Error(),{code:'origin_rejected'});if(!service.updateControl)throw Object.assign(Error(),{code:'update_bridge_unavailable'});const scoped={...body};if(body.lease_id){if(!/^[a-zA-Z0-9_-]{8,100}$/.test(body.lease_id))throw Object.assign(Error(),{code:'invalid_update_lease'});scoped.lease_id=require('node:crypto').createHash('sha256').update(principal.id+'\0'+body.lease_id).digest('hex');}send(200,await service.updateControl.command(scoped));return;}
   const result=await service.agent.command(body,principal);if(result.retry_after)res.setHeader('Retry-After',String(result.retry_after));send(['rate_limited','queue_full'].includes(result.error_code)?429:200,result);
  }catch(e){send(400,{status:'rejected',...diagnostic(e)});}
 });
 server.requestTimeout=10000;server.headersTimeout=10000;server.keepAliveTimeout=3000;server.maxConnections=32;server.maxRequestsPerSocket=50;service.server=server;
 await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(port,'127.0.0.1',()=>{service.port=server.address().port;resolve();});});service.nodes.start();
 try{service.mcpDiscovery=require('./mcp-route.cjs').register(service);}
 catch{service.mcpDiscovery=null;service.mcpStartError='mcp_unavailable';}
 return `http://127.0.0.1:${service.port}`;
};
