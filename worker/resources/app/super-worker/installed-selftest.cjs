// Real installed app smoke test. Local fixture only; no platform requests.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),http=require('node:http'),os=require('node:os');
const {spawnSync}=require('node:child_process');
module.exports=async({window,service,command,shutdown})=>{
 const report={test:'installed-isolated-runtime',at:new Date().toISOString(),platformCalls:0,checks:[],machine:{platform:os.platform(),release:os.release(),arch:os.arch(),cpu:os.cpus()[0].model,logicalCPUs:os.cpus().length,totalGiB:os.totalmem()/2**30,freeGiB:os.freemem()/2**30}},file=path.join(process.env.APIS_INSTALL_ROOT,'self-test','report.json');
 let server,account,seq=0,imageHits=0;
 const credential=service.security.issue({label:'isolated installed test',operations:['*'],accounts:['*'],expiresAt:new Date(Date.now()+600000).toISOString()});
 const call=async(operation,args={})=>{const c={api_version:1,request_id:'installed-'+Date.now()+'-'+(++seq),operation,task_id:'installed-selftest',epoch:1,args,...(account?{account_id:account.id,binding_revision:account.revision}:{})};const res=await fetch(`http://127.0.0.1:${service.port}/api/agent/command`,{method:'POST',headers:{'Content-Type':'application/json','Authorization':'Bearer '+credential.token},body:JSON.stringify(c)});const data=await res.json();assert.equal(data.status,'completed',operation+': '+data.code+' / '+data.error_code);return data.result;};
 try{
  const py=spawnSync('python',['-I','-c','import sys,ssl,sqlite3,ctypes,json; print(json.dumps(dict(executable=sys.executable,prefix=sys.prefix,base=sys.base_prefix)))'],{windowsHide:true,encoding:'utf8'});assert.equal(py.status,0);const v=JSON.parse(py.stdout);assert.notEqual(v.prefix,v.base);assert(v.prefix.startsWith(process.env.APIS_INSTALL_ROOT));report.python=v;report.checks.push('bundled Python and independent venv, no global packages');
  assert.equal(await window.webContents.executeJavaScript('document.title'),'APIS · HIVE 工蜂浏览器');assert(await window.webContents.executeJavaScript('!!document.querySelector("#provisionForm")'));window.show();window.setAlwaysOnTop(true);report.checks.push('native window and account/node/import controls render');
  assert(await window.webContents.executeJavaScript('document.querySelector(".brand img").naturalWidth > 0'));
  assert(await window.webContents.executeJavaScript('typeof document.querySelector("#newForm").onsubmit === "function" && typeof document.querySelector("#nodeForm").onsubmit === "function"'),'shell scripts and form handlers must load');
  assert(await window.webContents.executeJavaScript('typeof document.querySelector("#quickLoginForm").onsubmit === "function" && document.querySelector("#quickPlatform").options.length === 4'),'fixed login entry must load');
  await window.webContents.executeJavaScript('document.querySelector("#quickLoginButton").onclick()');
  assert(await window.webContents.executeJavaScript('!document.querySelector("#quickLoginPanel").hidden && getComputedStyle(document.querySelector("#workspace > .grid")).display === "none"'));
  await window.webContents.executeJavaScript('document.querySelector("#extensions").onclick()');
  assert(await window.webContents.executeJavaScript('document.querySelector("#quickLoginPanel").hidden && !document.querySelector("#extensionsPanel").hidden'));
  await window.webContents.executeJavaScript('document.querySelector("#extensions").onclick()');
  assert(await window.webContents.executeJavaScript('document.querySelector("#extensionsPanel").hidden && getComputedStyle(document.querySelector("#workspace > .grid")).display !== "none"'));
  report.checks.push('exclusive login/extension sections toggle without stacking on dashboard');
  assert.equal(await window.webContents.executeJavaScript('document.querySelector("#quickLoginButton").textContent'),'导入登录凭据');
  const fixtureCookies=['sessionid','ds_user_id','csrftoken'].map(name=>({name,value:'isolated-'+name,domain:'.instagram.com',path:'/',expires:-1,httpOnly:true,secure:true}));
  const countBefore=service.records.length;
  const limited=service.security.issue({label:'isolated limited scope',operations:['account.import'],accounts:['unrelated-fixture'],expiresAt:credential.principal.expiresAt});
  try{const res=await fetch(`http://127.0.0.1:${service.port}/api/agent/command`,{method:'POST',headers:{'Content-Type':'application/json','Authorization':'Bearer '+limited.token},body:JSON.stringify({api_version:1,request_id:'limited-import',task_id:'installed-selftest',epoch:1,operation:'account.import',args:{platform:'instagram',document:{cookies:fixtureCookies}}})});assert.equal((await res.json()).code,'account_forbidden');}finally{service.security.revoke(limited.principal.id);}
  const preview=await call('cookies.preview',{platform:'instagram',document:{cookies:fixtureCookies}});assert.equal(preview.admission.accepted,true);assert.equal(preview.count,3);assert(!JSON.stringify(preview).includes('isolated-sessionid'));
  const missing=await command('profile-preview',{platform:'instagram',document:[fixtureCookies[2]]});assert.equal(missing.admission.accepted,false);
  await assert.rejects(command('profile-import',{platform:'instagram',document:[fixtureCookies[2]]}));assert.equal(service.records.length,countBefore);
  const imported=await call('account.import',{platform:'instagram',name:'Isolated profile import',document:{cookies:fixtureCookies}});assert(imported.id);assert.equal(imported.loginVerified,false);assert(!service.pool.active.has(imported.id));
  assert.equal(service.loginStatus(imported.id).accepted,true);assert.equal(service.records.find(r=>r.id===imported.id).loginPending,false);
  await window.webContents.executeJavaScript(`(async()=>{await window.APISWorkspace.open('login');document.querySelector('#profileDocument').value=${JSON.stringify(JSON.stringify(fixtureCookies))};document.querySelector('#profileDocument').dispatchEvent(new Event('input'));await checkProfile(false);})()`);
  assert(await window.webContents.executeJavaScript('!document.querySelector("#profileImportSubmit").disabled && document.querySelector("#profileSummary").textContent.includes("核心凭据齐全") && document.querySelector("#profileDocument").value === ""'));
  await window.webContents.executeJavaScript('document.querySelector("#profileDocument").dispatchEvent(new Event("input"))');assert(await window.webContents.executeJavaScript('document.querySelector("#profileImportSubmit").disabled'));
  await window.webContents.executeJavaScript('window.APISWorkspace.open("dashboard")');
  report.checks.push('profile import UI and IPC: missing credentials create no account; valid scoped cookies saved closed, not logged-in assertion; stale preview cleared');
  await window.webContents.executeJavaScript('document.querySelector("#accountDirectoryButton").onclick()');
  assert(await window.webContents.executeJavaScript('!document.querySelector("#accountDirectory").hidden && document.querySelectorAll("#directoryPlatforms button").length === 6'));
  await window.webContents.executeJavaScript('document.querySelector("#dashboard").click()');
  assert(await window.webContents.executeJavaScript('!document.querySelector("#workspace").classList.contains("directory-view")'));
  report.checks.push('account directory, platform sidebar, search controls and return to dashboard');
  await window.webContents.executeJavaScript('document.querySelector("#windowMaximize").click()');await new Promise(r=>setTimeout(r,200));assert(window.isMaximized());await window.webContents.executeJavaScript('document.querySelector("#windowMaximize").click()');await new Promise(r=>setTimeout(r,200));assert(!window.isMaximized());
  await window.webContents.executeJavaScript('document.querySelector("#windowMinimize").click()');await new Promise(r=>setTimeout(r,200));assert(window.isMinimized());window.restore();
  assert.equal(await window.webContents.executeJavaScript('getComputedStyle(document.querySelector(".tabbar")).getPropertyValue("-webkit-app-region")'),'drag');report.checks.push('bee icon, frameless draggable titlebar, minimize/maximize/restore controls');
  const caps=await call('capabilities');assert(caps.operations);assert.equal(caps.browser_policy.headless_supported,false);assert.deepEqual(caps.operations['account.create'].args.account.properties.mode.enum,['persistent']);assert(await window.webContents.executeJavaScript('!document.querySelector("[name=dataSaver]").checked && !document.querySelector("option[value=pooled]")'));report.checks.push('authenticated loopback API');
  const html='<title>APIS installed fixture</title><h1>Isolated runtime</h1><input id="text"><button id="save">Save locally</button><p id="result">none</p><img id="picture" src="/picture.png"><script>save.onclick=()=>result.textContent=text.value</script>';
  server=http.createServer((req,res)=>{if(req.url==='/picture.png'){imageHits++;res.writeHead(200,{'Content-Type':'image/png','Cache-Control':'no-store'});res.end(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/l9sAAAAASUVORK5CYII=','base64'));return;}res.writeHead(200,{'Content-Type':'text/html','Set-Cookie':'installed=local-session; Path=/; HttpOnly'});res.end(html)});await new Promise(r=>server.listen(0,'127.0.0.1',r));
  const localOrigin=`http://127.0.0.1:${server.address().port}`;
  const policy=service.security.load();policy.credentials.find(c=>c.id===credential.principal.id).privateOrigins=[localOrigin];require('./standard-policy.cjs').atomic(service.security.file,policy);
  service.reserveGiB=.15;service.pool.cfg.reserveGiB=.15; // Two sequential tiny local pages; production admission unchanged.
  account=await call('account.create',{account:{name:'Installed self-test '+Date.now(),platform:'web',startURL:localOrigin+'/',direct:true}});
  service.security.grant({principal_id:credential.principal.id,task_id:'installed-selftest',accounts:[account.id],operations:['page.fill','page.click'],expiresAt:credential.principal.expiresAt});
  await assert.rejects(call('account.update',{account:{mode:'pooled'}}),/invalid_account/);report.checks.push('production API rejects retired headless mode');
  for(const mode of ['headed-light','media-preview']){
   account=await call('account.update',{account:{mode:'persistent',dataSaver:mode==='headed-light'}});const beforeImages=imageHits;
   await call('account.open',{data_saver:mode==='headed-light'});await command('window-close');assert(!window.isDestroyed());await command('activate',{id:account.id});window.focus();await call('page.fill',{selector:'#text',text:mode+' passed'});await call('page.click',{selector:'#save'});
   // Input dispatch acknowledgement can precede the renderer's event handler.
   // Observe the result; never repeat a potentially side-effecting click.
   let observed=false;for(let attempt=0;attempt<20;attempt++){if((await call('page.read')).text.includes(mode+' passed')){observed=true;break;}await new Promise(r=>setTimeout(r,100));}
   if(!observed){const page=service.pool.active.get(account.id)?.page;if(page?.wc)report.fixtureDiagnostic=await page.wc.executeJavaScript(`({value:document.querySelector('#text').value,result:document.querySelector('#result').textContent,handler:typeof document.querySelector('#save').onclick,visibility:document.visibilityState,focused:document.hasFocus(),html:document.body.innerHTML})`);}
   assert(observed,'local click result did not appear within the observation window: '+mode);if(mode==='headed-light'){assert.equal(imageHits,beforeImages);assert((await call('resources.status')).enabled);}else{for(let k=0;k<20&&imageHits===beforeImages;k++)await new Promise(r=>setTimeout(r,100));assert(imageHits>beforeImages);}await call('account.close');
   const released=service.records.find(r=>r.id===account.id).lastCloseRelease;
   assert.equal(released?.status,'released');assert.equal(released.pagesDestroyed,1);assert(released.connectionsClosed&&released.cookieStoreFlushed);assert(!service.pool.active.has(account.id));
   report.checks.push(mode+': bundled Chromium, local session, agent fill/click/read and verified renderer/connection release');
  }
  const image=await window.webContents.capturePage();fs.writeFileSync(path.join(path.dirname(file),'window.png'),image.toPNG());
  report.status='passed';
 }catch(error){report.status='failed';report.error=String(error.message).slice(0,250);}
 finally{
  if(account?.id&&service.records.find(r=>r.id===account.id)?.hive_owner)try{await call('account.close')}catch{}
  service.security.revoke(credential.principal.id);if(server){server.closeAllConnections();await new Promise(r=>server.close(r));}fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,JSON.stringify(report,null,2));
  if(report.status==='passed')await shutdown();else{await service.shutdown();require('electron').app.exit(1);}
 }
};
