// Loopback account console. Uses own profiles; never changes ALQQ's account store.

const fs=require('node:fs'),path=require('node:path'),http=require('node:http');

const crypto=require('node:crypto'),{spawn,spawnSync}=require('node:child_process');

const os=require('node:os');

const {BrowserPool,validateCookies}=require('./browser-pool.cjs');

const transfer=require('./cookie-transfer.cjs');

const platforms=require('./platforms.js');

const privacyModule=require('./privacy-module.cjs');

const BASE=__dirname;

function browserEnvironment(record={}){

  // Only fresh, route-matched exit observations can select a timezone. Language/UA remain native.

  const native=reason=>({policy:'native',reason,environment:{}}),g=record.proxyGeography;

  if(record.timezonePolicy==='native')return native('user-selected-native');

  if(record.systemProxy||!String(record.proxyLabel||'').startsWith('socks5://'))return native('exit-not-measured');

  if(!g||g.status!=='detected'||g.source!=='ipwho.is'||!g.ip||typeof g.timezone!=='string'||!g.timezone)return native('timezone-not-measured');

  const age=Date.now()-Date.parse(g.checkedAt);if(!Number.isFinite(age)||age< -300000||age>86400000)return native('observation-expired');

  try{new Intl.DateTimeFormat('en',{timeZone:g.timezone}).format();}catch{return native('invalid-timezone');}

  return {policy:'exit-timezone',source:g.source,exitIP:g.ip,checkedAt:g.checkedAt,environment:{timezoneId:g.timezone}};

}

function webScope(url){try{const u=new URL(url);return ['http:','https:'].includes(u.protocol)?[u.hostname]:[];}catch{return [];}}

function protect(mode,value){

  const r=spawnSync('python',[path.join(BASE,'protect.py'),mode],{input:value,windowsHide:true,maxBuffer:16*1024*1024});

  if(r.status!==0)throw Error('本机加密凭据不可用');return r.stdout.toString();

}

class Desktop {

  constructor({root=path.join(BASE,'.runtime','desktop'),headless=false,reserveGiB=400/1024,maxActive=null,admissionMaxActive=3,idleMinutes=15,testMode=false,poolFactory}={}){

    if(headless&&!testMode)throw Error('无头浏览器已停用，请使用原生有头省流模式');

    this.root=root;fs.mkdirSync(root,{recursive:true});this.file=path.join(root,'accounts.json');

    this.resourceConfig=require('./admission.cjs').options({maxActive,reserveGiB,admissionMaxActive,idleMinutes});
    const poolConfig={root:path.join(root,'profiles'),maxActive,mode:'persistent',headless,reserveGiB,isolatedFixtureNetwork:testMode};

    this.pool=poolFactory?poolFactory(poolConfig):new BrowserPool(poolConfig);

    try{this.records=require('./account-store.cjs').load(this.file);}catch(error){this.pool.shutdown().catch(()=>{});throw error;}

    this.bridges=new Map();this.testMode=testMode;this.busy=new Set();this.token=crypto.randomBytes(24).toString('hex');

    this.headless=headless;this.reserveGiB=reserveGiB;this.leanPool=null;

    this.opening=new Set();this.openTasks=new Map();this.agentNetworkPolicies=new Map();

    this.hiveFile=path.join(root,'hive-commands.json');this.hiveCommands=fs.existsSync(this.hiveFile)?JSON.parse(fs.readFileSync(this.hiveFile,'utf8')):{};

    const hiveKey=path.join(root,'hive-token.dpapi');

    if(!fs.existsSync(hiveKey))fs.writeFileSync(hiveKey,protect('seal',crypto.randomBytes(32).toString('hex')));

    this.hiveToken=protect('open',fs.readFileSync(hiveKey));

    this.nodes=new (require('./node-registry.cjs').NodeRegistry)({root,seal:v=>protect('seal',v),unseal:v=>protect('open',v),onChange:()=>this.onNodeChange?.(),autoDetect:!testMode});

    this.security=new (require('./standard-policy.cjs').SecurityStore)(root);

    this.resources=new (require('./admission.cjs').ResourcePolicy)(this,this.resourceConfig);
    this.agent=new (require('./agent-api.cjs').AgentAPI)(this,{seal:v=>protect('seal',v),unseal:v=>protect('open',v)});
    this.resources.start();

  }

  save(){require('./account-store.cjs').save(this.file,this.records);}

  audit(accountId,action,status){require('./admission.cjs').boundedLog(path.join(this.root,'events.jsonl'),{at:new Date().toISOString(),accountId,action,status});}

  saveHive(){fs.writeFileSync(this.hiveFile+'.tmp',JSON.stringify(this.hiveCommands,null,2));fs.renameSync(this.hiveFile+'.tmp',this.hiveFile);}

  async hiveCommand(c){

    if(this.updateGate&&c?.operation!=='status')throw Error('正在应用补丁，请稍后重试');

    const keys=['schema_version','request_id','system','worker_id','operation','account_id','task_id','epoch','package_version','binding_revision'];

    if(Object.keys(c).some(k=>!keys.includes(k))||c.schema_version!==1||c.system!=='HIVE'||c.worker_id!==os.hostname()||

      !/^[a-zA-Z0-9_-]{1,100}$/.test(c.request_id||'')||!['status','open','inspect','close'].includes(c.operation))throw Error('HIVE指令信封无效');

    if(c.operation!=='status'&&(!c.account_id||typeof c.task_id!=='string'||!c.task_id||!Number.isInteger(c.epoch)||c.epoch<1||c.package_version!=='0.3.0'))throw Error('HIVE任务身份或版本不匹配');

    const hash=crypto.createHash('sha256').update(JSON.stringify(Object.fromEntries(Object.entries(c).sort(([a],[b])=>a.localeCompare(b))))).digest('hex');

    const old=this.hiveCommands[c.request_id];

    if(old){if(old.hash!==hash)throw Error('请求编号已绑定其他指令');return old.receipt||{request_id:c.request_id,status:'unknown',code:'original_not_replayed'};}

    const r=c.operation==='status'?null:this.records.find(r=>r.id===c.account_id);

    if(c.operation!=='status'){

      if(!r)throw Error('账号不存在');

      if(c.binding_revision!==(r.revision||1))throw Error('HIVE账号绑定版本已变化');

      if(r.hive_owner&&(r.hive_owner.task_id!==c.task_id||r.hive_owner.epoch!==c.epoch))throw Error('账号由另一HIVE任务或执行代次占用');

      if(!r.hive_owner&&c.operation!=='open')throw Error('HIVE需要先领取账号环境');

      if(c.operation==='open'&&(this.pool.active.has(r.id)||this.leanPool?.active.has(r.id)))throw Error('已有活动账号环境，不重复打开');

    }

    this.hiveCommands[c.request_id]={hash,command:c,state:'started'};this.saveHive();

    if(r){r.hive_owner={task_id:c.task_id,epoch:c.epoch};this.save();}

    let receipt;

    try{

      const result=c.operation==='status'?{product:'APIS',package_version:'0.3.0',accounts:this.list(),resources:{...this.pool.sample(),active:this.pool.active.size+(this.leanPool?.active.size||0)}}:await this.action(c.account_id,c.operation,true);

      if(r&&c.operation==='close'){delete r.hive_owner;this.save();}

      receipt={request_id:c.request_id,worker_id:os.hostname(),task_id:c.task_id,epoch:c.epoch,status:'completed',result};

    }catch{receipt={request_id:c.request_id,worker_id:os.hostname(),task_id:c.task_id,epoch:c.epoch,status:'incomplete',code:'inspect_original_account_state'};}

    this.hiveCommands[c.request_id].receipt=receipt;this.hiveCommands[c.request_id].state=receipt.status;this.saveHive();return receipt;

  }

  list(){return this.records.map(({secret,...r})=>({...r,browserEnvironment:browserEnvironment(r),privacy:privacyModule.policy(r),revision:r.revision||1,active:this.pool.active.has(r.id)||!!this.leanPool?.active.has(r.id),busy:this.busy.has(r.id),opening:this.opening.has(r.id)}));}

  rememberLoginProxy(r,secret){
    if(!r.rememberSocksAfterLogin||r.loginPending)return null;
    try{
      secret??=JSON.parse(protect('open',r.secret));
      if(!transfer.loginCredentials(r.platform,secret.cookies||[]).accepted)return null;
      if(r.nodeId||!String(secret.proxyUrl||'').startsWith('socks5:'))return null;
      const result=this.nodes.rememberLogin(secret.proxyUrl,{routeMode:r.upstreamMode||'auto',geography:r.proxyGeography});
      const previous=r.commonSocksNodeId;
      r.commonSocksNodeId=result.nodeId;r.rememberSocksAfterLogin=false;delete r.commonSocksWarning;
      try{this.save();}catch(error){r.commonSocksNodeId=previous;r.rememberSocksAfterLogin=true;throw error;}
      return {status:'saved',...result};
    }catch{
      r.commonSocksWarning='Cookie 已保存，常用 SOCKS5 保存未完成；下次保存 Cookie 时重试。';
      try{this.save();}catch{}
      return {status:'failed',message:r.commonSocksWarning};
    }
  }

  saveObservedCookies(id,all,snapshot){

    const r=this.records.find(r=>r.id===id);if(!r)return {saved:false};

    const cookies=all.filter(c=>transfer.scoped(c.domain,r.platform,webScope(r.startURL))),check=transfer.loginCredentials(r.platform,cookies);

    if(!check.accepted)return {saved:false,accepted:false,reason:check.reason};

    const secret=JSON.parse(protect('open',r.secret));

    const canonical=items=>JSON.stringify([...items].map(c=>Object.fromEntries(Object.entries(c).sort(([a],[b])=>a.localeCompare(b)))).sort((a,b)=>JSON.stringify([a.domain,a.path,a.name,a.partitionKey]).localeCompare(JSON.stringify([b.domain,b.path,b.name,b.partitionKey]))));

    // The Cookie jar can stay unchanged while the login page rotates localStorage.
    // Merge only observed origins; a page at another origin must not erase earlier ones.
    let nextState=secret.storageState;
    if(snapshot){
      if(!Array.isArray(snapshot.origins))throw Error('站点存储快照无效');
      const origins=new Map((secret.storageState?.origins||[]).map(o=>[o.origin,o]));
      for(const o of snapshot.origins){
        if(typeof o.origin!=='string'||!Array.isArray(o.localStorage)||o.localStorage.some(x=>typeof x.name!=='string'||typeof x.value!=='string'))throw Error('站点存储快照无效');
        if(!transfer.scoped(new URL(o.origin).hostname,r.platform,webScope(r.startURL)))continue;
        origins.set(o.origin,{...origins.get(o.origin),...o});
      }
      nextState={...(secret.storageState||{}),cookies:all,origins:[...origins.values()]};
    }
    if(canonical(cookies)===canonical(secret.cookies||[])&&JSON.stringify(nextState)===JSON.stringify(secret.storageState)&&!r.loginPending)return {saved:false,accepted:true,commonSocks:this.rememberLoginProxy(r,secret)};

    const identityNames=r.platform==='facebook'?['c_user']:r.platform==='instagram'?['ds_user_id']:['douyin','tiktok'].includes(r.platform)?['uid_tt','uid_tt_ss']:[];

    let identityChanged=false;for(const name of identityNames){const before=(secret.cookies||[]).find(c=>c.name===name)?.value,after=cookies.find(c=>c.name===name)?.value;if(before&&after&&before!==after)identityChanged=true;}

    const before={...r};

    secret.cookies=cookies;secret.domains=[...new Set(cookies.map(c=>c.domain.replace(/^\./,'')))];secret.storageState=nextState;if(secret.storageState)secret.storageState.cookies=all;

    r.secret=protect('seal',JSON.stringify(secret));r.cookieCount=cookies.length;r.cookieUpdatedAt=new Date().toISOString();r.loginPending=false;r.loginAdmission=check;

    if(identityChanged){r.identityChangePending=true;r.revision=(r.revision||1)+1;r.evidence={at:r.cookieUpdatedAt,identity:'verification_required',reason:'cookie_identity_changed'};r.state='检测到账号身份变化，请核验';}

    try{this.save();}catch(error){for(const key of Object.keys(r))if(!(key in before))delete r[key];Object.assign(r,before);throw error;}

    const commonSocks=this.rememberLoginProxy(r,secret);
    this.audit(id,'auto-save-cookies',identityChanged?'identity_changed':'saved');return {saved:true,accepted:true,identityChanged,count:cookies.length,at:r.cookieUpdatedAt,commonSocks};

  }

  async cancelOpening(id){

    const operation=this.openTasks.get(id);if(!operation)return;

    operation.cancelled=true;const s=this.pool.active.get(id)||this.leanPool?.active.get(id);

    if(s){if(s.page.stopLoading)s.page.stopLoading();else await s.page.close().catch(()=>{});}

    await operation.done;

  }

  loginStatus(id){const r=this.records.find(a=>a.id===id);if(!r)throw Error('账号不存在');const secret=JSON.parse(protect('open',r.secret));return transfer.loginCredentials(r.platform,secret.storageState?.cookies||secret.cookies);}

  discardEmpty(id){const r=this.records.find(a=>a.id===id);if(!r)throw Error('账号不存在');if(this.busy.has(id)||r.hive_owner||this.pool.active.has(id)||this.leanPool?.active.has(id))throw Error('请先保存并关闭账号、释放任务');const check=this.loginStatus(id);if(!check.supported||check.accepted)throw Error('此账号不能按缺少登录凭据删除');this.records=require('./account-store.cjs').remove(this.file,[id]);return {id,removed:true,reason:check.reason};}

  deleteAccounts({accounts,password}={}){

    if(password!=='admin')throw Error('确认密码错误，请输入 admin');

    if(this.updateGate)throw Error('正在应用补丁，请稍后重试');

    if(this.pluginBusy?.())throw Error('插件任务正在运行，请等待完成后再删除');

    if(!Array.isArray(accounts)||!accounts.length||accounts.length>1000||accounts.some(a=>!a||typeof a.id!=='string'||!Number.isInteger(a.revision)))throw Error('请选择有效的账号');

    const ids=accounts.map(a=>a.id);if(new Set(ids).size!==ids.length)throw Error('删除清单中存在重复账号');

    // Validate the entire immutable selection before writing any deletion intent.

    for(const target of accounts){

      const r=this.records.find(a=>a.id===target.id);if(!r)throw Error('账号列表已变化，请取消后重新选择');

      if((r.revision||1)!==target.revision)throw Error('账号信息已变化，请取消后重新确认');

      if(r.loginPending)throw Error('登录环境尚未收入账号库，请先关闭该环境');

      if(this.busy.has(r.id)||this.opening.has(r.id)||this.openTasks.has(r.id)||r.hive_owner||this.pool.active.has(r.id)||this.leanPool?.active.has(r.id))throw Error('所选账号仍在运行或被任务占用，请先保存、关闭并释放任务');

    }

    this.records=require('./account-store.cjs').remove(this.file,ids);

    for(const id of ids){this.agentNetworkPolicies.delete(id);try{this.audit(id,'delete-account','removed');}catch{}}

    return {removed:ids,count:ids.length};

  }

  poolFor(r){

    if(r.mode!=='pooled'||!this.testMode)return this.pool;

    this.leanPool??=new BrowserPool({root:path.join(this.root,'lean'),mode:'pooled',maxActive:this.resourceConfig.maxActive,groupSize:15,headless:true,channel:'headless-shell',softwareRendering:true,reserveGiB:this.reserveGiB});

    return this.leanPool;

  }

  resourceStatus(id){

    const r=this.records.find(a=>a.id===id);if(!r)throw Error('账号不存在');

    const context=this.pool.active.get(id)?.context;

    return {...(context?.resourceStatus?.()||{supported:r.mode!=='pooled'&&!!this.pool.supportsDataSaver,enabled:!!r.dataSaver,blocked:{images:0,media:0},reloadRecommended:false}),...this.resources.status(),lastCloseRelease:r.lastCloseRelease||null,binding_revision:r.revision||1};

  }

  networkStatus(id){

    if(!this.records.some(a=>a.id===id))throw Error('账号不存在');

    return this.pool.active.get(id)?.context.networkDiagnostics?.status()||{supported:false,enabled:false,events:0,file:null};

  }

  async setNetworkDiagnostics(id,enabled,fromHive=false){

    const r=this.records.find(a=>a.id===id);if(!r)throw Error('账号不存在');

    if(typeof enabled!=='boolean')throw Error('诊断记录需要开或关');

    if(this.busy.has(id)||r.hive_owner&&!fromHive)throw Error('账号正在操作或由HIVE占用');

    const observer=this.pool.active.get(id)?.context.networkDiagnostics;

    if(!observer)throw Error('请先打开原生窗口标签');

    return enabled?observer.start():observer.stop();

  }

  setDataSaver(id,enabled,fromHive=false){

    const r=this.records.find(a=>a.id===id);if(!r)throw Error('账号不存在');

    if(typeof enabled!=='boolean')throw Error('省流模式需要开或关');
    if(enabled && r.platform==='douyin')throw Error('抖音窗口使用全量加载');

    if(this.busy.has(id)||r.hive_owner&&!fromHive)throw Error('账号正在操作或由HIVE占用');

    const context=this.pool.active.get(id)?.context;

    if(r.mode==='pooled'||!context?.setDataSaver)throw Error('请在已打开的窗口标签中切换省流模式');

    const previous=!!r.dataSaver,revision=r.revision||1;

    context.setDataSaver(enabled);

    if(previous!==enabled){r.dataSaver=enabled;r.revision=revision+1;try{this.save();}catch(e){r.dataSaver=previous;r.revision=revision;context.setDataSaver(previous);throw e;}}

    return this.resourceStatus(id);

  }

  async prepareProxy(input){
    if(input.nodeId||!String(input.proxyUrl||'').trim())return input;
    const raw=String(input.proxyUrl).trim();if(!raw.startsWith('socks5://')&&!raw.includes('|'))return input;
    const url=require('./node-registry.cjs').normalizeURL(raw);
    const mode=input.direct?'direct':input.upstreamMode||'auto';
    let result=this.nodes.cachedPreview(url);
    if(mode==='auto'){
      result=result||await this.nodes.preview(url);
      if(result.status!=='detected')throw Error('出口未检测成功（'+result.code+'），请重试或明确选择连接方式');
    }
    const chosen=mode==='auto'?result.upstreamMode:mode;
    return {...input,proxyUrl:url,upstreamMode:chosen,direct:false,systemProxy:false,
      _detectedGeography:result?.status==='detected'&&result.upstreamMode===chosen?result.geography:undefined};
  }

  add(input,replaceId=null){

    // Legacy form: with a proxy URL, "direct" means direct TO that proxy,
    // never bypass it. Node selections retain their own explicit route policy.
    if(!input.nodeId&&input.direct&&String(input.proxyUrl||'').trim()){
      if(input.upstreamMode&&input.upstreamMode!=='direct')throw Error('直连 SOCKS5 与前置代理设置冲突，请只选择一种连接方式');
      input={...input,direct:false,systemProxy:false,upstreamMode:'direct'};
    }

    const hasProxyChange=!!input.proxyUrl;

    if(input.nodeId){if(input.proxyUrl)throw Error('选择节点和手动代理链接只能使用一种');input={...input,proxyUrl:this.nodes.resolve(input.nodeId),direct:false};}

    if(input.storageState){

      if(!Array.isArray(input.storageState.cookies)||!Array.isArray(input.storageState.origins)||Buffer.byteLength(JSON.stringify(input.storageState))>1024*1024)throw Error('站点状态格式无效或过大');

      input={...input,cookies:input.storageState.cookies};

    }

    let incoming;

    if(input.cookies&&(typeof input.cookies==='string'?input.cookies.trim()&&!['[]',''].includes(input.cookies.trim()):!Array.isArray(input.cookies)||input.cookies.length))incoming=transfer.normalize(input.cookies,input.platform,{scopeDomains:webScope(input.startURL)});

    input={...input,cookies:incoming?.cookies};

    const hasNewCookies=!!incoming;

    const previous=replaceId?this.records.find(r=>r.id===replaceId):null;

    if(replaceId&&!previous)throw Error('账号不存在');

    if(replaceId&&(this.pool.active.has(replaceId)||this.leanPool?.active.has(replaceId)||this.busy.has(replaceId)||previous.hive_owner))throw Error('请先释放HIVE任务、关闭账号窗口并等待操作结束再修改');

    if(previous&&input.platform!==previous.platform)throw Error('已有环境不能改平台，请新增独立账号');

    let savedState;

    if(previous){const old=JSON.parse(protect('open',previous.secret));savedState=old.storageState;

      input={...input,proxyUrl:input.proxyUrl||(!input.direct&&input.systemProxy!==true?old.proxyUrl:''),cookies:input.cookies?.length?input.cookies:old.cookies};}

    if(![...Object.keys(platforms),...(this.testMode?['fixture']:[])].includes(input.platform))throw Error('请选择支持的平台');

    const startURL=input.startURL||previous?.startURL||platforms[input.platform]?.startURL||'';

    if(startURL&&startURL!=='about:blank'){let u;try{u=new URL(startURL)}catch{throw Error('起始网址无效')}if(!['http:','https:'].includes(u.protocol)||u.username||u.password)throw Error('仅允许HTTP或HTTPS网页');}

    if(input.storageState){

      for(const origin of input.storageState.origins){

        let u;try{u=new URL(origin.origin)}catch{throw Error('站点存储来源无效')}

        if(!['https:','http:'].includes(u.protocol)||u.origin!==origin.origin||!transfer.scoped(u.hostname,input.platform,webScope(startURL))||!Array.isArray(origin.localStorage)||origin.localStorage.some(item=>typeof item.name!=='string'||typeof item.value!=='string'))throw Error('站点存储来源或内容不属于此账号');

      }

      savedState={cookies:input.cookies,origins:input.storageState.origins.map(o=>({origin:o.origin,localStorage:o.localStorage.map(({name,value})=>({name,value}))}))};

    }

    const environment=input.environment??previous?.environment??{locale:platforms[input.platform]?.locale||'',timezone:platforms[input.platform]?.timezone||''};

    if(Object.keys(environment).some(k=>!['locale','timezone','userAgent'].includes(k)))throw Error('浏览环境字段无效');

    if(environment.timezone)try{new Intl.DateTimeFormat('en',{timeZone:environment.timezone})}catch{throw Error('时区无效')}

    if(environment.locale&&!/^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8}){0,2}$/.test(environment.locale))throw Error('语言格式无效');

    if(environment.userAgent&&(typeof environment.userAgent!=='string'||environment.userAgent.length>512||/[\r\n]/.test(environment.userAgent)))throw Error('User-Agent格式无效');

    const name=String(input.name||'').trim(),expected=String(input.expectedUsername||'').trim();

    if(!name||name.length>100||expected.length>100)throw Error('名称或预期账号格式无效');

    const proxyUrl=String(input.proxyUrl||'').trim();

    const systemProxy=!proxyUrl&&!input.direct&&(input.systemProxy===true||previous?.systemProxy===true);

    if(!proxyUrl&&!input.direct&&!systemProxy)throw Error('请选择系统代理、节点或明确直连');

    if(proxyUrl){let u;try{u=new URL(proxyUrl)}catch{throw Error('代理地址无效')}

      if(!['socks5:','http:','https:'].includes(u.protocol)||!u.hostname||!u.port||u.search||u.hash||!['','/'].includes(u.pathname))throw Error('代理需要协议、主机和端口，不接受路径或查询参数');}

    const domains=[...new Set([...(input.platform==='web'?webScope(startURL):platforms[input.platform]?.domains||['127.0.0.1']),...(input.cookies||[]).map(c=>(c.domain||new URL(c.url).hostname).replace(/^\./,''))])];

    const cookies=input.cookies||[];if(cookies.length)validateCookies(cookies,domains);

    if(expected&&this.records.some(r=>r.id!==replaceId&&r.platform===input.platform&&r.expectedUsername===expected))throw Error('该预期账号已登记');

    if(input.mode&&!['persistent','pooled'].includes(input.mode))throw Error('环境模式无效');

    if(input.mode==='pooled'&&!this.testMode)throw Error('无头浏览器已停用；请使用 persistent + dataSaver=true');

    if(input.dataSaver!==undefined&&typeof input.dataSaver!=='boolean')throw Error('省流模式需要开或关');

    const dataSaver=input.dataSaver??previous?.dataSaver??false;

    const privacyMode=input.privacyMode??previous?.privacyMode??'auto';if(!['auto','on','off'].includes(privacyMode))throw Error('指纹保护模式无效');

    const timezonePolicy=input.timezonePolicy??previous?.timezonePolicy??'auto';if(!['auto','native'].includes(timezonePolicy))throw Error('时区同步模式无效');

    if(dataSaver&&!this.pool.supportsDataSaver)throw Error('省流模式需要原生窗口浏览器');

    if(dataSaver&&input.mode==='pooled')throw Error('省流模式仅用于窗口标签，切换后台前请关闭省流模式');

    const loginCheck=transfer.loginCredentials(input.platform,cookies);

    if(hasNewCookies&&loginCheck.supported&&!loginCheck.accepted)throw Error('创建或导入失败：缺少平台登录凭据 '+loginCheck.missing.join(', '));

    const record={loginPending:loginCheck.accepted?false:previous?!!previous.loginPending:loginCheck.supported,id:replaceId||crypto.randomUUID(),revision:previous?(previous.revision||1)+1:1,name,platform:input.platform,mode:input.mode||'persistent',expectedUsername:expected,expectedIP:String(input.expectedIP||'').trim(),

      state:'待登录核验',startURL,environment,dataSaver,privacyMode,extensions:previous?.extensions||[],nodeId:(input.nodeId??(hasProxyChange?null:previous?.nodeId))||null,nodeRevision:input.nodeId?this.nodes.get(input.nodeId).revision:hasProxyChange?null:previous?.nodeRevision||null,createdAt:previous?.createdAt||new Date().toISOString(),

      secret:protect('seal',JSON.stringify({proxyUrl,cookies,domains,storageState:hasNewCookies&&!input.storageState?undefined:savedState})),cookieCount:cookies.length,

      cookieImported:previous?.cookieImported && !hasNewCookies || false,replaceCookies:hasNewCookies||previous?.replaceCookies||!!(previous&&previous.mode!==(input.mode||'persistent')),

      cookieUpdatedAt:hasNewCookies?new Date().toISOString():previous?.cookieUpdatedAt,cookieExpiredSkipped:incoming?.expired||0,

      systemProxy,proxyLabel:proxyUrl?(()=>{const u=new URL(proxyUrl);return `${u.protocol}//${u.host}`})():systemProxy?'系统代理（跟随系统设置）':'本机直连（明确选择）'};

    if(systemProxy||input.direct){record.nodeId=null;record.nodeRevision=null;}

    const routeNode=input.nodeId?this.nodes.get(input.nodeId):null;

    record.upstreamMode=input.upstreamMode||routeNode?.routeMode||(!hasProxyChange?previous?.upstreamMode:null)||'auto';

    if(!['auto','direct','system'].includes(record.upstreamMode))throw Error('连接方式无效');

    record.proxyRegion=routeNode?.region??(hasProxyChange?'':previous?.proxyRegion??'');

    record.timezonePolicy=timezonePolicy;

    record.proxyGeography=systemProxy||input.direct?undefined:routeNode?routeNode.geography:hasProxyChange?undefined:previous?.proxyGeography;

    if(input._detectedGeography&&!record.nodeId&&proxyUrl){record.proxyGeography={...input._detectedGeography};record.proxyRegion=input._detectedGeography.countryCode;}

    record.rememberSocksAfterLogin=!record.nodeId&&proxyUrl.startsWith('socks5:')?(!previous||hasProxyChange?true:!!previous.rememberSocksAfterLogin):false;
    if(previous&&!hasProxyChange){record.commonSocksNodeId=previous.commonSocksNodeId;record.commonSocksWarning=previous.commonSocksWarning;}

    if(previous)this.records[this.records.indexOf(previous)]=record;else this.records.push(record);

    this.save();if(loginCheck.accepted)this.rememberLoginProxy(record);this.audit(record.id,replaceId?'edit':'add','saved');return this.list().find(r=>r.id===record.id);

  }

  async readCookieFile(body){

    const data=await transfer.read(body.document,body.password);

    const platform=body.platform||data?.account?.platform;

    if(![...Object.keys(platforms),...(this.testMode?['fixture']:[])].includes(platform))throw Error('请选择Cookie所属平台');

    const result=transfer.normalize(data,platform,{scopeDomains:webScope(body.startURL||data?.account?.startURL)});

    return {...result,platform,account:data?.account||null};

  }

  async exportCookies(id,{format='encrypted',password}={},fromHive=false){

    const r=this.records.find(r=>r.id===id);if(!r)throw Error('账号不存在');

    if(this.busy.has(id)||(r.hive_owner&&!fromHive))throw Error('账号正在操作或由HIVE占用，请释放后导出');

    if(!['encrypted','json'].includes(format))throw Error('导出格式无效');

    this.busy.add(id);

    try{

      const secret=JSON.parse(protect('open',r.secret)),session=this.pool.active.get(id)||this.leanPool?.active.get(id);

      if(session?.contextClosed)throw Error('浏览器窗口已手动关闭，请先点击关闭窗口释放环境；导出将使用上次保存的Cookie');

      const all=session?await session.context.cookies():secret.storageState?.cookies||secret.cookies;

      const selected=all.filter(c=>transfer.scoped(c.domain||(c.url?new URL(c.url).hostname:''),r.platform,webScope(r.startURL)));

      if(r.loginPending&&(r.platform==='douyin'||!transfer.loginCredentials(r.platform,selected).accepted))throw Error('创建未完成：未采集到平台登录凭据，请继续登录；关闭后不收入账号库');

      const {cookies}=transfer.normalize(selected,r.platform,{scopeDomains:webScope(r.startURL)});

      const data=transfer.bundle(r,cookies);

      const check=transfer.loginCredentials(r.platform,cookies);if(r.loginPending&&check.supported&&!check.accepted)throw Error('创建未完成：未采集到平台登录凭据，请继续登录；关闭后不收入账号库');

      const document=format==='encrypted'?await transfer.encrypt(data,password):cookies;

      if(check.accepted){r.loginPending=false;r.loginAdmission=check;r.state='登录凭据已收集，平台状态待核验';}

      secret.cookies=cookies;if(session&&secret.storageState)secret.storageState.cookies=all;

      secret.domains=[...new Set(cookies.map(c=>c.domain.replace(/^\./,'')))];

      r.secret=protect('seal',JSON.stringify(secret));r.cookieCount=cookies.length;r.cookieUpdatedAt=new Date().toISOString();this.save();

      if(check.accepted)this.rememberLoginProxy(r,secret);

      this.audit(id,'export-cookies','completed');

      return {filename:`APIS-${r.platform}-${id.slice(0,8)}${format==='encrypted'?'.apis':'.json'}`,document,count:cookies.length};

    }finally{this.busy.delete(id);}

  }

  async bridge(url,r={}){

    const bound=r.nodeId?this.nodes.get(r.nodeId):null;

    // Use measured location only while this account still refers to the same proxy snapshot.

    const node=bound&&this.nodes.resolve(bound.id)===url?bound:null;

    if(node&&!this.testMode&&!require('./node-registry.cjs').freshGeography(node)){

      if(this.nodes.checking.has(node.id))await this.nodes.queue;else await this.nodes.check(node.id,{refreshRegion:true});

      if(!require('./node-registry.cjs').freshGeography(node))throw Error('节点地区尚未检测成功，请在节点管理重试；未启动账号连接');

    }

    // Older cache entries have no timezone. Refresh once without inventing a timezone on failure.

    if(node&&!this.testMode&&r.timezonePolicy!=='native'&&!node.geography?.timezone){

      if(this.nodes.checking.has(node.id))await this.nodes.queue;else await this.nodes.check(node.id,{refreshRegion:true});

    }

    r.proxyGeography=node?.geography?.status==='detected'?{...node.geography}:!bound?r.proxyGeography:undefined;

    if(node?.geography?.status==='detected')r.proxyRegion=node.geography.countryCode;

    const child=spawn('python',['-u',path.join(BASE,'proxy-bridge.py')],{windowsHide:true,stdio:['pipe','pipe','pipe'],env:{...process.env,WORKER_SOCKS_URL:url}});

    child.stderr.resume();

    const endpoint=await new Promise((resolve,reject)=>{

      let text='';const timer=setTimeout(()=>{child.kill();reject(Error('代理桥接启动超时'))},45000);

      child.once('error',()=>{clearTimeout(timer);reject(Error('代理桥接启动失败'))});

      child.once('exit',()=>{clearTimeout(timer);reject(Error('代理桥接提前退出'))});

      child.stdout.on('data',b=>{text+=b.toString();if(text.includes('\n')){

        clearTimeout(timer);try{const d=JSON.parse(text.split('\n')[0]);if(d.status!=='ready')throw Error();r.upstreamRoute=d.route;resolve(d.server)}catch{child.kill();reject(Error('代理桥接不可用，请检查节点和系统前置代理'))}

      }});

      child.stdin.write(JSON.stringify({socksUrlEnv:'WORKER_SOCKS_URL',upstreamMode:r.upstreamMode||node?.routeMode||'auto',region:node?.region||(!bound?r.proxyRegion:'')||''})+'\n');

    });

    return {child,endpoint};

  }

  async stopBridge(id){const b=this.bridges.get(id);if(!b)return;if(b.child.exitCode!==null||b.child.signalCode!==null){this.bridges.delete(id);return;}b.child.stdin.end('stop\n');await new Promise(resolve=>{

    const timer=setTimeout(()=>{b.child.kill();resolve()},3000);b.child.once('exit',()=>{clearTimeout(timer);resolve()});

  });this.bridges.delete(id);}

  async action(id,action,fromHive=false,fromReaper=false,openOptions={}){
    if(this.resources.closing.has(id)&&!fromReaper)throw new (require('./security-store.cjs').SecurityError)('account_busy');
    if(!fromReaper)this.resources.touch(id);

    const r=this.records.find(r=>r.id===id);if(!r)throw Error('账号不存在');

    if(r.hive_owner&&!fromHive)throw Error('该账号由HIVE任务占用，请先由HIVE释放');

    if(action==='close')await this.cancelOpening(id);
    if(fromReaper&&!this.resources.eligible(id,true))throw new (require('./security-store.cjs').SecurityError)('account_busy');

    if(this.busy.has(id))throw Error('该账号正在处理，请稍候');this.busy.add(id);

    let opening;if(action==='open'){opening={cancelled:false};opening.done=new Promise(resolve=>opening.finish=resolve);this.openTasks.set(id,opening);}

    try{

      const pool=this.poolFor(r);

      if(action==='open'){

        const reviewURL=openOptions.rendererReviewURL;
        if(reviewURL!==undefined){
          const pause=r.automationPaused, owner=r.hive_owner;
          const ordinary=['https://creator.douyin.com/creator-micro/home','https://creator.douyin.com/creator-micro/content/upload'];
          if(!fromHive || r.platform!=='douyin' || r.loginPending || !pause?.inspection_only ||
             pause.reason!=='renderer_unresponsive' || pause.source_operation!=='page.read' ||
             !owner || owner.principal_id!==pause.principal_id || owner.task_id!==pause.task_id || owner.epoch!==pause.epoch ||
             pause.source_url!==reviewURL || !ordinary.includes(reviewURL) || !ordinary.includes(r.startURL)){
            throw new (require('./security-store.cjs').SecurityError)('renderer_inspection_location_mismatch');
          }
        }

        if(r.mode==='pooled'&&!this.testMode)throw Error('此账号仍是旧无头配置；关闭后编辑为轻量有头模式，保留原账号和登录数据');

        if(pool.active.has(id))throw Error('账号窗口已打开');


        require('./admission.cjs').admitWindow(this.pool,new Set([...this.pool.active.keys(),...(this.leanPool?.active.keys()||[]),...this.opening]).size);

        this.opening.add(id);

        const secret=JSON.parse(protect('open',r.secret));let proxy=r.systemProxy?{system:true}:{direct:true},proxyEnv={};

        if(r.mode==='pooled'&&!secret.storageState&&!secret.cookies.length)throw Error('请先用独立窗口登录并关闭，或导入Cookie，再切换轻量后台模式');

        if(secret.proxyUrl){const u=new URL(secret.proxyUrl);

          if(u.protocol==='socks5:'){

            const b=await this.bridge(secret.proxyUrl,r);this.bridges.set(id,b);proxy={server:b.endpoint};

          }else{proxy={server:`${u.protocol}//${u.host}`};

            if(u.username){proxy.usernameEnv='U';proxyEnv.U=decodeURIComponent(u.username)}

            if(u.password){proxy.passwordEnv='P';proxyEnv.P=decodeURIComponent(u.password)}

          }

        }

        if(opening.cancelled)throw Error('opening_cancelled');

        let s;

        try{s=await pool.open({id,facebookWindow:r.platform==='facebook'&&!r.hive_owner,proxy,proxyEnv,proxyRegion:r.proxyRegion,storageState:secret.storageState,cookies:r.cookieImported&&secret.storageState&&!r.replaceCookies?[]:secret.cookies,cookieDomains:secret.domains,replaceCookies:r.replaceCookies,environment:browserEnvironment(r).environment,extensions:r.extensions,dataSaver:r.platform==='douyin'?false:(openOptions.dataSaver??r.dataSaver),privacy:privacyModule.policy(r),networkPolicy:this.agentNetworkPolicies.get(id)});r.cookieImported=true;r.replaceCookies=false;this.save();}

        catch(e){if(!pool.active.has(id))await this.stopBridge(id);throw e;}

        if(r.platform==='douyin'){
          const actual=s.context.resourceStatus?.();
          if(actual?.supported!==true||actual.enabled!==false)throw new (require('./security-store.cjs').SecurityError)('FULL_BROWSER_NOT_APPLIED');
        }else if((openOptions.dataSaver??r.dataSaver)===true&&pool.supportsDataSaver&&s.context.resourceStatus?.().enabled!==true)throw new (require('./security-store.cjs').SecurityError)('DATASAVER_NOT_APPLIED');
        await this.onSessionOpen?.(id,s);

        if(opening.cancelled)throw Error('opening_cancelled');

        // Only login navigation; no automatic form submission.

        if(r.platform==='fixture')await s.page.goto(this.fixtureURL);

        else {const response=await s.page.goto(reviewURL||r.startURL||(r.platform==='instagram'?'https://www.instagram.com/':r.platform==='douyin'?'https://creator.douyin.com/':'about:blank'),{waitUntil:'domcontentloaded',timeout:45000});if(response?.status?.()===429)throw Object.assign(Error('平台暂时限流，请稍后再试；未自动重试。'),{code:'HTTP_429',retry_after:60});}

        r.state='窗口已打开，待核验';

      }else if(action==='close'){

        const s=pool.active.get(id);

        if((fromHive||fromReaper)&&!require('./manual-interrupt.cjs').canClose(r,s,openOptions.manualSession))
          require('./task-pages.cjs').preflight(s,{operation:'account.close'});
        if(s && (require('./native-export.cjs').busy(s.context)||require('./download-list.cjs').busy(s.context)))throw Error('下载尚未结束，请保留原窗口');
        s?.page.stopLoading?.();await this.onSessionClosing?.(id);

        if(s&&!s.contextClosed){

          try{const snapshot=await s.context.storageState({indexedDB:true}),cookies=snapshot.cookies.filter(c=>transfer.scoped(c.domain,r.platform,webScope(r.startURL))),check=transfer.loginCredentials(r.platform,cookies);

            if((!check.supported||check.accepted)&&!(r.platform==='douyin'&&r.loginPending)){const secret=JSON.parse(protect('open',r.secret)),previousOrigins=secret.storageState?.origins||[];secret.storageState=snapshot;if(s.context.ses){const fresh=new Map((snapshot.origins||[]).map(o=>[o.origin,o]));secret.storageState.origins=[...previousOrigins.filter(o=>!fresh.has(o.origin)),...fresh.values()];}secret.cookies=cookies;secret.domains=[...new Set(cookies.map(c=>c.domain.replace(/^\./,'')))];if(!secret.domains.length)secret.domains=r.platform==='web'?webScope(r.startURL):[r.platform==='fixture'?'127.0.0.1':r.platform+'.com'];r.cookieCount=cookies.length;r.cookieUpdatedAt=new Date().toISOString();r.secret=protect('seal',JSON.stringify(secret));delete r.cookieSaveWarning;this.save();}

            else {r.cookieSaveWarning='当前登录凭据不足，保留上次有效记录';this.save();}

          }

          catch(e){if(!s.contextClosed)throw e;}

        }

        const closedExternally=s?.contextClosed;

        const loginCheck=this.loginStatus(id);if(loginCheck.accepted&&!(r.platform==='douyin'&&r.loginPending)){r.loginPending=false;r.loginAdmission=loginCheck;}

        const release=await pool.close(id);this.agentNetworkPolicies.delete(id);await this.stopBridge(id);if(release?.status==='released')r.lastCloseRelease=release;r.state=closedExternally?'窗口已关闭（未获取新快照，保留上次保存数据）':'窗口已关闭';

      }else if(action==='inspect'){

        const s=pool.active.get(id);if(!s)throw Error('请先打开账号');

        const evidence={at:new Date().toISOString(),identity:'unknown',egress:'unknown'};

        if(r.platform==='fixture'){

          evidence.observedUsername=await s.page.locator('#username').innerText();

          evidence.identity=evidence.observedUsername===r.expectedUsername?'verified':'mismatch';

          evidence.egress='local-fixture';

        }else{

          const p=await s.context.newPage();

          try{

            if(r.platform==='instagram'){

              await p.goto('https://www.instagram.com/accounts/edit/',{waitUntil:'domcontentloaded',timeout:45000});

              const avatar=p.getByRole('button',{name:/更改头像|Change (profile )?photo/i}).first();

              await avatar.waitFor({timeout:20000});

              const username=await avatar.evaluate(el=>{

                for(let depth=0;depth<5&&el;depth++,el=el.parentElement){

                  const lines=(el.innerText||'').split('\n').map(x=>x.trim()).filter(Boolean);

                  if(lines.length>=1&&lines.length<=4&&/^[a-zA-Z0-9._]{1,30}$/.test(lines[0]))return lines[0];

                }return null;

              });

              if(username){evidence.observedUsername=username;evidence.identity=r.expectedUsername?(username.toLowerCase()===r.expectedUsername.replace(/^@/,'').toLowerCase()?'verified':'mismatch'):'needs_expected_identity';evidence.identitySource='authenticated_edit_profile_avatar_region';}

            }

          }catch{evidence.identity='verification_or_page_check_required'}finally{await p.close()}

          // Each probe stays inside the same account context and fixed proxy.

          const probes=[['https://api.ipify.org/','ipify'],['https://www.cloudflare.com/cdn-cgi/trace','cloudflare-trace']];

          for(const [url,source] of probes){

            const q=await s.context.newPage();

            try{await q.goto(url,{waitUntil:'domcontentloaded',timeout:20000});

              const body=(await q.locator('body').innerText()).trim();

              const ip=source==='ipify'?body:body.match(/^ip=(.+)$/m)?.[1]?.trim();

              if(ip&&require('node:net').isIP(ip)){evidence.observedIP=ip;evidence.egress=r.expectedIP?(ip===r.expectedIP?'verified':'mismatch'):'needs_expected_ip';evidence.egressSource=source;break;}

            }catch{}finally{await q.close()}

          }

        }

        r.evidence=evidence;r.state=evidence.identity==='verified'&&(evidence.egress==='verified'||this.testMode&&evidence.egress==='local-fixture')?'身份与出口已核验':'待进一步核验';

      }else throw Error('不支持的操作');

      if(action==='close'&&r.loginPending){this.records=require('./account-store.cjs').remove(this.file,[id]);return {id,removed:true,creationFailed:true,reason:'missing-login-credentials'};}

      this.save();if(action==='close')this.rememberLoginProxy(r);this.audit(id,action,'completed');return this.list().find(a=>a.id===id);

    }catch(e){if(e.code==='capacity_exceeded')throw e;if(action==='open'&&opening?.cancelled){if(!this.pool.active.has(id)&&!this.leanPool?.active.has(id))await this.stopBridge(id);return {id,cancelled:true};}if(action==='open'&&r.loginPending&&!this.pool.active.has(id)&&!this.leanPool?.active.has(id)){this.records=require('./account-store.cjs').remove(this.file,[id]);}else{r.state='操作未完成';this.save();}this.audit(id,action,'incomplete');

      const message=e.message==='memory admission blocked'?'可用内存不足 400 MiB，暂缓新开窗口':/^[\u4e00-\u9fff]/.test(e.message)?e.message:'浏览器操作未完成；保留现场，可关闭后检查';

      if(['capacity_exceeded','DATASAVER_NOT_APPLIED'].includes(e.code))throw e;
      throw Error(message);

    }finally{this.resources.touch(id);this.busy.delete(id);this.opening.delete(id);if(opening){this.openTasks.delete(id);opening.finish();}}

  }

  async start(port=8791){return require('./secure-http.cjs')(this,port);}

  async shutdown(){await this.resources.stop();await this.nodes.stop();if(this.server)await new Promise(r=>this.server.close(r));await this.pool.shutdown();if(this.leanPool)await this.leanPool.shutdown();for(const id of this.bridges.keys())await this.stopBridge(id);}

}

module.exports={Desktop,protect,browserEnvironment};

if(require.main===module){const app=new Desktop();app.start().then(url=>console.log('APIS: '+url)).catch(async()=>{await app.shutdown();console.error('控制台启动失败：请检查端口或原进程');process.exitCode=1});

  process.on('SIGINT',async()=>{await app.shutdown();process.exit(0)});

}

