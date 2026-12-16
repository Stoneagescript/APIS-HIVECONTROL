'use strict';
// One explicit export click, one native item. All other downloads use Electron's existing UI.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const {SecurityError} = require('./security-store.cjs');
const MAX_BYTES = 64 * 1024 * 1024;
const inFlight = new WeakMap();
const fail = code => { throw new SecurityError(code); };
const selected = session=>session.taskPages?.group.current||session.page;
const digest = parts => crypto.createHash('sha256').update(JSON.stringify(parts)).digest('hex');

function locationFor(service, cmd, user, rid) {
  const scope = digest([cmd.account_id, user.id, cmd.task_id, cmd.epoch, cmd.binding_revision]);
  return path.join(service.root, 'artifacts', 'exports', scope, digest([rid]));
}
function origin(raw) {
  try {
    const u = new URL(raw);
    if (!['https:', 'http:', 'blob:'].includes(u.protocol) || u.username || u.password || u.origin === 'null') return null;
    return u.origin;
  } catch { return null; }
}

function guard(s, r, c, p, session, write) {
  const owner = r.hive_owner;
  if (!owner || owner.principal_id !== p.id || owner.task_id !== c.task_id || owner.epoch !== c.epoch ||
      r.id !== c.account_id || (r.revision || 1) !== c.binding_revision || !s.records.includes(r) ||
      r.automationPaused || s.pool.active.get(r.id) !== session || !session?.page?.wc ||
      session.contextClosed || session.context.closing || session.page.wc.isDestroyed()) fail('export_context_changed');
  s.security.authorize(p,c);
  if (write) {
    const click = {...c, operation:'page.click', args:{selector:c.args.selector,method:c.args.method||'dom'}};
    s.security.authorize(p,click);
    s.security.requireGrant(p,click);
    s.security.requireGrant(p,c);
    s.security.authorize(p,{...c,operation:'download.wait',args:{capture_request_id:c.request_id}});
  }
}

async function receipt(dir) {
  let result;
  try { result = JSON.parse(fs.readFileSync(path.join(dir,'receipt.json'),'utf8')); }
  catch { return {state:'unknown', reason:'no_final_receipt'}; }
  if (result.state === 'completed') {
    if (!['xlsx','csv'].includes(result.format)) return {state:'unknown',reason:'invalid_receipt'};
    const file = path.join(dir,'export.' + result.format);
    try {
      const info = await verify(file,result.bytes,result.format);
      if (info.sha256 !== result.sha256) throw Error();
    } catch { return {state:'unknown',reason:'file_missing_or_changed'}; }
    return {state:'completed',format:result.format,bytes:result.bytes,sha256:result.sha256,path:file};
  }
  return {state:result.state,reason:result.reason};
}

async function wait(s,r,c,p) {
  const session = s.pool.active.get(r.id);
  guard(s,r,c,p,session,false);
  const dir = locationFor(s,c,p,c.args.capture_request_id);
  const job = inFlight.get(session.context);
  if (job?.dir === dir) {
    if (c.args.timeout_ms) {
      let timer;
      try { await Promise.race([job.done,new Promise(resolve=>{timer=setTimeout(resolve,c.args.timeout_ms);})]); }
      finally { clearTimeout(timer); }
    }
    guard(s,r,c,p,session,false);
    if (inFlight.get(session.context) === job) return {...job.status};
  }
  const result=await receipt(dir);
  guard(s,r,c,p,session,false);
  return result;
}

async function verify(file, expected, format) {
  const stat = fs.lstatSync(file);
  if (!stat.isFile() || !stat.size || stat.size > MAX_BYTES || (expected > 0 && expected !== stat.size)) throw Error();
  const hash = crypto.createHash('sha256');
  let bytes = 0;
  for await (const chunk of fs.createReadStream(file)) {
    if (!bytes && format === 'xlsx' && chunk.readUInt32LE(0) !== 0x04034b50) throw Error();
    bytes += chunk.length;
    if (bytes > MAX_BYTES) throw Error();
    hash.update(chunk);
  }
  if (bytes !== stat.size) throw Error();
  return {bytes,sha256:hash.digest('hex')};
}

async function capture(s,r,c,p,session,click) {
  guard(s,r,c,p,session,true);
  const {context} = session, page=selected(session), wc = page.wc, ses = context.ses;
  const url = wc.getURL(), source = origin(url), format = c.args.format;
  if (!source || !ses || wc.session !== ses || !['xlsx','csv'].includes(format)) fail('export_page_unsupported');
  if (inFlight.has(context)) fail('export_busy');
  const dir = locationFor(s,c,p,c.request_id);
  fs.mkdirSync(path.dirname(dir),{recursive:true});
  try { fs.mkdirSync(dir); } catch { fail('export_destination_unavailable'); }
  const file = path.join(dir,'export.' + format);
  let resolve, timer, item, finished = false;
  const job = {dir, status:{state:'waiting'}, done:new Promise(ok=>{resolve=ok;})};
  inFlight.set(context,job);
  function valid() {
    guard(s,r,c,p,session,true);
    if (wc.getURL() !== url || page !== selected(session) || wc !== page.wc) fail('export_page_changed');
  }
  function finish(state, reason, info = {}) {
    if (finished) return;
    finished = true;
    clearTimeout(timer);
    ses.removeListener('will-download',onDownload);
    wc.removeListener('destroyed',onGone);
    wc.removeListener('did-start-navigation',onNavigate);
    if (item) {
      item.removeListener('updated',progress);
      item.removeListener('done',onDone);
      if (state !== 'completed') try { item.cancel(); } catch {}
    }
    const result = {state,reason,format,...info};
    try {
      require('./standard-policy.cjs').atomic(path.join(dir,'receipt.json'),result,65536);
    } catch { job.status = {state:'unknown',reason:'receipt_not_persisted'}; }
    inFlight.delete(context);
    resolve();
  }
  function onGone() { finish('interrupted','renderer_gone'); }
  function onNavigate(_e,details,_isInPlace,isMainFrame) {
    if (isMainFrame || details?.isMainFrame) finish('interrupted','page_changed');
  }
  function progress() {
    if (finished) return;
    try {
      const bytes = item.getReceivedBytes(), total = item.getTotalBytes();
      if (Math.max(total,bytes) > MAX_BYTES) return finish('failed','size_limit');
      job.status = {state:'downloading',bytes,total:total>0?total:null,bytes_per_second:item.getCurrentBytesPerSecond?.()||0};
    } catch { finish('interrupted','progress_unavailable'); }
  }
  async function onDone(_event,state) {
    if (finished) return;
    if (state !== 'completed') return finish(state === 'cancelled'?'cancelled':'interrupted','native_download');
    let expected;
    try { expected = item.getTotalBytes(); } catch { return finish('failed','size_unavailable'); }
    job.status = {state:'verifying'};
    try {
      const info = await verify(file,expected,format);
      valid();
      finish('completed',undefined,info);
    } catch { finish('failed','verification_or_scope_changed'); }
  }
  function onDownload(event, next, emitter) {
    if (finished || emitter !== wc) return;
    try {
      valid();
      const chain = next.getURLChain();
      if (origin(next.getURL()) !== source || !chain.every(u=>origin(u) === source) ||
          !next.getFilename().toLowerCase().endsWith('.'+format) || next.getTotalBytes() > MAX_BYTES) {
        event.preventDefault();
        return finish('failed','unexpected_download');
      }
      ses.removeListener('will-download',onDownload);
      item = next;
      item.setSavePath(file);
      item.on('updated',progress);
      item.once('done',onDone);
      clearTimeout(timer);
      timer = setTimeout(()=>finish('interrupted','transfer_timeout'),120000);
      progress();
    } catch { event.preventDefault(); finish('failed','download_rejected'); }
  }
  ses.on('will-download',onDownload);
  wc.once('destroyed',onGone);
  wc.on('did-start-navigation',onNavigate);
  timer = setTimeout(()=>finish('unknown','no_download_event'),30000);
  try {
    valid();
    await click();
    return {capture_request_id:c.request_id,performed:'page.click',result_operation:'download.wait'};
  } catch (error) {
    if (!item) finish('unknown','click_result_uncertain');
    throw error;
  }
}

module.exports = {
  capture,wait,busy:context=>inFlight.has(context),
  preflight:(s,r,c,p,session)=>guard(s,r,c,p,session,true)
};
