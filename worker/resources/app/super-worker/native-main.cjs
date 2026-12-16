const {app,BrowserWindow,ipcMain,Menu,dialog,session}=require('electron');

const fs=require('node:fs'),path=require('node:path'),{pathToFileURL}=require('node:url');

const queenEntry=(()=>{
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
function resolveQueenURL({station=process.env.APIS_WORKSTATION_ROOT,read=p=>JSON.parse(fs.readFileSync(p,'utf8').replace(/^\uFEFF/,''))}={}){
 if(!station||!path.isAbsolute(station))throw Error('APIS_WORKSTATION_ROOT is not configured');
 const config=read(path.join(station,'Tools/APIS/Cluster/client.json'));
 const u=new URL(config.base_url);
 const parts=u.hostname.split('.').map(Number);
 const privateIP=parts.length===4&&parts.every(n=>Number.isInteger(n)&&n>=0&&n<=255)&&(parts[0]===10||(parts[0]===172&&parts[1]>=16&&parts[1]<=31)||(parts[0]===192&&parts[1]===168));
 if(u.protocol!=='https:'||u.username||u.password||!privateIP)throw Error('Queen 经理地址无效，请检查本站集群配置');
 return `http://${u.hostname}:8794/`;
}
let queenWindow=null,queenOpening=null;
async function openQueen({BrowserWindow,session},options){
 if(queenOpening)return queenOpening;
 const url=resolveQueenURL(options),origin=new URL(url).origin;
 if(queenWindow&&!queenWindow.isDestroyed()){if(queenWindow.isMinimized())queenWindow.restore();queenWindow.show();queenWindow.focus();return {opened:true,reused:true};}
 queenOpening=(async()=>{
 const isolated=session.fromPartition('apis-queen-console');
 await isolated.setProxy({mode:'direct'});
 // No account environment, persistent Profile, preload or APIS command bridge.
 isolated.setPermissionRequestHandler((_wc,_permission,callback)=>callback(false));
 isolated.setPermissionCheckHandler(()=>false);
 if(queenWindow&&!queenWindow.isDestroyed()){queenWindow.show();queenWindow.focus();return {opened:true,reused:true};}
 const win=new BrowserWindow({title:'Queen · HIVE 控制台',width:1280,height:860,minWidth:800,minHeight:600,autoHideMenuBar:true,show:false,webPreferences:{session:isolated,nodeIntegration:false,contextIsolation:true,sandbox:true,webSecurity:true}});
 queenWindow=win;win.setMenu(null);
 const sameOrigin=target=>{try{return new URL(target).origin===origin;}catch{return false;}};
 win.webContents.on('will-navigate',(event,target)=>{if(!sameOrigin(target))event.preventDefault();});
 win.webContents.on('will-redirect',(event,target)=>{if(!sameOrigin(target))event.preventDefault();});
 win.webContents.setWindowOpenHandler(()=>({action:'deny'}));
 win.webContents.on('will-prevent-unload',event=>event.preventDefault());
 win.on('closed',()=>{if(queenWindow===win)queenWindow=null;});
 try{await win.loadURL(url);if(win.isDestroyed())return {opened:false,cancelled:true};win.show();win.focus();return {opened:true,reused:false};}
 catch{if(win.isDestroyed())return {opened:false,cancelled:true};win.destroy();throw Error('Queen 控制台无法连接，请检查经理机 Queen 服务');}
 })();
 try{return await queenOpening;}finally{queenOpening=null;}
}
function closeQueen(){if(queenWindow&&!queenWindow.isDestroyed())queenWindow.destroy();}
return {resolveQueenURL,openQueen,closeQueen};

})();

const {Desktop,protect}=require('./desktop.cjs');

const {NativePool,allowedURL}=require('./native-pool.cjs');

const transfer=require('./cookie-transfer.cjs');

const facebookWindows=require('./facebook-window.cjs');
const {CookieRecorder}=require('./extensions/cookie-recorder/index.cjs');

app.commandLine.appendSwitch('disable-quic');

const testing=process.env.APIS_NATIVE_TEST==='1';

const selfTesting=process.argv.includes('--self-test');

const root=testing?path.resolve(process.env.APIS_TEST_ROOT):process.env.APIS_DATA_ROOT||path.join(__dirname,'.runtime','desktop');

const provision=require('./provision.cjs');

app.setName('APIS');

// Share the canonical data-root lock, including with legacy per-root instances.

fs.mkdirSync(root,{recursive:true});
app.setPath('userData',require('./instance-guard.cjs').dataLockPath(root));

const primaryInstance=app.requestSingleInstanceLock();

if(!primaryInstance){app.exit(0);}else{

app.on('second-instance',()=>{if(!testing&&!selfTesting&&window){window.show();window.focus();}});

}

app.setPath('userData',path.join(root,'native-shell'));

let window,service,recorder,pool,plugins,appMenu,selectedId=null,overlay=true,quitting=false,shutdownPending=false;const views=new Map();

const tabService=require('./worker-tabs.cjs');const tabGroups=new Map();
const shellURL=pathToFileURL(path.join(__dirname,'native-shell.html')).href;

function send(channel,data){if(window&&!window.isDestroyed()&&!window.webContents.isDestroyed())window.webContents.send(channel,data);}

function state(){return {product:'APIS',engine:{chromium:process.versions.chrome,electron:process.versions.electron},selectedId,overlay,webTabs:tabGroups.get(selectedId)?.status()||[],provision:provision.status(root),nodes:service?.nodes.list(),accounts:service?.list().map(a=>{const wc=tabGroups.get(a.id)?.current.wc||pool.active.get(a.id)?.page.wc;return {...a,windowKey:pool.active.get(a.id)?.page.wc.id,effectiveDataSaver:pool.active.get(a.id)?.context.resourceStatus?.().enabled,networkDiagnostics:service.networkStatus(a.id),loading:!!wc&&!wc.isDestroyed()&&wc.isLoading(),url:wc&&!wc.isDestroyed()?wc.getURL():a.startURL||'',recording:recorder.status(a.id)};})||[],resources:service?{...pool.sample(),...service.resources.status(),active:pool.active.size+(service.leanPool?.active.size||0)}:null};}

function notify(){if(window&&!window.isDestroyed())send('apis-state',state());}

function layout(){if(!window||window.isDestroyed())return;const [width,height]=window.getContentSize();for(const [id,view] of views){view.setBounds({x:0,y:168,width,height:Math.max(0,height-168)});if(overlay||id!==selectedId)tabGroups.get(id)?.hidden();view.setVisible(!overlay&&id===selectedId&&!tabGroups.get(id)?.isStart());}}

function newTab(url=''){overlay=true;layout();send('apis-new-tab',url);notify();}

function canControl(id){const r=service.records.find(a=>a.id===id);if(!r)throw Error('标签环境不存在');if(r.hive_owner)throw Error('此工蜂由HIVE任务占用，请先释放');return r;}

function pageFor(id){canControl(id);const s=pool.active.get(id);if(!s||s.contextClosed)throw Error('请先打开此标签');const t=tabGroups.get(id);return t?{...s,page:t.current,view:t.current.view}:s;}

async function confirmClosePages(id){
  const groups=id?[tabGroups.get(id)]:[...tabGroups.values()];
  const count=groups.reduce((n,group)=>n+Math.max(0,(group?.pages.size||0)-1),0);
  if(!count)return true;
  const result=await dialog.showMessageBox(window,{type:'warning',buttons:['返回检查','关闭这些网页'],defaultId:0,cancelId:0,
    title:'关闭账号窗口',message:'还有 '+count+' 个附加网页。关闭账号将丢失尚未保存的网页编辑。',detail:'请先保存草稿和下载，再关闭整个账号。'});
  return result.response===1;
}
async function shutdown(){

  if(quitting||shutdownPending)return;

  if(plugins?.busy.size){send('apis-message','插件仍在运行，请等待结果后退出，避免重复执行。');return;}

  if(service?.records.some(r=>r.hive_owner)){overlay=true;layout();notify();send('apis-message','HIVE任务仍在使用工蜂，请释放任务后退出。');return;}

  shutdownPending=true;
  if(!await confirmClosePages()){shutdownPending=false;return;}

  try{

    for(const id of service?.openTasks.keys()||[])await service.cancelOpening(id);

    for(const r of service?.list().filter(r=>r.active)||[]){await service.action(r.id,'close');}

    await service?.workpacks?.stop();await service?.shutdown();service?.discovery?.stop();quitting=true;app.quit();

  }catch{overlay=true;layout();notify();send('apis-message','退出未完成，已保留标签现场和已存Cookie，请先关闭活动工蜂。');}finally{shutdownPending=false;}

}

async function command(action,data={}){

  try{

    if(service?.updateGate&&!['state','window-minimize','window-maximize'].includes(action))throw Error('正在应用补丁，请等待更新完成');

    switch(action){

      case 'queen-console':return queenEntry.openQueen({BrowserWindow,session});

      case 'state':return state();

      case 'plugin-list':return plugins.list();

      case 'plugin-run':return plugins.run(data);

      case 'plugin-enable':{

        const p=plugins.get(data.id);if(data.hash!==p.hash)throw Error('插件已修改，请刷新后重新审阅');

        if(data.enabled){const result=await dialog.showMessageBox(window,{type:'question',buttons:['取消','启用此版本'],defaultId:0,cancelId:0,title:'启用本地插件',message:p.manifest.name+' '+p.manifest.version,detail:'脚本以当前 Windows 用户权限运行，独立虚拟环境不等于系统沙箱。仅启用可信作者的插件。\n动作：'+p.manifest.actions.map(a=>a.label+'（'+a.kind+'）').join('、')+'\n目录：'+p.folder+'\n校验：'+p.hash});if(result.response!==1)return plugins.list();}

        return plugins.enable(data.id,!!data.enabled,p.hash);

      }

      case 'plugin-workstation':{const picked=await dialog.showOpenDialog(window,{title:'选择 WorkerStation 根目录',properties:['openDirectory']});return picked.canceled?plugins.list():plugins.setStation(picked.filePaths[0]);}

      case 'quick-login':{try{return await require('./quick-login.cjs')({service,pool,recorder,activate:id=>{if(!facebookWindows.focus(id)){selectedId=id;overlay=false;layout();}}},data);}finally{notify();}}

      case 'profile-preview':return require('./quick-login.cjs').profileImport.preview(data);
      case 'profile-import':{const result=await require('./quick-login.cjs').profileImport.create(service,data);notify();return result;}
      case 'read-profile-cookie':{
        const picked=await dialog.showOpenDialog(window,{title:'导入 Chrome 已有登录凭据',properties:['openFile'],filters:[{name:'常用 Cookie 格式（JSON优先）',extensions:['json','txt','apis']}]});if(picked.canceled)return {canceled:true};
        const file=picked.filePaths[0];if(fs.statSync(file).size>2*1024*1024)throw Error('Cookie文件超过2 MiB');
        return require('./quick-login.cjs').profileImport.preview({...data,document:fs.readFileSync(file,'utf8')});
      }

      case 'quick-save':{const s=pageFor(data.id);await recorder.enable(data.id,s.context,s.page);await recorder.capture(data.id);const saved=await service.exportCookies(data.id,{format:'json'});notify();return {count:saved.count,savedAt:new Date().toISOString(),loginVerified:false};}

      case 'window-minimize':window.minimize();return;

      case 'window-maximize':window.isMaximized()?window.unmaximize():window.maximize();return;

      case 'window-close':await shutdown();return;

      case 'toolbar-menu':return require('./toolbar-menu.cjs').toolbarMenu(Menu,window,data,()=>({
        id:selectedId,group:tabGroups.get(selectedId),overlay,updating:!!service?.updateGate,
        sessions:()=>service.records.filter(r=>r.mode!=='pooled'&&pool.active.has(r.id)).map(r=>{
          const live=pool.active.get(r.id);
          return {id:r.id,name:r.name,live,owner:r.hive_owner,epoch:r.hive_owner?.epoch,closing:!!(live.contextClosed||live.context?.closing||service.resources.closing.has(r.id))};
        }),
        activate:id=>command('activate',{id}).then(()=>null)
      }));
      case 'app-menu':appMenu.popup({window});return;

      case 'provision':{const result=await provision.install(service,data.password);notify();return result;}

      case 'node-create':return service.nodes.add(data);

      case 'node-preview':return service.nodes.preview(data.proxyUrl);

      case 'node-update':{const {id,...patch}=data;return service.nodes.add(patch,id);}

      case 'node-check':return service.nodes.check(data.id,{bandwidth:data.bandwidth??false,refreshRegion:data.refreshRegion??false});

      case 'node-monitor':return service.nodes.setMonitor(data);

      case 'web-tab':{
        const group=tabGroups.get(data.id);
        if(!group||selectedId!==data.id)throw Error('请先选择账号');
        return await group.run(data);
      }
      case 'dashboard':overlay=true;layout();break;

      case 'activate':if(facebookWindows.focus(data.id))return state();if(service.resources.closing.has(data.id))throw Error('标签正在保存关闭');service.resources.touch(data.id);if(!views.has(data.id))throw Error('此标签尚未打开');selectedId=data.id;overlay=false;layout();break;

      case 'create':{

        const r=service.add(await service.prepareProxy({...data,mode:data.mode||'persistent'}));

        if(data.open!==false)await service.action(r.id,'open');notify();return r;

      }

      case 'account-delete':{const result=service.deleteAccounts(data);if(result.removed.includes(selectedId)){selectedId=null;overlay=true;layout();}notify();return result;}

      case 'edit':canControl(data.id);service.add(await service.prepareProxy(data.account),data.id);break;

      case 'open':canControl(data.id);await service.action(data.id,'open');break;

      case 'interrupt-owned':return await require('./manual-interrupt.cjs').interrupt({service,window,dialog,notify,send},data);
      case 'close':{canControl(data.id);if(!await confirmClosePages(data.id))return state();canControl(data.id);const result=await service.action(data.id,'close');if(result?.creationFailed)send('apis-message','创建失败：未采集到平台登录凭据，此环境未收入账号库。');else if(result?.cookieSaveWarning)send('apis-message',result.cookieSaveWarning);else if(result?.lastCloseRelease?.status==='released')send('apis-message','已保存 Cookie 并关闭标签，账号页面与代理连接已释放。');break;}

      case 'inspect':canControl(data.id);await service.action(data.id,'inspect');break;

      case 'navigate':{

        const s=pageFor(data.id);const url=tabService.addressURL(data.url);

        if(selectedId!==data.id||data.source!==undefined&&data.source!==s.page.wc.id)throw Error('原网页已切换');
        tabGroups.get(data.id)?.guard();
        overlay=false;layout();
        const tabs=tabGroups.get(data.id);
        if(tabs)await tabs.visit(s.page,url);
        else await s.page.goto(url,{waitUntil:'domcontentloaded'});const r=service.records.find(a=>a.id===data.id);if(r.platform==='web'&&s.page===pool.active.get(data.id)?.page){r.startURL=url;service.save();}break;

      }

      case 'back':{const p=pageFor(data.id).page;if(p.wc.navigationHistory.canGoBack())p.wc.navigationHistory.goBack();break;}

      case 'reload':await pageFor(data.id).page.goto(pageFor(data.id).page.wc.getURL(),{waitUntil:'domcontentloaded'});break;

      case 'downloads':{
        if(selectedId!==data.id||service.busy.has(data.id))throw Error('请先选择空闲的原账号窗口');
        return require('./download-list.cjs').command(pageFor(data.id).context,data,file=>require('electron').shell.showItemInFolder(file));
      }
      case 'data-saver':pageFor(data.id);service.setDataSaver(data.id,data.enabled);break;

      case 'network-diagnostics':pageFor(data.id);{const result=await service.setNetworkDiagnostics(data.id,data.enabled);notify();return result;}

      case 'record':{const s=pageFor(data.id);data.enabled?await recorder.enable(data.id,s.context,s.page):await recorder.disable(data.id);break;}

      case 'capture':pageFor(data.id);await recorder.capture(data.id);break;

      case 'read-cookie':{

        const picked=await dialog.showOpenDialog(window,{title:'读取 Cookie 文件',properties:['openFile'],filters:[{name:'Cookie文件',extensions:['apis','json','txt']}]});if(picked.canceled)return {canceled:true};

        const file=picked.filePaths[0];if(fs.statSync(file).size>2*1024*1024)throw Error('Cookie文件太大');return service.readCookieFile({document:fs.readFileSync(file,'utf8'),password:data.password,platform:data.platform,startURL:data.startURL});

      }

      case 'export-cookie':{

        canControl(data.id);let exported;

        if(data.recorded){const snap=recorder.latest(data.id),r=service.records.find(a=>a.id===data.id);if(!snap.cookies.length)throw Error('最近的快照没有Cookie，请登录后再记录');const document=transfer.bundle({...r,startURL:snap.origin},snap.cookies);exported={filename:'APIS-Cookie-'+data.id.slice(0,8)+(data.format==='json'?'.json':'.apis'),document:data.format==='json'?snap.cookies:await transfer.encrypt(document,data.password),count:snap.cookies.length};}

        else exported=await service.exportCookies(data.id,{format:data.format||'encrypted',password:data.password});

        const picked=await dialog.showSaveDialog(window,{title:'保存 Cookie 迁移文件',defaultPath:exported.filename});if(picked.canceled)return {canceled:true};

        fs.writeFileSync(picked.filePath,JSON.stringify(exported.document,null,2));return {saved:true,count:exported.count};

      }

      case 'add-extension':{

        const s=pageFor(data.id);const picked=await dialog.showOpenDialog(window,{title:'选择解压后的 Chromium 扩展目录',properties:['openDirectory']});if(picked.canceled)return {canceled:true};

        const folder=picked.filePaths[0],manifest=JSON.parse(fs.readFileSync(path.join(folder,'manifest.json'),'utf8'));

        const permissions=[...(manifest.permissions||[]),...(manifest.host_permissions||[])].join(', ');

        const approval=await dialog.showMessageBox(window,{type:'question',buttons:['取消','为此工蜂加载'],defaultId:0,cancelId:0,title:'加载扩展',message:String(manifest.name||'未命名扩展'),detail:'仅加载到当前工蜂。请求权限：'+permissions+'\n仅支持部分 Chromium 扩展 API。'});

        if(approval.response!==1)return {canceled:true};

        const ext=await s.context.ses.extensions.loadExtension(folder);const r=service.records.find(a=>a.id===data.id);r.extensions=[...(r.extensions||[]).filter(e=>e.id!==ext.id),{id:ext.id,name:ext.name,path:folder}];service.save();notify();return {name:ext.name,id:ext.id};

      }

      case 'remove-extension':{const s=pageFor(data.id),r=service.records.find(a=>a.id===data.id);if(!(r.extensions||[]).some(e=>e.id===data.extensionId))throw Error('扩展不属于此工蜂');s.context.ses.extensions.removeExtension(data.extensionId);r.extensions=r.extensions.filter(e=>e.id!==data.extensionId);service.save();break;}

      default:throw Error('不支持的操作');

    }

    notify();return state();

  }catch(e){notify();if(['navigate','reload'].includes(action)&&e.code==='ERR_ABORTED')return state();throw Error(/^[\u4e00-\u9fff]/.test(e.message)?e.message:e.code==='capacity_exceeded'&&e.reason==='memory_reserve'?'可用内存不足 400 MiB，暂缓新开窗口。':/memory admission/.test(e.message)?'可用内存不足，已阻止新增标签；请关闭空闲应用后再试。':/timeout|timed out/i.test(e.message)?'页面或代理响应超时，环境已保留；可稍后重试或关闭。':'操作未完成，请检查当前标签与网络。');}

}

app.whenReady().then(async()=>{

  if(!primaryInstance)return;

  if(!testing&&!selfTesting)await require('./instance-guard.cjs').assertExclusive({root,port:8791});

  provision.recover(root);

  window=new BrowserWindow({width:1280,height:860,minWidth:900,minHeight:640,frame:false,icon:path.join(__dirname,'assets','apis-bee.ico'),title:'APIS · HIVE 工蜂浏览器',backgroundColor:'#0d1322',show:!testing,webPreferences:{preload:path.join(__dirname,'native-preload.cjs'),nodeIntegration:false,contextIsolation:true,sandbox:true}});

  window.webContents.setWindowOpenHandler(()=>({action:'deny'}));window.webContents.on('will-navigate',event=>event.preventDefault());

  window.webContents.on('context-menu',(event,params)=>{
    const group=tabGroups.get(selectedId);
    if(group&&params.isEditable&&!overlay){
      event.preventDefault();
      group.menus.show(group.current,params,'shell');
    }
  });
  window.webContents.on('before-input-event',(e,input)=>{
    const group=tabGroups.get(selectedId);
    if(group&&(!overlay||input.control&&['t','l','j','h','o'].includes(input.key.toLowerCase())))group.shortcut(e,input);
  });

  window.on('resize',layout);window.on('close',event=>{if(!quitting){event.preventDefault();shutdown();}});

  recorder=new CookieRecorder({root:path.join(root,'cookie-recordings'),seal:v=>protect('seal',v),unseal:v=>protect('open',v),onChange:notify,

    scopeFor:id=>{const r=service?.records.find(r=>r.id===id);return r?{platform:r.platform,startURL:r.startURL}:null;},

    onCapture:async(id,payload,reason,all)=>{const s=service.pool.active.get(id)||service.leanPool?.active.get(id);if(!s)throw Error('原账号环境已关闭');const row=service.records.find(r=>r.id===id);if(row?.platform==='douyin'&&row.loginPending){const ready=require('./quick-login.cjs').observeDouyin(id,{url:s.page.wc?s.page.wc.getURL():s.page.url(),credentials:transfer.loginCredentials('douyin',all||payload.cookies).accepted});if(!ready)return {saved:false,accepted:false,reason:'awaiting_backend_login'};}if(s.context.ses){s.context.ses.flushStorageData();await s.context.ses.cookies.flushStore();}const snapshot=await s.context.storageState({indexedDB:true});const result=service.saveObservedCookies(id,snapshot.cookies,snapshot);if(result.saved||result.commonSocks){const name=service.records.find(r=>r.id===id)?.name||'当前账号',nodeTip=result.commonSocks?.status==='failed'?result.commonSocks.message:result.commonSocks?.status==='saved'?(result.commonSocks.created?' 已加入常用 SOCKS5。':' 已关联已有常用 SOCKS5。'):'';send('apis-message',(result.identityChanged?name+'：检测到账号身份变化，Cookie 已保存，请核验账号。':name+'：已自动保存更新的 Cookie。')+nodeTip);notify();}return result;}

  });

  service=new Desktop({root,testMode:testing,reserveGiB:400/1024,maxActive:null,admissionMaxActive:Number(process.env.APIS_ADMISSION_MAX_ACTIVE??3),idleMinutes:Number(process.env.APIS_IDLE_MINUTES??15),poolFactory:cfg=>pool=new NativePool(cfg,{

    onOpen:(id,s)=>{
      const account=service.records.find(a=>a.id===id);
      if(account?.platform==='facebook'&&!account.hive_owner){
        s.context.setDataSaver(false);
        facebookWindows.open(id,s,{guard:()=>canControl(id),close:()=>service.action(id,'close'),touch:()=>service.resources.touch(id),message:text=>send('apis-message',text)});
        notify();return;
      }
      if(account&&!account.hive_owner)require('./download-list.cjs').watch(s.context);
      views.set(id,s.view);window.contentView.addChildView(s.view);selectedId=id;overlay=false;layout();s.page.wc.on('did-start-loading',notify);s.page.wc.on('did-stop-loading',notify);s.page.wc.on('did-navigate',notify);s.page.wc.on('did-navigate-in-page',notify);s.page.wc.on('page-title-updated',notify);if(account){
        tabGroups.set(id,new tabService.WorkerTabs({
          id,session:s,window,root,owner:()=>service.records.find(row=>row.id===id)?.hive_owner,storage:require('electron').safeStorage,selected:()=>selectedId===id,visible:()=>selectedId===id&&!overlay,
          guard:()=>{const row=canControl(id);if(row.automationPaused||service.busy.has(id)||service.resources.closing.has(id)||s.contextClosed||s.context.closing)throw Error('请等待原任务结束');},
          notify,show:(view,activate)=>{views.set(id,view);if(activate&&selectedId===id)overlay=false;layout();},
          touch:()=>service.resources.touch(id),
          report:err=>send('apis-message',/^[一-鿿]/.test(err.message)?err.message:'网页操作未完成，请检查当前页面'),
          focusBar:action=>{window.webContents.focus();send('apis-focus-bar',action);}
        }));
      }else{
        s.page.wc.on('before-input-event',()=>service.resources.touch(id));
        s.page.wc.setWindowOpenHandler(()=>({action:'deny'}));
      }
      notify();},

    onClose:id=>{tabGroups.get(id)?.dispose();tabGroups.delete(id);facebookWindows.dispose(id);const view=views.get(id);if(view){if(!window.isDestroyed())window.contentView.removeChildView(view);views.delete(id);}recorder.disable(id).catch(()=>{});if(selectedId===id){selectedId=[...views.keys()].at(-1)||null;overlay=!selectedId;}layout();notify();},onPopup:()=>send('apis-message','请在原账号窗口打开链接')

  })});

  service.onNodeChange=notify;

  service.canReapSession=(id,s)=>!tabGroups.get(id)?.opening&&!(tabGroups.get(id)?.pages.size>1)&&!require('./native-export.cjs').busy(s.context)&&!require('./download-list.cjs').busy(s.context)&&id!==selectedId&&!s.page.wc.isDestroyed()&&!s.page.wc.isLoading()&&!s.page.wc.isFocused();
  service.onSessionOpen=async(id,s)=>{service.resources.touch(id);const r=service.records.find(r=>r.id===id),secret=JSON.parse(protect('open',r.secret));let origin;try{origin=new URL(r.startURL).origin;}catch{origin='https://'+(r.platform==='instagram'?'www.instagram.com':r.platform==='douyin'?'creator.douyin.com':'example.invalid');}recorder.seed(id,{origin,cookies:secret.cookies||[]});await recorder.enable(id,s.context,s.page);notify();};

  service.onSessionClosing=async id=>{if(recorder.status(id).enabled){try{await recorder.finishAndDisable(id);}catch{const r=service.records.find(r=>r.id===id);if(r)r.cookieSaveWarning='本次记录未完成，保留上次保存数据';}}};

  // Busy changes from API clients are visible without polling/reloading account pages.

  let activityStamp='';const activityTimer=setInterval(()=>{const next=JSON.stringify([...service.busy].sort());if(next!==activityStamp){activityStamp=next;notify();}},500);activityTimer.unref();

  plugins=new (require('./plugin-host.cjs').PluginHost)({dataRoot:root,installRoot:process.env.APIS_INSTALL_ROOT||path.resolve(__dirname,'dist/APIS'),service});

  service.pluginBusy=()=>plugins.busy.size>0;

  service.updateControl=require('./update-control.cjs')(service,{install:process.env.APIS_INSTALL_ROOT||path.resolve(__dirname,'..'),shutdown,reload:async()=>{await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(Error('shell_reload_timeout')),15000);window.webContents.once('did-finish-load',()=>{clearTimeout(timer);resolve();});window.webContents.reload();});notify();}});

  service.agentHooks={preparePage:async (id,target)=>{
    const current=()=>tabGroups.get(id)?.current||pool.active.get(id)?.page;
    if(target&&target!==current())throw Error('page_changed');
    selectedId=id;overlay=false;if(window.isMinimized())window.restore();window.show();window.focus();layout();current()?.wc.focus();notify();await new Promise(r=>setTimeout(r,50));
    if(target&&(target!==current()||selectedId!==id||overlay))throw Error('page_changed');},stopRecording:id=>service.onSessionClosing(id),recording:async(operation,id)=>{

    const current=pool.active.get(id);if(!current)throw Error('请先打开原生标签');

    if(operation==='recording.start')await recorder.enable(id,current.context,tabGroups.get(id)?.current||current.page);

    else if(operation==='recording.stop')await recorder.disable(id);

    else if(operation==='recording.capture')await recorder.capture(id);

    notify();return recorder.status(id);

  }};

  // All renderer IPC is limited to the local, top-level shell, never remote tabs.

  ipcMain.handle('apis-command',(event,{action,data})=>{if(event.sender!==window.webContents||event.senderFrame!==window.webContents.mainFrame||!event.senderFrame.url.startsWith(shellURL))throw Error('Untrusted renderer');return command(action,data);});

  appMenu=Menu.buildFromTemplate([{label:'Queen 控制台',click:()=>command('queen-console').catch(e=>send('apis-message',e.message))},{type:'separator'},{role:'undo'},{role:'redo'},{role:'cut'},{role:'copy'},{role:'paste'},{role:'selectAll'},{type:'separator'},{label:'局域网状态广播（不含账号凭据）',type:'checkbox',checked:process.env.APIS_ENABLE_LAN_DISCOVERY==='1'&&(()=>{try{return JSON.parse(fs.readFileSync(path.join(root,'lan-discovery.json'))).enabled===true;}catch{return false;}})(),enabled:process.env.APIS_ENABLE_LAN_DISCOVERY==='1',click:item=>{try{service.discovery?.setEnabled(item.checked);send('apis-message',item.checked?'已启用局域网状态广播；任务仍需SSH握手。':'已关闭局域网状态广播。');}catch{send('apis-message','广播设置未保存，请检查本机数据目录。');}}},{type:'separator'},require('./workpack-host/update-menu.cjs').menu({service,window,dialog,send}),{label:'退出',click:shutdown}]);

  Menu.setApplicationMenu(null);

  await service.start(testing||selfTesting?0:8791);
  try{service.workpacks=await require('./workpack-host/bootstrap.cjs').start(service,root);}
  catch{service.packStartError='signed_workpack_host_unavailable';}
  if(!testing&&!selfTesting)service.discovery=new (require('./agent-api.cjs').LanDiscovery)({root,busy:()=>!!service.busy.size||!!service.pool.active.size}).start();await window.loadFile(path.join(__dirname,'native-shell.html'));
  if(!testing&&!selfTesting&&process.platform==='win32'){
    require('./foreground.cjs').start({main:window,service,root,power:require('electron').powerMonitor,
      stopping:()=>quitting||shutdownPending});
  }
  notify();

  if(selfTesting)await require('./installed-selftest.cjs')({app,window,service,pool,command,shutdown});

  if(testing&&process.env.APIS_TEST_DRIVER)await require(path.resolve(process.env.APIS_TEST_DRIVER))({app,window,service,pool,plugins,recorder,command,state,newTab,shutdown});

}).catch(async error=>{if(testing)console.error('APIS native initialization/test failed');else dialog.showErrorBox('APIS未启动',['apis_instance_conflict','apis_control_port_in_use'].includes(error?.code)?'已有 APIS 工作台或控制服务在运行。旧版和 0.5.0 不能同时使用；请先保存 Cookie 并退出原工作台，再启动此版本。此次启动未迁移账号数据。':error?.code==='instance_check_unavailable'?'无法完成跨版本进程检查，本次启动已停止。请检查本机运行环境。':'请检查旧工作台是否仍在运行，或查看应用日志。');try{await service?.workpacks?.stop();await service?.shutdown()}catch{}quitting=true;app.exit(1);});

app.on('before-quit',event=>{if(!quitting){event.preventDefault();shutdown();}else{queenEntry.closeQueen();}});

module.exports={command};

