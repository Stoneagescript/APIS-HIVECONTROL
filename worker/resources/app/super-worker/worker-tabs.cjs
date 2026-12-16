'use strict';
// Keep the saved account page in place. Additional web pages never own the account.
const allowedURL=url=>require('./native-pool.cjs').allowedURL(url);
const {PageLibrary,cleanURL}=require('./page-library.cjs');
const {SiteAccess}=require('./site-access.cjs');
const {TaskPages,findText,stopSearch,moveTab}=require('./task-pages.cjs');
const {BrowserMenu}=require('./browser-menu.cjs');
const {prepareBlank,visitStart}=require('./page-preparation.cjs');

function addressURL(input){
  const value=String(input||'').trim();
  if(value==='about:blank')return value;
  if(!value||value.length>8192||/[\r\n\t\\]/.test(value))throw Error('请输入有效的 HTTP 或 HTTPS 网址');
  const hasScheme=/^https?:\/\//i.test(value);
  if(!hasScheme&&/^[a-z][a-z0-9+.-]*:/i.test(value)&&!/^[a-z0-9.-]+:\d+(?:[/?#]|$)/i.test(value))throw Error('网址只支持 HTTP 和 HTTPS');
  const url=hasScheme?value:'https://'+value;
  if(!allowedURL(url))throw Error('网址格式不正确，不能包含登录凭据');
  return new URL(url).href;
}

class WorkerTabs {
  constructor({id,session,window,selected,visible,guard,notify,show,report,touch,focusBar,root,storage,owner=()=>null}){
    this.pages=new Map();
    this.attached=new Map();
    this.id=id;
    this.base=session.page;
    this.ctx=session.context;
    this.win=window;
    this.guard=guard;
    this.notify=notify;
    this.show=show;
    this.report=report;
    this.touch=touch;
    this.selected=selected;
    this.visible=visible;
    this.focusBar=focusBar;
    this.current=this.base;
    this.owner=owner;
    this.tasks=session.taskPages=new TaskPages(this,owner);
    if(!owner())this.library=new PageLibrary(root,id,storage);
    this.access=new SiteAccess({ctx:this.ctx,selected,visible,guard,current:()=>this.current.wc,notify});
    this.errors=new WeakMap();
    this.recent=[];
    this.menus=new BrowserMenu(this);
    this.attach(this.base);
  }
  isStart(){
    return !!this.current.startPage&&!this.disposed&&!this.owner()&&!this.current.wc.isDestroyed();
  }
  hidden(){
    this.menus.invalidate();
    this.current.startup?.cancel?.();
    if(this.preparation?.manual)this.preparation.cancel();
  }
  visit(page,url){return visitStart(this,page,url);}
  status(){
    if(this.owner()){
      this.recent.length=0;
      this.current.startup?.cancel?.();
    }
    const prep=this.current.startup?.intent||this.preparation;
    if(prep?.manual&&this.owner())prep.cancel();
    if(!this.menus.valid(this.current))this.menus.invalidate();
    return [...this.pages.values()].filter(p=>!p.wc.isDestroyed()).map(p=>({
      key:p.wc.id,active:this.current===p,main:p===this.base,
      start:!!p.startPage&&!this.owner(),
      preparing:p===this.current&&prep?.manual&&!this.owner()?{id:prep.id,kind:prep.kind}:null,
      title:p.startPage?'新标签页':p.wc.getTitle()||(p.wc.getURL()==='about:blank'?'新标签页':'网页'),
      canBack:p.wc.navigationHistory.canGoBack(),canForward:p.wc.navigationHistory.canGoForward(),
      loading:p.wc.isLoading(),zoom:Math.round(p.wc.getZoomFactor()*100),muted:p.wc.isAudioMuted(),
      canReopen:!!this.recent.length,
      bookmarked:!this.owner()&&!!this.library?.saved(p.wc.getURL()),
      blocked:this.access.status(p.wc).blocked,failure:this.errors.get(p.wc)||null
    }));
  }
  attach(page){
    const {wc}=page;
    this.pages.set(wc.id,page);
    this.attached.set(page,page.view);
    this.tasks.observe(page);
    this.menus.observe(page);
    if(page!==this.base){
      page.view.setVisible(false);
      this.win.contentView.addChildView(page.view);
      const key=wc.id;
      wc.once('destroyed',()=>this.remove(page,key));
      wc.on('will-prevent-unload',()=>{
        page.requestedClose=false;
        page.restoreURL=null;
        if(!this.disposed&&this.selected())this.report(Error('该网页有未保存内容，已保留原页。请先保存或在页面内放弃编辑。'));
      });
    }
    const refresh=()=>{if(!this.disposed&&this.selected()&&!this.ctx.closing)this.notify();};
    wc.on('did-start-navigation',(_e,details,_inPage,main)=>{
      if(!page.startPage||!(main||details?.isMainFrame)||this.disposed)return;
      if(page.startup&&(details?.url||details)==='about:blank')return;
      page.startPage=false;
      if(this.current===page)this.show(page.view,false);
      refresh();
    });
    const remember=()=>{
      if(this.disposed||this.ctx.closing||wc.isDestroyed()||this.errors.has(wc))return;
      if(!this.owner())this.library?.observe(wc.getURL(),wc.getTitle());
    };
    wc.on('did-start-loading',()=>{this.errors.delete(wc);refresh();});
    wc.on('did-finish-load',remember);
    wc.on('did-navigate-in-page',(_e,_url,main)=>{if(main)remember();refresh();});
    wc.on('did-navigate',()=>{stopSearch(wc);this.access.reset(wc);refresh();});
    wc.on('did-fail-load',(_e,code,desc,_url,main)=>{
      if(main&&code!==-3){
        this.errors.set(wc,{code,reason:/^ERR_[A-Z0-9_]+$/.test(desc)?desc:'加载失败'});
        refresh();
      }
    });
    wc.on('render-process-gone',()=>{this.errors.set(wc,{reason:'网页进程已退出',code:null});refresh();});
    for(const type of ['did-stop-loading','page-title-updated'])wc.on(type,refresh);
    wc.setWindowOpenHandler(details=>require('./native-popup.cjs').openPopup(this,page,details,refresh));
    wc.on('before-input-event',(event,input)=>{
      this.touch();
      if(this.current===page && this.visible())this.shortcut(event,input);
    });
  }
  remove(page,key){
    if(this.disposed||this.ctx.closing)return;
    if(!this.owner()&&page.restoreURL&&this.library?.data.remember){
      this.recent.unshift(page.restoreURL);
      this.recent.length=Math.min(10,this.recent.length);
    }
    const view=this.attached.get(page);
    this.attached.delete(page);
    this.pages.delete(key);
    this.ctx.items=this.ctx.items.filter(item=>item!==page);
    this.ctx.networkDiagnostics?.bindings?.delete(page);
    if(this.win.isDestroyed())return;
    if(view)this.win.contentView.removeChildView(view);
    if(page===this.current){
      const opener=this.pages.get(page.openerId);
      const fallback=opener&&!opener.wc.isDestroyed()?opener:[...this.pages.values()].reverse().find(p=>!p.wc.isDestroyed());
      if(fallback){
        this.current=fallback;
        this.tasks.changed();
        this.show(fallback.view,false);
        if(this.visible())fallback.wc.focus();
      }
    }
    this.notify();
  }
  shortcut(event,input){
    if(input.type!=='keyDown'||input.isComposing||input.control&&input.alt)return;
    const key=input.key.toLowerCase();
    if(input.control&&key==='p'&&!input.shift&&this.visible()){
      event.preventDefault();
      if(!input.isAutoRepeat)this.print(this.current);
      return;
    }
    const direct=input.control&&!input.shift&&/^[1-9]$/.test(key);
    const action=direct?'index':input.control?{a:input.shift?'pages':null,m:input.shift?null:'mute',t:input.shift?'reopen':'new',w:'close',tab:input.shift?'prev':'next',
      pageup:input.shift?'left':'prev',pagedown:input.shift?'right':'next',
      l:'address',f:'find',j:'downloads',h:'history',d:'bookmark',o:input.shift?'bookmarks':null,r:'refresh','+':'in','=':'in','-':'out','0':'reset'}[key]:
      input.alt?{arrowleft:'back',arrowright:'forward'}[key]:key==='f5'?'refresh':null;
    if(!action)return;
    event.preventDefault();
    if(!input.isAutoRepeat)this.run({op:action,index:direct?Number(key):undefined}).catch(error=>this.report(error));
  }
  print(page){
    if(this.printing||page!==this.current||page.startPage||!this.menus.valid(page))return;
    this.printing=true;
    const finish=(ok,why)=>{
      this.printing=false;
      if(!ok&&!/cancel/i.test(String(why))&&this.current===page&&this.menus.valid(page)){
        this.report(Error('打印未完成，请检查系统打印设置。'));
      }
    };
    try{page.wc.print({silent:false},finish);}catch{finish(false);}
  }
  activate(page){
    if(!page || page.wc.isDestroyed() || !this.pages.has(page.wc.id))throw Error('网页已关闭');
    if(this.current!==page){this.current.startup?.cancel?.();this.menus.invalidate();stopSearch(this.current.wc);this.current.view.setVisible(false);this.tasks.changed();}
    this.current=page;
    this.show(page.view,true);
    if(this.visible()&&!this.isStart())page.wc.focus();
    this.notify();
  }
  async run(data){
    const {op,key,url,source,text,backward=false,popup=false}=data;
    if(this.disposed||!this.selected())throw Error('请先切回原账号窗口');
    this.guard();
    const active=this.current,wc=active.wc;
    if(source!==undefined&&source!==wc.id)throw Error('当前网页已切换');
    this.touch();
    switch(op){
      case 'cancel-open':{
        const prep=active.startup?.intent||this.preparation;
        if(!prep?.manual||data.ticket!==prep.id||prep.kind==='form-result'||prep.kind==='tab-result'||
           !prep.cancel('tab_prepare_cancelled'))throw Error('本次准备已结束');
        break;
      }
      case 'tab-menu':this.menus.show(this.pages.get(key));return;
      case 'new':{
        if(this.opening)throw Error('新网页正在打开');
        const target=url?addressURL(url):null;
        const epoch=this.menus.epoch,ref=this.tasks.ref;
        this.opening=true;
        let added;
        try{
          added=await prepareBlank(this,!target&&!popup?'start':'tab');
          if(this.disposed||!this.selected()||active!==this.current||this.ctx.closing||
             (popup&&(!this.visible()||epoch!==this.menus.epoch||ref!==this.tasks.ref)))throw Error('原窗口已切换');
          this.guard();
          added.openerId=wc.id;
          added.startPage=!target;
          this.attach(added);
          if(target&&data.background===true)this.notify();
          else this.activate(added);
          if(target)await added.goto(target,{waitUntil:'domcontentloaded'});
          else this.focusBar('filter');
        }catch(error){
          if(added&&!this.disposed&&this.current!==added&&!added.wc.isDestroyed()&&!this.pages.has(added.wc.id))await added.close();
          throw error;
        }finally{this.opening=false;if(!this.disposed&&this.selected())this.notify();}
        break;
      }
      case 'reopen':{
        if(!this.library?.data.remember||!this.recent.length)throw Error('没有可以恢复的网页');
        const closed=this.recent.shift();
        try{return await this.run({op:'new',source:wc.id,url:closed});}
        catch(error){
          if(!this.disposed&&!this.owner()&&this.current===active&&this.library?.data.remember)this.recent.unshift(closed);
          throw error;
        }
      }
      case 'index':{
        const pages=[...this.pages.values()];
        const page=data.index===9?pages.at(-1):pages[data.index-1];
        if(page)this.activate(page);
        break;
      }
      case 'left':case 'right':case 'move':{
        const keys=[...this.pages.keys()];
        const position=op==='move'?keys.indexOf(data.target):keys.indexOf(wc.id)+(op==='left'?-1:1);
        moveTab(this,op==='move'?key:wc.id,position);
        break;
      }
      case 'select':this.activate(this.pages.get(key));break;
      case 'next':case 'prev':{
        const pages=[...this.pages.values()];
        this.activate(pages[(pages.indexOf(active)+(op==='next'?1:-1)+pages.length)%pages.length]);
        break;
      }
      case 'close':{
        const page=key===undefined?active:this.pages.get(key);
        if(!page)throw Error('网页已关闭');
        if(page===this.base)throw Error('主网页保存账号会话。需要退出时请关闭对应的账号环境。');
        if(require('./download-list.cjs').busy(this.ctx))throw Error('请先等待下载结束');
        if(page.requestedClose)break;
        page.startup?.cancel?.();
        const address=page.wc.getURL();
        // Only manual, successful GETs without query/fragment or login paths may be reopened.
        page.restoreURL=this.library?.data.remember&&!page.formPopup&&!this.errors.has(page.wc)&&
          !page.wc.isLoading()&&address===page.lastGet&&cleanURL(address)===address?address:null;
        page.requestedClose=true;
        try{page.wc.close({waitForBeforeUnload:true});}catch(error){page.requestedClose=false;page.restoreURL=null;throw error;}
        break;
      }
      case 'library':return {...this.library.list(),access:this.access.status(wc)};
      case 'start-list':{
        if(!this.isStart()||!this.library)throw Error('新标签页已切换');
        const {bookmarks,history,remember,fault}=this.library.list();
        const summarize=row=>{
          const u=new URL(row.url);
          return {id:row.id,title:row.title,host:u.host,path:u.pathname,at:row.at};
        };
        return {bookmarks:bookmarks.map(summarize),history:history.map(summarize),remember,fault};
      }
      case 'start-visit':{
        if(!this.isStart()||!this.visible()||!this.library||active.starting)throw Error('新标签页已切换');
        const target=this.library.row(data.section,key).url;
        active.starting=true;
        try{
          await this.visit(active,target);
          if(this.current===active&&this.visible()&&!wc.isDestroyed()&&!this.owner())wc.focus();
        }finally{active.starting=false;}
        break;
      }
      case 'open-entry':return this.run({op:'new',url:this.library.row(data.section,key).url,source:wc.id});
      case 'permission':this.access.change(wc,data);break;
      case 'bookmark':case 'remove':case 'remember':case 'clear-history':
        this.library.change(data,wc);
        if(op==='clear-history'||op==='remember'||op==='remove'&&data.section==='history'){
          this.recent.length=0;
          for(const page of this.pages.values())page.restoreURL=null;
        }
        break;
      case 'back':if(wc.navigationHistory.canGoBack())wc.navigationHistory.goBack();break;
      case 'forward':if(wc.navigationHistory.canGoForward())wc.navigationHistory.goForward();break;
      case 'refresh':if(!active.startPage)wc.reload();break;
      case 'stop':if(active.startup)active.startup.cancel?.();else active.stopLoading();break;
      case 'mute':if(!active.startPage)wc.setAudioMuted(!wc.isAudioMuted());break;
      case 'pages':case 'address':case 'find':case 'downloads':case 'history':case 'bookmarks':
        this.focusBar(op==='find'&&this.isStart()?'filter':op);break;
      case 'focus-page':if(this.visible())wc.focus();break;
      case 'search':{
        if(typeof text!=='string'||text.length>500)throw Error('查找文本过长');
        const result=await findText(wc,{text,backward,next:data.next===true});
        if(this.disposed||this.current!==active||this.owner()||!this.selected())return {stopped:true};
        return result;
      }
      case 'in':case 'out':case 'reset':
        wc.setZoomFactor(op==='reset'?1:Math.max(.5,Math.min(3,wc.getZoomFactor()+(op==='in'?.1:-.1))));
        break;
      default:throw Error('不支持的网页操作');
    }
    if(!this.disposed)this.notify();
  }
  dispose(){
    this.disposed=true;
    this.current.startup?.cancel?.();
    this.preparation?.cancel('tab_closed');
    this.menus.invalidate();
    this.tasks.changed();
    this.access.dispose();
    if(!this.win.isDestroyed()){
      for(const [page,view] of this.attached)if(page!==this.current)this.win.contentView.removeChildView(view);
    }
    this.attached.clear();
    this.pages.clear();
    this.recent.length=0;
  }
}
module.exports={WorkerTabs,addressURL};
