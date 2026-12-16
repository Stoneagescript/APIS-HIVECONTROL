'use strict';
const fs=require('node:fs');
const path=require('node:path');
const crypto=require('node:crypto');
const fingerprint=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
const MAX_VISITS=500,MAX_BOOKMARKS=1000;
function cleanURL(raw,bookmark=false){
  try {
    const u=new URL(raw);
    if(!['http:','https:'].includes(u.protocol)||u.username||u.password||u.href.length>2048)return null;
    if(!bookmark){
      u.search='';u.hash='';
      if(/(?:^|\/)(?:oauth2?|callback|auth|verify|login|reset-password)(?:\/|$)/i.test(u.pathname))return null;
    }
    return u.href;
  }catch{return null;}
}
function entry(url,title){
  return {id:crypto.randomUUID(),url,title:(title||new URL(url).hostname).slice(0,180),at:new Date().toISOString()};
}
class PageLibrary{
  constructor(root,account,storage){
    this.account=crypto.createHash('sha256').update(account).digest('hex');
    this.file=path.join(root,'browser-library',this.account+'.bin');
    this.storage=storage;
    this.data={v:1,account:this.account,remember:true,history:[],bookmarks:[]};
    this.fault='';
    this.snapshot=null;
    this.retryable=false;
    try{
      if(!storage.isEncryptionAvailable())throw Error();
      const stat=fs.lstatSync(this.file,{throwIfNoEntry:false});
      if(!stat)return;
      if(!stat.isFile()||stat.size>12*1024*1024)throw Error();
      const bytes=fs.readFileSync(this.file);
      const data=JSON.parse(storage.decryptString(bytes));
      if(data.v!==1||data.account!==this.account||typeof data.remember!=='boolean')throw Error();
      for(const bucket of ['history','bookmarks']){
        if(!Array.isArray(data[bucket])||data[bucket].some(row=>!row||!row.url||row.url!==cleanURL(row.url,bucket==='bookmarks')||
          typeof row.id!=='string'||typeof row.title!=='string'||!Number.isFinite(Date.parse(row.at))))throw Error();
      }
      this.data=data;
      this.snapshot=fingerprint(bytes);
    }catch{this.fault='本机加密存储不可用，原文件已保留。';}
  }
  unchanged(){
    const stat=fs.lstatSync(this.file,{throwIfNoEntry:false});
    return stat?stat.isFile()&&stat.size<=12*1024*1024&&fingerprint(fs.readFileSync(this.file))===this.snapshot:
      this.snapshot===null;
  }
  commit(next){
    if(this.fault&&!this.retryable)throw Error(this.fault);
    const tmp=this.file+'.'+crypto.randomUUID()+'.tmp';
    let created=false;
    try{
      const sealed=this.storage.encryptString(JSON.stringify(next));
      if(!Buffer.isBuffer(sealed)||!sealed.length||sealed.length>12*1024*1024)throw Error('Invalid library ciphertext');
      fs.mkdirSync(path.dirname(this.file),{recursive:true});
      const fd=fs.openSync(tmp,'wx',0o600);
      created=true;
      try{
        fs.writeFileSync(fd,sealed);
        fs.fsyncSync(fd);
        if(fs.fstatSync(fd).size!==sealed.length)throw Object.assign(Error('Short library write'),{code:'EIO'});
      }finally{fs.closeSync(fd);}
      if(!this.unchanged())throw Error('Library changed');
      fs.renameSync(tmp,this.file);
      created=false;
      this.data=next;
      this.snapshot=fingerprint(sealed);
      this.fault='';
      this.retryable=false;
    }catch(error){
      if(created)try{fs.unlinkSync(tmp);}catch{/* Retain an inaccessible encrypted temporary file. */}
      const code=['ENOSPC','EBUSY','EPERM','EACCES','EIO','EDQUOT','EMFILE'].includes(error.code)?error.code:null;
      this.retryable=!!code;
      this.fault=code?'浏览记录未保存（'+code+'），请检查存储后重试。':'无法保存本账号的浏览记录，原文件已保留。';
      throw Error(this.fault);
    }
  }
  observe(raw,title){
    const url=cleanURL(raw);
    if(!url||this.fault||!this.data.remember)return;
    const rows=this.data.history;
    if(rows[0]?.url===url && rows[0].title===title)return;
    const history=[entry(url,title),...rows.filter(x=>x.url!==url)].slice(0,MAX_VISITS);
    try{this.commit({...this.data,history});}catch{/* Report through the panel without interrupting the web page. */}
  }
  saved(raw){return this.data.bookmarks.some(x=>x.url===cleanURL(raw,true));}
  list(){
    return {history:this.data.history,bookmarks:this.data.bookmarks,remember:this.data.remember,fault:this.fault};
  }
  row(section,id){
    if(!['history','bookmarks'].includes(section))throw Error('请选择历史记录或收藏夹');
    const found=this.data[section].find(x=>x.id===id);
    if(!found)throw Error('该记录已更新，请重新选择');
    return found;
  }
  change({op,section,key,enabled},wc){
    switch(op){
      case 'bookmark':{
        const url=cleanURL(wc.getURL(),true);
        if(!url)throw Error('当前网页无法收藏');
        const bookmarks=this.data.bookmarks.filter(x=>x.url!==url);
        if(bookmarks.length===this.data.bookmarks.length){
          if(bookmarks.length>=MAX_BOOKMARKS)throw Error('收藏夹已满，请先删除不再使用的收藏');
          bookmarks.unshift(entry(url,wc.getTitle()));
        }
        this.commit({...this.data,bookmarks});
        return;
      }
      case 'remove':{
        const target=this.row(section,key);
        this.commit({...this.data,[section]:this.data[section].filter(x=>x!==target)});
        return;
      }
      case 'remember':
        if(typeof enabled!=='boolean')throw Error('请选择是否保留历史记录');
        this.commit({...this.data,remember:enabled});
        return;
      case 'clear-history':
        this.commit({...this.data,history:[]});
        return;
      default:throw Error('未知的浏览记录操作');
    }
  }
}
module.exports={PageLibrary,cleanURL};
