'use strict';
// An executable SDK needs a separate, install-pinned release signature. The
// site and workpack keys alone must never grant the right to add program code.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const FORMAT='apis-topic-sdk-v1';
const FILES=['add-topics.py','copy_stage_common.py','dom_confirmation.py','douyin-sql-batch.py',
  'slot_lock.py','topic_entry.py','window_continuation.py'];
const LIMIT=512*1024;
const hash=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
const check=(condition,code)=>{if(!condition)throw Error(code);};
function shape(value,names){
  return value&&typeof value==='object'&&!Array.isArray(value)&&
    Object.keys(value).length===names.length&&names.every(name=>Object.hasOwn(value,name));
}
function publicKey(pem){
  check(Buffer.isBuffer(pem)&&pem.length<=4096&&pem.toString('ascii').startsWith('-----BEGIN PUBLIC KEY-----'),
    'sdk_public_key_required');
  const key=crypto.createPublicKey(pem);
  check(key.asymmetricKeyType==='ed25519','sdk_public_key_required');
  return key;
}
function material(scripts){
  check(shape(scripts,FILES),'sdk_files_changed');
  const data=new Map(),index={};
  let total=0;
  for(const name of FILES){
    const encoded=scripts[name];
    check(typeof encoded==='string'&&encoded.length>0&&(total+=encoded.length)<=LIMIT,'sdk_payload_size');
    const body=Buffer.from(encoded,'base64');
    check(body.toString('base64')===encoded,'sdk_encoding_invalid');
    data.set(name,body);
    index[name]=hash(body);
  }
  const raw=Buffer.from(JSON.stringify(index));
  data.set('files.json',raw);
  return {data,digest:hash(raw)};
}
function authorization(payload,digest,packageKeySha256){
  return Buffer.from(JSON.stringify({format:FORMAT,packageKeySha256,changeSha256:hash(payload),sdkSha256:digest}));
}
// The signer receives these exact bytes, never a JSON object re-serialized by
// a recipient. The release operator signs separately, outside the browser.
function proposal(scripts,version,generation,packagePem){
  const {digest}=material(scripts);
  publicKey(packagePem);
  check(typeof version==='string'&&/^(0|[1-9]\d{0,6})\.(0|[1-9]\d{0,6})\.(0|[1-9]\d{0,6})$/.test(version)
    &&Number.isSafeInteger(generation)&&generation>0,'sdk_release_invalid');
  const payload=JSON.stringify({schema:1,action:'activate',generation,pack:{name:'topic-fill',version,
    steps:[{id:'fill',operation:'workflow.fill_topics',args:{sdk_sha256:digest}}]}});
  return {payload,digest,approval:authorization(payload,digest,hash(packagePem))};
}
function approve(file,trust,digest){
  check(shape(file,['format','change','approval','scripts'])&&file.format===FORMAT&&
    shape(file.change,['payload','signature'])&&typeof file.change.payload==='string'&&
    typeof file.approval==='string'&&/^[A-Za-z0-9+/]{86}==$/.test(file.approval),'sdk_patch_invalid');
  check(trust&&trust.sdk&&trust.publisher&&trust.site,'sdk_delivery_disabled');
  const signer=publicKey(trust.sdk);
  check(!signer.equals(publicKey(trust.publisher))&&!signer.equals(publicKey(trust.site)),
    'sdk_independent_key_required');
  const message=authorization(file.change.payload,digest,hash(trust.publisher));
  check(crypto.verify(null,message,signer,Buffer.from(file.approval,'base64')),'sdk_approval_invalid');
}
function checkFolder(dir){
  check(fs.realpathSync(dir)===dir&&fs.lstatSync(dir).isDirectory(),'sdk_link');
}
function compare(dir,expected){
  checkFolder(dir);
  check(fs.readdirSync(dir).length===expected.size,'sdk_files_changed');
  for(const [name,body] of expected){
    const f=path.join(dir,name),s=fs.lstatSync(f);
    check(s.isFile()&&s.nlink===1&&s.size===body.length&&fs.realpathSync(f)===f&&
      fs.readFileSync(f).equals(body),'sdk_changed');
  }
}
function writeNew(filename,body){
  const fd=fs.openSync(filename,'wx',0o600);
  try{fs.writeFileSync(fd,body);fs.fsyncSync(fd);}finally{fs.closeSync(fd);}
}
function stage(file,loadTrust,store,digest){
  check(typeof loadTrust==='function','sdk_delivery_disabled');
  approve(file,loadTrust(),digest);
  check(Buffer.byteLength(JSON.stringify(file))<=LIMIT,'sdk_payload_size');
  const content=material(file.scripts);
  check(content.digest===digest,'sdk_digest_mismatch');
  checkFolder(store);
  const dest=path.join(store,digest);
  let temp=null;
  // The only removals allowed are known files inside this call's own scratch
  // directory. Never overwrite an existing digest, even if it looks damaged.
  function discard(){
    if(!temp)return;
    checkFolder(store);
    checkFolder(temp);
    for(const name of content.data.keys()){
      const f=path.join(temp,name);
      try{fs.unlinkSync(f);}catch(e){if(e.code!=='ENOENT')throw e;}
    }
    fs.rmdirSync(temp);
    temp=null;
  }
  try{
    const existing=fs.lstatSync(dest,{throwIfNoEntry:false});
    if(!existing){
      temp=fs.mkdtempSync(path.join(store,'.incoming-'));
      checkFolder(temp);
      for(const [name,body] of content.data)writeNew(path.join(temp,name),body);
    }
    compare(temp||dest,content.data);
    return {dir:temp||dest,existing:!!existing,discard,publish(){
      approve(file,loadTrust(),digest);
      checkFolder(store);
      compare(temp||dest,content.data);
      if(temp){
        check(!fs.lstatSync(dest,{throwIfNoEntry:false}),'sdk_destination_busy');
        fs.renameSync(temp,dest);
        temp=null;
      }
      compare(dest,content.data);
    }};
  }catch(e){discard();throw e;}
}
function readPatch(file){
  const s=fs.lstatSync(file);
  check(s.isFile()&&s.size>0&&s.size<=LIMIT,'invalid_package');
  const raw=fs.readFileSync(file);
  check(raw.length===s.size,'invalid_package');
  return JSON.parse(raw.toString('utf8'));
}
module.exports={FORMAT,FILES:Object.freeze(FILES),LIMIT,proposal,approve,stage,readPatch,publicKey};
