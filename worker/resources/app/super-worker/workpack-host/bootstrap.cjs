'use strict';
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const {execFile} = require('node:child_process');
const {DatabaseSync} = require('node:sqlite');
const {startWorkpackHost} = require('./host/service.cjs');
const {openHotRegistry,desktopOptions} = require('./supervisor.cjs');
const {createFillTopics} = require('./packs/topic-host.cjs');
const {projectReceipt:collectReceipt} = require('./packs/collection/project.cjs');
const hash = v => crypto.createHash('sha256').update(v).digest('hex');
function check(ok, code) { if (!ok) throw Error(code); }
function exact(object, keys) {
  check(object && typeof object === 'object' && !Array.isArray(object) &&
    Object.keys(object).sort().join() === keys.split(' ').sort().join(), 'registration_schema');
}
function unchangedPath(root, relative) {
  check(typeof relative === 'string' && relative.length && !path.isAbsolute(relative) &&
    !relative.split(/[\\/]/).some(p => !p || p==='.' || p==='..' || /[:\x00]/.test(p)), 'invalid_relative_path');
  const file=path.join(root,relative);
  check(fs.realpathSync(file)===file,'redirected_path');
  return file;
}
function verifiedConfig(raw, pem, expectedKey, now) {
  check(hash(pem)===expectedKey,'wrong_install_trust_root');
  const envelope=JSON.parse(raw);
  exact(envelope,'payload signature');
  const publicKey=crypto.createPublicKey(pem);
  check(publicKey.asymmetricKeyType==='ed25519' && typeof envelope.payload==='string' &&
    typeof envelope.signature==='string' && /^[A-Za-z0-9+/]{86}==$/.test(envelope.signature) &&
    crypto.verify(null,Buffer.from(envelope.payload),publicKey,Buffer.from(envelope.signature,'base64')),'invalid_site_signature');
  const cfg=JSON.parse(envelope.payload);
  exact(cfg,'schema generation enabled worker runtime dataRoot runRoot port validFrom expires registrations');
  check(cfg.schema===1 && Number.isSafeInteger(cfg.generation) && cfg.generation>0 && cfg.enabled===true && Number.isInteger(cfg.port) && cfg.port>=1024 &&
    cfg.port<=65535 && Array.isArray(cfg.registrations) && cfg.registrations.length<=128 &&
    now>=Date.parse(cfg.validFrom) && now<Date.parse(cfg.expires),'invalid_site_policy');
  return cfg;
}
function verifyEditorSchema(operations) {
  const fields = operations?.['page.read']?.args;
  check(fields && ['editor_structure_selector','structure_limit','exact_text'].every(k=>Object.hasOwn(fields,k)),
    'original_editor_read_schema_incompatible');
}
async function bind(cfg, roots, unseal) {
  const runs=new Map(),tokens=new Set(),seenRids=new Set();
  for(const r of cfg.registrations) {
    exact(r,'name version task runId account principal grant epoch revision publication accountCode slot cred credSha ipc ipcSha operations requestIds');
    for(const k of ['task','runId','principal','grant','account','publication'])
      check(typeof r[k]==='string' && /^[A-Za-z0-9_.:-]{1,128}$/.test(r[k]),'bad_binding');
    check(!runs.has(r.runId)&& (r.version===null || /^\d+\.\d+\.\d+$/.test(r.version)) && /^DY\d{3}$/.test(r.accountCode) &&
      Number.isSafeInteger(r.epoch)&&r.epoch>0 && Number.isSafeInteger(r.revision)&&r.revision>0,'bad_identity');
    const allowed={'page-diagnose':['page.read','network.status'],'work-collection':['page.read'],'topic-fill':['workflow.fill_topics','page.read']};
    check(Object.hasOwn(allowed,r.name) && r.requestIds && r.operations &&
      !Array.isArray(r.requestIds) && !Array.isArray(r.operations) &&
      Object.keys(r.requestIds).length>0 && Object.keys(r.requestIds).length<=16 &&
      Object.keys(r.operations).sort().join()===Object.keys(r.requestIds).sort().join(),'bad_steps');
    for(const [id,rid] of Object.entries(r.requestIds)) {
      check(/^[a-z][a-z0-9_-]{0,63}$/.test(id) && /^[0-9a-f]{32}$/.test(rid) &&
        !seenRids.has(rid) && allowed[r.name].includes(r.operations[id]),'unregistered_operation');
      seenRids.add(rid);
    }
    const slot=unchangedPath(roots.run,r.slot);
    const decode=async(rel,sha)=>{
      const f=unchangedPath(roots.run,rel);
      check(f.endsWith('.dpapi')&&fs.statSync(f).size<=65536,'invalid_sealed_file');
      const sealed=fs.readFileSync(f);
      check(/^[0-9a-f]{64}$/.test(sha)&&hash(sealed)===sha,'sealed_file_changed');
      return unseal(sealed);
    };
    const [token,ipcToken]=await Promise.all([decode(r.cred,r.credSha),decode(r.ipc,r.ipcSha)]);
    check(typeof token==='string'&&token.length>0&&/^[A-Za-z0-9_-]{32,128}$/.test(ipcToken)&&
      !tokens.has(ipcToken)&&token!==ipcToken,'invalid_connection_binding');
    tokens.add(ipcToken);
    runs.set(r.runId,{...r,slot,token,ipcToken});
  }
  return runs;
}
function site(dataRoot) {
  const configPath=path.join(__dirname,'site.signed.json');
  const install=require('./install-pins.json'),trustFile=unchangedPath(__dirname,'site-public.pem');
  const raw=fs.readFileSync(configPath);
  const cfg=verifiedConfig(raw,fs.readFileSync(trustFile),install.siteKeySha256,Date.now());
  const runtime=fs.realpathSync(path.resolve(__dirname,'../../../..'));
  check(['worker','runtime','dataRoot','runRoot'].every(k=>cfg[k]===install.instance[k]) &&
    os.hostname().toUpperCase()===cfg.worker && runtime===cfg.runtime &&
    fs.realpathSync(dataRoot??cfg.dataRoot)===cfg.dataRoot && fs.realpathSync(cfg.runRoot)===cfg.runRoot,'wrong_instance');
  const storage=unchangedPath(cfg.dataRoot,'workpack-control');
  return {cfg,runtime,database:unchangedPath(storage,'registry.sqlite'),rawHash:hash(raw),
    trustFile:unchangedPath(__dirname,'package-public.pem'),trustSha256:install.packageKeySha256};
}
async function start(service, dataRoot) {
  if (!fs.existsSync(path.join(__dirname,'site.signed.json'))) return undefined;
  const initial=site(dataRoot),{runtime,database}=initial;
  const python=unchangedPath(runtime,'environment/.venv/Scripts/python.exe');
  const protect=unchangedPath(runtime,'resources/app/super-worker/protect.py');
  const unseal=sealed=>new Promise((resolve,reject)=>{
    const fail=()=>reject(Error('dpapi_open_failed'));
    const p=execFile(python,['-I','-B',protect,'open'],{windowsHide:true,timeout:10000,maxBuffer:65536},
      (error,out)=>error?fail():resolve(out));
    p.stdin.on('error',fail);
    p.stdin.end(sealed);
  });
  const sdkTrust=()=>{
    const pins=require('./install-pins.json');
    check(typeof pins.sdkKeySha256==='string'&&/^[a-f0-9]{64}$/.test(pins.sdkKeySha256),'sdk_delivery_disabled');
    const active=site(dataRoot);
    check(active.database===database&&active.cfg.port===initial.cfg.port&&active.cfg.runRoot===initial.cfg.runRoot&&
      active.trustSha256===initial.trustSha256,'instance_route_changed');
    const readKey=(name,digest)=>{
      const f=unchangedPath(__dirname,name),info=fs.lstatSync(f);
      check(info.isFile()&&info.size<=4096,'sdk_trust_changed');
      const raw=fs.readFileSync(f);
      check(hash(raw)===digest,'sdk_trust_changed');
      return raw;
    };
    return {sdk:readKey('sdk-public.pem',pins.sdkKeySha256),publisher:readKey('package-public.pem',pins.packageKeySha256),
      site:readKey('site-public.pem',pins.siteKeySha256)};
  };
  const registry=await openHotRegistry({...initial,python,sdkTrust,...desktopOptions});
  let siteDb;
  try {
    siteDb=new DatabaseSync(database);
    siteDb.exec('CREATE TABLE IF NOT EXISTS site_generation (id INTEGER PRIMARY KEY CHECK(id=1), generation INTEGER NOT NULL, digest TEXT NOT NULL);CREATE TABLE IF NOT EXISTS site_registered_runs (run TEXT PRIMARY KEY, digest TEXT NOT NULL)');
    let state;
    async function update(signed){
      const {cfg,rawHash}=signed;
      check(cfg.runRoot===initial.cfg.runRoot && cfg.port===initial.cfg.port &&
        signed.database===database,'instance_route_changed');
      if(state?.digest===rawHash)return;
      const runs=await bind(cfg,{run:cfg.runRoot},unseal);
      check(site(dataRoot).rawHash===rawHash,'registration_changed');
      siteDb.exec('BEGIN IMMEDIATE');
      try{
        const prev=siteDb.prepare('SELECT generation,digest FROM site_generation WHERE id=1').get();
        check(!prev || cfg.generation>prev.generation || (cfg.generation===prev.generation && prev.digest===rawHash),'site_registration_replayed');
        for(const r of cfg.registrations){
          // Fix the signed original run identity (including its desired package version).
          const fingerprint=hash(JSON.stringify(r,Object.keys(r).concat(Object.keys(r.operations),Object.keys(r.requestIds)).sort()));
          const old=siteDb.prepare('SELECT digest FROM site_registered_runs WHERE run=?').get(r.runId);
          check(!old || old.digest===fingerprint,'existing_run_rebound');
          siteDb.prepare('INSERT OR IGNORE INTO site_registered_runs VALUES(?,?)').run(r.runId,fingerprint);
        }
        siteDb.prepare('INSERT OR REPLACE INTO site_generation VALUES(1,?,?)').run(cfg.generation,rawHash);
        siteDb.exec('COMMIT');
      }catch(e){siteDb.exec('ROLLBACK');throw e;}
      state={digest:rawHash,runs};
    }
    await update(initial);
    let refreshing;
    async function authorizeRun(task,id){
      const signed=site(dataRoot);
      if(signed.rawHash!==state.digest){
        if(!refreshing)refreshing=update(signed).finally(()=>{refreshing=null;});
        await refreshing;
      }
      return currentRun(task,id);
    }
    function currentRun(task,id) {
      check(site(dataRoot).rawHash===state.digest,'registration_changed');
      const r=state.runs.get(id);
      return r?.task===task ? r : null;
    }
    const pinned={async run(args){
      const r=await authorizeRun(args.context.task,args.taskId);
      check(r && r.name===args.name,'registered_version_changed');
      if (r.name==='topic-fill') verifyEditorSchema(require('../agent-api.cjs').OPS);
      return registry.run({...args,expectedVersion:r.version,registeredOperations:r.operations});
    },close:async()=>{try{await registry.close();}finally{siteDb.close();}}};
    const fillTopics=createFillTopics({store:unchangedPath(__dirname,'sdk'),python,
      locateSlot(s){const r=currentRun(s.task,s.runId);check(r && r.account===s.account && r.principal===s.principal,
        'slot_binding_changed');check(Number.isInteger(service.port)&&service.port>=1024&&service.port<=65535&&
          service.root===initial.cfg.dataRoot,'agent_instance_required');
        return {slot:r.slot,accountCode:r.accountCode,apisRoot:runtime,agentPort:service.port,
          dataRoot:initial.cfg.dataRoot,credential:unchangedPath(initial.cfg.runRoot,r.cred),credentialSha:r.credSha};}});
    const server=await startWorkpackHost({service,registry:pinned,authorizeRun,collectReceipt,fillTopics,port:initial.cfg.port});
    return {stop:server.stop,endpoint:server.endpoint,status:registry.status,change:registry.change};
  } catch(e) {try{await registry.close();}finally{siteDb?.close();}throw e;}
}
module.exports={start,site,verifiedConfig,bind,verifyEditorSchema};
