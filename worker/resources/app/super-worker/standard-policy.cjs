'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {hash,SecurityError,reject,dyRetry,rendererRecovery,ledgerCapacity}=require('./security-store.cjs');
function rawAtomic(file,value,maxBytes=8*1024*1024){
 const raw=JSON.stringify(value),size=Buffer.byteLength(raw);
 if(size>maxBytes)reject('storage_capacity');
 const temp=file+'.'+crypto.randomUUID()+'.tmp';
 let fd,created=false;
 try{
  fd=fs.openSync(temp,'wx',0o600);
  created=true;
  fs.writeFileSync(fd,raw);
  fs.fsyncSync(fd);
  if(fs.fstatSync(fd).size!==size)throw Error('short_write');
  fs.closeSync(fd);
  fd=undefined;
  // A Windows reader may briefly deny replacement. Retry only the same
  // flushed file, under the existing lock. Never replay a business action.
  for(let attempt=0;;attempt++){
   try{fs.renameSync(temp,file);break;}catch(err){
    if(process.platform!=='win32'||attempt>=3||!['EBUSY','EPERM','EACCES'].includes(err.code))throw err;
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,8<<attempt);
   }
  }
 }catch(e){
  if(fd!==undefined)try{fs.closeSync(fd);}catch{}
  if(created)try{fs.unlinkSync(temp);}catch{}
  if(process.env.APIS_NATIVE_TEST==='1')console.error('isolated store error',e.syscall||'write',e.code||'short_write');
  reject(['ENOSPC','EDQUOT'].includes(e.code)?'storage_full':'storage_write_failed');
 }
}
function atomic(file,value,maxBytes=8*1024*1024){if(path.basename(file)==='security-policy.json')return module.exports.businessAuthorization.writePolicy(file,value,()=>rawAtomic(file,value,maxBytes));return rawAtomic(file,value,maxBytes);}
class SecurityStore{
 constructor(root){this.file=path.join(root,'security-policy.json');fs.mkdirSync(root,{recursive:true});if(!fs.existsSync(this.file))atomic(this.file,{schema:1,credentials:[],grants:[],createdAt:new Date().toISOString()});}
 load(){let data,raw;try{if(fs.statSync(this.file).size>8*1024*1024)reject('security_store_capacity');raw=fs.readFileSync(this.file);data=JSON.parse(raw.toString('utf8'));}catch{reject('security_store_unavailable');}module.exports.businessAuthorization.validatePolicy(data);return module.exports.businessAuthorization.rememberRead(this.file,data,raw);}
 issue({label,operations,accounts,expiresAt,mediaRoots=[],origins=[],privateOrigins=[]}){
  const d=this.load(),now=Date.now(),end=Date.parse(expiresAt);if(typeof label!=='string'||!label.trim()||label.length>80||!Number.isFinite(end)||end<=now||end>now+30*86400000)reject('credential_spec_invalid');
  for(const list of [operations,accounts,mediaRoots,origins,privateOrigins])if(!Array.isArray(list)||list.length>200||list.some(x=>typeof x!=='string'||!x||x.length>2048))reject('credential_spec_invalid');
  if(!operations.length||!accounts.length||d.credentials.length>=1000)reject('credential_spec_invalid');
  for(const root of mediaRoots)if(!path.isAbsolute(root)||!fs.statSync(root).isDirectory())reject('media_root_invalid');
  for(const origin of [...origins,...privateOrigins]){const u=new URL(origin);if(!['http:','https:'].includes(u.protocol)||u.origin!==origin||u.username||u.password)reject('origin_invalid');}
  const id=crypto.randomUUID(),token='apis1_'+id+'_'+crypto.randomBytes(32).toString('base64url');
  const principal={id,label,operations:[...new Set(operations)],accounts:[...new Set(accounts)],expiresAt:new Date(end).toISOString(),mediaRoots:mediaRoots.map(p=>fs.realpathSync(p)),origins,privateOrigins,revoked:false};
  d.credentials.push({...principal,tokenHash:hash(token)});atomic(this.file,d);return {principal,token};
 }
 revoke(id){const d=this.load(),p=d.credentials.find(p=>p.id===id);if(!p)reject('credential_not_found');p.revoked=true;atomic(this.file,d);return {id,revoked:true};}
 authenticate(token){if(typeof token!=='string'||token.length>200)reject('authentication_required');const digest=hash(token),p=this.load().credentials.find(p=>p.tokenHash===digest);return this.validatePrincipal(p);}
 networkPolicy(p,r,scope){if(module.exports.businessAuthorization.profile(p)){p=this.validatePrincipal(p);if(!scope?.command||!scope.grant_id)reject('business_network_scope_required');const c=scope.command,g=this.requireGrant(p,c);if(g.id!==scope.grant_id||c.account_id!==r.id||c.binding_revision!==(r.revision||1)||r.hive_owner?.principal_id!==p.id||r.hive_owner.task_id!==c.task_id||r.hive_owner.epoch!==c.epoch||r.automationPaused||r.loginPending)reject('business_network_scope_changed');return p;}return this.validatePrincipal(p);}
 validatePrincipal(p){if(!p)reject('authentication_required');const current=this.load().credentials.find(c=>c.id===p.id);if(!current||current.revoked)reject('credential_revoked');
  if(p.operations&&p.profile!==current.profile)reject('credential_changed');if(!module.exports.businessAuthorization.isActive(current))reject('credential_expired');const {tokenHash,...safe}=current;return safe;}
 permits(p,operation,account){p=this.validatePrincipal(p);if(!module.exports.businessAuthorization.profile(p)){if(['account.recover_renderer','account.review_renderer','account.recover_legacy_renderer','account.review_legacy_renderer'].includes(operation))operation='page.read';}if(!p.operations.includes(operation)&&!p.operations.includes('*'))reject('operation_forbidden');if(account&&!p.accounts.includes(account)&&!p.accounts.includes('*'))reject('account_forbidden');return p;}
 authorize(p,c){p=this.permits(p,c.operation,c.account_id);if(module.exports.businessAuthorization.profile(p)){
   if(/^DY[0-9]+-upload-retry-/i.test(p.label))reject('original_install_required');
  }else{if(dyRetry.matches(p)&&c.account_id&&c.operation!=='request.get')dyRetry.scope(this.load(),p,c);}
  module.exports.businessAuthorization.authorize(this,p,c);if(c.operation==='cookies.export'&&(c.args?.format==='json')){if(!p.operations.includes('cookies.export.plaintext'))reject('cookie_plaintext_forbidden');}return p;}
 grant({principal_id,task_id,accounts,operations,expiresAt,publication_ids=[]}){if(module.exports.businessAuthorization.profile(this.load().credentials.find(p=>p.id===principal_id)))reject('business_grant_entry_required');const d=this.load(),p=d.credentials.find(p=>p.id===principal_id);this.validatePrincipal(p);if(typeof task_id!=='string'||!task_id||task_id.length>100||!Array.isArray(accounts)||!accounts.length||!Array.isArray(operations)||!operations.length||!Array.isArray(publication_ids)||!Number.isFinite(Date.parse(expiresAt))||Date.parse(expiresAt)<=Date.now()||Date.parse(expiresAt)>Date.parse(p.expiresAt))reject('grant_spec_invalid');for(const op of operations)this.permits(p,op);for(const id of accounts)if(!p.accounts.includes(id)&&!p.accounts.includes('*'))reject('account_forbidden');if(d.grants.length>=10000)reject('grant_capacity');const g={id:crypto.randomUUID(),principal_id,task_id,accounts,operations,expiresAt,publication_ids,revoked:false};d.grants.push(g);atomic(this.file,d);return g;}
 requireGrant(p,c){if(module.exports.businessAuthorization.profile(p))return module.exports.businessAuthorization.requireGrant(this,p,c);const grants=this.load().grants;const g=grants.find(g=>!g.revoked&&g.principal_id===p.id&&g.task_id===c.task_id&&g.accounts.includes(c.account_id)&&g.operations.includes(c.operation)&&Date.parse(g.expiresAt)>Date.now()&&(!c.args?.authorization_ref||g.id===c.args.authorization_ref)&&(!c.args?.publication_id||g.publication_ids.includes(c.args.publication_id)));if(!g)reject('task_authorization_required');return g;}
 revokeGrant(id){const d=this.load(),g=d.grants.find(g=>g.id===id);if(!g)reject('grant_not_found');g.revoked=true;atomic(this.file,d);return {id,revoked:true};}
 _businessCheckGrant(g){if(module.exports.manualCompletionGuards)module.exports.manualCompletionGuards.grant(this,g,module.exports.manualCompletionReconciliation);}
 _businessWrite(d){atomic(this.file,d);}
 issueBusiness(spec,options){return module.exports.businessAuthorization.issue(this,spec,options);}
 grantBusiness(spec){return module.exports.businessAuthorization.grant(this,spec);}
 inspectAuthorization(p,scope){return module.exports.businessAuthorization.inspect(this,p,scope);}
 list(){const d=this.load();return {credentials:d.credentials.map(({tokenHash,...p})=>p),grants:d.grants};}
}
module.exports={SecurityStore,SecurityError,reject,atomic,hash,dyRetry,rendererRecovery,ledgerCapacity};

module.exports.businessAuthorization=(()=>{const module={exports:{}};
'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const PROFILE='publication-business-v1';
const OPS=['status','capabilities','security.status','authorization.inspect','request.get','account.open','account.close','page.read','page.screenshot','page.navigate','page.click','page.fill','page.press','page.scroll','publish.upload','publish.status','publish.submit_once'];
const GLOBAL=['status','capabilities','security.status','authorization.inspect','request.get'];
const capability=Object.freeze({supported:true,version:1,policy_schema:2,revocable:true,requires_task_grant:true});
const hash=v=>crypto.createHash('sha256').update(typeof v==='string'||Buffer.isBuffer(v)?v:JSON.stringify(v)).digest('hex');
const fail=(code)=>{const e=new Error(code);e.code=code;throw e;};
const string=v=>typeof v==='string'&&v.length>0&&v.length<=200&&!v.includes('*');
const list=(a,max=200)=>Array.isArray(a)&&a.length<=max&&new Set(a).size===a.length&&a.every(string);
function profile(r){return r?.profile===PROFILE;}
function validShape(r){
 if(!r||typeof r.revoked!=='boolean')return false;
 if(r.validity?.kind==='permanent')return profile(r)&&r.expiresAt===null&&allowed(r);
 return (!r.validity||r.validity.kind==='finite')&&typeof r.expiresAt==='string'&&Number.isFinite(Date.parse(r.expiresAt))&&(!profile(r)||allowed(r));
}
function allowed(r){if(!r.principal_id){if(typeof r.label!=='string'||!r.label.trim()||!Array.isArray(r.mediaRoots)||!Array.isArray(r.origins)||!Array.isArray(r.privateOrigins)||[...r.mediaRoots,...r.origins,...r.privateOrigins].some(v=>typeof v!=='string'))return false;for(const origin of [...r.origins,...r.privateOrigins]){try{const u=new URL(origin);if(!['http:','https:'].includes(u.protocol)||u.origin!==origin||u.username||u.password)return false;}catch{return false;}}}return list(r.accounts)&&r.accounts.length===1&&list(r.operations)&&r.operations.length>0&&r.operations.every(o=>OPS.includes(o))&&(!r.principal_id||(string(r.task_id)&&list(r.publication_ids)&&r.publication_ids.length===1&&Number.isSafeInteger(r.epoch)&&r.epoch>0&&Number.isSafeInteger(r.binding_revision)&&r.binding_revision>0));}
function isPermanent(r){return validShape(r)&&r.validity?.kind==='permanent';}
function validAt(r,now){return Number.isFinite(now)&&validShape(r)&&r.revoked===false&&(isPermanent(r)||Date.parse(r.expiresAt)>now);}
function isActive(r,now=Date.now()){return validAt(r,now);}
function validatePolicy(d){
 if(!d||![1,2].includes(d.schema)||!Array.isArray(d.credentials)||!Array.isArray(d.grants))fail('security_store_invalid');
 if(d.schema===2&&(d.authorization_schema!=='publication-business-v1'||!Array.isArray(d.authorization_audit)))fail('security_store_invalid');
 for(const r of [...d.credentials,...d.grants]){if(!validShape(r)||d.schema===1&&(profile(r)||r.validity?.kind==='permanent'))fail('security_store_invalid');}
 const ids=new Set();
 for(const p of d.credentials){
  if(!string(p.id)||ids.has(p.id))fail('security_store_invalid');
  ids.add(p.id);
 }
 for(const g of d.grants){
  const parent=d.credentials.find(p=>p.id===g.principal_id);
  if(parent&&profile(parent)!==profile(g))fail('security_store_invalid');
 }
 for(const g of d.grants.filter(profile)){const p=d.credentials.find(p=>p.id===g.principal_id);if(!p||!profile(p)||!g.accounts.every(x=>p.accounts.includes(x))||!g.operations.every(x=>p.operations.includes(x))||isPermanent(g)&&!isPermanent(p)||!isPermanent(p)&&Date.parse(g.expiresAt)>Date.parse(p.expiresAt))fail('security_store_invalid');}
 return d;
}
function requireGrant(store,p,c){
 p=store.validatePrincipal(p);if(!profile(p))fail('business_profile_required');
 if(!string(c.account_id)||!p.accounts.includes(c.account_id)||!string(c.task_id)||!Number.isSafeInteger(c.epoch)||!Number.isSafeInteger(c.binding_revision))fail('task_authorization_required');
 const matches=store.load().grants.filter(g=>profile(g)&&isActive(g)&&g.principal_id===p.id&&g.task_id===c.task_id&&g.accounts[0]===c.account_id&&g.epoch===c.epoch&&g.binding_revision===c.binding_revision&&g.operations.includes(c.operation)&&(!c.args?.publication_id||g.publication_ids[0]===c.args.publication_id)&&(!c.args?.authorization_ref||g.id===c.args.authorization_ref));
 if(matches.length!==1)fail(matches.length?'task_authorization_ambiguous':'task_authorization_required');return matches[0];
}
function authorize(store,p,c){if(profile(p)&&!GLOBAL.includes(c.operation))return requireGrant(store,p,c);if(profile(p)&&c.account_id&&c.operation==='request.get'&&!p.accounts.includes(c.account_id))fail('account_forbidden');return null;}
const held=new Map(), snapshots=new WeakMap();
function rememberRead(file,value,raw){snapshots.set(value,raw===undefined?fileHash(file):hash(raw));return value;}
function writePolicy(file,value,writer){return withPolicyLock(file,()=>{const before=fileHash(file);if(before!==null&&snapshots.get(value)!==before)fail('policy_cas_conflict');beforeWrite(file);if(value.schema===2){value.authorization_audit.push({action:'policy-write',at:new Date().toISOString(),prior_policy_sha256:before});}const result=writer();afterWrite(file);snapshots.set(value,fileHash(file));return result;});}
function migrationBackup(store,spec){const raw=fs.readFileSync(store.file);if(hash(raw)!==spec.expected_policy_sha256)fail('policy_cas_conflict');const dir=path.join(path.dirname(store.file),'policy-migration-backups');fs.mkdirSync(dir,{recursive:true,mode:0o700});const file=path.join(dir,hash(raw)+'.json');if(fs.existsSync(file)){if(fileHash(file)!==hash(raw))fail('policy_backup_conflict');}else{const fd=fs.openSync(file,'wx',0o600);try{fs.writeFileSync(fd,raw);fs.fsyncSync(fd)}finally{fs.closeSync(fd)}}return file;}
function fileHash(file){try{return hash(fs.readFileSync(file));}catch(e){if(e.code==='ENOENT')return null;throw e;}}
function withPolicyLock(file,fn){
 const key=path.resolve(file);if(held.has(key))return fn();const lock=file+'.writer-lock';let fd;
 try{fd=fs.openSync(lock,'wx',0o600);}catch{fail('policy_writer_busy');}
 const state={before:fileHash(file),nonce:crypto.randomUUID()};held.set(key,state);
 try{fs.writeFileSync(fd,JSON.stringify({schema:1,pid:process.pid,nonce:state.nonce,at:new Date().toISOString(),before:state.before}));fs.fsyncSync(fd);const out=fn();if(out&&typeof out.then==='function')fail('policy_writer_must_be_synchronous');return out;}
 finally{held.delete(key);fs.closeSync(fd);fs.unlinkSync(lock);}
}
function beforeWrite(file){const s=held.get(path.resolve(file));if(!s)fail('policy_writer_lock_required');if(fileHash(file)!==s.before)fail('policy_cas_conflict');}
function afterWrite(file){held.get(path.resolve(file)).before=fileHash(file);}
function validity(v,expiresAt,parent){if(v?.kind==='permanent'){if(expiresAt!==null||parent&&!isPermanent(parent))fail('business_validity_invalid');return {validity:{kind:'permanent'},expiresAt:null};}if(v?.kind!=='finite'||typeof expiresAt!=='string'||!Number.isFinite(Date.parse(expiresAt))||Date.parse(expiresAt)<=Date.now()||Date.parse(expiresAt)>Date.now()+30*86400000||parent&&!isPermanent(parent)&&Date.parse(expiresAt)>Date.parse(parent.expiresAt))fail('business_validity_invalid');return {validity:{kind:'finite'},expiresAt:new Date(Date.parse(expiresAt)).toISOString()};}
function checkedPrincipal(spec){
 if(typeof spec.label!=='string'||!spec.label.trim()||spec.label.length>80||!allowed({...spec,revoked:false})||/^DY[0-9]+-human/i.test(spec.label)||['exact-recovery-maintenance:','manual-completion-review:'].some(s=>spec.label.startsWith(s)))fail('business_spec_invalid');
 for(const a of ['mediaRoots','origins','privateOrigins'])if(!Array.isArray(spec[a])||spec[a].length>200||spec[a].some(x=>typeof x!=='string'||!x||x.length>2048))fail('business_spec_invalid');
 const mediaRoots=spec.mediaRoots.map(p=>{if(!path.isAbsolute(p)||!fs.statSync(p).isDirectory())fail('media_root_invalid');return fs.realpathSync(p)});
 for(const origin of [...spec.origins,...spec.privateOrigins]){let u;try{u=new URL(origin)}catch{fail('origin_invalid')}if(!['https:','http:'].includes(u.protocol)||u.origin!==origin||u.username||u.password)fail('origin_invalid');}
 return {id:crypto.randomUUID(),profile:PROFILE,label:spec.label,accounts:[...spec.accounts],operations:[...spec.operations],mediaRoots,origins:[...spec.origins],privateOrigins:[...spec.privateOrigins],...validity(spec.validity,spec.expiresAt),revoked:false};
}
function checkedGrant(spec,p){const g={id:crypto.randomUUID(),profile:PROFILE,principal_id:p.id,task_id:spec.task_id,accounts:spec.accounts,operations:spec.operations,publication_ids:spec.publication_ids,epoch:spec.epoch,binding_revision:spec.binding_revision,...validity(spec.validity,spec.expiresAt,p),revoked:false};if(!allowed(g)||!g.accounts.every(a=>p.accounts.includes(a))||!g.operations.every(o=>p.operations.includes(o)))fail('business_grant_invalid');return g;}
function preflight(d,spec,store){if((d.authorization_audit||[]).some(x=>x.request_id===spec.request_id))fail('business_request_already_applied');if(!string(spec.request_id)||typeof spec.expected_policy_sha256!=='string'||spec.expected_policy_sha256!==fileHash(store.file))fail('policy_cas_conflict');}
function migrate(d,spec){if(d.schema===2)return null;const a=spec.migration_attestation;if(!a||a.kind!=='local-admin-compatible-writers-v1'||a.legacy_writers_stopped!==true||!Array.isArray(a.runtime_sha256)||!a.runtime_sha256.length||a.runtime_sha256.some(x=>!/^([a-f0-9]{64})$/.test(x))||!/^([a-f0-9]{64})$/.test(a.evidence_sha256||''))fail('policy_migration_attestation_required');d.schema=2;d.authorization_schema=PROFILE;d.authorization_audit=[];return a;}
function audit(d,spec,action,p,gs,migration){d.authorization_audit.push({request_id:spec.request_id,action,at:new Date().toISOString(),principal_id:p.id,grant_ids:gs.map(g=>g.id),input_sha256:hash(spec),migration_attestation:migration||null,prior_policy_sha256:spec.expected_policy_sha256});}
function issue(store,spec,options={}){return withPolicyLock(store.file,()=>{
 const d=store.load();preflight(d,spec,store);if(d.credentials.length>=1000)fail('credential_spec_invalid');const p=checkedPrincipal(spec);if(!Array.isArray(spec.grants)||!spec.grants.length||spec.grants.length>200)fail('business_grant_invalid');const gs=spec.grants.map(g=>checkedGrant(g,p));for(const g of gs)store._businessCheckGrant(g);if(d.grants.length+gs.length>10000)fail('grant_capacity');if(new Set(gs.map(g=>g.task_id+'\0'+g.accounts[0]+'\0'+g.publication_ids[0])).size!==gs.length)fail('business_grant_duplicate');const migration=migrate(d,spec);if(migration)migrationBackup(store,spec);const token='apis1_'+p.id+'_'+crypto.randomBytes(32).toString('base64url');d.credentials.push({...p,tokenHash:hash(token)});d.grants.push(...gs);audit(d,spec,'issue-business',p,gs,migration);validatePolicy(d);
 if(typeof options.protectToken!=='function')fail('protected_token_sink_required');let protectedResult;try{protectedResult=options.protectToken(token,p);if(!protectedResult||typeof protectedResult.then==='function'||typeof protectedResult.protected_token_file!=='string'||typeof protectedResult.rollback!=='function')fail('protected_token_sink_invalid');store._businessWrite(d);return {principal:p,grants:gs,protected_token_file:protectedResult.protected_token_file,policy_schema:2};}catch(e){let onDisk;try{onDisk=JSON.parse(fs.readFileSync(store.file,'utf8'));}catch{}const committed=onDisk?.credentials?.some(v=>v.id===p.id);if(protectedResult&&(!onDisk||committed)){e.code='business_commit_unknown';e.request_id=spec.request_id;e.principal_id=p.id;e.grant_ids=gs.map(g=>g.id);e.protected_token_file=protectedResult.protected_token_file;}else{try{protectedResult?.rollback?.()}catch{e.protected_cleanup_failed=true;}}throw e;}
 });}
function grant(store,spec){return withPolicyLock(store.file,()=>{const d=store.load();preflight(d,spec,store);const p=store.validatePrincipal(d.credentials.find(p=>p.id===spec.principal_id));if(!profile(p))fail('business_profile_required');const g=checkedGrant(spec,p);store._businessCheckGrant(g);if(d.grants.length>=10000)fail('grant_capacity');if(d.grants.some(x=>x.principal_id===p.id&&isActive(x)&&x.task_id===g.task_id&&x.accounts.includes(g.accounts[0])&&x.publication_ids.includes(g.publication_ids[0])&&x.operations.some(o=>g.operations.includes(o))))fail('business_grant_duplicate');const migration=migrate(d,spec);if(migration)migrationBackup(store,spec);d.grants.push(g);audit(d,spec,'grant-business',p,[g],migration);validatePolicy(d);store._businessWrite(d);return g;});}
function inspect(store,p,scope){const d=store.load(),current=d.credentials.find(v=>v.id===p.id);let effective=false,reason;const evaluate=(g)=>{if(!isActive(current))return {effective:false,reason:'principal_inactive'};if(!isActive(g))return {effective:false,reason:'grant_inactive'};if(!profile(current))return {effective:false,reason:'unsupported_finite_inspection'};try{if(GLOBAL.includes(scope?.operation))fail('business_inspection_operation_required');const command={...scope,request_id:'authorization-inspect',args:{publication_id:scope?.publication_id,authorization_ref:g.id}};store.authorize(current,command);const found=requireGrant(store,current,command);return {effective:found.id===g.id,reason:null};}catch(e){return {effective:false,reason:e.code||'authorization_invalid'};}};const rows=d.grants.filter(g=>g.principal_id===p.id&&(!scope?.task_id||g.task_id===scope.task_id)&&(!scope?.account_id||g.accounts.includes(scope.account_id))).map(g=>({...g,...evaluate(g)}));try{if(GLOBAL.includes(scope?.operation))fail('business_inspection_operation_required');const command={...scope,request_id:'authorization-inspect',args:{publication_id:scope?.publication_id}};store.authorize(current,command);requireGrant(store,current,command);effective=true;}catch(e){reason=e.code||'authorization_invalid';}return {principal:current?((({tokenHash,...v})=>v)(current)):null,grants:rows,effective,reason:reason||null,requires_task_grant:true,runtime_admission_checked:false,capability,policy_schema:d.schema,legacy_runtime_compatible:d.schema===1,rollback_requires_policy_migration:d.schema===2};}

module.exports={rememberRead,writePolicy,PROFILE,OPS,GLOBAL,capability,profile,isActive,validAt,isPermanent,validatePolicy,requireGrant,authorize,withPolicyLock,beforeWrite,afterWrite,fileHash,issue,grant,inspect};

return module.exports;})();
for(const name of ['issue','grant','revoke','revokeGrant']){const original=SecurityStore.prototype[name];SecurityStore.prototype[name]=function(...args){return module.exports.businessAuthorization.withPolicyLock(this.file,()=>original.apply(this,args));};}
