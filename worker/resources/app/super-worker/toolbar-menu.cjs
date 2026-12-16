'use strict';
// The live page is a WebContentsView above the shell. A native menu remains
// usable over it without hiding, navigating or resizing the user's page.
const pending=new WeakSet();
// Titles come from web pages. Keep native menu mnemonics, bidirectional
// controls and accelerator separators out of untrusted labels.
function menuCaption(raw,fallback){
  const text=String(raw||fallback).replace(/[\u0000-\u001f\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/gu,' ')
    .replace(/\s+/gu,' ').trim()||fallback;
  const chars=Array.from(text.slice(0,256));
  const title=chars.length>42?chars.slice(0,41).join('')+'…':text;
  return title.replaceAll('&','&&');
}
function pageCaption(p){
  const raw=p.startPage?'新标签页':p.wc.getTitle();
  return (p.wc.isAudioMuted()?'已静音 · ':'')+menuCaption(raw,'网页');
}
function pageItems(group,original,canPick){
  const tabs=[...group.pages.values()].filter(p=>!p.wc.isDestroyed());
  const list=tabs.map((target,index)=>{
    const id=target.wc.id,revision=target.menuRevision;
    const key=index<8?index+1:index===tabs.length-1?9:null;
    return {
      id:'pickWeb'+index,label:(index+1)+'    '+pageCaption(target),
      type:'checkbox',checked:target===original,enabled:!target.requestedClose,
      ...(key?{accelerator:'CommandOrControl+'+key,registerAccelerator:false}:{}),
      click:()=>canPick(target,id,revision)
    };
  });
  return ranges(list,'网页');
}
function sessionItems(rows,selected,choose){
  return ranges(rows.map((row,index)=>({
    id:'pickSession'+index,label:(index+1)+'    '+menuCaption(row.name,'账号'),
    type:'checkbox',checked:row.id===selected,enabled:!row.closing,
    click:()=>choose(row)
  })),'账号');
}
function ranges(list,prefix){
  if(list.length<=12)return list;
  const groups=[];
  for(let start=0;start<list.length;start+=12){
    const submenu=list.slice(start,start+12);
    const marker=submenu.some(item=>item.checked)?'  ·  当前':'';
    groups.push({label:prefix+' '+(start+1)+'–'+(start+submenu.length)+marker,submenu});
  }
  return groups;
}
function toolbarMenu(Menu,win,data,current){
  const {kind,x,y}=data;
  if(!['accounts','tools','pages','sessions'].includes(kind)||!Number.isFinite(x)||!Number.isFinite(y))throw Error('无效菜单');
  if(pending.has(win))return null;
  const before=current(),group=before.group,page=group?.current;
  const epoch=group?.menus.epoch,source=page?.wc.id??null;
  if((data.id??null)!==(before.id??null)||data.source!==source)return null;
  const allowed=()=>{
    if(!group||!page||group.disposed||page.requestedClose||page.wc.isDestroyed()||group.owner())return false;
    try{group.guard();return true;}catch{return false;}
  };
  const valid=()=>{
    if(win.isDestroyed())return false;
    const s=current();
    return !s.updating&&s.id===before.id&&s.overlay===before.overlay&&s.group===group&&
      group?.current===page&&(!group||!group.disposed&&(before.overlay||group.menus.epoch===epoch));
  };
  const records=kind==='sessions'?before.sessions():null;
  if(records&&(before.updating||!records.length))return null;
  const [width,height]=win.getContentSize();
  const usable=allowed(),canZoom=usable&&!page.startPage&&!before.overlay;
  if(kind==='pages'&&(!usable||before.overlay||before.updating||!group.visible()))return null;
  const level=canZoom?Math.round(page.wc.getZoomFactor()*100):100;
  return new Promise((resolve,reject)=>{
    let done=false;
    function finish(value=null){
      if(done)return;
      done=true;
      pending.delete(win);
      win.removeListener('closed',dismiss);
      resolve(value);
    }
    function dismiss(){finish();}
    const item=(id,label,enabled=true,shortcut=null,requiresPage=false)=>({
      id,label,enabled,...(shortcut?{accelerator:shortcut,registerAccelerator:false}:{}),
      click:()=>finish(!done&&enabled&&valid()&&(!requiresPage||allowed())?id:null)
    });
    const sep={type:'separator'};
    const choose=(target,id,revision)=>{
      if(done)return;
      if(!valid()||!allowed()||!group.visible()||target.wc.isDestroyed()||target.requestedClose||
         target.menuRevision!==revision||group.pages.get(id)!==target)return finish();
      // Resolve the captured page here. The renderer never maps an index back
      // to the current order after a close, a move or a task handoff.
      finish();
      group.run({op:'select',key:id,source}).catch(error=>group.report(error));
    };
    // Activation only changes which existing window is visible. Never reopen
    // a closed session or resolve a row by its position after a handoff.
    const switchTo=target=>{
      if(done)return;
      if(!valid()||target.closing)return finish();
      const rows=current().sessions();
      const same=old=>{
        const row=rows.find(r=>r.id===old.id);
        return row&&row.live===old.live&&row.name===old.name&&row.owner===old.owner&&row.epoch===old.epoch&&!row.closing;
      };
      const origin=records.find(r=>r.id===before.id);
      if(!same(target)||(origin&&!same(origin)))return finish();
      finish(before.activate(target.id));
    };
    const template=records?sessionItems(records,before.id,switchTo):
      kind==='pages'?pageItems(group,page,choose):kind==='accounts'?[
      item('accountDirectoryButton','账号库'),item('quickLoginButton','导入登录凭据'),sep,
      item('facebookMode','Facebook 模式')
    ]:[
      item('libraryToggle','历史记录与收藏夹',usable,'CommandOrControl+H',true),
      item('reopenWeb','恢复关闭的网页',usable&&!group.opening&&!!group.recent.length,'CommandOrControl+Shift+T',true),sep,
      item('zoomIn','放大',canZoom,'CommandOrControl+Plus',true),
      item('zoomReset','重置缩放 · '+level+'%',canZoom,'CommandOrControl+0',true),
      item('zoomOut','缩小',canZoom,'CommandOrControl+-',true),sep,
      item('extensions','扩展与记录')
    ];
    pending.add(win);
    win.once('closed',dismiss);
    try{
      const menu=Menu.buildFromTemplate(template);
      menu.popup({window:win,x:Math.max(0,Math.min(width-1,Math.round(x))),
        y:Math.max(0,Math.min(height-1,Math.round(y))),callback:()=>setImmediate(dismiss)});
    }catch(error){
      pending.delete(win);win.removeListener('closed',dismiss);
      if(!done){done=true;reject(error);}
    }
  });
}
module.exports={toolbarMenu};
