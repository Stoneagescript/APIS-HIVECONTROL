'use strict';
// Offline authoring. All private keys remain outside this process.
const {read,write,version}=require('./pack_topic.cjs');
const {publicKey}=require('../resources/app/super-worker/workpack-host/sdk-delivery.cjs');
const {FORMAT,moduleBytes,compile}=require('../resources/app/super-worker/workpack-host/metric-engine.cjs');
const {verify,codeRequest}=require('../resources/app/super-worker/workpack-host/metric-code.cjs');
const crypto=require('node:crypto'),path=require('node:path');
const check=(ok,msg)=>{if(!ok)throw Error(msg);};
const hash=bytes=>crypto.hash('sha256',bytes);

// Example source for a stateless WebAssembly separator recognizer. State 1
// waits for a colon, state 2 waits for a digit. Spaces preserve the state.
// No compiler dependency on the workstation or the machine building a patch.
function exampleBytes(withBar=false){
  const constant=n=>{
    const bytes=[0x41];
    for(;;){
      const chunk=n&127;
      n>>=7;
      if((n===0&&!(chunk&64))||(n===-1&&(chunk&64)))return [...bytes,chunk];
      bytes.push(chunk|128);
    }
  };
  const state=[0x20,0],unit=[0x20,1],eq=0x46,and=0x71,or=0x72;
  const oneOf=(...chars)=>chars.map(c=>[...unit,...constant(c.charCodeAt(0)),eq])
    .reduce((left,right)=>[...left,...right,or]);
  const select=(condition,yes,no)=>[...yes,...no,...condition,0x1b];
  const digit=[...unit,...constant(48),0x4f,...unit,...constant(57),0x4d,and];
  const colon=[...oneOf(':','：',...(withBar?['|','｜']:[])),...state,...constant(1),eq,and];
  const code=select([...digit,...state,...constant(2),eq,and],constant(-1),
    select(colon,constant(2),select(oneOf(' ','\t','\u3000','\u00a0'),state,constant(0))));
  return moduleBytes(code);
}
const example={version:'1.1.0',generation:2,previous:'1.0.0',max_chars:5000,
  action_labels:['编辑作品'],metrics:{views:['播放量'],likes:['点赞'],comments:['评论'],shares:['分享'],saves:['收藏']}};
function plan(config,bytes,publisher){
  const {version:next,generation,previous,max_chars,action_labels,metrics}=config;
  check(Object.keys(config).sort().join(' ')==='action_labels generation max_chars metrics previous version','invalid_release');
  const a=version(next),b=version(previous),at=a.findIndex((n,i)=>n!==b[i]);
  check(at!==-1&&a[at]>b[at]&&Number.isSafeInteger(generation)&&Number.isSafeInteger(generation+1)&&generation>1,
    'invalid_upgrade');
  check(Number.isSafeInteger(max_chars)&&max_chars>=100&&max_chars<=100000&&metrics&&Object.keys(metrics).length&&
    Object.keys(metrics).every(k=>['views','likes','comments','shares','saves'].includes(k)),'invalid_fields');
  const groups=[action_labels,...Object.values(metrics)];
  check(groups.every(a=>Array.isArray(a)&&a.length>0&&a.length<=4&&
    a.every(s=>typeof s==='string'&&/^[\u3400-\u9fffA-Za-z0-9 ]{1,24}$/u.test(s)&&s.trim()===s))&&
    new Set(groups.flat()).size===groups.flat().length,'invalid_labels');
  const parser={format:FORMAT,sha256:hash(bytes),bytes:bytes.toString('base64')};
  compile(parser);
  const projection={schema:2,action_labels,metrics,parser};
  const name='work-collection';
  const change={schema:1,action:'activate',generation,pack:{name,version:next,
    steps:[{id:'read',operation:'page.read',args:{max_chars},projection}]}};
  const rollback=JSON.stringify({schema:1,action:'rollback',name,generation:generation+1,target:previous});
  return {change,approval:codeRequest(change,publisher),rollback};
}
function main([mode,...args]){
  if(mode==='example'){
    check(args.length===1,'example NEW_FOLDER');
    write(args[0],{'metric.wasm':exampleBytes(),'release.json':JSON.stringify(example,null,2)+'\n'});
    return {example:true};
  }
  const first=mode==='prepare';
  check((first||mode==='bind'||mode==='assemble')&&args.length===(first?3:6),
    'prepare SOURCE PUBLISHER OUT or bind|assemble SOURCE PUBLISHER CODE SITE SIGNED OUT');
  const [source,pem,code,site,folder,out]=args;
  const publisher=read(pem,4096);
  const config=JSON.parse(read(path.join(source,'release.json'),8192));
  const {change,approval,rollback}=plan(config,read(path.join(source,'metric.wasm'),600),publisher);
  if(first){
    write(code,{'code.payload':approval});
    return {codeSha256:hash(approval)};
  }
  const trust={publisher,site:read(site,4096),sdk:read(code,4096)};
  const load=(name,max=16384)=>read(path.join(folder,name),max);
  const signed=(name,exact)=>{
    check(load(name+'.payload').equals(Buffer.from(exact)),'signed_input_changed');
    const sig=load(name+'.sig',64);
    check(sig.length===64,'raw_ed25519_required');
    return sig;
  };
  const parser=change.pack.steps[0].projection.parser;
  parser.approval=(mode==='bind'?signed('code',approval):load('code.sig',64)).toString('base64');
  verify(change,()=>trust,hash(publisher));
  const payload=JSON.stringify(change);
  if(mode==='bind'){
    write(out,{'activate.payload':payload,'rollback.payload':rollback,'code.sig':Buffer.from(parser.approval,'base64')});
    return {parserSha256:parser.sha256,version:change.pack.version};
  }
  const seal=(name,text)=>{
    const sig=signed(name,text);
    check(crypto.verify(null,Buffer.from(text),publicKey(publisher),sig),'incorrect_package_signature');
    return JSON.stringify({payload:text,signature:sig.toString('base64')});
  };
  const patch=seal('activate',payload),back=seal('rollback',rollback);
  write(out,{'update.json':patch,'rollback.json':back});
  return {parserSha256:parser.sha256,updateSha256:hash(patch),rollbackSha256:hash(back)};
}
module.exports={main,plan,example,exampleBytes};
if(require.main===module){
  try{console.log(JSON.stringify(main(process.argv.slice(2))));}
  catch(error){console.error(error.message);process.exitCode=1;}
}
