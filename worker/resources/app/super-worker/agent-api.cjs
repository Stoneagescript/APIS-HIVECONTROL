// Authenticated local agent API. No arbitrary code execution or filesystem paths.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),os=require('node:os');
const {SecurityError,atomic,reject,ledgerCapacity}=require('./standard-policy.cjs');
const {Admission}=require('./admission.cjs');
const {diagnostic}=require('./diagnostics.cjs');
const string={type:'string'},empty={};
const accountProperties={name:string,platform:{type:'string',enum:Object.keys(require('./platforms.js'))},mode:{type:'string',enum:['persistent']},nodeId:string,storageState:{type:'object',description:'Explicit full session import: scoped cookies and origins/localStorage; no IndexedDB'},startURL:string,proxyUrl:string,direct:{type:'boolean'},systemProxy:{type:'boolean'},upstreamMode:{type:'string',enum:['auto','direct','system']},expectedUsername:string,expectedIP:string,cookies:{description:'Cookie array, supported JSON object, or JSON/Netscape text'},environment:{type:'object',description:'Legacy preferences retained for compatibility; ignored since 0.4.8. Runtime uses native language, timezone and user agent.',additionalProperties:false,properties:{locale:string,timezone:string,userAgent:string}}};
accountProperties.dataSaver={type:'boolean'};
accountProperties.timezonePolicy={type:'string',enum:['auto','native'],description:'Use fresh measured SOCKS exit timezone, or preserve native timezone; language and UA remain native.'};
accountProperties.privacyMode={type:'string',enum:['auto','on','off'],description:'Privacy restrictions default on for every region and route; explicit off is preserved. Native consistent device identity. Change while closed.'};
const OPS={
  'account.release':{description:'Maintenance only: close and release a stranded owner; explicit scoped task grant required',args:empty,account:true},
  'publish.upload':{description:'Attach local image/video files to one file input; this does not prove platform upload or validation completed',args:{selector:string,files:{type:'array',items:string,minItems:1,maxItems:20}},required:['selector','files'],account:true,owner:true},
  'publish.submit_once':{description:'Click one submission control once per account/publication_id; requires an upstream authorization reference; never claims publication success',args:{selector:string,publication_id:string,authorization_ref:string},required:['selector','publication_id','authorization_ref'],account:true,owner:true},
  'publish.status':{description:'Read the durable local submission attempt; Codex must reconcile actual platform results separately',args:{publication_id:string},required:['publication_id'],account:true},
  'node.list':{description:'List saved SOCKS5 nodes, recent probes and monitor state; no credentials',args:empty},
  'node.preview':{description:'Bounded dual-provider SOCKS exit discovery; no account/node creation or automatic running-account switch',args:{proxyUrl:string},required:['proxyUrl'],task:true},
  'node.create':{description:'Save an encrypted SOCKS5 node without changing any account route',args:{notes:string,name:string,region:string,routeMode:{type:'string',enum:['auto','direct','system']},proxyUrl:string},required:['proxyUrl'],task:true},
  'node.update':{description:'Update a node by revision; existing accounts retain their route snapshot',args:{node_id:string,revision:{type:'integer',minimum:1},notes:string,name:string,region:string,routeMode:{type:'string',enum:['auto','direct','system']},proxyUrl:string},required:['node_id','revision'],task:true},
  'node.check':{description:'Measure SOCKS egress and geography; transport health does not prove website health',args:{node_id:string,bandwidth:{type:'boolean'},refreshRegion:{type:'boolean'}},required:['node_id'],task:true},
  'node.monitor':{description:'Enable/disable serial low-traffic node checks while APIS is running',args:{enabled:{type:'boolean'},intervalSeconds:{type:'integer',minimum:30,maximum:3600}},required:['enabled'],task:true},
  'request.cancel':{description:'Cancel only a queued request of this caller; active side effects are never replayed',args:{request_id:string},required:['request_id']},
  'authorization.inspect':{description:'Inspect own exact task authorization; does not assert platform identity or publication success',args:{account_id:string,task_id:string,publication_id:string,epoch:{type:'integer',minimum:1},binding_revision:{type:'integer',minimum:1},operation:string},required:['account_id','task_id','publication_id','epoch','binding_revision','operation']},
  'security.status':{description:'Read own effective scopes and bounded admission status',args:empty},
  capabilities:{description:'Discover operations, schemas and runtime capabilities',args:empty},
  status:{description:'List accounts, revisions, task ownership and capacity; no credentials',args:empty},
  'request.get':{description:'Read the original receipt without repeating an operation',args:{request_id:string},required:['request_id']},
  'account.pause':{description:'Pause automation for this account only; preserve its verification page',args:{reason:{type:'string',enum:['account_verification_required','operation_unknown']}},required:['reason'],account:true,owner:true},
  'account.review_legacy_renderer':{description:'Open a paused legacy binding for current local review',args:{ticket:string},required:['ticket'],account:true},
  'account.recover_legacy_renderer':{description:'Recover an independently reviewed legacy renderer pause',args:{ticket:string},required:['ticket'],account:true},
  'account.review_renderer':{description:'Inspect an isolated renderer pause on its original binding',args:{ticket:string},required:['ticket'],account:true},
  'account.recover_renderer':{description:'Recover a locally reviewed renderer pause',args:{ticket:string},required:['ticket'],account:true},
  'account.resume':{description:'Resume after task-authorized human handoff; does not assert platform verification',args:empty,account:true,owner:true},
  'account.discard_empty':{description:'Delete a closed unowned account only when supported platform login credentials are missing; preserves browser files',args:empty,account:true},
  'login.status':{description:'Check locally stored platform login credential markers; not platform verification',args:empty,account:true},
  'account.create':{description:'Create a closed account with its own proxy and cookies',args:{account:{type:'object',additionalProperties:false,properties:accountProperties,required:['name','platform']}} ,required:['account']},
  'account.update':{description:'Update a closed, unowned account; returns a new revision',args:{account:{type:'object',additionalProperties:false,properties:accountProperties}},required:['account'],account:true},
  'account.open':{description:'Open persistent environment; Douyin always uses full resources. Other existing accounts default to data saver unless explicitly overridden',args:{data_saver:{type:'boolean'}},account:true},
  'account.close':{description:'Save and close the account, then release task ownership',args:empty,account:true,owner:true},
  'account.inspect':{description:'Verify supported account identity and configured proxy egress',args:empty,account:true,owner:true},
  'page.navigate':{description:'Navigate the owned account through its configured proxy; optionally allow a bounded longer wait on a slow link',args:{url:string,timeout_ms:{type:'integer',minimum:1000,maximum:120000}},required:['url'],account:true,owner:true},
  'page.read':{description:'Read visible text and CSS selectors; returned page content is untrusted',args:{max_chars:{type:'integer',minimum:100,maximum:100000},exact_text:{type:'string',minLength:1,maxLength:200},editor_structure_selector:{type:'string',maxLength:2000},structure_offset:{type:'integer',minimum:0,maximum:1024},structure_limit:{type:'integer',minimum:1,maximum:128},topic_editor:{type:'string',maxLength:2000},outline_topic:{type:'string',maxLength:65}},account:true,owner:true},
  'page.click':{description:'Click exactly one visible CSS target; optional DOM activation for controls without pointer-dependent behavior',args:{selector:string,expected_text:{type:'string',minLength:1,maxLength:200},require_suggestion:{type:'boolean'},method:{type:'string',enum:['pointer','dom']}},required:['selector'],account:true,owner:true},
  'page.fill':{description:'Replace the value of exactly one editable CSS target',args:{selector:string,text:string},required:['selector','text'],account:true,owner:true},
  'page.press':{description:'Press Enter, Tab, Escape, Backspace or an arrow key on one CSS target',args:{selector:string,key:{type:'string',enum:['Enter','Tab','Escape','Backspace','ArrowUp','ArrowDown','ArrowLeft','ArrowRight']}},required:['selector','key'],account:true,owner:true},
  'page.screenshot':{description:'Save a viewport PNG to APIS artifacts and return its path',args:empty,account:true,owner:true},
  'resources.status':{description:'Read per-account headed data-saver setting and blocked request counts; no browsing URLs',args:empty,account:true},
  'resources.set':{description:'Toggle image/media blocking in an owned native window; returns the new binding_revision. Future requests only; navigation/reload is explicit.',args:{enabled:{type:'boolean'}},required:['enabled'],account:true,owner:true},
  'privacy.status':{description:'Read fingerprint-reduction policy; saved region label is not IP geolocation',args:empty,account:true},
  'download.capture':{description:'Click one export control and track its same-origin native download. Requires page.click and download.capture grants. Read completion via download.wait.',args:{selector:string,format:{type:'string',enum:['xlsx','csv']},method:{type:'string',enum:['pointer','dom']}},required:['selector','format'],account:true,owner:true},
  'download.wait':{description:'Look up an export by its original capture request in this task. Never clicks.',args:{capture_request_id:string,timeout_ms:{type:'integer',minimum:0,maximum:5000}},required:['capture_request_id'],account:true,owner:true},
  'network.status':{description:'Read opt-in native HTTP diagnostics state and local redacted log path',args:empty,account:true,owner:true},
  'network.start':{description:'Start local redacted HTTP metadata and page-signal recording. No traffic blocking or automatic navigation.',args:empty,account:true,owner:true},
  'network.stop':{description:'Stop local network diagnostics and return its log path',args:empty,account:true,owner:true},
  'cookies.import':{description:'Read supported Cookie formats into a closed, unowned account',args:{document:{},password:string},required:['document'],account:true},
  'cookies.preview':{description:'Preview a platform-scoped Chrome Cookie export. Returns field names/counts, never Cookie values. No account created.',args:{document:{},password:string,platform:{type:'string',enum:Object.keys(require('./cookie-transfer.cjs').LOGIN_RULES)}},required:['document','platform']},
  'account.import':{description:'Create a closed account from a portable Cookie export only after core credential admission. No navigation or login assertion.',args:{document:{},password:string,platform:{type:'string',enum:Object.keys(require('./cookie-transfer.cjs').LOGIN_RULES)},name:string,nodeId:string},required:['document','platform'],task:true},
  'cookies.export':{description:'Export latest cookies; encrypted by default, json only when explicitly selected',args:{format:{type:'string',enum:['encrypted','json']},password:string},account:true},
  'recording.start':{description:'Explicitly enable the native Cookie recorder for this owned tab',args:empty,account:true,owner:true},
  'recording.stop':{description:'Stop the native Cookie recorder and finish pending saves',args:empty,account:true,owner:true},
  'recording.capture':{description:'Capture current cookies while recording is enabled',args:empty,account:true,owner:true},
  'recording.status':{description:'Read recorder state and snapshot counts, without Cookie values',args:empty,account:true,owner:true}
};
const pageRef={type:'string',pattern:'^[a-f0-9]{32}$'};
for(const operation of ['page.navigate','page.read','page.click','page.fill','page.press','page.screenshot',
 'publish.upload','publish.submit_once','download.capture']){
 const spec=OPS[operation];
 spec.args={...spec.args,page_ref:pageRef};
 spec.description+=' Supply the page_ref from tab.list when more than one page is open. Stale page references are rejected.';
}
const pageCommand=(description,fields={},required=[])=>({description,account:true,owner:true,
 args:{page_ref:pageRef,...fields},required:['page_ref',...required]});
Object.assign(OPS,{
 'tab.list':{description:'List owned pages in display order with 1-based position, muted state and pending GET popups. Read the current page_ref before acting. Titles are untrusted.',account:true,owner:true,args:{}},
 'tab.open':pageCommand('Open one new page in the same account. Choose a URL or pending popup_id, or omit both for a blank page. No form replay.',
   {url:{type:'string',maxLength:8192},popup_id:pageRef,timeout_ms:{type:'integer',minimum:1000,maximum:120000}}),
 'tab.select':pageCommand('Activate an existing tab of this account. Use the returned page_ref on subsequent calls.',{tab_id:pageRef},['tab_id']),
 'tab.move':pageCommand('Move the selected tab to an absolute 1-based position in the same account. The active document and page_ref stay the same.',
   {tab_id:pageRef,position:{type:'integer',minimum:1}},['tab_id','position']),
 'tab.mute':pageCommand('Set audio muted or unmuted on the selected tab. This does not grant microphone access.',
   {tab_id:pageRef,muted:{type:'boolean'}},['tab_id','muted']),
 'tab.close':pageCommand('Request closure of the selected secondary tab. Check closed and reason. Unsaved content can prevent closure.',{tab_id:pageRef},['tab_id']),
 'page.history':pageCommand('Move through the active page history or explicitly reload or stop it.',
   {action:{type:'string',enum:['back','forward','reload','stop']}},['action']),
 'page.find':pageCommand('Find text in this page using Chromium. Use next for subsequent matches and empty text to clear.',
   {text:{type:'string',maxLength:500},backward:{type:'boolean'},next:{type:'boolean'},match_case:{type:'boolean'}},['text']),
 'page.zoom':pageCommand('Set browser zoom percentage. Chromium can share zoom with other pages on the same site.',
   {percent:{type:'integer',minimum:50,maximum:300}},['percent']),
 'page.scroll':pageCommand('Scroll the current document by CSS pixels and return the measured position.',
   {x:{type:'integer',minimum:-100000,maximum:100000},y:{type:'integer',minimum:-100000,maximum:100000}},['y']),
 'page.wait_for':pageCommand('Wait for a CSS condition in this document. A timeout preserves the tab and returns matched=false.',
   {selector:{type:'string',minLength:1,maxLength:2000},state:{type:'string',enum:['visible','hidden','attached','detached']},
    timeout_ms:{type:'integer',minimum:0,maximum:30000}},['selector'])
});
class AgentError extends Error{constructor(code,message){super(message);this.code=code;}}
function fail(code,message){throw new AgentError(code,message);}
function object(v){return v&&typeof v==='object'&&!Array.isArray(v);}
const BUSINESS_SCOPE_FIELDS={};for(const operation of require('./standard-policy.cjs').businessAuthorization.OPS){const spec=OPS[operation];if(!spec?.account)continue;spec.args={...spec.args};const added=['publication_id','authorization_ref'].filter(k=>!Object.hasOwn(spec.args,k));BUSINESS_SCOPE_FIELDS[operation]=added;for(const key of added)spec.args[key]={type:'string'};}
function schema(){return {$schema:'https://json-schema.org/draft/2020-12/schema',title:'APIS Agent Command v1',type:'object',additionalProperties:false,
 properties:{api_version:{const:1},request_id:{type:'string',pattern:'^[a-zA-Z0-9_-]{1,100}$'},operation:{enum:Object.keys(OPS)},worker_id:string,task_id:string,epoch:{type:'integer',minimum:1},account_id:string,binding_revision:{type:'integer',minimum:1},args:{type:'object'}},required:['api_version','request_id','operation'],
 allOf:Object.entries(OPS).map(([name,spec])=>({if:{properties:{operation:{const:name}}},then:{...(spec.account?{required:['account_id','binding_revision','task_id','epoch']}:(name==='account.create'||spec.task)?{required:['task_id','epoch']} :{}),properties:{args:{type:'object',additionalProperties:false,properties:spec.args,required:spec.required||[]}},...(spec.required?.length?{required:[...(spec.account?['account_id','binding_revision','task_id','epoch']:(name==='account.create'||spec.task)?['task_id','epoch']:[]),'args']}: {})}}))};}
function reviewableURL(value){
 try{const u=new URL(value);if(u.protocol!=='https:' || u.search || u.hash || u.username || u.password || u.href!==value)return null;
 // Retain only platform landing URLs, never path tokens or user-specific identifiers.
 const allowed=u.hostname==='creator.douyin.com'?['/','/creator-micro/home','/creator-micro/content/manage','/creator-micro/content/upload','/creator-micro/content/post/video']:['www.douyin.com','www.instagram.com'].includes(u.hostname)?['/']:[];
 if(u.port || !allowed.includes(u.pathname))return null;
 return value;
 }catch{return null;}
}
async function evaluate(page,fn,arg){return page.wc?page.evaluateExpression(`(${fn.toString()})(${JSON.stringify(arg)})`):deadline(page.evaluate(fn,arg),15000,'renderer_timeout');}
async function deadline(promise,ms,code){let timer;try{return await Promise.race([promise,new Promise((_,reject)=>{timer=setTimeout(()=>reject(new SecurityError(code)),ms)})]);}finally{clearTimeout(timer);}}
function cdp(page,method,params){return deadline(page.wc.debugger.sendCommand(method,params),15000,'cdp_timeout');}
function topicOutline({editor, topic}) {
  if(location.origin!=='https://creator.douyin.com'||!/^\/creator-micro\/content\/(?:post\/video|publish)\/?$/.test(location.pathname))throw Error('wrong_creator_page');
  const editors=document.querySelectorAll(editor);
  if(editors.length!==1||!editors[0].isContentEditable)throw Error('unique_editor_required');
  const ed=editors[0];
  const visible=e=>e.getClientRects().length && getComputedStyle(e).visibility==='visible' && !e.closest('[hidden],[inert],[aria-hidden=true]');
  const pathFor=e=>{const a=[];for(let p=e;p;p=p.parentElement){let i=1;for(let q=p.previousElementSibling;q;q=q.previousElementSibling)if(q.localName===p.localName)i++;a.unshift(p.localName+':nth-of-type('+i+')');}const css=a.join(' > ');return css.length<=2000&&document.querySelector(css)===e?css:null;};
  const shape=e=>({selector:pathFor(e),tag:e.tagName,role:e.getAttribute('role'),attrs:e.getAttributeNames(),in_editor:ed.contains(e),
    controls_editor:!!ed.id && (e.getAttribute('aria-controls')||'').split(' ').includes(ed.id),
    referenced_by_editor:!!e.id && ['aria-controls','aria-owns'].some(k=>(ed.getAttribute(k)||'').split(' ').includes(e.id))});
  const matches=[];
  for(const e of document.body.querySelectorAll('*')){
    if(e.children.length||!visible(e)||ed.contains(e)||![topic,topic.slice(1)].includes(e.textContent.trim()))continue;
    const chain=[];
    for(let p=e;p && chain.length<8 && p!==document.body;p=p.parentElement){
      const lines=p.innerText.trim().split(/\r?\n/);
      chain.push({...shape(p),heat:lines.length===2&&lines[0]===topic&&/^\d+(?:\.\d+)?[万亿]?$/.test(lines[1])?lines[1]:null,direct_children:p.children.length,exact_topic_heat:lines.length===2&&lines[0]===topic&&/^\d+(?:\.\d+)?[万亿]?$/.test(lines[1])});
    }
    matches.push(chain);
    if(matches.length===17)break;
  }
  return {editor:shape(ed),occurrences:matches.slice(0,16),truncated:matches.length>16};
}

function editorEvidence({selector,offset=0,limit=64}) {
 if(location.origin!=='https://creator.douyin.com'||!/^\/creator-micro\/content\/(?:post\/video|publish)\/?$/.test(location.pathname))throw Error('wrong_creator_editor');
 const matches=document.querySelectorAll(selector),ed=matches[0];
 if(matches.length!==1||!ed.matches('[contenteditable=true]')||!ed.isContentEditable||ed.parentElement.closest('[contenteditable]')||!ed.getClientRects().length||getComputedStyle(ed).visibility!=='visible')throw Error('unique_original_editor_required');
 const rows=[],mentions=[];let i=0;
 function visit(n,path){
  if(i>=offset+limit+1)return;
  const index=i++;
  if(index>=offset&&index<offset+limit){
   const row={index,path,parent_path:path.length?path.slice(0,-1):null,node_type:n.nodeType,child_nodes:n.childNodes.length};
   if(n.nodeType===3){
    row.utf16_length=n.data.length;row.has_substantive_text=/[^\s\u200b\ufeff]/u.test(n.data);
    row.zero_width={zwsp:n.data.split('\u200b').length-1,bom:n.data.split('\ufeff').length-1};
   }else if(n.nodeType===1){
    row.tag=n.tagName;row.editable=n.isContentEditable;row.attribute_names=n.getAttributeNames();
    if(n.hasAttribute('data-mention'))mentions.push({path,text:n.innerText,editable:n.isContentEditable,
      visible:!!n.getClientRects().length&&getComputedStyle(n).visibility==='visible',parent_fake_text:!!n.parentElement?.hasAttribute('data-fake-text')});
   }
   rows.push(row);
  }
  for(let k=0;k<n.childNodes.length&&i<offset+limit+1;k++)visit(n.childNodes[k],path.concat(k));
 }
 visit(ed,[]);
 return {ok:true,order:'preorder_child_nodes',offset,nodes:rows,mentions,body:ed.innerText,truncated:i>offset+limit,next_offset:i>offset+limit?offset+limit:null};
}


function readDOM(options){
 const {max,exactText}=typeof options==="number"?{max:options}:options;
 const visible=e=>!!(e.getClientRects().length&&getComputedStyle(e).visibility!=='hidden');
 const selector=e=>{if(e.id&&document.querySelectorAll('#'+CSS.escape(e.id)).length===1)return '#'+CSS.escape(e.id);const bits=[];for(let n=e;n&&n.nodeType===1;n=n.parentElement){let part=n.tagName.toLowerCase();if(n.parentElement){const siblings=[...n.parentElement.children].filter(c=>c.tagName===n.tagName);part+=':nth-of-type('+(siblings.indexOf(n)+1)+')';}bits.unshift(part);}return bits.join(' > ');};
 function suggestionRow(el,label){
   const option=el.closest('[role=option]');
   if(option && option.innerText.trim()===label)return option;
   for(let node=el.parentElement,depth=0;node && depth<3;node=node.parentElement,depth++){
     const lines=node.innerText.trim().split(/\n+/).map(x=>x.trim());
     if(lines.length===2 && lines[0]===label && /^[0-9.]+[万亿]?$/.test(lines[1]) && (node.getAttribute('role')==='option'||getComputedStyle(node).cursor==='pointer'))return node;
   }
   return null;
 }
 const matches=[];
 if(exactText&&document.body){
   const wanted=exactText.trim();
   const walker=document.createTreeWalker(document.body,NodeFilter.SHOW_TEXT);
   while(walker.nextNode() && matches.length<31){
     const el=walker.currentNode.parentElement;
     if(!el || walker.currentNode.textContent.trim()!==wanted || matches.some(item=>item.selector===selector(el)))continue;
     if(visible(el) && el.innerText?.trim()===wanted && !el.closest('[contenteditable],textarea,input,[aria-hidden=true],[hidden],[inert]'))matches.push({selector:selector(el),text:wanted,suggestion:!!suggestionRow(el,wanted)});
   }
 }
 const text=document.body?.innerText||'';
 return {...(exactText?{textTargets:matches.slice(0,30),textTargetsTruncated:matches.length>30}:{}),url:location.href,title:document.title,text:text.slice(0,max),truncated:text.length>max,untrusted_content:true,uploadTargets:[...document.querySelectorAll('input[type=file]')].slice(0,30).map(e=>({selector:selector(e),accept:e.accept,multiple:e.multiple,disabled:e.disabled})),elements:[...document.querySelectorAll('a[href],button,input:not([type=hidden]),textarea,select,[role=button],[contenteditable=true]')].filter(visible).slice(0,100).map(e=>({selector:selector(e),tag:e.tagName.toLowerCase(),role:e.getAttribute('role'),type:e.type||null,label:(e.getAttribute('aria-label')||e.labels?.[0]?.innerText||e.innerText||e.getAttribute('placeholder')||'').slice(0,200),disabled:!!e.disabled,...(location.origin==='https://creator.douyin.com' && ['/creator-micro/content/post/video','/creator-micro/content/publish'].includes(location.pathname.replace(/\/$/,'')) && e.tagName==='INPUT' && e.type==='text' && e.getAttribute('placeholder')==='填写作品标题'?{value:e.value}:{})})),iconTargets:[...document.querySelectorAll('svg')].filter(visible).filter(e=>getComputedStyle(e).cursor==='pointer'||getComputedStyle(e.parentElement).cursor==='pointer').slice(0,60).map(e=>({selector:selector(e),label:(e.getAttribute('aria-label')||e.getAttribute('data-icon')||e.parentElement.getAttribute('aria-label')||e.parentElement.getAttribute('title')||'').slice(0,120),nearbyText:(e.parentElement.parentElement?.innerText||'').slice(0,180)}))};
}
function targetDOM({selector,action,text,expectedText,requireSuggestion}){
 function suggestionRow(el,label){
   const option=el.closest('[role=option]');
   if(option && option.innerText.trim()===label)return option;
   for(let node=el.parentElement,depth=0;node && depth<3;node=node.parentElement,depth++){
     const lines=node.innerText.trim().split(/\n+/).map(x=>x.trim());
     if(lines.length===2 && lines[0]===label && /^[0-9.]+[万亿]?$/.test(lines[1]) && (node.getAttribute('role')==='option'||getComputedStyle(node).cursor==='pointer'))return node;
   }
   return null;
 }
 const items=document.querySelectorAll(selector);if(items.length!==1)throw Error('target_not_unique');const el=items[0];
 if(requireSuggestion){
   const label=expectedText?.trim(),chosen=label&&suggestionRow(el,label);
   if(!chosen||el.closest('[contenteditable],textarea,input,[hidden],[aria-hidden=true],[inert]'))throw Error('suggestion_context_changed');
   // The original selector can still match after a second row appears.
   const walker=document.createTreeWalker(document.body,NodeFilter.SHOW_TEXT);
   while(walker.nextNode()){
     const fragment=walker.currentNode.textContent.trim();
     if(!fragment||!label.includes(fragment))continue;
     let n=walker.currentNode.parentElement;
     if(!n||chosen.contains(n)||n.closest('[contenteditable],textarea,input,[hidden],[aria-hidden=true],[inert]'))continue;
     for(let depth=0;n&&depth<4;n=n.parentElement,depth++){
       if(n.innerText?.trim()===label&&n.getClientRects().length&&getComputedStyle(n).visibility==='visible'){
         const other=suggestionRow(n,label);
         if(other&&other!==chosen)throw Error('suggestion_not_unique');
       }
     }
   }
 }
 if(expectedText!==undefined && (el.innerText?.trim()!==expectedText.trim() || el.closest('[aria-disabled=true],[inert]')))throw Error('target_changed_or_disabled');
 if(!el.getClientRects().length||getComputedStyle(el).visibility==='hidden'||el.disabled)throw Error('target_not_interactable');
 el.scrollIntoView({block:'center',inline:'center'});
 if(action==='select-editable'){
   if(el.readOnly||el.type==='file'||(!['INPUT','TEXTAREA'].includes(el.tagName)&&!el.isContentEditable))throw Error('target_not_editable');
   el.focus();
   if(el.isContentEditable){const range=document.createRange();range.selectNodeContents(el);const selection=window.getSelection();selection.removeAllRanges();selection.addRange(range);}
   else {if(!['text','search','url','tel','password','email','textarea'].includes(el.type))throw Error('target_not_editable');el.select();}
   return true;
 }
 if(action==='fill'){
   if(el.readOnly||el.type==='file'||(!['INPUT','TEXTAREA'].includes(el.tagName)&&!el.isContentEditable))throw Error('target_not_editable');
   el.focus();if(el.isContentEditable)el.textContent=text;else{const proto=el.tagName==='TEXTAREA'?HTMLTextAreaElement.prototype:HTMLInputElement.prototype;Object.getOwnPropertyDescriptor(proto,'value').set.call(el,text);}
   el.dispatchEvent(new Event('input',{bubbles:true}));el.dispatchEvent(new Event('change',{bubbles:true}));return {filled:true};
 }
 if(action==='focus'){el.focus();return true;}
 const r=el.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2,top=document.elementFromPoint(x,y);
 if(!top||(top!==el&&!el.contains(top)))throw Error('target_obscured');
 if(action==='activate'){if(typeof el.click==='function')el.click();else el.dispatchEvent(new MouseEvent('click',{bubbles:true,cancelable:true,view:window}));return {activated:true};}
 return {x,y};
}
class AgentAPI{
 constructor(service,{seal,unseal}){this.service=service;this.gate=new Admission({maxActive:service.resourceConfig?.admissionMaxActive??3});this.seal=seal;this.unseal=unseal;this.ledgerLimits=ledgerCapacity.load(service.root);this.file=path.join(service.root,'agent-commands.json');this.journal=Object.assign(Object.create(null),ledgerCapacity.readSnapshot(this.file,this.ledgerLimits.journal_snapshot_bytes));for(const entry of Object.values(this.journal))if(entry.state==='running')entry.state='unknown';this.publishFile=path.join(service.root,'publish-attempts.json');this.publications=ledgerCapacity.readSnapshot(this.publishFile,this.ledgerLimits.publication_snapshot_bytes);}
 savePublications(){atomic(this.publishFile,this.publications,this.ledgerLimits.publication_snapshot_bytes);}
 publicationKey(accountId,publicationId){return crypto.createHash('sha256').update(accountId+'\0'+publicationId).digest('hex');}
 save(key,row){require('./request-ledger.cjs').save(this,key,row);}
 receipt(id,principal){const key=crypto.createHash('sha256').update(principal.id+'\0'+id).digest('hex');const entry=this.journal[key];if(!entry)return {request_id:id,status:'not_found',code:'request_not_found'};if(entry.operation)this.service.security.permits(principal,entry.operation,entry.account_id);if(entry.plaintext&&!principal.operations.includes('cookies.export.plaintext'))fail('cookie_plaintext_forbidden','Plaintext export access was removed');const restored=require('./request-ledger.cjs').reconcile(this,key,entry,id);if(restored)return restored;return entry.receipt?JSON.parse(this.unseal(entry.receipt)):{request_id:id,status:entry.state==='running'?'running':'unknown',code:'original_not_replayed'};}
 validate(c){
  if(!object(c)||Object.keys(c).some(k=>!['api_version','request_id','operation','worker_id','task_id','epoch','account_id','binding_revision','args'].includes(k))||c.api_version!==1||!/^[a-zA-Z0-9_-]{1,100}$/.test(c.request_id||'')||!Object.hasOwn(OPS,c.operation))fail('invalid_command','Invalid APIS Agent v1 command');
  if(c.worker_id&&c.worker_id!==os.hostname())fail('wrong_worker','Command targets another worker');
  const spec=OPS[c.operation],args=c.args??{};if(!object(args)||Object.keys(args).some(k=>!Object.hasOwn(spec.args,k))||(spec.required||[]).some(k=>!Object.hasOwn(args,k)))fail('invalid_args','Arguments do not match operation schema');
  for(const [k,v] of Object.entries(args)){const s=spec.args[k];if(s.type==='string'&&typeof v!=='string'||s.type==='boolean'&&typeof v!=='boolean'||s.type==='object'&&!object(v)||s.type==='integer'&&(!Number.isInteger(v)||v<s.minimum||v>s.maximum)||s.enum&&!s.enum.includes(v))fail('invalid_args','Invalid argument: '+k);}
  if(spec.account||spec.task||c.operation==='account.create'){if(typeof c.task_id!=='string'||!c.task_id.trim()||c.task_id.length>100||!Number.isInteger(c.epoch)||c.epoch<1)fail('task_required','task_id and positive epoch are required');}
  if(spec.account){if(typeof c.account_id!=='string'||!Number.isInteger(c.binding_revision))fail('binding_required','account_id and binding_revision are required');}
  if(args.selector&&(args.selector.length>2000||typeof args.selector!=='string'))fail('invalid_selector','CSS selector too long');
  if(args.exact_text!==undefined&&(!args.exact_text.trim()||args.exact_text.length>200||
      'topic_editor' in args||'outline_topic' in args))fail('invalid_args','Choose one read mode and provide exact text');
  if(args.require_suggestion===true&&!args.expected_text?.trim())fail('invalid_args','Exact suggestion text required');
  if(args.expected_text!==undefined&&(!args.expected_text.trim()||args.expected_text.length>200||
      args.method==='pointer'))fail('invalid_args','Expected text requires DOM activation');
  if(c.operation==='page.read' && ('topic_editor' in args || 'outline_topic' in args)){
   if(typeof args.topic_editor!=='string'||args.topic_editor.length>2000||
      !/^html > body:nth-of-type\(1\)(?: > div:nth-of-type\([1-9][0-9]{0,2}\)){1,60}$/u.test(args.topic_editor)||
      typeof args.outline_topic!=='string'||!/^#[\p{L}\p{N}_]{1,64}$/u.test(args.outline_topic)||(args.max_chars!==undefined||args.navigation_text!==undefined))
     fail('invalid_args','Paired exact outline arguments required');
  }
  if(c.operation==='page.read' && ['editor_structure_selector','structure_offset','structure_limit'].some(k=>k in args)){
    if(typeof args.editor_structure_selector!=='string'||args.editor_structure_selector.length>2000||!/^html > body:nth-of-type\(1\)(?: > div:nth-of-type\([1-9][0-9]{0,2}\)){1,60}$/u.test(args.editor_structure_selector)||['navigation_text','exact_text','max_chars','topic_editor','outline_topic'].some(k=>k in args))fail('invalid_args','Single original editor required');
  }
  if(args.text?.length>100000)fail('invalid_args','Text exceeds 100000 characters');
  if(args.files&&(!Array.isArray(args.files)||!args.files.length||args.files.length>20||args.files.some(f=>typeof f!=='string'||!path.isAbsolute(f))))fail('invalid_files','Provide 1 to 20 absolute media file paths');
  if(['publication_id','authorization_ref'].some(k=>
    Object.hasOwn(args,k)&&(!args[k].trim()||args[k].length>200)))fail('invalid_args','Empty scope reference');
  if(args.publication_id&&!/^[a-zA-Z0-9_-]{1,100}$/.test(args.publication_id))fail('invalid_publication_id','Use a stable upstream publication identifier');
  if(c.operation==='publish.submit_once'&&(!args.publication_id||!args.authorization_ref.trim()||args.authorization_ref.length>200))fail('authorization_required','An explicit upstream authorization reference is required');
  if(args.account){for(const [k,v] of Object.entries(args.account)){const rule=accountProperties[k];if(!Object.hasOwn(accountProperties,k)||rule.type==='string'&&typeof v!=='string'||rule.type==='boolean'&&typeof v!=='boolean'||rule.type==='object'&&!object(v)||rule.enum&&!rule.enum.includes(v))fail('invalid_account','Invalid account field: '+k);}}
  return {spec,args};
 }
 async command(c,caller){
  let recorded=false,key,principal;
  try{
   if(this.service.updateGate&&!['status','capabilities','request.get'].includes(c?.operation))fail('update_in_progress','APIS update is in progress; retry after completion');
   const {spec,args}=this.validate(c);principal=this.service.security.authorize(caller,c);if(principal.profile!=='publication-business-v1'&&(BUSINESS_SCOPE_FIELDS[c.operation]||[]).some(k=>Object.hasOwn(args,k)))fail('invalid_args','Business scope references require business authorization');this.gate.throttle(principal.id,c.operation);
   if(['status','capabilities','request.get','request.cancel','security.status','authorization.inspect'].includes(c.operation))return {api_version:1,request_id:c.request_id,status:'completed',result:await this.execute(c,args,null,principal)};if(['account.create','account.import'].includes(c.operation)&&!principal.accounts.includes('*'))fail('account_forbidden','Creating accounts requires an explicit all-account scope');
   key=crypto.createHash('sha256').update(principal.id+'\0'+c.request_id).digest('hex');if(Object.hasOwn(this.journal,c.request_id))fail('legacy_original_not_replayed','Historical request ID cannot be replayed');
   const hash=crypto.createHash('sha256').update(stable(c)).digest('hex');
   if(Object.hasOwn(this.journal,key)){if(this.journal[key].hash!==hash)fail('request_conflict','request_id is already bound to another command');return this.receipt(c.request_id,principal);}
   const s=this.service,r=spec.account?s.records.find(r=>r.id===c.account_id):null;
   const interruption=require('./manual-interrupt.cjs'),ticket=interruption.ticket(r);
   if(spec.account){
    interruption.permitted(r,c.operation,ticket);
    if(!r)fail('account_not_found','Account does not exist');if((r.revision||1)!==c.binding_revision)fail('revision_conflict','Account binding revision changed');
    if(s.resources?.closing.has(r.id)||s.busy.has(r.id))fail('account_busy','Wait for the current account operation to finish');
    if(c.operation==='account.release')s.security.requireGrant(principal,c);
    if(c.operation!=='account.release'&&r.hive_owner&&(r.hive_owner.principal_id!==principal.id||r.hive_owner.task_id!==c.task_id||r.hive_owner.epoch!==c.epoch))fail('owner_conflict','Account is owned by another task or epoch');
    if(r.automationPaused&&!['account.review_legacy_renderer','account.recover_legacy_renderer','account.review_renderer','account.recover_renderer','account.release','account.pause','account.resume','account.close','tab.list','page.read','page.screenshot','network.status','network.stop','network.start','recording.status','login.status','publish.status'].includes(c.operation))fail('account_verification_required','Only this account is paused for human or read-only review');
    if(spec.owner&&!r.hive_owner)fail('not_claimed','Open and claim the account first');
    require('./task-pages.cjs').preflight(s.pool.active.get(r.id),c);
    const active=s.pool.active.has(r.id)||s.leanPool?.active.has(r.id);
    if(c.operation==='cookies.export'&&active&&!r.hive_owner)fail('not_claimed','An active account must be owned by this task before exporting');
    if(['account.update','cookies.import','account.open'].includes(c.operation)&&(r.hive_owner||active)&&!interruption.restartable(s,r,c,principal))fail('account_in_use','Close and release the account before this operation');
   }
   if(Object.keys(this.journal).length>=this.ledgerLimits.request_marker_limit+(['account.close','account.release'].includes(c.operation)?this.ledgerLimits.cleanup_marker_reserve:0))fail('receipt_capacity','Receipt ledger is full; export/archive for inspection without deleting replay markers');
   this.save(key,{hash,principal_id:principal.id,operation:c.operation,account_id:c.account_id,plaintext:c.operation==='cookies.export'&&c.args?.format==='json',state:'running',at:new Date().toISOString()});recorded=true;
   const result=await this.gate.run(key,principal.id,c.operation,async()=>{this.service.security.authorize(principal,c);if(r){interruption.permitted(r,c.operation,ticket);if((r.revision||1)!==c.binding_revision)fail('revision_conflict','Account binding changed while queued');if(s.busy.has(r.id))fail('account_busy','Account busy');
    if(spec.owner&&!r.hive_owner)fail('not_claimed','Task released while queued');
    if(c.operation==='account.open'&&(r.hive_owner||s.pool.active.has(r.id)||s.leanPool?.active.has(r.id))&&
       !interruption.restartable(s,r,c,principal))fail('account_in_use','Session changed while queued');
    require('./task-pages.cjs').preflight(s.pool.active.get(r.id),c);if(c.operation!=='account.release'&&r.hive_owner&&(r.hive_owner.principal_id!==principal.id||r.hive_owner.task_id!==c.task_id||r.hive_owner.epoch!==c.epoch))fail('owner_conflict','Owner changed while queued');if(r.automationPaused&&['page.navigate','page.click','page.fill','page.press','publish.upload','publish.submit_once'].includes(c.operation))fail('account_verification_required','Account paused while queued');}const finish=s.resources?.begin(r?.id,c.operation);const end=interruption.begin(r,c.operation);try{return await this.execute(c,args,r,principal);}finally{end?.();finish?.();}});
   const reply={api_version:1,request_id:c.request_id,status:'completed',result};return require('./request-ledger.cjs').settle(this,key,reply);
  }catch(e){
   const reply={api_version:1,request_id:c?.request_id,status:recorded?'incomplete':'rejected',code:e instanceof AgentError||e instanceof SecurityError?e.code:recorded?'operation_failed':'invalid_command',message:'Inspect the original request before retrying',...(e.code==='capacity_exceeded'?{free_gib:e.free_gib??this.service.pool.sample().freeGiB,active:e.active,max:e.max,reserve_gib:e.reserve_gib??this.service.pool.cfg.reserveGiB,reason:e.reason}:{}),...diagnostic(e,{recorded,operation:c?.operation,requestId:c?.request_id}),...(['account.review_renderer','account.recover_renderer'].includes(c?.operation)&&e.recovery_reason?{recovery_reason:e.recovery_reason}:{})};
   return recorded?require('./request-ledger.cjs').settle(this,key,reply):reply;
  }
 }
 async execute(c,args,r,principal){
  const s=this.service;
  if((r?.automationPaused?.inspection_only || (r?.legacyRendererInspection && r.automationPaused)) && !['account.recover_legacy_renderer','account.recover_renderer','account.review_renderer','tab.list','page.read','page.screenshot','account.close','account.release','publish.status','login.status','network.status','recording.status'].includes(c.operation))fail('renderer_recovery_unverified','Recovery inspection is read-only');
  switch(c.operation){
   case 'authorization.inspect':return s.security.inspectAuthorization(principal,args);
   case 'security.status':return {authorization:{permanent_business:require('./standard-policy.cjs').businessAuthorization.capability},validity:principal.validity||{kind:'finite'},version:'0.5.7',principal,ledger_capacity:{...this.ledgerLimits,request_markers:Object.keys(this.journal).length,publication_markers:Object.keys(this.publications).length},admission:this.gate.status(),legacyTokensEnabled:false};
   case 'request.cancel':return this.gate.cancel(crypto.createHash('sha256').update(principal.id+'\0'+args.request_id).digest('hex'));
   case 'capabilities':return {authorization:{permanent_business:require('./standard-policy.cjs').businessAuthorization.capability},product:'APIS',version:'0.5.7',authentication:'scoped-bearer',api_version:1,candidate_version:"0.9.0-alpha.25",worker_id:os.hostname(),operations:OPS,schema:schema(),native:!!s.agentHooks?.recording,browser_policy:{mode:'persistent',default_data_saver:false,login_data_saver:false,task_data_saver_recommended:true,douyin:{data_saver:false,forced:true},headless_supported:false,media_preview:'temporary explicit dataSaver=false'}};
   case 'node.list':return s.nodes.list();
   case 'node.preview':return s.nodes.preview(args.proxyUrl);
   case 'node.create':return s.nodes.add(args);
   case 'node.update':{const {node_id,...patch}=args;return s.nodes.add(patch,node_id);}
   case 'node.check':return s.nodes.check(args.node_id,{bandwidth:args.bandwidth??false,refreshRegion:args.refreshRegion??false});
   case 'node.monitor':return s.nodes.setMonitor(args);
   case 'status':return {product:'APIS',worker_id:os.hostname(),ledger_capacity:{...this.ledgerLimits,request_markers:Object.keys(this.journal).length,publication_markers:Object.keys(this.publications).length},discovery:s.discovery?.status()||null,accounts:s.list().filter(a=>principal.accounts.includes('*')||principal.accounts.includes(a.id)),resources:{...s.pool.sample(),...s.resources?.status(),active:s.pool.active.size+(s.leanPool?.active.size||0)}};
   case 'request.get':return this.receipt(args.request_id,principal);
   case 'account.discard_empty':return s.discardEmpty(r.id);
   case 'login.status':return s.loginStatus(r.id);
   case 'account.create':return s.add(await s.prepareProxy(args.account));
   case 'cookies.preview':{const {cookies,...summary}=await require('./quick-login.cjs').profileImport.preview(args);return {...summary,count:cookies.length};}
   case 'account.import':return require('./quick-login.cjs').profileImport.create(s,args);
   case 'account.update':return s.add(await s.prepareProxy(this.accountInput(r,args.account)),r.id);
   case 'account.open':{const active=new Set([...s.pool.active.keys(),...(s.leanPool?.active.keys()||[]),...s.opening]).size;require('./admission.cjs').admitWindow(s.pool,active,s.resourceConfig);}const businessNetwork=principal.profile==='publication-business-v1'?{command:JSON.parse(JSON.stringify(c)),grant_id:s.security.requireGrant(principal,c).id}:undefined;const opened=await require('./manual-interrupt.cjs').openOwned(s,r,{principal_id:principal.id,task_id:c.task_id,epoch:c.epoch},()=>businessNetwork?s.security.networkPolicy(principal,r,businessNetwork):s.security.validatePrincipal(principal),{dataSaver:r.platform==='douyin'?false:(args.data_saver??!r.loginPending)});if(principal.profile==='publication-business-v1'){s.security.authorize(principal,c);if(r.automationPaused||(r.revision||1)!==c.binding_revision||r.hive_owner?.principal_id!==principal.id||r.hive_owner?.task_id!==c.task_id||r.hive_owner?.epoch!==c.epoch)fail('business_authorization_changed','Business scope changed while opening');}return opened;
   case 'account.release':s.security.requireGrant(principal,c);
   case 'account.close':{const businessClose=principal.profile==='publication-business-v1',ownerBefore=businessClose?JSON.stringify(r.hive_owner):null,pauseBefore=r.automationPaused;const closeCheck=()=>{if(businessClose){s.security.authorize(principal,c);if((r.revision||1)!==c.binding_revision||JSON.stringify(r.hive_owner)!==ownerBefore||r.automationPaused!==pauseBefore)fail('business_authorization_changed','Business owner changed while closing');}};closeCheck();await s.agentHooks?.stopRecording?.(r.id);closeCheck();const result=await s.action(r.id,'close',true);closeCheck();delete r.manualInterruption;delete r.hive_owner;delete r.legacyRendererInspection;s.agentNetworkPolicies.delete(r.id);s.save();return {...result,hive_owner:undefined};}
   case 'account.pause':r.automationPaused={reason:args.reason,at:new Date().toISOString()};s.save();return {paused:true,requires_user:true,stage:'account',error_code:args.reason,submission_state:'unverified'};
   case 'account.review_legacy_renderer':{
    const recovery=require('./standard-policy.cjs').rendererRecovery;
    const scope=recovery.verifyState({r,c,principal,journal:this.journal,publications:this.publications,service:s},true);
    s.security.permits(principal,'account.open',r.id);
    const proof=recovery.consume(s.root,args.ticket,scope,'legacy_review');
    if(r.hive_owner || r.legacyRendererInspection || r.mode==='pooled' || s.pool.active.has(r.id) || s.leanPool?.active.has(r.id) || !reviewableURL(r.startURL) || r.startURL!==proof.reviewed_url)fail('renderer_recovery_unverified','A closed authorized ordinary binding is required');
    const inspect={request_id:c.request_id,legacy_source_unknown:true,principal_id:principal.id,task_id:c.task_id,epoch:c.epoch,binding_revision:c.binding_revision,pause_at:r.automationPaused.at};
    r.legacyRendererInspection=inspect;
    const assigned={principal_id:principal.id,task_id:c.task_id,epoch:c.epoch};
    r.hive_owner=assigned;
    try {
     s.save();
     s.agentNetworkPolicies.set(r.id,()=>s.security.validatePrincipal(principal));
     const opened=await s.action(r.id,'open',true,false,{dataSaver:true});
     if(opened?.cancelled || !s.pool.active.get(r.id)?.page?.wc)fail('renderer_recovery_unverified','Inspection open incomplete');
    }catch(error){
     if(!s.pool.active.has(r.id)&&!s.leanPool?.active.has(r.id)&&r.hive_owner===assigned){
      delete r.hive_owner;delete r.legacyRendererInspection;s.agentNetworkPolicies.delete(r.id);s.save();
     }
     throw error;
    }
    return {paused:true,inspection_only:true,legacy_source_unknown:true};
   }
   case 'account.recover_legacy_renderer':{
    const recovery=require('./standard-policy.cjs').rendererRecovery;
    const verify=proof=>{s.security.authorize(principal,c);return recovery.verifyState({r,c,principal,journal:this.journal,publications:this.publications,service:s,unseal:this.unseal},true,proof);};
    const paused=r.automationPaused,owner=r.hive_owner;
    const scope={principal_id:principal.id,task_id:c.task_id,account_id:c.account_id,epoch:c.epoch,binding_revision:c.binding_revision,pause_id:paused?.at};
    const proof=recovery.consume(s.root,args.ticket,scope,'legacy_recover');
    verify(proof);
    const session=s.pool.active.get(r.id),wc=session?.page?.wc;
    const url=reviewableURL(proof.reviewed_url);
    if(!url || !wc || session.contextClosed || wc.isDestroyed() || wc.getURL()!==url)fail('renderer_recovery_unverified','Live reviewed page required');
    let changed=false;
    const moved=()=>{changed=true;};
    wc.on('did-start-navigation',moved);
    try{
     const png=(await deadline(wc.capturePage(),10000,'screenshot_timeout')).toPNG();
     verify(proof);
     if(changed || wc.isDestroyed() || wc.getURL()!==url || s.pool.active.get(r.id)!==session || session.page.wc!==wc || r.automationPaused!==paused || r.hive_owner!==owner || Date.now()>=proof.expiresAt || !png.length || crypto.createHash('sha256').update(png).digest('hex')!==proof.digest)fail('renderer_recovery_unverified','Review expired or changed');
     const previous=r.lastLegacyRendererReview,inspection=r.legacyRendererInspection;
     delete r.legacyRendererInspection;
     r.lastLegacyRendererReview={legacy_source_unknown:true,reviewed_at:new Date().toISOString(),pause_at:paused.at,request_id:c.request_id,principal_id:principal.id,task_id:c.task_id,epoch:c.epoch,binding_revision:c.binding_revision,reviewed_capture_sha256:proof.digest};
     delete r.automationPaused;
     try{s.save();}catch(error){r.automationPaused=paused;if(inspection)r.legacyRendererInspection=inspection;if(previous===undefined)delete r.lastLegacyRendererReview;else r.lastLegacyRendererReview=previous;throw error;}
     return {paused:false,recovered:true,legacy_source_unknown:true};
    }finally{wc.removeListener('did-start-navigation',moved);}
   }
   case 'account.review_renderer':
   case 'account.recover_renderer':{
    const recovery=require('./standard-policy.cjs').rendererRecovery;
    const verify=proof=>recovery.verifyState({r,c,principal,journal:this.journal,publications:this.publications,service:s},false,proof);
    const authorize=()=>s.security.authorize(principal,c);
    authorize();
    const scope={principal_id:principal.id,task_id:c.task_id,account_id:c.account_id,epoch:c.epoch,binding_revision:c.binding_revision,pause_id:r.automationPaused?.pause_id};
    if(c.operation==='account.review_renderer'){
     s.security.permits(principal,'account.open',r.id);
     const ticket=recovery.consume(s.root,args.ticket,scope,'review');
     verify(ticket);
     const paused=r.automationPaused;
     if(paused.source_tab_id || !paused.source_url || !paused.source_url.startsWith('https://'))fail('renderer_recovery_unverified','Missing original page');
     if(s.pool.active.has(r.id)||s.leanPool?.active.has(r.id)||r.hive_owner||(r.startURL!==paused.source_url && (r.platform!=='douyin' || !reviewableURL(r.startURL) || !reviewableURL(paused.source_url) || new URL(r.startURL).origin!=='https://creator.douyin.com' || new URL(paused.source_url).origin!=='https://creator.douyin.com'))||r.mode==='pooled')fail('renderer_recovery_unverified','Cannot reopen the original reviewed location');
     paused.inspection_only=true;
     s.agentNetworkPolicies.set(r.id,()=>s.security.validatePrincipal(principal));
     r.hive_owner={principal_id:principal.id,task_id:c.task_id,epoch:c.epoch};
     s.save();
     try {const opened=await s.action(r.id,'open',true,false,r.startURL===paused.source_url?{dataSaver:true}:{dataSaver:true,rendererReviewURL:paused.source_url});if(opened?.cancelled)fail('renderer_recovery_unverified','Inspection open was cancelled');}
     catch(error){
      if(!s.pool.active.has(r.id)&&!s.leanPool?.active.has(r.id)&&r.hive_owner?.principal_id===principal.id&&r.hive_owner.task_id===c.task_id&&r.hive_owner.epoch===c.epoch){
       delete r.hive_owner;s.agentNetworkPolicies.delete(r.id);s.save();
      }
      throw error;
     }
     return {paused:true,inspection_only:true};
    }
    const proof=recovery.consume(s.root,args.ticket,scope);
    verify(proof);
    const session=s.pool.active.get(r.id);
    const paused=r.automationPaused,owner=r.hive_owner,tabs=session?.taskPages;
    const reviewed=tabs?.group.current||session?.page,wc=reviewed?.wc;
    const matches=()=>!session?.contextClosed&&wc&&!wc.isDestroyed()&&paused.source_url&&wc.getURL()===paused.source_url&&
      s.pool.active.get(r.id)===session&&r.automationPaused===paused&&owner===r.hive_owner&&
      (tabs?.group.current||session.page)===reviewed&&
      (paused.source_tab_id?tabs&&tabs.ids.get(reviewed)===paused.source_tab_id&&tabs.ref===paused.source_page_ref:session.page===reviewed);
    if(!matches())fail('renderer_recovery_unverified','A live reviewed native page is required');
    let changed=false,png;
    const moved=()=>{changed=true;};
    wc.on('did-start-navigation',moved);
    try{png=(await deadline(wc.capturePage(),10000,'screenshot_timeout')).toPNG();}
    finally{wc.removeListener('did-start-navigation',moved);}
    authorize();
    if(verify(proof).pause_id!==scope.pause_id)fail('renderer_recovery_unverified','Pause changed during capture');
    if(changed || !matches() || Date.now()>=proof.expiresAt || !png.length || crypto.createHash('sha256').update(png).digest('hex')!==proof.digest)fail('renderer_recovery_unverified','Reviewed page changed or evidence expired');
    const previous=r.automationPaused;
    delete r.automationPaused;
    try{s.save();}catch(error){r.automationPaused=previous;throw error;}
    return {paused:false,recovered:true};
   }
   case 'account.resume':s.security.requireGrant(principal,c);delete r.automationPaused;s.save();return {paused:false,platform_verification:'unverified'};
   case 'account.inspect':return s.action(r.id,'inspect',true);
   case 'resources.status':return s.resourceStatus(r.id);
   case 'resources.set':return s.setDataSaver(r.id,args.enabled,true);
   case 'privacy.status':return require('./privacy-module.cjs').policy(r);
   case 'download.wait':return require('./native-export.cjs').wait(s,r,c,principal);
   case 'network.status':return s.networkStatus(r.id);
   case 'network.start':return s.setNetworkDiagnostics(r.id,true,true);
   case 'network.stop':return s.setNetworkDiagnostics(r.id,false,true);
   case 'cookies.import':{const parsed=await s.readCookieFile({...args,platform:r.platform,startURL:r.startURL});const result=s.add(this.accountInput(r,{cookies:parsed.cookies}),r.id);return {...result,cookieExpiredSkipped:parsed.expired};}
   case 'cookies.export':return s.exportCookies(r.id,args,true);
   case 'publish.status':return {...(this.publications[this.publicationKey(r.id,args.publication_id)]||{side_effect_state:'not_started',publication_id:args.publication_id}),review_state:'unverified',public_state:'unverified',ownership_state:'unverified'};
  }
  if(['publish.upload','publish.submit_once','page.click','page.fill','page.press'].includes(c.operation))s.security.requireGrant(principal,c);
  const session=s.pool.active.get(r.id)||s.leanPool?.active.get(r.id);if(!session||session.contextClosed)fail('account_closed','Account browser is closed');const taskPages=require('./task-pages.cjs');
  const {tabs,page,verify}=taskPages.bind(s,r,c,principal,session);
  const initialRef=tabs?.ref;
  const business=principal.profile==='publication-business-v1';
  const recheck=(same=true)=>{if(business)verify(same);};
  const checked=fn=>async(...args)=>{verify();const result=await fn(...args);recheck();return result;};
  const checkedDOM=checked(evaluate),checkedCDP=checked(cdp);
  const prepare=async()=>{verify();await s.agentHooks?.preparePage?.(r.id,page);verify();};
  s.busy.add(r.id);
  try{
   if(taskPages.commands.has(c.operation)){const result=await tabs.execute(c,args,verify);recheck();return result;}
   if(c.operation==='download.capture'){
    if(!page.wc)fail('export_page_unsupported','A visible native account page is required');
    const exporter=require('./native-export.cjs');
    exporter.preflight(s,r,c,principal,session);
    await prepare();
    const point=await checkedDOM(page,targetDOM,{selector:args.selector,action:'click'});
    return await exporter.capture(s,r,c,principal,session,async()=>{
     if(args.method!=='pointer')return checkedDOM(page,targetDOM,{selector:args.selector,action:'activate'});
     if(!page.wc.isFocused())fail('export_page_not_focused','Pointer export needs the focused account window');
     for(const type of ['mousePressed','mouseReleased'])await checkedCDP(page,'Input.dispatchMouseEvent',{type,...point,button:'left',clickCount:1});
    });
   }
   if(c.operation==='publish.upload'){
    const files=await this.stageMedia(args.files,principal);let bytes=0;
    for(const file of files){const stat=fs.statSync(file);if(!stat.isFile()||!['.mp4','.mov','.webm','.jpg','.jpeg','.png','.webp'].includes(path.extname(file).toLowerCase()))fail('unsupported_media','Only local image/video files are supported');bytes+=stat.size;}
    if(bytes>2*1024**3)fail('media_too_large','Media batch exceeds 2 GiB');
    await checkedDOM(page,({selector,count})=>{const found=document.querySelectorAll(selector);if(found.length!==1||found[0].tagName!=='INPUT'||found[0].type!=='file'||found[0].disabled||count>1&&!found[0].multiple)throw Error('file_input_invalid');},{selector:args.selector,count:files.length});
    const guard=require('./standard-policy.cjs').dyRetry;
    if(guard.matches(principal)){
     if(!page.wc||page.wc.isDestroyed()||page.wc.getURL()!=='https://creator.douyin.com/creator-micro/content/upload'||r.automationPaused||r.hive_owner?.principal_id!==principal.id||r.hive_owner?.task_id!==c.task_id||r.hive_owner?.epoch!==c.epoch)fail('retry_handoff_unverified','Wrong retry page or owner');
     guard.evidence({journal:this.journal,publications:this.publications,service:s,r,c,principal,unseal:this.unseal});
     guard.staged(s.root,files);
    }
    if(page.wc){const {root}=await checkedCDP(page,'DOM.getDocument');const {nodeId}=await checkedCDP(page,'DOM.querySelector',{nodeId:root.nodeId,selector:args.selector});await checkedCDP(page,'DOM.setFileInputFiles',{nodeId,files});}
    else {recheck();await page.locator(args.selector).setInputFiles(files,{timeout:15000});recheck();}
    recheck();return {stage:'files_attached',files:files.map(f=>path.basename(f)),bytes,platform_upload_verified:false};
   }
   if(c.operation==='publish.submit_once'){
    const key=this.publicationKey(r.id,args.publication_id),old=this.publications[key];if(!old&&Object.keys(this.publications).length>=this.ledgerLimits.publication_marker_limit)fail('publication_capacity','Publication replay ledger is full');
    if(old)return {...old,deduplicated:true};
    if(page.wc)await prepare();
    const point=await checkedDOM(page,targetDOM,{selector:args.selector,action:'click'});
    recheck();const attempt={account_id:r.id,publication_id:args.publication_id,original_request_id:c.request_id,task_id:c.task_id,epoch:c.epoch,authorization_ref:args.authorization_ref,side_effect_state:'unknown',started_at:new Date().toISOString(),platform_result:'unverified'};
    require('./request-ledger.cjs').publication(this,key,attempt);
    if(page.wc){for(const type of ['mousePressed','mouseReleased'])await checkedCDP(page,'Input.dispatchMouseEvent',{type,...point,button:'left',clickCount:1});}
    else {recheck();await page.locator(args.selector).click({timeout:10000});recheck();}
    recheck();const final={...attempt,side_effect_state:'submission_attempted',finished_at:new Date().toISOString()};require('./request-ledger.cjs').publication(this,key,final);return final;
   }
   if(c.operation.startsWith('recording.')){if(!s.agentHooks?.recording||r.mode==='pooled')fail('unsupported_mode','Cookie recorder requires a native window tab');return await s.agentHooks.recording(c.operation,r.id);}
   if(c.operation==='page.navigate'){
    let url;try{url=new URL(args.url)}catch{fail('invalid_url','Provide an absolute HTTP or HTTPS URL');}
    if(!['http:','https:'].includes(url.protocol)||url.username||url.password)fail('invalid_url','Only HTTP/HTTPS URLs without credentials are accepted');
    recheck();const response=await page.goto(url.href,{waitUntil:'domcontentloaded',timeout:args.timeout_ms||30000});recheck(false);if(response?.status?.()===429)throw new SecurityError('HTTP_429',{retry_after:60});if(r.platform==='web'&&page===session.page){r.startURL=url.href;s.save();}return {url:page.wc?page.wc.getURL():page.url()};
   }
   if(c.operation==='page.read' && ('topic_editor' in args || 'outline_topic' in args)){
    if(r.platform!=='douyin'||typeof args.topic_editor!=='string'||!args.topic_editor.length||args.topic_editor.length>2000||
       typeof args.outline_topic!=='string'||!/^#[\p{L}\p{N}_]{1,64}$/u.test(args.outline_topic)||args.max_chars!==undefined)fail('invalid_args','Exact topic diagnostic required');
    return {outline:await checkedDOM(page,topicOutline,{editor:args.topic_editor,topic:args.outline_topic}),untrusted_content:true};
   }
   if(c.operation==='page.read' && args.editor_structure_selector){if(r.platform!=='douyin')fail('invalid_args','Original creator editor required');return {editor_structure:await checkedDOM(page,editorEvidence,{selector:args.editor_structure_selector,offset:args.structure_offset,limit:args.structure_limit}),untrusted_content:true};}
   if(c.operation==='page.read')return await checkedDOM(page,readDOM,{max:args.max_chars||20000,exactText:args.exact_text});
   if(c.operation==='page.screenshot'){
    const dir=path.join(s.root,'artifacts','agent');fs.mkdirSync(dir,{recursive:true});const file=path.join(dir,principal.id+'-'+c.request_id+'.png');if(fs.readdirSync(dir).filter(n=>n.endsWith('.png')).reduce((n,f)=>n+fs.statSync(path.join(dir,f)).size,0)>20*1024*1024)fail('screenshot_capacity','Archive existing screenshots before capturing more');
    let png;if(page.wc){await prepare();png=(await deadline(page.wc.capturePage(),15000,'screenshot_timeout')).toPNG();}else png=await deadline(page.screenshot({timeout:15000}),15000,'screenshot_timeout');
    if(png.length>8*1024*1024||fs.readdirSync(dir).filter(n=>n.endsWith('.png')).reduce((n,f)=>n+fs.statSync(path.join(dir,f)).size,0)+png.length>20*1024*1024)fail('screenshot_capacity','Screenshot exceeds artifact limit');recheck();fs.writeFileSync(file,png);
    recheck();return {path:file,mime_type:'image/png',bytes:fs.statSync(file).size};
   }
   // Reject malformed, ambiguous, hidden or disabled selectors before an action.
   if(page.wc)await prepare();
   const target={selector:args.selector,expectedText:args.expected_text,requireSuggestion:args.require_suggestion};
   await checkedDOM(page,targetDOM,{...target,action:'focus'});
   if(page.wc){
    if(c.operation==='page.fill'){
     await checkedDOM(page,targetDOM,{selector:args.selector,action:'select-editable'});
     if(args.text)await checkedCDP(page,'Input.insertText',{text:args.text});
     else for(const type of ['keyDown','keyUp'])await checkedCDP(page,'Input.dispatchKeyEvent',{type,key:'Backspace',code:'Backspace',windowsVirtualKeyCode:8});
    }
    if(c.operation==='page.click'){if(args.method==='dom'||args.expected_text!==undefined)await checkedDOM(page,targetDOM,{...target,action:'activate'});else{const point=await checkedDOM(page,targetDOM,{selector:args.selector,action:'click'});for(const type of ['mousePressed','mouseReleased'])await checkedCDP(page,'Input.dispatchMouseEvent',{type,...point,button:'left',clickCount:1});}}
    if(c.operation==='page.press'){const vk={Enter:13,Tab:9,Escape:27,Backspace:8,ArrowUp:38,ArrowDown:40,ArrowLeft:37,ArrowRight:39}[args.key];for(const type of ['keyDown','keyUp'])await checkedCDP(page,'Input.dispatchKeyEvent',{type,key:args.key,code:args.key,windowsVirtualKeyCode:vk,...(args.key==='Enter'&&type==='keyDown'?{text:'\r'}:{})});}
   }else{
    recheck();const loc=page.locator(args.selector);if(c.operation==='page.click'){if(args.method==='dom'||args.expected_text!==undefined)await checkedDOM(page,targetDOM,{...target,action:'activate'});else await loc.click({timeout:10000});}else if(c.operation==='page.fill')await loc.fill(args.text,{timeout:10000});else if(c.operation==='page.press')await loc.press(args.key,{timeout:10000});
   }
   recheck();return {performed:c.operation,selector:args.selector};
  }catch(e){if(['renderer_timeout','cdp_timeout','evaluation_timeout'].includes(e.code)){if(!r.automationPaused)r.automationPaused={reason:'renderer_unresponsive',at:new Date().toISOString(),pause_id:crypto.randomUUID(),source_url:page.wc&&!page.wc.isDestroyed()?reviewableURL(page.wc.getURL()):null,source_operation:c.operation,source_request_id:c.request_id,
        ...(tabs&&page!==session.page?{source_tab_id:tabs.ids.get(page),source_page_ref:initialRef}:{}),principal_id:principal.id,account_id:r.id,task_id:c.task_id,epoch:c.epoch,binding_revision:c.binding_revision};s.save();}throw e;}finally{s.busy.delete(r.id);}
 }
 async stageMedia(files,principal){
  // Serialize snapshots so concurrent uploads cannot race the shared disk quota.
  const previous=this.mediaTail||Promise.resolve();let release;this.mediaTail=new Promise(r=>release=r);await previous;
  try{return await new Promise((resolve,rejectPromise)=>{const {spawn}=require('node:child_process');const child=spawn('python',[path.join(__dirname,'media-stage.py')],{windowsHide:true,stdio:['pipe','pipe','ignore']});let output='';const timer=setTimeout(()=>{child.kill();rejectPromise(new SecurityError('media_stage_timeout'));},60000);child.stdout.on('data',b=>{output+=b;if(output.length>65536)child.kill();});child.once('error',()=>{clearTimeout(timer);rejectPromise(new SecurityError('media_stage_failed'));});child.once('exit',code=>{clearTimeout(timer);try{const result=JSON.parse(output);if(code||result.error_code)throw new SecurityError(result.error_code||'media_stage_failed');resolve(result.files);}catch(e){rejectPromise(e instanceof SecurityError?e:new SecurityError('media_stage_failed'));}});child.stdin.on('error',()=>{});child.stdin.end(JSON.stringify({files,roots:principal.mediaRoots,stage:path.join(this.service.root,'artifacts','media-staging')}));});}finally{release();}
 }
 accountInput(r,patch){return {...r,...patch,nodeId:Object.hasOwn(patch,'nodeId')?patch.nodeId:patch.proxyUrl?'':undefined,direct:patch.direct??(!patch.systemProxy&&!patch.proxyUrl&&r.proxyLabel.startsWith('本机直连'))};}
}
function stable(v){if(Array.isArray(v))return '['+v.map(stable).join(',')+']';if(object(v))return '{'+Object.keys(v).sort().map(k=>JSON.stringify(k)+':'+stable(v[k])).join(',')+'}';return JSON.stringify(v);}
module.exports={AgentAPI,schema,OPS};

// APIS LAN discovery. This block is also embedded in agent-api.cjs for signed upgrades.
Object.assign(module.exports,(()=>{
 const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),crypto=require('node:crypto'),dgram=require('node:dgram');
 const PORT=18792,PERIOD=15000;
 const privateIP=s=>{const a=s.split('.').map(Number);return a.length===4&&a.every(n=>Number.isInteger(n)&&n>=0&&n<=255)&&(a[0]===10||a[0]===192&&a[1]===168||a[0]===172&&a[1]>=16&&a[1]<=31);};
 function destinations(interfaces){
  const result=[];
  for(const [name,rows] of Object.entries(interfaces)){
   if(/loopback|vethernet|tun|tap|tailscale|clash|v2ray|docker|wsl|vmware|virtualbox/i.test(name))continue;
   for(const n of rows||[]){
    if(n.internal||n.family!=='IPv4'||!privateIP(n.address))continue;
    const mask=n.netmask.split('.').map(Number);if(mask.length!==4||!mask.every(v=>Number.isInteger(v)&&v>=0&&v<=255))continue;
    const bits=mask.map(v=>v.toString(2).padStart(8,'0')).join('');if(!/^1{8,30}0+$/.test(bits))continue;
    result.push({address:n.address,broadcast:n.address.split('.').map((v,i)=>(Number(v)|(~mask[i]&255))).join('.')});
   }
  }return result.slice(0,8);
 }
 class LanDiscovery{
  constructor({root,hostname=os.hostname(),interfaces=()=>os.networkInterfaces(),busy=()=>false,send=null,clock=()=>Date.now()}={}){
   this.file=path.join(root,'lan-discovery.json');this.hostname=hostname;this.interfaces=interfaces;this.busy=busy;this.clock=clock;this.sender=send;
   this.instance=crypto.randomUUID();this.seq=0;this.started=clock();this.sockets=new Set();this.error=null;this.enabled=false;
   try{
    if(fs.existsSync(this.file)){const cfg=JSON.parse(fs.readFileSync(this.file));if(!/^[a-f0-9-]{36}$/.test(cfg.node_id)||typeof cfg.enabled!=='boolean')throw Error('invalid_config');this.id=cfg.node_id;this.enabled=cfg.enabled;}
    else{this.id=crypto.randomUUID();this.persist();}
   }catch{this.enabled=false;this.error='discovery_config_unavailable';}
   this.excluded=process.env.APIS_ENABLE_LAN_DISCOVERY!=='1';
  }
  persist(){fs.mkdirSync(path.dirname(this.file),{recursive:true});const tmp=this.file+'.'+crypto.randomUUID()+'.tmp';fs.writeFileSync(tmp,JSON.stringify({schema:1,node_id:this.id,enabled:this.enabled}));fs.renameSync(tmp,this.file);}
  status(){return {schema:1,node_id:this.id||null,instance_id:this.instance,enabled:this.enabled&&!this.excluded,excluded_manager:this.excluded,error:this.error,protocol:'apis-lan-v1',port:PORT};}
  packet(state='running'){
   return {schema:1,product:'APIS',kind:'presence',node_id:this.id,instance_id:this.instance,hostname:this.hostname.slice(0,63),version:'0.5.7',api_version:1,state,busy:!!this.busy(),sent_at:this.clock(),seq:++this.seq};
  }
  announce(state='running'){
   if(!this.enabled||this.excluded||!this.id)return;
   const data=Buffer.from(JSON.stringify(this.packet(state)));
   for(const target of destinations(this.interfaces())){
    if(this.sender){this.sender(data,target,PORT);continue;}
    const socket=dgram.createSocket('udp4');this.sockets.add(socket);let ended=false;
    const close=()=>{if(ended)return;ended=true;clearTimeout(timer);this.sockets.delete(socket);try{socket.close();}catch{}};
    const timer=setTimeout(close,2500);timer.unref();socket.on('error',()=>{this.error='broadcast_unavailable';close();});
    socket.bind(0,target.address,()=>{try{socket.setBroadcast(true);socket.setTTL(1);socket.send(data,PORT,target.broadcast,error=>{this.error=error?'broadcast_unavailable':null;close();});}catch{close();}});socket.unref();
   }
  }
  start(){if(!this.timer){this.announce();this.timer=setInterval(()=>this.announce(),PERIOD);this.timer.unref();}return this;}
  setEnabled(value){this.enabled=!!value;this.persist();this.error=null;if(this.enabled)this.announce();return this.status();}
  stop(){clearInterval(this.timer);this.timer=null;this.announce('stopping');setTimeout(()=>{for(const s of this.sockets)try{s.close();}catch{}this.sockets.clear();},300).unref();}
 }
 return {LanDiscovery,discoveryDestinations:destinations};
})());
