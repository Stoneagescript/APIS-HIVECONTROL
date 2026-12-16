const path=require('node:path');
module.exports=function updateControl(service,{install,shutdown,reload}){
 let lease=null,timer;
 const clear=()=>{clearTimeout(timer);lease=null;service.updateGate=false;};
 const activity=()=>({active:service.list().filter(a=>a.active).length,busy:service.list().some(a=>a.busy)||!!service.opening.size||!!service.pluginBusy?.(),owned:service.list().some(a=>a.hive_owner)});
 const status=()=>({patch_api:1,install_root:path.resolve(install),pid:process.pid,...activity(),updating:!!lease});
 return {status,async command(input){
  if(!input||typeof input!=='object'||!['status','prepare','reload','cancel','shutdown'].includes(input.operation))throw Error('invalid_update_command');
  if(input.operation==='status')return status();
  if(!/^[a-zA-Z0-9_-]{8,100}$/.test(input.lease_id||''))throw Error('invalid_update_lease');
  if(input.operation==='prepare'){
   if(!['ui','restart'].includes(input.mode))throw Error('invalid_update_mode');
   if(lease&&lease.id!==input.lease_id)throw Error('another_update_in_progress');
   const a=activity();if(a.busy||(input.mode==='restart'&&(a.active||a.owned)))throw Error('close_accounts_and_release_tasks_first');
   lease={id:input.lease_id,mode:input.mode};service.updateGate=true;clearTimeout(timer);timer=setTimeout(clear,120000);timer.unref();return status();
  }
  if(!lease||lease.id!==input.lease_id)throw Error('update_lease_not_owned');
  if(input.operation==='cancel'){clear();return status();}
  if(input.operation==='shutdown'){
   const a=activity();if(lease.mode!=='restart'||a.active||a.busy||a.owned)throw Error('close_accounts_and_release_tasks_first');
   setTimeout(()=>shutdown().catch(()=>{}),100);return {shutdown_requested:true};
  }
  if(lease.mode!=='ui')throw Error('restart_required');
  try{await reload();return {reloaded:true,...status()};}finally{clear();}
 }};
};
