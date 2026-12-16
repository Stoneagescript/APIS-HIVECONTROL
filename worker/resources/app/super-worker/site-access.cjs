'use strict';
// Trusted desktop UI only. Session decisions are local to the account, never global to the process.
const labels=new Map([['notifications','桌面通知'],['media','摄像头和麦克风'],['geolocation','位置'],['clipboard-read','读取剪贴板']]);
function originOf(raw) {
  try {
    const url=new URL(raw);
    return url.protocol==='https:'&&!url.username&&!url.password?url.origin:null;
  } catch {return null;}
}
class SiteAccess {
  constructor({ctx,selected,visible,guard,current,notify}){
    Object.assign(this,{ctx,selected,visible,guard,current,notify});
    this.allowed=new Map();
    this.last=new WeakMap();
    const session=ctx.ses;
    session.setPermissionCheckHandler((wc,perm,origin,info)=>this.decide(wc,perm,origin,info));
    session.setPermissionRequestHandler((wc,perm,done,info)=>{
      const allowed=this.decide(wc,perm,info?.requestingUrl||info?.requestingOrigin,info);
      done(allowed);
      if(!allowed&&wc&&!wc.isDestroyed()&&this.current()===wc&&this.visible()){
        this.last.set(wc,{site:originOf(wc.getURL()),label:labels.get(perm)||'其他网站权限'});
        if(!this.pending)this.pending=setTimeout(()=>{this.pending=null;if(!this.closed)this.notify();},100);
      }
    });
  }
  decide(wc,perm,source,info={}){
    if(this.closed||!this.visible()||!wc||wc!==this.current()||wc.isDestroyed()||info.isMainFrame===false)return false;
    try{
      this.guard();
      const site=originOf(wc.getURL());
      if(!site||!this.eligible(perm)||originOf(source)!==site)return false;
      if(info.embeddingOrigin && originOf(info.embeddingOrigin)!==site)return false;
      return this.allowed.get(site)?.has(perm)===true;
    }catch{return false;}
  }
  eligible(perm){
    if(!labels.has(perm))return false;
    return perm==='notifications'||this.ctx.privacy?.enabled===false;
  }
  status(wc){
    const site=originOf(wc.getURL()),last=this.last.get(wc);
    return {site,blocked:site&&last?.site===site?last.label:null,
      choices:[...labels].map(([key,label])=>({key,label,eligible:!!site&&this.eligible(key),granted:!!site&&!!this.allowed.get(site)?.has(key)}))};
  }
  change(wc,{site,permission,enabled}){
    this.guard();
    if(this.closed||wc!==this.current()||!this.selected()||!site||originOf(wc.getURL())!==site||
       !this.eligible(permission)||typeof enabled!=='boolean')throw Error('页面或权限策略已变化，请重新检查当前网站');
    if(!this.allowed.has(site))this.allowed.set(site,new Set());
    const list=this.allowed.get(site);
    if(enabled)list.add(permission);else list.delete(permission);
    this.last.delete(wc);
  }
  reset(wc){this.last.delete(wc);}
  dispose(){
    this.closed=true;
    clearTimeout(this.pending);
    this.allowed.clear();
    this.ctx.ses.setPermissionRequestHandler((_wc,_permission,done)=>done(false));
    this.ctx.ses.setPermissionCheckHandler(()=>false);
  }
}
module.exports={SiteAccess,originOf};
