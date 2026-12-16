'use strict';
// Offline authoring only. All arguments are public material. Private keys and
// the act of signing remain outside this tool and the APIS installation.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {FORMAT,FILES,LIMIT,proposal,approve}=require('../resources/app/super-worker/workpack-host/sdk-delivery.cjs');
function requireValue(ok,code){if(!ok)throw Error(code);}
function read(name,max){
  const p=path.resolve(name),st=fs.lstatSync(p);
  requireValue(st.isFile()&&st.size>0&&st.size<=max&&fs.realpathSync(p)===p,'unexpected_input');
  const value=fs.readFileSync(p);
  requireValue(value.length===st.size,'input_changed');
  return value;
}
function scripts(dir){
  const names=fs.readdirSync(dir).sort();
  requireValue([FILES,[...FILES,'files.json'].sort()].some(list=>JSON.stringify(list)===JSON.stringify(names)),
    'expected_only_seven_scripts');
  return Object.fromEntries(FILES.map(n=>[n,read(path.join(dir,n),LIMIT).toString('base64')]));
}
function write(dir,items){
  const target=path.resolve(dir);
  const vacant=()=>{
    if(fs.lstatSync(target,{throwIfNoEntry:false}))throw Object.assign(Error('EEXIST: output already present'),{code:'EEXIST'});
  };
  vacant();
  const tmp=fs.mkdtempSync(path.join(path.dirname(target),'.apis-sign-'));
  const made=[];
  let committed=false;
  try{
    for(const [name,body] of Object.entries(items)){
      const f=path.join(tmp,name),raw=Buffer.from(body);
      const fd=fs.openSync(f,'wx',0o600);
      made.push(f);
      try{fs.writeFileSync(fd,raw);fs.fsyncSync(fd);}finally{fs.closeSync(fd);}
      requireValue(fs.readFileSync(f).equals(raw),'incomplete_output');
    }
    vacant();
    fs.renameSync(tmp,target);
    committed=true;
  }finally{
    if(!committed){
      for(const f of made)try{fs.unlinkSync(f);}catch{}
      try{fs.rmdirSync(tmp);}catch{}
    }
  }
}
function version(text){
  requireValue(/^(0|[1-9]\d{0,6})\.(0|[1-9]\d{0,6})\.(0|[1-9]\d{0,6})$/.test(text),'invalid_version');
  return text.split('.').map(Number);
}
function plan(source,pem,next,generation,previous){
  const table=scripts(source),a=version(next),b=version(previous);
  const first=a.findIndex((v,i)=>v!==b[i]);
  requireValue(first>=0&&a[first]>b[first]&&Number.isSafeInteger(generation+1)&&generation>1,
    'expected_upgrade_of_active_version');
  const result=proposal(table,next,generation,pem);
  const rollback=JSON.stringify({schema:1,action:'rollback',generation:generation+1,name:'topic-fill',target:previous});
  const info={version:next,generation,previous,sdkSha256:result.digest};
  const files={'activate.payload':result.payload,'code.payload':result.approval,'rollback.payload':rollback,
    'release.json':JSON.stringify(info,null,2)+'\n'};
  return {table,info,files};
}
function main([mode,...args]){
  if(mode==='prepare'){
    requireValue(args.length===6,'prepare SDK package-public.pem VERSION GENERATION PREVIOUS NEW_FOLDER');
    const [source,publisher,next,gen,previous,folder]=args;
    requireValue(/^[1-9]\d*$/.test(gen),'invalid_generation');
    const {files,info}=plan(source,read(publisher,4096),next,Number(gen),previous);
    write(folder,files);
    return info;
  }
  requireValue(mode==='assemble'&&args.length===6,
    'assemble SDK package-public.pem sdk-public.pem site-public.pem SIGNED_FOLDER NEW_FOLDER');
  const [source,publisher,code,site,folder,dest]=args;
  const trust={publisher:read(publisher,4096),sdk:read(code,4096),site:read(site,4096)};
  const file=(name,max)=>read(path.join(folder,name),max);
  const {version:next,generation,previous}=JSON.parse(file('release.json',4096));
  const {table,info,files}=plan(source,trust.publisher,next,generation,previous);
  for(const [name,content] of Object.entries(files)){
    requireValue(file(name,4096).equals(Buffer.from(content)),'signed_input_changed');
  }
  function signature(name){
    const value=file(name+'.sig',64);
    requireValue(value.length===64,'signature_must_be_raw_ed25519');
    return value;
  }
  function envelope(name){
    const payload=files[name+'.payload'],raw=signature(name);
    const key=crypto.createPublicKey(trust.publisher);
    requireValue(key.asymmetricKeyType==='ed25519'&&crypto.verify(null,Buffer.from(payload),key,raw),
      'incorrect_package_signature');
    return {payload,signature:raw.toString('base64')};
  }
  const patch={format:FORMAT,change:envelope('activate'),approval:signature('code').toString('base64'),scripts:table};
  approve(patch,trust,info.sdkSha256);
  const body=JSON.stringify(patch);
  requireValue(Buffer.byteLength(body)<=LIMIT,'oversized_patch');
  const rollback=JSON.stringify(envelope('rollback'));
  write(dest,{'update.json':body,'rollback.json':rollback});
  const digest=body=>crypto.createHash('sha256').update(body).digest('hex');
  return {...info,updateSha256:digest(body),rollbackSha256:digest(rollback)};
}
module.exports={main,read,write,version};
if(require.main===module){
  try{console.log(JSON.stringify(main(process.argv.slice(2))));}
  catch(e){console.error(e.message);process.exitCode=1;}
}
