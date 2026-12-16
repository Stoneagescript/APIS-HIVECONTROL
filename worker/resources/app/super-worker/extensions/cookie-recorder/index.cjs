// Independent APIS extension. Never sees another tab's session or any proxy secret.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const canonicalPayload=payload=>({origin:payload.origin,cookies:[...payload.cookies].map(c=>Object.fromEntries(Object.entries(c).sort(([a],[b])=>a.localeCompare(b)))).sort((a,b)=>JSON.stringify([a.domain,a.path,a.name,a.partitionKey]).localeCompare(JSON.stringify([b.domain,b.path,b.name,b.partitionKey])))});
const digestPayload=payload=>crypto.createHash('sha256').update(JSON.stringify(payload)).digest('hex');
class CookieRecorder {
  constructor({root,seal,unseal,onChange=()=>{},scopeFor=()=>null,onCapture=()=>({})}){this.root=root;this.seal=seal;this.unseal=unseal;this.onChange=onChange;this.scopeFor=scopeFor;this.onCapture=onCapture;this.active=new Map();fs.mkdirSync(root,{recursive:true});}
  file(id){return path.join(this.root,crypto.createHash('sha256').update(id).digest('hex')+'.json');}
  entries(id){try{return JSON.parse(fs.readFileSync(this.file(id),'utf8'))}catch{return [];}}
  status(id){const list=this.entries(id);return {enabled:this.active.has(id),error:this.active.get(id)?.lastError||null,snapshots:list.length,lastAt:list.at(-1)?.at,count:list.at(-1)?.count||0,lastSavedAt:list.findLast(r=>r.savedToAccount)?.at,lastCredentialState:list.at(-1)?.credentialState};}
  append(id,payload,reason,extra={}){
    payload=canonicalPayload(payload);const cookies=payload.cookies,digest=digestPayload(payload),rows=this.entries(id);
    if(rows.at(-1)?.digest===digest&&reason!=='manual')return false;
    rows.push({at:new Date().toISOString(),reason,origin:payload.origin,count:cookies.length,digest,secret:this.seal(JSON.stringify(payload)),loginVerified:false,...extra});
    const file=this.file(id);fs.writeFileSync(file+'.tmp',JSON.stringify(rows.slice(-30)));fs.renameSync(file+'.tmp',file);return true;
  }
  seed(id,payload){if(payload?.cookies?.length)this.append(id,payload,'previous-account-save',{credentialState:'previously-collected'});}
  async enable(id,context,page){
    if(this.active.has(id))return this.status(id);
    const state={context,page,timer:null,tail:Promise.resolve(),generation:crypto.randomUUID()};
    const schedule=()=>{if(state.closing)return;clearTimeout(state.timer);state.timer=setTimeout(()=>this.capture(id,'cookie-change').catch(()=>{}),650);};
    state.listener=schedule;state.navigation=()=>{if(state.closing)return;clearTimeout(state.timer);state.timer=setTimeout(()=>this.capture(id,'navigation').catch(()=>{}),650);};
    this.active.set(id,state);
    if(context.ses){context.ses.cookies.on('changed',schedule);for(const event of ['did-finish-load','did-navigate','did-navigate-in-page'])page.wc.on(event,state.navigation);}
    else page.on('domcontentloaded',state.navigation);
    state.poll=setInterval(()=>{if(!state.pollBusy){state.pollBusy=true;this.capture(id,'poll').catch(()=>{}).finally(()=>state.pollBusy=false);}},2000);state.poll.unref();
    await this.capture(id,'enabled');this.onChange(id);return this.status(id);
  }
  async disable(id){const state=this.active.get(id);if(!state)return this.status(id);this.active.delete(id);clearTimeout(state.timer);clearInterval(state.poll);if(state.context.ses){state.context.ses.cookies.removeListener('changed',state.listener);for(const event of ['did-finish-load','did-navigate','did-navigate-in-page'])state.page.wc.removeListener(event,state.navigation);}else state.page.removeListener('domcontentloaded',state.navigation);await state.tail.catch(()=>{});this.onChange(id);return this.status(id);}
  finishAndDisable(id){    const state=this.active.get(id);if(!state)return Promise.resolve(this.status(id));if(state.finishing)return state.finishing;    state.closing=true;clearTimeout(state.timer);clearInterval(state.poll);    state.finishing=(async()=>{try{return await this.capture(id,'closing');}finally{await this.disable(id);}})();    return state.finishing;  }  capture(id,reason='manual'){
    const state=this.active.get(id);if(!state)throw Error('请先开启此标签的Cookie记录扩展');
    state.tail=state.tail.catch(()=>{}).then(async()=>{
      if(this.active.get(id)!==state||state.closing&&reason!=='closing'||(state.page.wc?state.page.wc.isDestroyed():state.page.isClosed()))return;
      const scope=this.scopeFor(id);let url;try{url=new URL(scope?.startURL||(state.page.wc?state.page.wc.getURL():state.page.url()));if(!['http:','https:'].includes(url.protocol))return;}catch{return;}
      const all=await state.context.cookies();const cookies=all.filter(c=>{const domain=c.domain.replace(/^\./,'');return scope?.platform?require('../../cookie-transfer.cjs').scoped(domain,scope.platform,[url.hostname]):url.hostname===domain||url.hostname.endsWith('.'+domain);});
      if(this.active.get(id)!==state)return;
      const payload=canonicalPayload({origin:url.origin,cookies});
      // Persist live site storage even when Cookie history itself needs no new row.
      const result=await this.onCapture(id,payload,reason,all)||{};
      if(this.append(id,payload,reason,{credentialState:result.accepted?'credentials-collected':'insufficient-or-unsupported',savedToAccount:!!result.saved,identityChanged:!!result.identityChanged}))this.onChange(id);
    }).then(result=>{if(state.lastError){state.lastError=null;this.onChange(id);}return result;},error=>{if(this.active.get(id)===state&&!state.lastError){state.lastError='自动保存暂未完成，将自动重试；保留上次记录';this.onChange(id);}throw error;});return state.tail;
  }
  latest(id){const row=this.entries(id).at(-1);if(!row)throw Error('此标签还没有Cookie记录');return {...JSON.parse(this.unseal(row.secret)),at:row.at};}
}
module.exports={CookieRecorder};
