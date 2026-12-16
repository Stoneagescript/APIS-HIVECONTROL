'use strict';
const fs = require('node:fs');
const crypto = require('node:crypto');
const {DatabaseSync} = require('node:sqlite');

const fieldSets = {
  'page.read': ['max_chars','exact_text','editor_structure_selector','paragraph_selector'],
  'network.status': [], 'resources.status': [], 'login.status': [], 'publish.status': ['publication_id'],
  'workflow.fill_topics': ['sdk_sha256'],
};
const packages = {
  'page-diagnose': ['page.read','network.status','resources.status','login.status','publish.status'],
  'work-collection': ['page.read','publish.status'],
  'topic-fill': ['page.read','workflow.fill_topics'],
};
const sha = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const fail = msg => { throw Error(msg); };
const check = (ok,msg) => { if(!ok) fail(msg); };
const plain = v => v !== null && typeof v==='object' && !Array.isArray(v) &&
  [null,Object.prototype].includes(Object.getPrototypeOf(v));
const exact = (v,keys) => plain(v) && Object.keys(v).sort().join('|')===keys.slice().sort().join('|') &&
  keys.every(k=>Object.hasOwn(v,k));
const safeKey = k => typeof k==='string' && /^[a-z][a-z0-9_]{0,63}$/.test(k) && !['constructor','prototype','__proto__'].includes(k);
const ver = v => typeof v==='string' && /^(0|[1-9]\d{0,6})\.(0|[1-9]\d{0,6})\.(0|[1-9]\d{0,6})$/.test(v);
const newer = (a,b) => { const x=a.split('.').map(Number),y=b.split('.').map(Number);
  for(let i=0;i<3;i++)if(x[i]!==y[i])return x[i]>y[i]; return false; };
function validateArg(k,v){
  if(k==='sdk_sha256')return typeof v==='string' && /^[0-9a-f]{64}$/.test(v);
  if(k==='max_chars')return Number.isSafeInteger(v)&&v>=100&&v<=100000;
  if(typeof v!=='string')return false;
  if(k==='method')return ['dom','pointer'].includes(v);
  return (k==='text'||v.length>0) && v.length<=(k==='text'?100000:k==='publication_id'?100:2000);
}
function validatePack(p){
  check(exact(p,['name','steps','version']) && Object.hasOwn(packages,p.name) && ver(p.version) &&
    Array.isArray(p.steps) && p.steps.length>=1 && p.steps.length<=32,'invalid_pack');
  const ids=new Set();
  for(const s of p.steps){
    const projection=Object.hasOwn(s,'projection');
    const keys=projection?['args','id','operation','projection']:['args','id','operation'];
    check(exact(s,keys) && safeKey(s.id) && !ids.has(s.id) &&
      packages[p.name].includes(s.operation) && plain(s.args),'invalid_step'); ids.add(s.id);
    if(projection)check(p.name==='work-collection' && s.operation==='page.read' && validProjection(s.projection),'invalid_projection');
    for(const [k,v] of Object.entries(s.args))check(fieldSets[s.operation].includes(k) &&
      (exact(v,['input']) ? k!=='sdk_sha256' && safeKey(v.input) : validateArg(k,v)),'invalid_argument');
    const required={'publish.status':['publication_id'],'workflow.fill_topics':['sdk_sha256']}[s.operation]||[];
    check(required.every(k=>Object.hasOwn(s.args,k)),'missing_argument');
  }
}
function validProjection(p){
  if(p?.schema===2){
    const parser=p.parser;
    return exact(p,['schema','action_labels','metrics','parser'])&&
      exact(parser,['format','bytes','sha256','approval'])&&parser.format==='apis-metric-step-v1'&&
      typeof parser.bytes==='string'&&parser.bytes.length<=800&&
      typeof parser.sha256==='string'&&/^[a-f0-9]{64}$/.test(parser.sha256)&&
      typeof parser.approval==='string'&&/^[A-Za-z0-9+/]{86}==$/.test(parser.approval)&&
      validProjection({schema:1,action_labels:p.action_labels,metrics:p.metrics});
  }
  const labels=a=>Array.isArray(a)&&a.length>=1&&a.length<=4&&new Set(a).size===a.length&&
    a.every(s=>typeof s==='string'&&/^[\u3400-\u9fffA-Za-z0-9 ]{1,24}$/u.test(s)&&s.trim()===s);
  if(!exact(p,['schema','action_labels','metrics'])||p.schema!==1||!labels(p.action_labels)||!plain(p.metrics))return false;
  const fields=Object.entries(p.metrics);
  if(!fields.length||fields.some(([k,a])=>!['views','likes','comments','shares','saves'].includes(k)||!labels(a)))return false;
  const all=[...p.action_labels,...fields.flatMap(([,a])=>a)];
  return new Set(all).size===all.length;
}
function openRegistry({database,trustFile,trustSha256,interactive=false}){
  const pem=fs.readFileSync(trustFile);check(sha(pem)===trustSha256,'trust_root_mismatch');
  const key=crypto.createPublicKey(pem);check(key.asymmetricKeyType==='ed25519','wrong_key_type');
  const db=new DatabaseSync(database);
  function classify(error,before){
    if(interactive&&error.code==='ERR_SQLITE_ERROR'){
      const code=error.errcode&255;
      if(before&&(code===5||code===6))return Object.assign(Error('registry_write_busy'),{beforeWrite:true});
      if(code===13)return Error('registry_storage_full');
    }
    return error;
  }
  try{db.exec(`PRAGMA busy_timeout=${interactive?0:10000};PRAGMA journal_mode=WAL;PRAGMA synchronous=FULL;
    CREATE TABLE IF NOT EXISTS packages(name TEXT,version TEXT,payload TEXT NOT NULL,signature TEXT NOT NULL,withdrawn INTEGER NOT NULL DEFAULT 0,PRIMARY KEY(name,version));
    CREATE TABLE IF NOT EXISTS heads(name TEXT PRIMARY KEY,version TEXT NOT NULL,generation INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS changes(name TEXT,generation INTEGER,command TEXT NOT NULL,signature TEXT NOT NULL,PRIMARY KEY(name,generation));
    CREATE TABLE IF NOT EXISTS pins(name TEXT,task TEXT,version TEXT NOT NULL,PRIMARY KEY(name,task));
    CREATE TABLE IF NOT EXISTS contexts(name TEXT,task TEXT,digest TEXT NOT NULL,PRIMARY KEY(name,task));
    CREATE TABLE IF NOT EXISTS executions(name TEXT,task TEXT,step TEXT,rid TEXT UNIQUE NOT NULL,arg_hash TEXT NOT NULL,state TEXT NOT NULL,PRIMARY KEY(name,task,step));`);
  }catch(e){db.close();throw classify(e,true);}
  function tx(fn){
    try{db.exec('BEGIN IMMEDIATE');}catch(e){throw classify(e,true);}
    try{const r=fn();db.exec('COMMIT');return r;}
    catch(e){
      // SQLITE_FULL can roll back the transaction itself. Do not replace
      // the actual error with "cannot rollback" or repeat a committed write.
      if(db.isTransaction!==false)db.exec('ROLLBACK');
      throw classify(e,false);
    }
  }
  const one=(s,...a)=>db.prepare(s).get(...a),run=(s,...a)=>db.prepare(s).run(...a);
  function decode(e){
    check(exact(e,['payload','signature']) && typeof e.payload==='string' && Buffer.byteLength(e.payload)<=256*1024 &&
      typeof e.signature==='string' && /^[A-Za-z0-9+/]{86}==$/.test(e.signature) &&
      crypto.verify(null,Buffer.from(e.payload),key,Buffer.from(e.signature,'base64')),'invalid_signed_envelope');
    return JSON.parse(e.payload);
  }
  function getPack(name,version,document=false){
    const r=one('SELECT * FROM packages WHERE name=? AND version=?',name,version);
    check(r,'unknown_version');check(r.withdrawn===0,'workpack_withdrawn');
    const m=decode({payload:r.payload,signature:r.signature});validatePack(m.pack);
    check(m.action==='activate' && m.pack.name===name && m.pack.version===version,'damaged_package');
    return document?m:m.pack;
  }
  function change(action,envelope){
    const m=decode(envelope),activate=action==='activate';
    const fields=activate?['schema','action','generation','pack']:['schema','action','generation','name','target'];
    if(activate && Object.hasOwn(m,'retirePrevious')){
      fields.push('retirePrevious');check(m.retirePrevious===true,'invalid_retirement');
    }
    check(exact(m,fields) &&
      m.schema===1 && m.action===action && Number.isSafeInteger(m.generation) && m.generation>0,'invalid_change');
    if(activate)validatePack(m.pack);
    const name=activate?m.pack.name:m.name,version=activate?m.pack.version:m.target;
    check(Object.hasOwn(packages,name)&&ver(version),'invalid_target');
    return tx(()=>{
      const head=one('SELECT * FROM heads WHERE name=?',name);
      check(m.generation===(head?.generation||0)+1,'generation_conflict');
      if(activate){
        for(const row of db.prepare('SELECT version FROM packages WHERE name=?').all(name))check(newer(version,row.version),'version_not_newer');
        if(m.retirePrevious===true)run('UPDATE packages SET withdrawn=1 WHERE name=? AND withdrawn=0',name);
        run('INSERT INTO packages(name,version,payload,signature) VALUES(?,?,?,?)',name,version,envelope.payload,envelope.signature);
      }else{
        check(head&&newer(head.version,version),'invalid_rollback');getPack(name,version);
        run('UPDATE packages SET withdrawn=1 WHERE name=? AND version=?',name,head.version);
      }
      run('INSERT OR REPLACE INTO heads VALUES(?,?,?)',name,version,m.generation);
      run('INSERT INTO changes VALUES(?,?,?,?)',name,m.generation,envelope.payload,envelope.signature);
      return {name,version,generation:m.generation};
    });
  }
  function pin(name,task,expectedVersion=null,inspect){
    check(Object.hasOwn(packages,name)&&typeof task==='string'&&/^[A-Za-z0-9_.:-]{1,128}$/.test(task),'invalid_task');
    return tx(()=>{
      const row=one('SELECT version FROM pins WHERE name=? AND task=?',name,task)||one('SELECT version FROM heads WHERE name=?',name);
      check(row,'no_active_package');
      check(expectedVersion===null || row.version===expectedVersion,'registered_version_changed');
      const signed=getPack(name,row.version,true);
      if(inspect)inspect(signed.pack.steps.filter(step=>!one(
        'SELECT 1 FROM executions WHERE name=? AND task=? AND step=?',name,task,step.id)),signed); 
      run('INSERT OR IGNORE INTO pins VALUES(?,?,?)',name,task,row.version);return {name,taskId:task,version:row.version};
    });
  }
  async function execute({name,taskId,context,input={},requestIds={},dispatch,expectedVersion=null}){
    check(typeof dispatch==='function'&&plain(input)&&plain(requestIds),'invalid_invocation');
    const pinned=pin(name,taskId,expectedVersion),pack=getPack(name,pinned.version);
    // Only the trusted host constructs context. Hash identifiers, never credential values.
    const binding=sha(JSON.stringify(['account','task','epoch','principal','publication','revision']
      .map(k=>context?.[k]??null)));
    tx(()=>{
      run('INSERT OR IGNORE INTO contexts VALUES(?,?,?)',name,taskId,binding);
      check(one('SELECT digest FROM contexts WHERE name=? AND task=?',name,taskId).digest===binding,'original_context_changed');
    });
    const plans=pack.steps.map(step=>{
      const args=Object.create(null);
      for(const [k,v] of Object.entries(step.args)){
        if(plain(v))check(Object.hasOwn(input,v.input),'missing_input');
        const value=plain(v)?input[v.input]:v;check(validateArg(k,value),'invalid_input');args[k]=value;
      }
      const rid=requestIds[step.id];
      if(rid!==undefined)check(typeof rid==='string'&&/^[0-9a-f]{32}$/.test(rid),'invalid_request_id');
      if(step.operation==='workflow.fill_topics')check(rid,'original_write_request_required');
      return {step,args,rid};
    });
    const steps=[];
    for(const {step,args,rid} of plans){
      const intent=tx(()=>{
        getPack(name,pinned.version);
        const old=one('SELECT * FROM executions WHERE name=? AND task=? AND step=?',name,taskId,step.id);
        const argHash=sha(JSON.stringify(args));
        if(old){check(old.arg_hash===argHash&&(!rid||rid===old.rid),'original_request_changed');
          check(old.state==='completed','reconcile_original_request');return {rid:old.rid,done:true};}
        const request=rid||crypto.randomBytes(16).toString('hex');
        run('INSERT INTO executions VALUES(?,?,?,?,?,?)',name,taskId,step.id,request,argHash,'intent');
        return {rid:request,done:false};
      });
      if(intent.done){steps.push({id:step.id,requestId:intent.rid,status:'completed',reused:true});continue;}
      const reply=await dispatch({operation:step.operation,args,stepId:step.id,requestId:intent.rid,
        ...(step.projection?{projection:step.projection}:{})},context);
      check(reply?.status==='completed'&&reply.request_id===intent.rid,'reconcile_original_request');
      tx(()=>run("UPDATE executions SET state='completed' WHERE name=? AND task=? AND step=? AND rid=? AND state='intent'",name,taskId,step.id,intent.rid));
      steps.push({id:step.id,requestId:intent.rid,status:'completed',reply});
    }
    return {...pinned,steps};
  }
  function preview(env,inspect){
    const m=decode(env);
    check(m.schema===1 && ['activate','rollback'].includes(m.action),'invalid_change');
    const signed=m.action==='activate'?m:getPack(m.name,m.target,true);
    const pack=signed.pack;
    validatePack(pack);
    const head=one('SELECT generation FROM heads WHERE name=?',pack.name);
    check(m.generation===(head?.generation||0)+1,'generation_conflict');
    if(m.action==='activate'){
      const keys=['schema','action','generation','pack'];
      if(Object.hasOwn(m,'retirePrevious')){
        keys.push('retirePrevious');
        check(m.retirePrevious===true,'invalid_retirement');
      }
      check(exact(m,keys),'invalid_change');
      for(const row of db.prepare('SELECT version FROM packages WHERE name=?').all(pack.name))
        check(newer(pack.version,row.version),'version_not_newer');
    }
    if(inspect)inspect(pack,signed);
    return {name:pack.name,version:pack.version,generation:m.generation,action:m.action};
  }
  function head(name){
    const row=one('SELECT name,version,generation FROM heads WHERE name=?',name);
    if(row)getPack(row.name,row.version);
    return row;
  }
  function plan(name,version,input){
    const pack=getPack(name,version);
    return pack.steps.map(step=>{
      const args=Object.create(null);
      for(const [k,v] of Object.entries(step.args)){
        if(plain(v))check(Object.hasOwn(input,v.input),'missing_input');
        args[k]=plain(v)?input[v.input]:v;
        check(validateArg(k,args[k]),'invalid_input');
      }
      return {...step,args};
    });
  }
  // A completed dispatch belongs to the original version even after its child exits.
  function settle(name,task,version,context,step,reply){
    const binding=sha(JSON.stringify(['account','task','epoch','principal','publication','revision'].map(k=>context[k]??null)));
    check(reply?.status==='completed'&&reply.request_id===step.requestId,'reconcile_original_request');
    return tx(()=>{
      const entry=one('SELECT * FROM executions WHERE name=? AND task=? AND step=?',name,task,step.stepId);
      check(entry && entry.rid===step.requestId && entry.arg_hash===sha(JSON.stringify(step.args)) &&
        one('SELECT digest FROM contexts WHERE name=? AND task=?',name,task)?.digest===binding &&
        one('SELECT version FROM pins WHERE name=? AND task=?',name,task)?.version===version,'original_context_changed');
      if(entry.state==='completed')return;
      check(entry.state==='intent','reconcile_original_request');
      check(run("UPDATE executions SET state='completed' WHERE name=? AND task=? AND step=? AND rid=? AND state='intent'",
        name,task,step.stepId,step.requestId).changes===1,'reconcile_original_request');
    });
  }
  return {preview,head,plan,settle,names:()=>db.prepare('SELECT name FROM heads').all().map(r=>r.name),
    activate:e=>change('activate',e),rollback:e=>change('rollback',e),pin,run:execute,
    close:()=>db.close()};
}
module.exports={openRegistry};
