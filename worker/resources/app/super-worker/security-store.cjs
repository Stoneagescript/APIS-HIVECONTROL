'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const hash=v=>crypto.createHash('sha256').update(v).digest('hex');
class SecurityError extends Error{constructor(code,extras={}){super(code);this.code=code;Object.assign(this,extras);}}
const reject=(code,extras)=>{throw new SecurityError(code,extras)};
function atomic(file,value,maxBytes=8*1024*1024){const raw=JSON.stringify(value);if(Buffer.byteLength(raw)>maxBytes)reject('storage_capacity');const temp=file+'.'+crypto.randomUUID()+'.tmp';let fd;try{fd=fs.openSync(temp,'wx',0o600);fs.writeFileSync(fd,raw);fs.fsyncSync(fd);fs.closeSync(fd);fd=undefined;fs.renameSync(temp,file);}catch(e){if(fd!==undefined)fs.closeSync(fd);try{fs.unlinkSync(temp)}catch{};reject(e.code==='ENOSPC'?'storage_full':'storage_write_failed');}}
module.exports={get SecurityStore(){return require('./standard-policy.cjs').SecurityStore;},SecurityError,reject,atomic,hash};

// Site-specific retry credentials and exceptions cannot be used in this source edition.
const denySiteRetry=()=>reject('original_install_required');
const dyRetry=Object.freeze({
  matches:p=>/^DY[0-9]+-upload-retry-/i.test(p?.label||''),
  scope:denySiteRetry, evidence:denySiteRetry, staged:denySiteRetry
});
module.exports.dyRetry=dyRetry;
module.exports.rendererRecovery=(()=>{
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const fields = ['principal_id', 'account_id', 'task_id', 'binding_revision', 'epoch', 'pause_id'];
function reject(reason) {
  const e = new Error('Renderer recovery proof missing or no longer valid');
  e.code = 'renderer_recovery_unverified';
  if(reason)e.recovery_reason=reason;
  throw e;
}
function validScope(v) {
  return v && ['principal_id','account_id','task_id','pause_id'].every(k => typeof v[k] === 'string' && v[k].length > 0 && v[k].length <= 150)
    && ['epoch','binding_revision'].every(k => Number.isSafeInteger(v[k]) && v[k] > 0);
}
function issue(root,input) {
  const legacy=input.purpose==='legacy_recover'||input.purpose==='legacy_review';
  if(legacy && (input.legacy_source_unknown!==true || typeof input.reviewed_url!=='string' || !Number.isFinite(Date.parse(input.pause_id))))reject();
  const reviewOnly=input.purpose==='review'||input.purpose==='legacy_review';
  const reviewed = reviewOnly?Date.now():Date.parse(input.reviewed_at);
  const now = Date.now();
  if (!validScope(input) || (!reviewOnly && (input.review !== 'ordinary_page_no_verification' || !/^[a-f0-9]{64}$/.test(input.reviewed_capture_sha256))) || !Number.isFinite(reviewed) || reviewed > now || reviewed + 60000 <= now) reject();
  const scope = Object.fromEntries(fields.map(k => [k,input[k]]));
  const dir = path.join(root,'renderer-recovery-tickets');
  fs.mkdirSync(dir,{recursive:true,mode:0o700});
  const ticket = crypto.randomUUID();
  const expiresAt = reviewed + 60000;
  fs.writeFileSync(path.join(dir,ticket),JSON.stringify({...scope,purpose:legacy?input.purpose:reviewOnly?'review':'recover',task_started_at:input.task_started_at,reviewed_url:legacy?input.reviewed_url:undefined,expiresAt,digest:input.reviewed_capture_sha256}),{flag:'wx',mode:0o600});
  return {ticket,expiresAt:new Date(expiresAt).toISOString()};
}
function consume(root,ticket,scope,purpose='recover') {
  if (!validScope(scope) || !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(ticket)) reject();
  const file = path.join(root,'renderer-recovery-tickets',ticket);
  let proof;
  try {proof = JSON.parse(fs.readFileSync(file,'utf8'));} catch {reject();}
  if (proof.purpose!==purpose || !fields.every(k=>scope[k]===proof[k]) || !(Date.now()<proof.expiresAt)) reject();
  try {fs.writeFileSync(file+'.spent','',{flag:'wx',mode:0o600});} catch {reject();}
  return proof;
}
function verifyState({r,c,principal,journal,publications,service,unseal},legacy=false,proof={}) {
  const p = r.automationPaused;
  const scope={principal_id:principal.id,account_id:c.account_id,task_id:c.task_id,binding_revision:c.binding_revision,epoch:c.epoch,pause_id:legacy?p?.at:p?.pause_id};
  if (!validScope(scope) || r.id!==c.account_id || (r.revision||1)!==c.binding_revision || p?.reason!=='renderer_unresponsive' || r.loginPending) reject();
  if(legacy){
    if(!Number.isFinite(Date.parse(p.at)) || Object.keys(p).some(k=>k!=='reason' && k!=='at'))reject();
  }else if(!fields.every(k=>p[k]===scope[k]) || p.source_operation!=='page.read' || !p.source_request_id)reject();
  const owner=r.hive_owner;
  if (owner && (owner.principal_id!==principal.id || owner.task_id!==c.task_id || owner.epoch!==c.epoch)) reject();
  const key = id => crypto.createHash('sha256').update(principal.id+'\0'+id).digest('hex');
  const original=journal[key(p.source_request_id)];
  if (!legacy && (!original || original.operation!=='page.read' || original.account_id!==r.id || original.principal_id!==principal.id || original.state!=='incomplete')) reject();
  if (Object.entries(journal).some(([k,e])=>k!==key(c.request_id) && (!e.account_id||e.account_id===r.id) && ['running','unknown'].includes(e.state))) reject();
  const inspection=legacy && c.operation==='account.review_legacy_renderer';
  const exceptional=legacy&&!inspection&&dyRetry.matches(principal)?dyRetry.evidence({journal,publications,service,r,c,principal,unseal}):null;
  const unsafeWrites=new Set(['publish.upload','publish.submit_once','page.click','page.press','page.fill']);
  function separateExpiredTask(k,e){
    if(e.state!=='incomplete' || !/^[a-f0-9]{64}$/.test(k) || !/^[a-f0-9]{64}$/.test(e.hash) || e.account_id!==r.id || e.principal_id===principal.id || !(e.archived===true || e.receipt))return false;
    const boundary=Date.parse(proof.task_started_at);
    if(!Number.isFinite(boundary)||boundary>Date.now())return false;
    const policy=service.security.load();
    const historical=policy.credentials.find(item=>item.id===e.principal_id);
    if(!historical || !(Date.parse(e.at)<Date.parse(historical.expiresAt) && Date.parse(historical.expiresAt)<boundary))return false;
    const grants=policy.grants.filter(g=>g.principal_id===e.principal_id && g.accounts.includes(r.id) && g.operations.includes(e.operation));
    return grants.some(g=>Date.parse(g.expiresAt)>=Date.parse(e.at)) && grants.every(g=>typeof g.task_id==='string' && g.task_id && g.task_id!==c.task_id && Date.parse(g.expiresAt)<boundary);
  }
  if (!inspection && Object.entries(journal).some(([k,e])=>(!e.account_id || e.account_id===r.id) && k!==exceptional && unsafeWrites.has(e.operation) && e.state!=='completed' && !separateExpiredTask(k,e))) reject('unresolved_write_in_scope');
  for (const e of Object.values(publications)) {
    if ((e.account_id && e.account_id!==r.id) || e.side_effect_state==='not_started') continue;
    if(inspection)continue;
    if(e.account_id===r.id && typeof e.task_id==='string' && e.task_id.trim() && e.task_id!==c.task_id && e.side_effect_state==='submission_attempted' && Date.parse(e.finished_at)<Date.parse(proof.task_started_at))continue;
    const closedBeforePause=e.side_effect_state==='submission_attempted' &&
      e.finished_at && Date.parse(e.finished_at)<Date.parse(p.at) &&
      e.task_id && e.task_id!==c.task_id &&
      ['confirmed_published','confirmed_not_submitted'].includes(e.platform_result);
    if (!closedBeforePause) reject('publication_boundary_unverified');
  }
  if (service.busy.has(r.id)||service.opening.has(r.id)||service.openTasks.has(r.id)) reject();
  return scope;
}
return {issue,consume,verifyState};

})();

// Ledger capacity component r1; trusted local OS-admin only, independent of security policy limits.
module.exports.ledgerCapacity=(()=>{
const MiB=1024*1024;
const DEFAULTS={schema:1,cleanup_marker_reserve:0,request_marker_limit:20000,publication_marker_limit:10000,journal_snapshot_bytes:8*MiB,publication_snapshot_bytes:8*MiB,receipt_high_watermark_bytes:4*MiB,receipt_low_watermark_bytes:3*MiB};
function validate(input){
 if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).some(k=>!Object.hasOwn(DEFAULTS,k)))throw new SecurityError('ledger_capacity_invalid');
 const c={...DEFAULTS,...input};if(c.schema!==1)throw new SecurityError('ledger_capacity_invalid');
 const bounds={cleanup_marker_reserve:[0,256],request_marker_limit:[20000,100000],publication_marker_limit:[10000,50000],journal_snapshot_bytes:[8*MiB,64*MiB],publication_snapshot_bytes:[8*MiB,64*MiB],receipt_high_watermark_bytes:[4*MiB,48*MiB],receipt_low_watermark_bytes:[3*MiB,47*MiB]};
 for(const[k,[min,max]]of Object.entries(bounds))if(!Number.isSafeInteger(c[k])||c[k]<min||c[k]>max)throw new SecurityError('ledger_capacity_invalid');
 if(c.receipt_low_watermark_bytes>=c.receipt_high_watermark_bytes||c.receipt_high_watermark_bytes>=c.journal_snapshot_bytes||c.journal_snapshot_bytes-c.receipt_high_watermark_bytes<c.cleanup_marker_reserve*4096)throw new SecurityError('ledger_capacity_invalid');
 return c;
}
function load(root){const f=path.join(root,'ledger-capacity.json');if(!fs.existsSync(f))return {...DEFAULTS};if(fs.statSync(f).size>4096)throw new SecurityError('ledger_capacity_invalid');return validate(JSON.parse(fs.readFileSync(f,'utf8')));}
function configure(root,input){const c=validate(input);for(const [name,bytes,count] of [['agent-commands.json',c.journal_snapshot_bytes,c.request_marker_limit+c.cleanup_marker_reserve],['publish-attempts.json',c.publication_snapshot_bytes,c.publication_marker_limit]]){const existing=readSnapshot(path.join(root,name),bytes);if(Object.keys(existing).length>count)throw new SecurityError('ledger_capacity_below_existing');}atomic(path.join(root,'ledger-capacity.json'),c,4096);return {configuration:c,restart_required:true,replay_markers_changed:false};}
function readSnapshot(file,limit){if(!fs.existsSync(file))return {};if(fs.statSync(file).size>limit)throw new SecurityError('ledger_snapshot_capacity');return JSON.parse(fs.readFileSync(file,'utf8'));}
return {DEFAULTS,validate,load,configure,readSnapshot};
})();
