'use strict';
// Trusted local extensions: declarative UI, opt-in by content hash, no renderer code injection.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),{spawn}=require('node:child_process');
const {atomic}=require('./security-store.cjs');
const ID=/^[a-z][a-z0-9-]{0,63}$/;
function plain(file){let p=path.resolve(file);while(true){if(fs.existsSync(p)&&fs.lstatSync(p).isSymbolicLink())throw Error('plugin_reparse_rejected');const parent=path.dirname(p);if(parent===p)break;p=parent;}return file;}
function inside(root,rel){if(typeof rel!=='string'||!rel||path.isAbsolute(rel)||rel.includes(':')||rel.split(/[\\/]/).includes('..'))throw Error('plugin_path_rejected');const p=path.resolve(root,rel);if(!p.startsWith(path.resolve(root)+path.sep))throw Error('plugin_path_rejected');return plain(p);}
function readPlugin(folder){
 plain(folder);const manifest=inside(folder,'plugin.json');if(fs.statSync(manifest).size>32768)throw Error('plugin_manifest_too_large');const m=JSON.parse(fs.readFileSync(manifest,'utf8'));
 if(m.schema!==1||!ID.test(m.id)||m.id!==path.basename(folder)||typeof m.name!=='string'||!m.name||m.name.length>100||!/^\d+\.\d+\.\d+$/.test(m.version)||m.apiVersion!==1||!Array.isArray(m.actions)||!m.actions.length||m.actions.length>20)throw Error('plugin_manifest_invalid');
 const ids=new Set();for(const a of m.actions){if(!ID.test(a.id)||ids.has(a.id)||typeof a.label!=='string'||a.label.length>100||!['python','sqlite','api'].includes(a.kind))throw Error('plugin_action_invalid');ids.add(a.id);if(a.timeoutSeconds!==undefined&&(!Number.isInteger(a.timeoutSeconds)||a.timeoutSeconds<5||a.timeoutSeconds>120))throw Error('plugin_timeout_invalid');
  if(a.kind==='api'){if(typeof a.operation!=='string'||a.operation.length>80||a.args&&typeof a.args!=='object')throw Error('plugin_operation_invalid');}
  else {const entry=inside(folder,a.entry);if(!fs.statSync(entry).isFile()||!entry.endsWith(a.kind==='python'?'.py':'.sql'))throw Error('plugin_entry_invalid');}
  if(!Array.isArray(a.inputs||[])||(a.inputs||[]).length>20)throw Error('plugin_inputs_invalid');const fields=new Set();for(const f of a.inputs||[]){if(!ID.test(f.id)||fields.has(f.id)||typeof f.label!=='string'||f.label.length>100||!['text','textarea','number','checkbox','select'].includes(f.type))throw Error('plugin_input_invalid');fields.add(f.id);if(f.type==='select'&&(!Array.isArray(f.options)||f.options.length>50||f.options.some(x=>typeof x!=='string'||x.length>100)))throw Error('plugin_input_invalid');}
 }
 const files=[];let bytes=0;function walk(dir){for(const item of fs.readdirSync(dir,{withFileTypes:true})){if(['.runtime','.venv','private','__pycache__'].includes(item.name))continue;const file=plain(path.join(dir,item.name));if(item.isDirectory())walk(file);else if(item.isFile()){bytes+=fs.statSync(file).size;if(bytes>2*1024*1024||files.length>=100)throw Error('plugin_package_too_large');const data=fs.readFileSync(file);files.push([path.relative(folder,file).replaceAll('\\','/'),crypto.createHash('sha256').update(data).digest('hex')]);}}}walk(folder);
 const hash=crypto.createHash('sha256').update(JSON.stringify(files.sort((a,b)=>a[0].localeCompare(b[0])))).digest('hex');return {manifest:m,folder,hash};
}
class PluginHost{
 constructor({dataRoot,installRoot,service}){this.dataRoot=dataRoot;this.installRoot=installRoot;this.service=service;this.settings=path.join(dataRoot,'workstation.json');this.approvals=path.join(dataRoot,'plugin-approvals.json');this.busy=new Set();}
 station(){let root=process.env.APIS_WORKSTATION_ROOT;if(!root&&fs.existsSync(this.settings))root=JSON.parse(fs.readFileSync(this.settings,'utf8')).root;return path.resolve(root||path.join(this.dataRoot,'workstation'));}
 root(){return path.join(this.station(),'Workers','AgentWorkers','APIS工具包','Plugins');}
 setStation(root){root=plain(path.resolve(root));if(!fs.statSync(root).isDirectory())throw Error('workstation_directory_invalid');atomic(this.settings,{schema:1,root});return this.list();}
 approved(){return fs.existsSync(this.approvals)?JSON.parse(fs.readFileSync(this.approvals,'utf8')):{};}
 get(id){if(!ID.test(id))throw Error('plugin_id_invalid');return readPlugin(inside(this.root(),id));}
 list(){const rows=[],approvals=this.approved();if(fs.existsSync(this.root())){plain(this.root());for(const item of fs.readdirSync(this.root(),{withFileTypes:true})){if(rows.length>=100)break;if(!item.isDirectory()||!ID.test(item.name))continue;try{const p=this.get(item.name);rows.push({...p.manifest,hash:p.hash,enabled:approvals[item.name]===p.hash,busy:this.busy.has(item.name)});}catch{rows.push({id:item.name,name:item.name,enabled:false,error:'插件清单或路径校验失败'});}}}return {root:this.root(),station:this.station(),plugins:rows};}
 enable(id,enabled,expectedHash){const p=this.get(id);if(p.hash!==expectedHash)throw Error('plugin_changed_refresh_required');const a=this.approved();if(enabled)a[id]=p.hash;else delete a[id];atomic(this.approvals,a);return this.list();}
 validate(a,values){if(!values||typeof values!=='object'||Array.isArray(values)||Buffer.byteLength(JSON.stringify(values))>32768)throw Error('plugin_input_invalid');const out={};for(const f of a.inputs||[]){let v=values[f.id];if(v===undefined||v===''){if(f.required)throw Error('请填写：'+f.label);continue;}if(f.type==='number'){if(typeof v!=='number'||!Number.isFinite(v))throw Error('plugin_number_invalid');}else if(f.type==='checkbox'){if(typeof v!=='boolean')throw Error('plugin_boolean_invalid');}else if(typeof v!=='string'||v.length>8192||f.type==='select'&&!f.options.includes(v))throw Error('plugin_input_invalid');out[f.id]=v;}if(Object.keys(values).some(k=>!(a.inputs||[]).some(f=>f.id===k)))throw Error('plugin_input_unknown');return out;}
 async run({id,actionId,values={},accountId}){
  const p=this.get(id),a=p.manifest.actions.find(a=>a.id===actionId);if(!a||this.approved()[id]!==p.hash)throw Error('请先审阅并启用此版本插件');if(this.busy.has(id)||this.busy.size>=2)throw Error('插件正在运行，请稍后');const inputs=this.validate(a,values);this.busy.add(id);
  try{const runId=crypto.randomUUID(),account=accountId?this.service.list().find(a=>a.id===accountId):null;if(accountId&&!account)throw Error('账号不存在');
   const publicAccount=account?{id:account.id,name:account.name,platform:account.platform,revision:account.revision,active:account.active}:null;
   if(a.kind==='api'){
    const credential=inside(p.folder,'private/credential.dpapi');if(!fs.existsSync(credential))throw Error('插件尚未配置独立 API 凭据，请按工具包说明配置');
    const token=require('./desktop.cjs').protect('open',fs.readFileSync(credential)),principal=this.service.security.authenticate(token);
    const command={api_version:1,request_id:'plugin-'+runId,task_id:'plugin-'+id,epoch:1,operation:a.operation,args:{...a.args,...inputs},...(account?{account_id:account.id,binding_revision:account.revision}:{})};
    return {runId,kind:'api',result:await this.service.agent.command(command,principal)};
   }
   const runtime=inside(p.folder,'.runtime');fs.mkdirSync(runtime,{recursive:true});const base=path.join(this.installRoot,'runtime','python','python.exe'),venv=inside(p.folder,'.venv'),python=path.join(venv,'Scripts','python.exe');
   const environment={SystemRoot:process.env.SystemRoot,WINDIR:process.env.WINDIR,TEMP:process.env.TEMP,TMP:process.env.TMP,USERPROFILE:process.env.USERPROFILE,LOCALAPPDATA:process.env.LOCALAPPDATA,PYTHONUTF8:'1',PYTHONNOUSERSITE:'1'};
   const invoke=(exe,args,input,limit)=>new Promise((resolve,reject)=>{const child=spawn(exe,args,{cwd:p.folder,env:environment,windowsHide:true,stdio:['pipe','pipe','pipe']});let output='',size=0,done=false;const finish=(error,value)=>{if(done)return;done=true;clearTimeout(timer);error?reject(error):resolve(value);};const stop=()=>{if(process.platform==='win32')spawn(path.join(process.env.SystemRoot,'System32','taskkill.exe'),['/PID',String(child.pid),'/T','/F'],{windowsHide:true,stdio:'ignore'});else child.kill();};const timer=setTimeout(()=>{stop();finish(Error('插件超时，结果待核验；不要直接重复提交'));},limit);child.stdout.on('data',b=>{size+=b.length;if(size>65536){stop();finish(Error('插件输出过大'));}else output+=b;});child.stderr.resume();child.once('error',()=>finish(Error('插件运行环境无法启动')));child.once('exit',code=>finish(code?Error('插件执行失败，请检查插件及其本地日志'):null,output));child.stdin.on('error',()=>{});child.stdin.end(input||'');});
   const stamp=path.join(venv,'apis-location.txt');if(!fs.existsSync(python)||!fs.existsSync(stamp)||fs.readFileSync(stamp,'utf8')!==base){await invoke(base,['-I','-X','utf8','-m','venv','--without-pip',venv],'',60000);fs.writeFileSync(stamp,base);}
   if(this.get(id).hash!==p.hash)throw Error('plugin_changed_refresh_required');
   const raw=await invoke(python,['-I','-X','utf8',path.join(__dirname,'plugin-runner.py')],JSON.stringify({kind:a.kind,entry:inside(p.folder,a.entry),pluginRoot:p.folder,runtime,inputs,account:publicAccount,runId}),Math.max(5,Math.min(120,a.timeoutSeconds||30))*1000);
   let result;try{result=JSON.parse(raw);}catch{throw Error('插件必须输出 JSON 结果');}return {runId,kind:a.kind,result};
  }finally{this.busy.delete(id);}
 }
}
module.exports={PluginHost,readPlugin,inside};
