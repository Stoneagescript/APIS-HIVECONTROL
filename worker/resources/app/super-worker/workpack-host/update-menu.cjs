'use strict';
// The local menu exposes aggregate worker state only. No task, page or
// account identifier, filesystem path, signing material or raw exception.
const names=new Map([['page-diagnose','页面诊断'],['work-collection','作品采集'],['topic-fill','话题编辑']]);
const phases=new Map([['active','正在服务'],['starting','正在启动'],['draining','正在结束原任务']]);
const moduleName=name=>names.get(name)||'业务模块';
const version=v=>typeof v==='string'&&/^\d{1,7}\.\d{1,7}\.\d{1,7}$/.test(v)?v:'版本待核对';
const number=n=>Number.isSafeInteger(n)&&n>=0?n:0;

function summary(state){
  const lines=[];
  for(const name of names.keys()){
    const items=state.workers.filter(w=>w.name===name);
    const idle=state.standby?.find(w=>w.name===name);
    const failed=state.unavailable.find(w=>w.name===name);
    const changing=state.changing.includes(name);
    if(!items.length&&!changing&&!failed&&!idle)continue;
    lines.push(moduleName(name)+(changing?' · 正在切换':''));
    if(idle)lines.push('  '+version(idle.version)+' · 第 '+number(idle.generation)+' 代 · 待用，收到请求后启动');
    for(const w of items){
      const note=w.jobs?'，处理 '+number(w.jobs)+' 个任务':'';
      lines.push('  '+version(w.version)+' · 第 '+number(w.generation)+' 代 · '+(phases.get(w.phase)||'待核对')+note);
    }
    if(failed){
      const wait=number(failed.retryAfterMs);
      lines.push('  '+version(failed.version)+' · 第 '+number(failed.generation)+' 代 · '+(failed.reason==='worker_exited'?'子进程已退出':'启动未完成'));
      lines.push(wait?'  约 '+Math.ceil(wait/1000)+' 秒后可再次请求。':'  下次请求时尝试恢复当前版本。');
    }
    lines.push('');
  }
  if(!lines.length)lines.push('当前没有已启用的业务模块。','');
  lines.push('正在执行的请求 '+number(state.inFlight)+' 个');
  if(state.unavailable.length)lines.push('请先核对原请求。需要退回旧版本时，选择对应的签名回滚清单。');
  return {title:'APIS 业务热更新',message:state.unavailable.length?'部分模块需要恢复':
    state.updating?'正在切换业务模块':'业务模块状态',detail:lines.join('\n'),buttons:['关闭','刷新'],defaultId:0,cancelId:0};
}

function failure(code){
  switch(code){
    case 'worker_change_busy':return '此模块正在切换，请先查看运行状态。';
    case 'registry_write_busy':return '工作包登记库繁忙，未完成切换。请核对当前版本。';
    case 'registry_storage_full':case 'ENOSPC':return '存储空间不足。请清理空间并核对当前版本，保留原请求和回执。';
    case 'worker_did_not_start':case 'worker_boot_timeout':case 'worker_unavailable':
      return '新子进程尚未就绪。请查看运行状态，核对原版本和在途请求。';
    case 'metric_program_invalid':case 'metric_digest_mismatch':case 'metric_patch_target':
    case 'invalid_projection':case 'metric_self_test_failed':
      return '采集解析器或规则校验失败，未切换版本。请检查更新文件并核对运行状态。';
    case 'sdk_delivery_disabled':return '此实例未配置代码签名公钥，仍可使用已安装组件的签名清单。';
    case 'sdk_approval_invalid':case 'sdk_trust_changed':case 'sdk_independent_key_required':case 'sdk_public_key_required':
      return '代码签名或公钥核对失败，未应用本次更新。';
    case 'invalid_signed_envelope':return '工作包签名无效，未应用本次更新。';
    case 'generation_conflict':case 'invalid_rollback':case 'workpack_withdrawn':
      return '工作包版本或代次不匹配。请核对运行状态和签名清单。';
    default:return typeof code==='string'&&code.startsWith('sdk_')?
      '话题组件缺失、损坏或无法编译，本次切换已取消。请核对组件版本与文件。':
      '工作包切换未确认，请核查签名、版本和实例状态。';
  }
}

function menu({service,window,dialog,send}){
  const notice=text=>send('apis-message',text);
  const available=()=>{
    if(service.workpacks)return true;
    notice(service.packStartError?'工作包服务启动失败，请核对本机登记和安装状态。':'此实例尚未启用签名工作包服务。');
    return false;
  };
  return {label:'业务热更新',submenu:[
    {label:'查看运行状态',click:async()=>{
      try{
        while(available()&&!window.isDestroyed()){
          const result=await dialog.showMessageBox(window,summary(service.workpacks.status()));
          if(result.response!==1)break;
        }
      }catch{notice('暂时无法读取工作包状态。');}
    }},
    {label:'应用签名工作包或回滚',click:async()=>{
      if(!available())return;
      try{
        const selected=await dialog.showOpenDialog(window,{title:'选择签名工作包、含脚本的更新包或回滚清单',
          properties:['openFile'],filters:[{name:'签名工作包',extensions:['json']}]});
        if(selected.canceled||window.isDestroyed())return;
        const patch=require('./sdk-delivery.cjs').readPatch(selected.filePaths[0]);
        const info=await service.workpacks.change(patch);
        notice(moduleName(info.name)+'已切换至 '+version(info.version)+'，浏览器窗口保持运行。');
      }catch(error){notice(failure(error?.code==='ENOSPC'?'ENOSPC':error?.message));}
    }}
  ]};
}
module.exports={menu,summary,failure};
