'use strict';
const crypto=require('node:crypto');
const {publicKey}=require('./sdk-delivery.cjs');
const {FORMAT,program}=require('./metric-engine.cjs');
const check=(ok,msg)=>{if(!ok)throw Error(msg);};
const sha=bytes=>crypto.hash('sha256',bytes);

function codeRequest(change,publisher){
  publicKey(publisher);
  const copy=structuredClone(change);
  const step=copy?.pack?.steps?.[0];
  check(copy?.action==='activate'&&copy.pack?.name==='work-collection'&&copy.pack.steps?.length===1&&
        step?.operation==='page.read'&&step.projection?.schema===2,'metric_patch_target');
  const parser=step.projection.parser;
  program(parser);
  delete parser.approval;
  return Buffer.from(JSON.stringify({format:FORMAT,packageKeySha256:sha(publisher),
    changeSha256:sha(JSON.stringify(copy)),moduleSha256:parser.sha256}));
}
function verify(change,loadTrust,expectedPublisher){
  if(!change.pack.steps.some(s=>s.projection?.schema===2))return null;
  check(typeof loadTrust==='function','sdk_delivery_disabled');
  const trust=loadTrust();
  check(trust?.publisher&&trust.site&&trust.sdk,'sdk_delivery_disabled');
  check(sha(trust.publisher)===expectedPublisher,'sdk_trust_changed');
  const key=publicKey(trust.sdk);
  check(!key.equals(publicKey(trust.publisher))&&!key.equals(publicKey(trust.site)),
    'sdk_independent_key_required');
  const content=codeRequest(change,trust.publisher);
  const projection=change.pack.steps[0].projection;
  const {approval}=projection.parser;
  check(typeof approval==='string'&&/^[A-Za-z0-9+/]{86}==$/.test(approval)&&
    crypto.verify(null,content,key,Buffer.from(approval,'base64')),'sdk_approval_invalid');
  return projection;
}
// Exercise the actual, restricted parser process before the host switches a
// single route. A registration, credential, real URL load or API call is never used.
async function preflight(projection){
  const {projectReceipt}=require('./packs/collection/project.cjs');
  const [key,labels]=Object.entries(projection.metrics)[0];
  const text=['00:12','local sample',projection.action_labels[0],'2026年01月02日 03:04',labels[0]+'：0'].join('\n');
  const result=await projectReceipt({status:'completed',request_id:'0'.repeat(32),
    result:{url:'https://creator.douyin.com/creator-micro/content/manage',text}},projection)
    .catch(()=>{throw Error('metric_self_test_failed');});
  check(result.result?.rows?.length===1&&result.result.rows[0][key]===0&&
    result.result.parser_sha256===projection.parser.sha256,'metric_self_test_failed');
}
module.exports={codeRequest,verify,preflight};
