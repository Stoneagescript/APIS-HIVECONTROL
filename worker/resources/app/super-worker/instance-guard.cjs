const crypto=require('node:crypto'),fs=require('node:fs'),net=require('node:net'),path=require('node:path'),{spawnSync}=require('node:child_process');
function error(code){return Object.assign(new Error(code),{code});}
function canonicalRoot(root){if(typeof root!=='string'||!root.trim())throw error('instance_data_root_required');return fs.realpathSync.native(path.resolve(root));}
function dataLockPath(root){return path.join(canonicalRoot(root),'native-shell');}
function portInUse(port=8791){if(!Number.isInteger(port)||port<1||port>65535)return Promise.reject(error('instance_port_invalid'));return new Promise((resolve,reject)=>{const socket=net.connect({host:'127.0.0.1',port});socket.setTimeout(1500);socket.once('connect',()=>{socket.destroy();resolve(true)});socket.once('error',e=>{socket.destroy();if(e.code==='ECONNREFUSED')resolve(false);else reject(error('instance_check_unavailable'))});socket.once('timeout',()=>{socket.destroy();reject(error('instance_check_unavailable'))});});}
function processRows(){
 const exe=path.join(process.env.SystemRoot||'C:/Windows','System32/WindowsPowerShell/v1.0/powershell.exe');
 const script="$ErrorActionPreference='Stop'\n[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false)\n$resolved=$false\n$rows=@(Get-CimInstance Win32_Process -Filter \"Name='APIS.exe'\")\nif (@($rows | Where-Object {-not $_.ExecutablePath}).Count) {\n Add-Type -TypeDefinition @\"\nusing System;\nusing System.Runtime.InteropServices;\nusing System.Text;\npublic static class VerifiedImage {\n [DllImport(\"kernel32.dll\")] static extern IntPtr OpenProcess(uint access, bool inherit, uint id);\n [DllImport(\"kernel32.dll\",CharSet=CharSet.Unicode)] static extern bool QueryFullProcessImageName(IntPtr h,uint flags,StringBuilder path,ref uint count);\n [DllImport(\"kernel32.dll\")] static extern bool GetProcessTimes(IntPtr h,out long created,out long exit,out long kernel,out long user);\n [DllImport(\"kernel32.dll\")] static extern bool CloseHandle(IntPtr h);\n public static string Read(uint id, long birth) {\n  var h=OpenProcess(0x1000,false,id);\n  if(h==IntPtr.Zero) throw new InvalidOperationException();\n  try {\n   long t,e,k,u;\n   if(!GetProcessTimes(h,out t,out e,out k,out u) || t/10000-11644473600000L!=birth) throw new InvalidOperationException();\n   uint size=32768;\n   var path=new StringBuilder((int)size);\n   if(!QueryFullProcessImageName(h,0,path,ref size)) throw new InvalidOperationException();\n   return path.ToString();\n  } finally { CloseHandle(h); }\n }\n}\n\"@\n}\n\n$results=@(foreach($row in $rows){\n $image=$row.ExecutablePath\n $fallback=!$image\n if($fallback){\n  $resolved=$true\n  $image=[VerifiedImage]::Read($row.ProcessId,([DateTimeOffset]$row.CreationDate).ToUnixTimeMilliseconds())\n }\n [pscustomobject]@{ProcessId=$row.ProcessId;ParentProcessId=$row.ParentProcessId;ExecutablePath=$image;SessionId=$row.SessionId;Resolved=$fallback}\n})\nif($resolved){\n $again=@(Get-CimInstance Win32_Process -Filter \"Name='APIS.exe'\")\n if($again.Count -ne $rows.Count){throw 'changed'}\n foreach($r in $rows){\n  $match=@($again | Where-Object {$_.ProcessId -eq $r.ProcessId -and $_.CreationDate -eq $r.CreationDate -and $_.ParentProcessId -eq $r.ParentProcessId -and $_.SessionId -eq $r.SessionId})\n  if($match.Count -ne 1){throw 'changed'}\n }\n}\nConvertTo-Json -InputObject $results -Compress\n";
 const r=spawnSync(exe,['-NoProfile','-NonInteractive','-Command',script],{windowsHide:true,timeout:8000,maxBuffer:262144,encoding:'utf8'});
 if(r.status!==0||r.error)throw error('instance_check_unavailable');let rows;try{rows=JSON.parse(r.stdout.replace(/^\uFEFF/,''))}catch{throw error('instance_check_unavailable')};if(!Array.isArray(rows))rows=rows?[rows]:[];return rows;
}
const {independentInstall,checkResolved}=require('./instance-scope.cjs');
function competingProcesses(selfPid=process.pid,selfExe=process.execPath,rows=processRows(),root){
 if(!Array.isArray(rows))throw error('instance_check_unavailable');const norm=x=>path.win32.normalize(x).toLowerCase();const ours=norm(selfExe);const byId=new Map();
 for(const r of rows){if(!Number.isInteger(r.ProcessId)||!Number.isInteger(r.ParentProcessId)||r.ProcessId<1)throw error('instance_check_unavailable');if(byId.has(r.ProcessId))throw error('instance_check_unavailable');
  byId.set(r.ProcessId,r);}
 const conflicts=[];
 for(const r of rows){if(r.ProcessId===selfPid)continue;
  // Any unknown APIS image remains fail-closed; process names never establish a safe independent install.
  if(typeof r.ExecutablePath!=='string'||!path.win32.isAbsolute(r.ExecutablePath))throw error('instance_check_unavailable');
  if(r.Resolved&&!checkResolved(r,root,selfExe))throw error('instance_scope_unverified');
  if(norm(r.ExecutablePath)!==ours){if(!independentInstall(r.ExecutablePath,root,selfExe))throw error('instance_scope_unverified');continue;}
  let parent=r.ParentProcessId,seen=new Set([r.ProcessId]),ownChild=false;
  while(byId.has(parent)&&!seen.has(parent)){if(parent===selfPid){ownChild=true;break;}seen.add(parent);parent=byId.get(parent).ParentProcessId;}
  if(!ownChild)conflicts.push(r.ProcessId);
 }
 return conflicts;
}
async function assertExclusive({pid=process.pid,port=8791,root,exe=process.execPath,scan=competingProcesses}={}){
 const dataRoot=canonicalRoot(root);const conflicts=scan(pid,exe,undefined,dataRoot);if(conflicts.length)throw Object.assign(error('apis_instance_conflict'),{conflicting_main_pids:conflicts});
 if(await portInUse(port))throw error('apis_control_port_in_use');return {exclusive:true,data_root:dataRoot,port};
}
module.exports={assertExclusive,competingProcesses,portInUse,canonicalRoot,dataLockPath,independentInstall};
