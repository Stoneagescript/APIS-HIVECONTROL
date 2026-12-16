// Additive login workflow. Reuses the existing account store, proxy and recorder.
module.exports=async function quickLogin({service,pool,recorder,activate},data){
 let account;
 if(data.id){
  account=service.list().find(a=>a.id===data.id);
  if(!account)throw Error('账号不存在');
  if(account.hive_owner||account.busy)throw Error('账号正在被任务使用，请先释放');
  if(account.mode==='pooled')throw Error('请先关闭后台环境，在原设置中切换到窗口模式');
  if(data.nodeId!==undefined&&data.nodeId!=='__keep__'){
   const node=data.nodeId?service.nodes.get(data.nodeId):null;
   const changed=node?(account.nodeId!==node.id||account.nodeRevision!==node.revision):!account.systemProxy;
   if(changed){
    if(account.active)await service.action(account.id,'close');
    const remaining=service.list().find(a=>a.id===account.id);
    account=service.add({...remaining||account,nodeId:node?.id||'',proxyUrl:'',direct:false,systemProxy:!node,upstreamMode:node?.routeMode||'auto'},remaining?.id||null);
   }
  }
 }else{
  const platform=require('./platforms.js')[data.platform];
  if(!platform||data.platform==='web')throw Error('请选择平台');
  if(data.nodeId)service.nodes.get(data.nodeId);
  account=service.add({name:String(data.name||'').trim()||platform.label+' · '+new Date().toLocaleString('zh-CN'),platform:data.platform,...(data.platform==='douyin'?{startURL:'https://creator.douyin.com/'}:{}),nodeId:data.nodeId,systemProxy:!data.nodeId,mode:'persistent',dataSaver:false});
 }
 let warning;
 if(account.dataSaver){if(account.active){await service.setDataSaver(account.id,false);warning="已切换全量加载；若二维码原先未加载，请刷新当前页一次。";}else account=service.add({...account,mode:"persistent",dataSaver:false},account.id);}
 if(!account.active)try{await service.action(account.id,'open')}catch{warning='页面加载未完成。登录环境尚待确认，可继续等待；未取得登录凭据不会收入账号库。';}
 const session=pool.active.get(account.id);
 if(!session||session.contextClosed)throw Error('登录创建未完成；请检查内存和代理后重试');
 await recorder.enable(account.id,session.context,session.page);activate(account.id);
 return {id:account.id,recording:true,warning};
};

// ALQQ reference: creator backend success route, then a 2-second settling period.
// This observes the original browser only; it never logs in or creates a second context.
const settling=new Map();
function observe(id,{url,credentials},now=Date.now()){
 let backend=false;try{const u=new URL(url);backend=u.protocol==='https:'&&u.hostname==='creator.douyin.com'&&u.pathname.startsWith('/creator-micro/')&&!/login|passport/i.test(u.pathname+u.search);}catch{}
 if(!backend||!credentials){settling.delete(id);return false;}
 if(!settling.has(id))settling.set(id,now);
 return now-settling.get(id)>=2000;
}
function forget(id){settling.delete(id);}
module.exports.observeDouyin=observe;module.exports.forgetDouyin=forget;

// Explicit, platform-scoped import. Never opens/decrypts another Chrome profile database.
const transfer=require('./cookie-transfer.cjs');
const platforms=require('./platforms.js');
async function preview({document,password,platform}){
 if(!transfer.LOGIN_RULES[platform])throw Error('请选择要导入的平台');
 if(Buffer.byteLength(typeof document==='string'?document:JSON.stringify(document||null))>2*1024*1024)throw Error('Cookie文件超过2 MiB');
 let data=await transfer.read(document,password),ignored=0,textExpired=0;
 if(typeof data==='string'){
  const text=data.replace(/^\uFEFF/,'').trim();
  if(text.startsWith('[')||text.startsWith('{')){try{data=JSON.parse(text)}catch{throw Error('Cookie JSON格式无效');}}
  else{
   const lines=text.split(/\r?\n/).filter(l=>l.trim()&&(!l.startsWith('#')||l.startsWith('#HttpOnly_')));
   if(!lines.length||lines.some(l=>l.replace(/^#HttpOnly_/,'').split('\t').length!==7))throw Error('请使用JSON或Netscape .txt；不接受原始Cookies数据库或缺少域名的请求头');
   const selected=lines.filter(l=>{const keep=transfer.scoped(l.replace(/^#HttpOnly_/,'').split('\t')[0],platform);if(!keep)ignored++;return keep;});
   const parsed=transfer.normalize(selected.join('\n'),platform);data=parsed.cookies;textExpired=parsed.expired;
  }
 }
 if(data?.encrypted)throw Error('Cookie文件尚未解密');
 if(data?.format==='apis-cookie-transfer'&&data.version!==1)throw Error('不支持的APIS迁移文件版本');
 if(data?.account?.platform&&data.account.platform!==platform)throw Error('文件声明的平台与所选平台不一致');
 if(data?.format==='apis-chrome-profile-cookies'&&(data.version!==1||data.platform!==platform))throw Error('Chrome导出文件的平台或版本不匹配');
 const list=Array.isArray(data)?data:data?.cookies;
 if(!Array.isArray(list)||list.length>5000)throw Error('需要Cookie数组或含cookies数组的JSON；不支持原始Chrome数据库');
 const selected=list.filter(c=>{let domain=c?.domain;if(!domain&&c?.url)try{domain=new URL(c.url).hostname;}catch{}const keep=transfer.scoped(domain,platform);if(!keep)ignored++;return keep;}).map(c=>{const out={...c};if(out.sameSite===null)delete out.sameSite;if(out.hostOnly===true&&out.domain)out.domain=out.domain.replace(/^\./,'');return out;});
 if(!selected.length)throw Error('文件里没有所选平台的Cookie');
 const normalized=transfer.normalize(selected,platform),admission=transfer.loginCredentials(platform,normalized.cookies),core=new Set(transfer.LOGIN_RULES[platform].flat());
 const coreNames=[...new Set(normalized.cookies.filter(c=>core.has(c.name)&&c.value.trim()).map(c=>c.name))].sort();
 return {...normalized,expired:normalized.expired+textExpired,platform,ignored,admission,coreNames,auxiliaryCount:normalized.cookies.filter(c=>!core.has(c.name)).length,sourceName:String(data?.account?.name||'').slice(0,100),formats:['.json','.txt','.apis'],loginVerified:false};
}
async function create(service,data){
 const parsed=await preview(data);if(!parsed.admission.accepted)throw Error('导入失败：缺少核心登录字段 '+parsed.admission.missing.join(', ')+'；未创建账号');
 if(data.id)throw Error('此入口只导入新环境；替换已有账号请使用受控cookies.import接口');
 const account=service.add({name:String(data.name||'').trim()||parsed.sourceName||platforms[data.platform].label+' · 导入 '+new Date().toLocaleString('zh-CN'),platform:data.platform,nodeId:data.nodeId||'',systemProxy:!data.nodeId,mode:'persistent',dataSaver:false,cookies:parsed.cookies});
 return {id:account.id,count:parsed.cookies.length,coreNames:parsed.coreNames,auxiliaryCount:parsed.auxiliaryCount,ignored:parsed.ignored,expired:parsed.expired,loginVerified:false};
}
module.exports.profileImport={preview,create};
