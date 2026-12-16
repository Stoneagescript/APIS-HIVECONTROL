'use strict';
const crypto=require('node:crypto'),fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {isDeepStrictEqual}=require('node:util');
const {atomic}=require('./standard-policy.cjs');
const {OPS,schema}=require('./agent-api.cjs');
const hash=value=>crypto.createHash('sha256').update(value).digest('hex');
const locationHash=dir=>hash(fs.realpathSync.native(dir).toLowerCase());
const pathName='/api/agent/mcp';
const permitted=(principal,op)=>principal.operations.includes('*')||principal.operations.includes(op);

function visible(service,principal,tools){
  // Never infer renderer recovery authorization from ordinary page reads.
  // Inserted only inside visible(). Discovery is advisory. API commands revalidate independently.
  const profile=require('./standard-policy.cjs').businessAuthorization;
  let fresh;
  try{fresh=service.security.validatePrincipal(principal);}
  catch(error){if(error.code==='credential_changed')return [];throw error;}
  if(profile.profile(principal)!==profile.profile(fresh))return [];
  principal=fresh;
  try{require('./standard-policy.cjs').dyRetry.matches(principal);}catch{return [];}
  if(profile.profile(principal)){
    if(/^DY[0-9]+-upload-retry-/i.test(principal.label))return [];
    const policy=service.security.load();
    const now=Date.now();
    const unique=new Map();
    for(const g of policy.grants){
      if(!profile.profile(g)||!profile.isActive(g,now)||g.principal_id!==principal.id||
          g.accounts[0]!==principal.accounts[0]||typeof g.id!=='string'||!g.id.trim())continue;
      const scope=[g.id,g.task_id,g.epoch,g.binding_revision,g.publication_ids[0]];
      for(const op of g.operations){
        const key=JSON.stringify([...scope,op]);
        unique.set(key,unique.has(key)?null:{op,g});
      }
    }
    const granted=new Set();
    for(const row of unique.values()){
      if(row&&tools[row.op]?.grants.every(action=>row.g.operations.includes(action)))granted.add(row.op);
    }
    return Object.keys(OPS).filter(op=>{
      if(!profile.OPS.includes(op)||!tools[op].permissions.every(need=>permitted(principal,need)))return false;
      return profile.GLOBAL.includes(op)||granted.has(op);
    });
  }
  const current=service.security.load();
  const grants=current.grants.filter(g=>g.principal_id===principal.id&&!g.revoked&&Date.parse(g.expiresAt)>Date.now());
  const authorized=op=>{
    if(!permitted(principal,op))return false;
    if(op.startsWith('account.')&&op.includes('_renderer')&&!permitted(principal,'page.read'))return false;
    if(['account.create','account.import'].includes(op)&&!principal.accounts.includes('*'))return false;
    const {permissions,grants:required}=tools[op];
    if(!permissions.every(k=>permitted(principal,k)))return false;
    if(!required.length)return true;
    return grants.some(g=>g.accounts.some(a=>(principal.accounts.includes('*')||principal.accounts.includes(a))&&
      required.every(action=>grants.some(other=>other.task_id===g.task_id&&other.accounts.includes(a)&&
        other.operations.includes(action)&&(action!=='publish.submit_once'||other.publication_ids.length>0)))));
  };
  return Object.keys(OPS).filter(authorized);
}

function register(service){
  const raw=fs.readFileSync(path.join(__dirname,'agent-mcp','catalog.json.gz'));
  const catalog=JSON.parse(require('node:zlib').gunzipSync(raw,{maxOutputLength:2*1024*1024}));
  if(catalog.apiVersion!==1||!isDeepStrictEqual(catalog.operations,OPS)||
      !isDeepStrictEqual(catalog.schema,schema())||Object.keys(OPS).some(op=>!Object.hasOwn(catalog.tools,op))){
    throw Error('mcp_catalog_mismatch');
  }
  // Discovery needs only the access rules after validating the full catalog.
  const access=Object.fromEntries(Object.entries(catalog.tools).map(([op,{permissions,grants}])=>[op,{permissions,grants}]));
  // Only the public key goes to disk. It changes at every APIS process start.
  const {privateKey,publicKey}=crypto.generateKeyPairSync('ed25519');
  const route={protocol:1,candidate:catalog.version,apiVersion:1,catalogSha256:hash(raw),
    worker:os.hostname(),port:service.port,pid:process.pid,root:locationHash(service.root),
    runtime:locationHash(path.resolve(__dirname,'../../..')),
    publicKey:publicKey.export({type:'spki',format:'der'}).toString('base64')};
  const bytes=JSON.stringify(route);
  atomic(path.join(service.root,'agent-mcp-route.json'),route);
  return function handle(req,send){
    if(req.method!=='GET'||req.headers.origin||req.headers['content-length']||req.headers['transfer-encoding']){
      return send(403,{error_code:'invalid_mcp_discovery'});
    }
    const challenge=req.headers['x-apis-challenge'];
    if(challenge!==undefined){
      if(!/^[0-9a-f]{64}$/.test(challenge)||req.headers.authorization)return send(400,{error_code:'invalid_mcp_challenge'});
      const proof=crypto.sign(null,Buffer.from('APIS-MCP-v1\n'+challenge+'\n'+bytes),privateKey);
      return send(200,{signature:proof.toString('base64')});
    }
    try{
      const match=/^Bearer ([a-zA-Z0-9_-]+)$/.exec(req.headers.authorization||'');
      const principal=service.security.authenticate(match?.[1]);
      return send(200,{protocol:1,apiVersion:route.apiVersion,worker:route.worker,pid:route.pid,
        catalogSha256:route.catalogSha256,principal:principal.id,operations:visible(service,principal,access)});
    }catch{return send(401,{error_code:'credential_unavailable'});}
  };
}
module.exports={register,pathName,visible};
