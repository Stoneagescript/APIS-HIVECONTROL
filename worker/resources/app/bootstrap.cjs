const fs=require('node:fs'),path=require('node:path'),{spawnSync}=require('node:child_process');
const install=path.resolve(__dirname,'../..'),runtime=path.join(install,'runtime','python');
const venv=path.join(install,'environment','.venv'),python=path.join(venv,'Scripts','python.exe');
const env={...process.env};delete env.PYTHONHOME;delete env.PYTHONPATH;delete env.ELECTRON_RUN_AS_NODE;
env.PYTHONNOUSERSITE='1';env.PYTHONUTF8='1';
try{
 const pending=path.join(install,'.updates','pending.json');
 if(fs.existsSync(pending))throw Error('补丁事务未结束，请使用补丁工具 rollback 恢复后再启动。');
 if(fs.existsSync(path.join(install,'.apis-installing')))throw Error('安装尚未完成，请退出后重新运行完整安装包修复；不要删除账号数据。');
 if(process.platform!=='win32'||process.arch!=='x64')throw Error('需要 Windows x64 系统');
 fs.mkdirSync(path.join(install,'environment'),{recursive:true});
 const stamp=path.join(venv,'apis-location.txt');
 if(!fs.existsSync(python)||!fs.existsSync(stamp)||fs.readFileSync(stamp,'utf8')!==runtime){
  const result=spawnSync(path.join(runtime,'python.exe'),['-I','-m','venv','--without-pip',venv],{env,windowsHide:true,timeout:120000});
  if(result.status!==0)throw Error('独立 Python 环境创建失败');fs.writeFileSync(stamp,runtime);
 }
 const verify=spawnSync(python,['-I','-c','import sys,ssl,sqlite3,ctypes; assert sys.prefix != sys.base_prefix; print(sys.executable)'],{env,windowsHide:true,timeout:15000});
 if(verify.status!==0)throw Error('独立环境自检失败');
 env.PATH=[path.dirname(python),runtime,path.join(process.env.SystemRoot,'System32'),process.env.SystemRoot].join(';');
 env.PLAYWRIGHT_BROWSERS_PATH=path.join(install,'runtime','browser-cache');
 env.APIS_DATA_ROOT=path.join(install,process.argv.includes('--self-test')?'self-test/data':'data');
 env.APIS_INSTALL_ROOT=install;env.APIS_PROVISION_FILE=path.join(install,'provisioning.apisbundle');
 Object.assign(process.env,env);delete process.env.PYTHONPATH;delete process.env.PYTHONHOME;
 require('./super-worker/native-main.cjs');
}catch(error){fs.mkdirSync(path.join(install,'self-test'),{recursive:true});fs.writeFileSync(path.join(install,'self-test','startup-error.json'),JSON.stringify({status:'failed',message:error.message}));if(!process.argv.includes('--self-test'))require('electron').dialog.showErrorBox('APIS 启动自检失败',error.message);require('electron').app.exit(1);}
