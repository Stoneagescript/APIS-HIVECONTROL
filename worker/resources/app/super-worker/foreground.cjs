'use strict';
// Standard worker controller. Keep the r2 lifecycle and verify each request with Win32.
const {execFile}=require('node:child_process');
const fs=require('node:fs'),path=require('node:path');
const scope=require('./instance-scope.cjs');
const controller=Symbol.for('apis.douyin.foreground.controller');

function handle(window){
  const buf=window.getNativeWindowHandle();
  return (buf.length===8?buf.readBigUInt64LE():buf.readUInt32LE()).toString();
}
function probe(hwnd,popup,python=path.join(path.dirname(process.execPath),'runtime/python/python.exe')){
  const args=['-I','-B',path.join(__dirname,'window-state.py'),String(process.pid),hwnd];
  if(popup)args.push(popup.birth,String(popup.session),popup.target);
  return new Promise((resolve,reject)=>{
    execFile(python,args,{windowsHide:true,timeout:1600,maxBuffer:4096},(err,out)=>{
      if(err)return reject(Error('window_probe_failed'));
      try{
        const row=JSON.parse(out);
        if(row.error||row.pid!==process.pid||row.hwnd!==hwnd||!/^[1-9]\d*$/.test(row.birth)||
           !Number.isInteger(row.session)||!row.target||(!row.popup&&row.target!==hwnd))throw Error();
        resolve(row);
      }catch{reject(Error('window_unverified'));}
    });
  });
}
function activeWindow(main){
  let target=main;
  for(let i=0;i<16;i++){
    const modal=target.getChildWindows().find(w=>!w.isDestroyed()&&w.isModal()&&(w.isVisible()||w.isMinimized()));
    if(!modal)return target;
    target=modal;
  }
  throw Error('window_unverified');
}
function listening(service){
  const address=service.server?.address();
  return !!(service.server?.listening&&address?.address==='127.0.0.1'&&address.port===8791&&service.port===8791);
}
function present(row){
  return row.focused&&row.front===row.target&&row.topmost&&row.visible&&!row.minimized;
}

function maintain({main,power,stopping,owned,observe=probe,report,schedule=setInterval,clear=clearInterval}){
  if(globalThis[controller])return globalThis[controller];
  let closed=false,locked=false,pending=false,recheck=false,generation=0,identity=null;
  const canRun=()=>!closed&&!locked&&!stopping()&&!main.isDestroyed()&&
    power.getSystemIdleState(1)!=='locked'&&owned();
  const check=async()=>{
    if(pending||closed)return;
    pending=true;
    const token=generation;
    let before;
    try{
      if(!canRun())return;
      const target=activeWindow(main),hwnd=handle(target);
      const current=()=>token===generation&&canRun()&&!target.isDestroyed()&&
        target===activeWindow(main)&&hwnd===handle(target);
      const verify=row=>{
        if(row.pid!==process.pid||row.hwnd!==hwnd||!row.birth||!row.session)throw Error('window_unverified');
        const proof=[row.pid,row.birth,row.session].join('/');
        if(identity&&identity!==proof)throw Error('window_identity_changed');
        identity=proof;
      };
      before=await observe(hwnd);
      if(!current())return;
      verify(before);
      if(!before.interactive||!before.enabled)return;
      if(present(before))return;
      let after;
      if(before.popup){
        after=await observe(hwnd,before);
      }else{
        if(!target.isEnabled())return;
        if(before.minimized||target.isMinimized())target.restore();
        if(!before.visible||!target.isVisible())target.show();
        if(!before.topmost||!target.isAlwaysOnTop())target.setAlwaysOnTop(true,'floating');
        if(!before.focused&&current()&&target.isEnabled()){
          target.moveTop();
          target.focus();
        }
        after=await observe(hwnd);
      }
      if(!current())return;
      verify(after);
      if(after.interactive&&!present(after))report('activation_denied',after);
    }catch(error){
      if(!closed&&token===generation&&!locked)report(
        ['window_unverified','window_probe_failed','window_identity_changed'].includes(error.message)?error.message:'window_unavailable',before);
    }finally{
      pending=false;
      if(recheck&&!closed){recheck=false;void check();}
    }
  };
  function lock(){locked=true;generation++;}
  function resume(){locked=false;generation++;if(pending)recheck=true;else void check();}
  function stop(){
    if(closed)return;
    closed=true;generation++;clear(timer);
    power.removeListener('lock-screen',lock);
    power.removeListener('unlock-screen',resume);
    power.removeListener('resume',resume);
    main.removeListener('closed',stop);
    delete globalThis[controller];
  }
  const timer=schedule(check,5000);
  timer.unref?.();
  power.on('lock-screen',lock);
  power.on('unlock-screen',resume);
  power.on('resume',resume);
  main.once('closed',stop);
  globalThis[controller]={check,stop};
  void check();
  return globalThis[controller];
}

function start({main,service,root,power,stopping}){
  if(process.platform!=='win32'||!scope.isWorker(scope.role(root))||!listening(service))return;
  let last='';
  function report(reason,row){
    const failure={time:new Date().toISOString(),reason,front:row?.front,target:row?.target,
      topmost:row?.topmost,visible:row?.visible,minimized:row?.minimized};
    if(last!==reason)console.warn('douyin_foreground',failure);
    last=reason;
    fs.writeFile(path.join(root,'last-foreground-failure.json'),JSON.stringify(failure),()=>{});
  }
  const server=service.server;
  const owned=()=>service.server===server&&listening(service)&&scope.isWorker(scope.role(root));
  const loop=maintain({main,power,stopping,owned,report});
  server.once('close',loop.stop);
  return loop;
}
module.exports={start,maintain,probe,handle,listening};
