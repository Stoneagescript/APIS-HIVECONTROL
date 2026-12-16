'use strict';
// Only the main process receives Chromium's context-menu event. Never offer a
// renderer IPC method that writes the clipboard, supplies file paths or prints.
function linkURL(raw){
  if(typeof raw!=='string'||raw.length>8192||!/^https?:\/\//i.test(raw)||/[\u0000-\u0020\\]/.test(raw))return null;
  try{
    const u=new URL(raw);
    return u.hostname&&!u.username&&!u.password?u.href:null;
  }catch{return null;}
}
function editItems(params,wc,add){
  const flags=params.editFlags||{};
  const edit=!!params.isEditable;
  const item=(label,method,key)=>add(label,()=>wc[method](),flags[key]===true);
  if(edit){
    item('撤销','undo','canUndo');
    item('重做','redo','canRedo');
    add();
    item('剪切','cut','canCut');
  }
  if(edit||flags.canCopy)item('复制','copy','canCopy');
  if(edit){
    item('粘贴','paste','canPaste');
    if(flags.canEditRichly)item('粘贴为纯文本','pasteAndMatchStyle','canPaste');
    item('删除','delete','canDelete');
  }
  item('全选','selectAll','canSelectAll');
}

class BrowserMenu{
  constructor(group){
    this.g=group;
    this.epoch=0;
    this.open=null;
  }
  invalidate(){
    this.epoch++;
    const menu=this.open;
    this.open=null;
    this.target=null;
    if(menu&&!this.g.win.isDestroyed()){
      try{menu.closePopup(this.g.win);}catch{/* The native menu may have already closed. */}
    }
  }
  clearPage(page){
    if(page===this.g.current||this.target===page)this.invalidate();
  }
  valid(page){
    const g=this.g;
    if(g.disposed||g.ctx.closing||g.ctx.closed||g.win.isDestroyed()||!g.visible()||!g.selected()||g.owner()||
       !page||page.requestedClose||page.wc.isDestroyed()||g.pages.get(page.wc.id)!==page)return false;
    try{g.guard();return true;}catch{return false;}
  }
  observe(page){
    const wc=page.wc;
    wc.on('context-menu',(event,params)=>{
      event.preventDefault();
      if(this.g.current===page&&!page.startPage)this.show(page,params,'page');
    });
    for(const event of ['did-start-navigation','did-navigate-in-page','render-process-gone','destroyed']){
      wc.on(event,()=>{
        page.menuRevision=(page.menuRevision||0)+1;
        this.clearPage(page);
      });
    }
  }
  show(page,params={},kind='tab'){
    if(!this.valid(page))return;
    const {Menu,clipboard}=require('electron');
    const g=this.g,wc=page.wc,original=g.current,ref=g.tasks.ref;
    const source=original.wc.id,frame=params.frame;
    this.invalidate();
    const epoch=this.epoch;
    const list=[];
    const live=()=>this.epoch===epoch&&original===g.current&&g.tasks.ref===ref&&
      this.valid(page)&&!original.wc.isDestroyed()&&!original.requestedClose&&(!frame||!frame.detached);
    const run=(op,args={})=>g.run({op,source,...args});
    let used=false;
    const add=(label,action,enabled=true)=>{
      if(!label){
        if(list.length&&list.at(-1).type!=='separator')list.push({type:'separator'});
        return;
      }
      list.push({label,enabled,click:async()=>{
        if(!enabled||used)return;
        used=true;
        try{
          if(!live())return;
          g.touch();
          await action();
        }catch(err){if(!g.disposed&&g.selected())g.report(err);}
      }});
    };
    const copy=url=>()=>clipboard.writeText(url);
    const visit=(url,background=false)=>run('new',{url,background,popup:true});
    const mute=()=>{
      const muted=wc.isAudioMuted();
      add(muted?'取消网页静音':'将网页静音',()=>{
        wc.setAudioMuted(!muted);
        g.notify();
      },!page.startPage);
    };
    if(kind==='tab'){
      if(page!==original)add('切换到此网页',()=>run('select',{key:wc.id}));
      add('新建标签页',()=>run('new'));
      const url=linkURL(wc.getURL());
      if(url)add('复制网址',copy(url));
      mute();
      const keys=[...g.pages.keys()],index=keys.indexOf(wc.id);
      add();
      add('向左移动',()=>run('move',{key:wc.id,target:keys[index-1]}),index>0);
      add('向右移动',()=>run('move',{key:wc.id,target:keys[index+1]}),index<keys.length-1);
      add();
      add('关闭此网页',()=>run('close',{key:wc.id}),page!==g.base);
      add('重新打开关闭的网页',()=>run('reopen'),!!g.recent.length);
    }else if(kind==='shell'){
      if(!params.isEditable)return;
      editItems(params,g.win.webContents,add);
    }else{
      const link=linkURL(params.linkURL);
      const image=params.mediaType==='image'&&linkURL(params.srcURL);
      if(link){
        add('在新标签页中打开链接',()=>visit(link));
        add('在后台打开链接',()=>visit(link,true));
        add('复制链接地址',copy(link));
        add('链接另存为…',()=>wc.downloadURL(link));
        add();
      }
      if(params.mediaType==='image'){
        if(image){
          add('在新标签页中打开图片',()=>visit(image));
          add('图片另存为…',()=>wc.downloadURL(image));
          add('复制图片地址',copy(image));
        }
        if(params.hasImageContents&&Number.isInteger(params.x)&&Number.isInteger(params.y)){
          add('复制图片',()=>wc.copyImageAt(params.x,params.y));
        }
        add();
      }
      if(params.isEditable||params.editFlags?.canCopy){
        editItems(params,wc,add);
      }else if(!list.length){
        add('后退',()=>run('back'),wc.navigationHistory.canGoBack());
        add('前进',()=>run('forward'),wc.navigationHistory.canGoForward());
        if(wc.isLoading())add('停止加载',()=>run('stop'));
        else add('刷新',()=>run('refresh'));
        add();
        const url=linkURL(wc.getURL());
        if(url){
          add('复制网址',copy(url));
          if(g.library)add(g.library.saved(url)?'取消收藏':'收藏此页',()=>run('bookmark'));
        }
        add('在网页中查找',()=>run('find'));
        add('打印…',()=>g.print(page));
        mute();
        add();
        add('查看下载',()=>run('downloads'));
        add('查看历史记录',()=>run('history'));
      }
    }
    if(list.at(-1)?.type==='separator')list.pop();
    if(!list.length)return;
    const menu=Menu.buildFromTemplate(list);
    this.open=menu;
    this.target=page;
    const closed=()=>{if(menu===this.open){this.open=null;this.target=null;}};
    try{
      menu.popup({window:g.win,...(frame?{frame}:{}),callback:closed});
    }catch(err){closed();g.report(err);}
  }
}
module.exports={BrowserMenu,linkURL,editItems};
