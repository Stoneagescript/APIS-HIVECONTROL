// Portable cookie files never contain Windows DPAPI blobs or proxy passwords.
const crypto=require('node:crypto');
const {promisify}=require('node:util');
const scrypt=promisify(crypto.scrypt);
const FORMAT='apis-cookie-transfer';
const LIMIT=1024*1024;
function scoped(domain,platform,scopeDomains=[]){
  const host=String(domain||'').replace(/^\./,'').toLowerCase();
  if(platform==='web')return scopeDomains.some(base=>host===base||host.endsWith('.'+base)||(host.includes('.')&&base.endsWith('.'+host)));
  const base=platform==='fixture'?'127.0.0.1':require('./platforms.js')[platform]?.domains[0];
  return !!base&&(host===base||(platform!=='fixture'&&host.endsWith('.'+base)));
}
function normalize(input,platform,{now=Date.now()/1000,scopeDomains=[]}={}){
  if(typeof input==='string'){
    if(Buffer.byteLength(input)>LIMIT)throw Error('Cookie文件超过1 MiB');
    const text=input.replace(/^\uFEFF/,'').trim();
    if(text.startsWith('[')||text.startsWith('{')){
      try{input=JSON.parse(text)}catch{throw Error('Cookie JSON格式无效')}
    }else{
      input=text.split(/\r?\n/).filter(s=>s.trim()&&(!s.startsWith('#')||s.startsWith('#HttpOnly_'))).map(line=>{
        const httpOnly=line.startsWith('#HttpOnly_');
        const f=line.replace(/^#HttpOnly_/,'').split('\t');
        if(f.length!==7||!['TRUE','FALSE'].includes(f[1])||!['TRUE','FALSE'].includes(f[3])||!/^\d+$/.test(f[4]))throw Error('需要JSON或Netscape Cookie文件；不接受缺少域名的Cookie请求头');
        return {domain:f[1]==='TRUE'?'.'+f[0].replace(/^\./,''):f[0].replace(/^\./,''),path:f[2],secure:f[3]==='TRUE',expires:Number(f[4])||-1,name:f[5],value:f[6],httpOnly};
      });
    }
  }
  if(input?.format===FORMAT){
    if(input.version!==1||input.encrypted)throw Error('Cookie文件版本不支持或尚未解密');
    if(input.account?.platform!==platform)throw Error('Cookie文件平台与所选账号不一致');
  }
  const list=Array.isArray(input)?input:input?.cookies;
  if(!Array.isArray(list)||!list.length||list.length>5000)throw Error('Cookie列表为空或条目过多');
  let expired=0;const result=new Map();
  for(const c of list){
    if(!c||typeof c.name!=='string'||!c.name||typeof c.value!=='string'||/[\x00-\x20;=]/.test(c.name)||/[\x00\r\n]/.test(c.value))throw Error('Cookie名称或值无效');
    let domain=c.domain,path=c.path||'/';
    if(c.url){let u;try{u=new URL(c.url)}catch{throw Error('Cookie网址无效')}
      if(!['http:','https:'].includes(u.protocol)||u.username||u.password)throw Error('Cookie网址无效');
      domain=u.hostname;
    }
    domain=String(domain||'').toLowerCase();
    if(!scoped(domain,platform,scopeDomains))throw Error('Cookie域名不属于所选平台或网站');
    if(typeof path!=='string'||!path.startsWith('/'))throw Error('Cookie路径无效');
    let expires=c.session===true?-1:(c.expires??c.expirationDate??-1);
    if(typeof expires!=='number'||!Number.isFinite(expires)||expires < -1||expires>253402300799)throw Error('Cookie到期时间需要Unix秒数');
    if(expires!==-1&&expires<=now){expired++;continue;}
    const out={name:c.name,value:c.value,domain,path,expires};
    for(const k of ['secure','httpOnly'])if(c[k]!==undefined){if(typeof c[k]!=='boolean')throw Error('Cookie布尔字段无效');out[k]=c[k];}
    const same={strict:'Strict',lax:'Lax',none:'None',no_restriction:'None',unspecified:undefined};
    if(c.sameSite!==undefined){const k=String(c.sameSite).toLowerCase();if(!Object.hasOwn(same,k))throw Error('Cookie SameSite字段无效');if(same[k])out.sameSite=same[k];}
    if(out.sameSite==='None'&&!out.secure)throw Error('SameSite=None的Cookie必须启用Secure');
    if(c.partitionKey!==undefined){
      const key=typeof c.partitionKey==='string'?c.partitionKey:c.partitionKey?.topLevelSite;
      let u;try{u=new URL(key)}catch{throw Error('Cookie分区信息无效')}
      if(!['http:','https:'].includes(u.protocol)||u.origin!==key||c.partitionKey?.hasCrossSiteAncestor===true)throw Error('Cookie分区格式不支持');
      out.partitionKey=key;
    }
    result.set(JSON.stringify([domain,path,c.name,out.partitionKey||'']),out);
  }
  if(!result.size)throw Error('Cookie均已过期，需重新登录');
  return {cookies:[...result.values()],expired,domains:[...new Set([...result.values()].map(c=>c.domain.replace(/^\./,'')))]};
}
function bundle(account,cookies){return {format:FORMAT,version:1,exportedAt:new Date().toISOString(),account:{platform:account.platform,name:account.name,expectedUsername:account.expectedUsername||'',...(account.startURL?{startURL:account.startURL}:{})},cookies};}
function password(value){if(typeof value!=='string'||value.length<12||value.length>1024)throw Error('迁移密码需为12至1024个字符');}
async function key(pass,salt){return scrypt(pass,salt,32,{N:32768,r:8,p:1,maxmem:64*1024*1024});}
async function encrypt(data,pass){
  password(pass);const salt=crypto.randomBytes(16),iv=crypto.randomBytes(12);
  const cipher=crypto.createCipheriv('aes-256-gcm',await key(pass,salt),iv);cipher.setAAD(Buffer.from(FORMAT+':1'));
  const ciphertext=Buffer.concat([cipher.update(JSON.stringify(data),'utf8'),cipher.final()]);
  return {format:FORMAT,version:1,encrypted:true,kdf:'scrypt-N32768-r8-p1',cipher:'aes-256-gcm',salt:salt.toString('base64'),iv:iv.toString('base64'),tag:cipher.getAuthTag().toString('base64'),ciphertext:ciphertext.toString('base64')};
}
async function read(input,pass){
  if(typeof input==='string'){
    if(Buffer.byteLength(input)>2*LIMIT)throw Error('Cookie文件太大');
    const text=input.replace(/^\uFEFF/,'').trim();
    if(!text.startsWith('{'))return input;
    try{input=JSON.parse(text)}catch{throw Error('Cookie JSON格式无效')}
  }
  if(!input?.encrypted)return input;
  password(pass);
  if(input.format!==FORMAT||input.version!==1||input.kdf!=='scrypt-N32768-r8-p1'||input.cipher!=='aes-256-gcm')throw Error('不支持的Cookie加密格式');
  try{
    const decode=(v,length)=>{if(typeof v!=='string'||v.length>2*LIMIT)throw Error();const b=Buffer.from(v,'base64');if(b.toString('base64')!==v||(length&&b.length!==length))throw Error();return b};
    const salt=decode(input.salt,16),iv=decode(input.iv,12),tag=decode(input.tag,16),ciphertext=decode(input.ciphertext);
    const decipher=crypto.createDecipheriv('aes-256-gcm',await key(pass,salt),iv);decipher.setAAD(Buffer.from(FORMAT+':1'));decipher.setAuthTag(tag);
    const data=JSON.parse(Buffer.concat([decipher.update(ciphertext),decipher.final()]).toString('utf8'));
    if(data.format!==FORMAT||data.version!==1||data.encrypted)throw Error();return data;
  }catch{throw Error('迁移密码错误或Cookie文件已损坏');}
}
// Local admission rules, not proof that a platform accepts or has verified a session.
const LOGIN_RULES={facebook:[['c_user'],['xs']],instagram:[['sessionid'],['ds_user_id']],douyin:[['sessionid','sessionid_ss','sid_tt'],['uid_tt','uid_tt_ss']],tiktok:[['sessionid','sessionid_ss','sid_tt'],['uid_tt','uid_tt_ss']],xiaohongshu:[['web_session'],['id_token']]};
function loginCredentials(platform,cookies,now=Date.now()/1000){
 const rule=LOGIN_RULES[platform];if(!rule)return {supported:false,accepted:false,reason:'unsupported-platform',loginVerified:false};
 const domains=require('./platforms.js')[platform].domains;
 const names=new Set((Array.isArray(cookies)?cookies:[]).filter(c=>{const domain=String(c.domain||'').replace(/^\./,'').toLowerCase();return domains.some(d=>domain===d||domain.endsWith('.'+d))&&typeof c.value==='string'&&c.value.trim()&&((c.expires??-1)===-1||Number.isFinite(c.expires)&&c.expires>now);}).map(c=>c.name));
 const missing=rule.filter(group=>!group.some(name=>names.has(name))).map(group=>group.join('|'));
 return {supported:true,accepted:!missing.length,reason:missing.length?'missing-login-credentials':'credentials-collected',missing,loginVerified:false};
}
module.exports={normalize,scoped,bundle,encrypt,read,loginCredentials,LOGIN_RULES};
