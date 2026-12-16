document.querySelector('#queenConsole').onclick=()=>call('queen-console').catch(()=>{});
const $=s=>document.querySelector(s),esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
for(const [id,action] of [['windowMinimize','window-minimize'],['windowMaximize','window-maximize'],['windowClose','window-close'],['appMenu','app-menu']])$('#'+id).onclick=()=>call(action).catch(()=>{});
let state={accounts:[]},editing=null,exportTarget=null,nodeEditing=null,nodeOptionsKey=null;
const pending=new Map();let pendingSequence=0;
const operationLabels={'profile-preview':'正在检查核心凭据','read-profile-cookie':'正在读取登录凭据文件','profile-import':'正在导入账号','account-delete':'正在删除所选账号','navigate':'正在前往网页','reload':'正在刷新网页','back':'正在返回','open':'正在打开账号','create':'正在创建账号','close':'正在保存并关闭账号','inspect':'正在核验账号','quick-login':'正在打开登录环境','quick-save':'正在保存 Cookie','capture':'正在记录 Cookie','node-check':'正在检测节点','export-cookie':'正在导出 Cookie','read-cookie':'正在读取 Cookie','window-close':'正在保存并退出','add-extension':'正在加载扩展'};
$('#activityMessage').append($('#message'));
let messageTimer;
function message(text){clearTimeout(messageTimer);$('#message').textContent=text;$('#message').title=text;if(/自动保存更新的 Cookie|检测到账号身份变化/.test(text))messageTimer=setTimeout(()=>{if($('#message').textContent===text){$('#message').textContent='';$('#message').title='';}},6000);}
function updateActivity(){
 const items=[...pending.values()],accounts=state.accounts||[],busy=accounts.filter(a=>a.busy),loading=accounts.filter(a=>a.loading),preparing=state.webTabs?.some(t=>t.active&&t.preparing),working=items.length||busy.length||loading.length||preparing;
 $('#activitySpinner').hidden=!working;$('.activity-bar').setAttribute('aria-busy',String(!!working));
 $('#activityText').textContent=items.length?(operationLabels[items.at(-1).action]||'正在处理操作')+(items.length>1?`（${items.length}项）`:''):busy.length?`正在处理 ${busy.length} 个账号`:loading.length?(loading.length===1&&loading[0].id===state.selectedId&&state.webTabs?.some(t=>t.active&&t.start)?'正在准备新标签页':`正在加载网页（${loading.length} 个账号）`):preparing?'等待新网页':'就绪';
 const current=accounts.find(a=>a.id===state.selectedId),navigationPending=items.some(x=>x.id===state.selectedId&&['navigate','reload','back'].includes(x.action));
 for(const id of ['go','reload','back'])$('#'+id).disabled=!current?.active||current.mode==='pooled'||!!current.hive_owner||!!current.busy||!!current.loading||navigationPending;
 window.updateWebBar?.(state);
}
async function call(action,data={}){
 const tracked=!['state','dashboard','activate','window-minimize','window-maximize','app-menu','toolbar-menu'].includes(action);
 if(['navigate','reload','back'].includes(action)&&[...pending.values()].some(x=>x.id===data.id&&['navigate','reload','back'].includes(x.action)))return;
 const key=++pendingSequence;if(tracked){pending.set(key,{action,id:data.id});message('');updateActivity();}
 try{return await window.apis.call(action,data);}catch(e){const text=e.message.replace(/^Error invoking remote method '[^']+': Error: /,'');message(text);throw Error(text);}finally{pending.delete(key);updateActivity();}
}
function render(s){
 $('#engineInfo').textContent=s.engine?`窗口内核：Chromium ${s.engine.chromium} · Electron ${s.engine.electron} · 使用真实版本信息`:'';
 $('#provisionPanel').hidden=!s.provision?.available||s.provision?.imported||!!s.accounts.length;
 state=s;renderNodes(s.nodes);const active=s.accounts.filter(a=>a.active&&a.mode!=='pooled'),chosen=s.accounts.find(a=>a.id===s.selectedId);
 $('#workspace').hidden=!s.overlay;
 $('#tabs').innerHTML=active.map(a=>`<div class="tab ${a.id===s.selectedId?'selected':''}">${a.loading||a.busy?'<span class="spinner" aria-label="处理中"></span>':''}<button data-action="activate" data-id="${a.id}">${a.recording.enabled?'● ':''}${esc(a.name)}</button><button data-action="close" data-id="${a.id}" ${(a.busy&&!a.opening&&!a.hive_owner)||[...pending.values()].some(p=>['interrupt-owned','close'].includes(p.action)&&p.id===a.id)?'disabled':''} title="${a.hive_owner?'中断任务并关闭账号窗口':'关闭账号窗口'}" aria-label="${a.hive_owner?'中断任务并关闭':'关闭'} ${esc(a.name)}">×</button></div>`).join('');

 $('#routeBadge').textContent=chosen?.proxyLabel||(chosen?'未标记线路':'尚未选择账号');$('#routeBadge').title=chosen?.proxyLabel||'';
 const usable=chosen?.active&&chosen.mode!=='pooled'&&!chosen.hive_owner;
 for(const id of ['back','reload','go','recorderToggle','capture','loadExtension','dataSaverToggle'])$('#'+id).disabled=!usable;
 $('#networkToggle').disabled=!usable;$('#networkToggle').textContent=chosen?.networkDiagnostics?.enabled?'停止网络诊断':'开始网络诊断';
 $('#networkInfo').textContent=chosen?.networkDiagnostics?.file?`${chosen.name} · ${chosen.networkDiagnostics.events} 条记录 · ${chosen.networkDiagnostics.file}${chosen.networkDiagnostics.limited?' · 已达到大小上限':''}${chosen.networkDiagnostics.error?' · 记录异常':''}`:'先选择窗口标签，再开启记录。';
 const fullDouyin=chosen?.platform==='douyin',saving=fullDouyin?false:!!(chosen?.effectiveDataSaver??chosen?.dataSaver);
 $('#dataSaverToggle').disabled=!usable||fullDouyin;
 $('#dataSaverToggle').textContent=fullDouyin?'抖音 · 全量':(saving?'省流：开':'省流：关');
 $('#dataSaverToggle').classList.toggle('record-on',saving);
 $('#dataSaverToggle').setAttribute('aria-pressed',String(saving));
 $('#capture').disabled=!usable||!chosen?.recording.enabled;$('#exportRecord').disabled=!chosen?.recording.snapshots||!!chosen?.hive_owner;
 $('#recorderToggle').textContent=chosen?.recording.enabled?'Cookie：自动记录':'Cookie：已暂停';$('#recorderToggle').classList.toggle('record-on',!!chosen?.recording.enabled);
 $('#recordInfo').textContent=chosen?`${chosen.commonSocksWarning?chosen.commonSocksWarning+' · ':''}${chosen.recording.error?chosen.recording.error+' · ':''}${chosen.name} · ${chosen.recording.enabled?'正在记录':'记录已关闭'} · ${chosen.recording.snapshots} 份快照${chosen.recording.lastAt?' · 最近保存 '+new Date(chosen.recording.lastAt).toLocaleTimeString():''}`:'选择一个已打开的工蜂即可启用。';
 $('#installedExtensions').innerHTML=(chosen?.extensions||[]).map(e=>`<div class="row">当前工蜂扩展：${esc(e.name)} <button data-extension="${esc(e.id)}">移除</button></div>`).join('');
 updateActivity();
 if(s.resources)$('#resources').textContent=`${s.resources.active} 个环境 · 可用内存 ${s.resources.freeGiB.toFixed(2)} GiB`;
 window.updateAccountConsole?.();
}
function newForm(url=''){window.APISWorkspace?.select('dashboard');editing=null;$('#newForm').reset();$('#newForm').elements.loginMethod.onchange();nodeSelectionChanged();$('#newForm').elements.startURL.value=url;$('#formTitle').textContent='新建账号环境';$('#newForm button[type=submit]').textContent='创建并打开账号';$('#cancelEdit').hidden=true;call('dashboard').catch(()=>{});$('#newForm').elements.name.focus();}
window.apis.onState(render);window.apis.onNewTab(url=>window.accountDraft.open(url));window.apis.onMessage(message);
$('#facebookMode').onclick=async()=>{
 try{
  await call('dashboard');
  const current=await call('state');
  const list=$('#facebookAccount');list.replaceChildren();
  for(const account of current.accounts.filter(a=>a.platform==='facebook')){
   const option=new Option(account.name,account.id);option.disabled=!!(account.hive_owner||account.busy||account.opening);list.add(option);
  }
  list.add(new Option('新建 Facebook 账号',''));list.selectedIndex=[...list.options].findIndex(o=>!o.disabled);
  const picker=$('#facebookPicker');picker.returnValue='cancel';picker.showModal();
 }catch(error){message(error.message);}
};
$('#facebookPicker').addEventListener('close',async()=>{
 if($('#facebookPicker').returnValue!=='open')return;
 const id=$('#facebookAccount').value;
 if(!id){if(!window.accountDraft.beforeEdit(null))return;newForm();const f=$('#newForm').elements;f.platform.value='facebook';f.platform.onchange();f.loginMethod.value='browser';f.loginMethod.onchange();f.dataSaver.checked=false;f.openAfterSave.checked=true;window.accountDraft.changed();f.name.focus();return;}
 try{const account=(await call('state')).accounts.find(a=>a.id===id);if(!account||account.hive_owner||account.busy)throw Error('账号正在使用或已移除');await call(account.active?'activate':'open',{id});}catch(error){message(error.message);}
});
$('#newTab').onclick=()=>window.accountDraft.open();$('#dashboard').onclick=()=>call('dashboard').catch(()=>{});$('#extensions').onclick=()=>call('dashboard').catch(()=>{});$('#cancelEdit').onclick=()=>window.accountDraft.discard();
$('#newForm').onsubmit=async e=>{e.preventDefault();const f=new FormData(e.target),b=e.target.querySelector('button[type=submit]');b.disabled=true;
try{let url=String(f.get('startURL')||'').trim();if(url&&!/^[a-z]+:/i.test(url))url='https://'+url;
const account={name:f.get('name'),platform:f.get('platform'),startURL:url,mode:f.get('mode'),dataSaver:f.get('platform')!=='douyin'&&f.has('dataSaver'),privacyMode:f.get('privacyMode')||'auto',timezonePolicy:f.get('timezonePolicy')||'auto',nodeId:f.get('nodeId')||'',proxyUrl:f.get('proxyUrl'),direct:f.has('direct'),upstreamMode:f.get('nodeId')?undefined:e.target.elements.upstreamMode.dataset.autoDetected==='true'?'auto':f.get('upstreamMode'),expectedUsername:f.get('expectedUsername'),expectedIP:f.get('expectedIP'),cookies:f.get('cookies')||'[]',environment:{}};
if(!editing&&!account.nodeId&&!account.proxyUrl&&!account.direct)account.systemProxy=true;
if(!editing&&f.get('loginMethod')==='cookie'&&(!String(f.get('cookies')||'').trim()||String(f.get('cookies')).trim()==='[]'))throw Error('请先粘贴或读取此平台的 Cookie，再保存账号。');
if(!editing&&f.get('loginMethod')==='browser'&&account.mode==='pooled')throw Error('网页登录请先选择窗口标签，登录并关闭后再切换后台。');
let saved;if(editing)saved=await call('edit',{id:editing,account});else saved=await call('create',{...account,open:f.has('openAfterSave')});e.target.reset();$('#newForm').elements.loginMethod.onchange();nodeSelectionChanged();editing=null;$('#formTitle').textContent='新建账号环境';b.textContent='创建并打开账号';$('#cancelEdit').hidden=true;window.accountDraft.saved();message(saved?.loginPending?'登录环境已创建，完成登录后保存。':'账号环境已保存。');}catch(error){message(error.message);}finally{b.disabled=false}};
async function action(e){const b=e.target.closest('button[data-action]');if(!b)return;const id=b.dataset.id,act=b.dataset.action;
if(act==='edit'){window.APISWorkspace?.select('dashboard');const a=state.accounts.find(a=>a.id===id);editing=id;const f=$('#newForm');f.reset();for(const key of ['name','platform','mode','nodeId','startURL','expectedUsername','expectedIP'])f.elements[key].value=a[key]||'';f.elements.direct.checked=a.proxyLabel.startsWith('本机直连');f.elements.upstreamMode.value=a.upstreamMode||'auto';f.elements.mode.value='persistent';f.elements.dataSaver.checked=a.mode==='pooled'?true:!!a.dataSaver;f.elements.privacyMode.value=a.privacyMode||'auto';f.elements.timezonePolicy.value=a.timezonePolicy||'auto';nodeSelectionChanged();$('#formTitle').textContent='修改账号设置';f.querySelector('button[type=submit]').textContent='保存设置';$('#cancelEdit').hidden=false;window.accountDraft.changed();message('代理与 Cookie 留空保留原值；设置保存后重新核验。');await call('dashboard');return;}
if(act==='close'){
  const row=state.accounts.find(x=>x.id===id);
  if(row?.hive_owner){
    try{await call('interrupt-owned',{id,owner:row.hive_owner,revision:row.revision||1,windowKey:row.windowKey});}catch{}
    return;
  }
 }
 if(act==='export'){showExport(id,false);return;}b.disabled=true;try{await call(act,{id});}catch{}finally{render(await call('state'));}}
$('#tabs').onclick=action;

$('#back').onclick=()=>call('back',{id:state.selectedId}).catch(()=>{});$('#reload').onclick=()=>call('reload',{id:state.selectedId}).catch(()=>{});
$('#networkToggle').onclick=async()=>{const a=state.accounts.find(a=>a.id===state.selectedId);try{const result=await call('network-diagnostics',{id:a.id,enabled:!a.networkDiagnostics?.enabled});message(result.enabled?'网络诊断已开启；后续请求将脱敏记录。需要刷新时请先保存表单。':'网络诊断已停止。记录文件：'+(result.file||'无'));}catch{}};
$('#dataSaverToggle').onclick=async()=>{const a=state.accounts.find(a=>a.id===state.selectedId);try{await call('data-saver',{id:a.id,enabled:!(a.effectiveDataSaver??a.dataSaver)});message(a.dataSaver?'省流已关闭。刷新网页可恢复图片和视频。':'省流已开启：阻止后续图片和音视频请求。保存表单后刷新可完整生效；扫码或验证时可关闭省流。');}catch{}};
$('#recorderToggle').onclick=()=>{const a=state.accounts.find(a=>a.id===state.selectedId);call('record',{id:a.id,enabled:!a.recording.enabled}).catch(()=>{});};
$('#capture').onclick=()=>call('capture',{id:state.selectedId}).catch(()=>{});
$('#loadExtension').onclick=async()=>{try{const result=await call('add-extension',{id:state.selectedId});if(!result.canceled)message('已为当前工蜂加载扩展：'+result.name);}catch{}};
$('#installedExtensions').onclick=e=>{const b=e.target.closest('[data-extension]');if(b)call('remove-extension',{id:state.selectedId,extensionId:b.dataset.extension}).catch(()=>{});};
$('#readFile').onclick=async()=>{try{const f=$('#newForm');const d=await call('read-cookie',{platform:f.elements.platform.value,startURL:f.elements.startURL.value,password:$('#importPassword').value});if(d.canceled)return;f.elements.cookies.value=JSON.stringify(d.cookies);f.elements.loginMethod.value="cookie";f.elements.loginMethod.onchange();if(!f.elements.startURL.value&&d.account?.startURL)f.elements.startURL.value=d.account.startURL;$('#importPassword').value='';$('#importHint').textContent=`已读取 ${d.cookies.length} 条 Cookie，跳过 ${d.expired} 条过期记录。保存后生效。`;}catch{}};
function showExport(id,recorded){exportTarget={id,recorded};$('#exportForm').reset();$('#exportError').textContent='';$('#exportFormat').onchange();$('#exportDialog').showModal();}
$('#exportRecord').onclick=()=>showExport(state.selectedId,true);$('#cancelExport').onclick=()=>$('#exportDialog').close();$('#exportDialog').onclose=()=>$('#exportPassword').value='';
$('#exportFormat').onchange=()=>{const encrypted=$('#exportFormat').value==='encrypted';$('#passLabel').hidden=!encrypted;$('#exportPassword').required=encrypted;};
$('#exportForm').onsubmit=async e=>{e.preventDefault();const b=e.target.querySelector('button[type=submit]');b.disabled=true;try{const d=await call('export-cookie',{...exportTarget,format:$('#exportFormat').value,password:$('#exportPassword').value});if(!d.canceled){$('#exportDialog').close();message(`已导出 ${d.count} 条 Cookie。`);}}catch(e){$('#exportError').textContent=e.message;}finally{b.disabled=false}};
call('state').then(render).catch(()=>{});setInterval(()=>call('state').then(render).catch(()=>{}),5000);

function nodeSelectionChanged(){const f=$('#newForm'),selected=!!f.elements.nodeId.value;f.elements.proxyUrl.disabled=selected;f.elements.direct.disabled=selected;f.elements.upstreamMode.disabled=selected;if(selected){f.elements.proxyUrl.value='';f.elements.direct.checked=false;}}
$('#nodeSelect').onchange=nodeSelectionChanged;
$('#newForm').elements.platform.onchange=()=>{const f=$('#newForm'),p=APIS_PLATFORMS[f.elements.platform.value];f.elements.startURL.value=p.startURL;message(p.label+'：已填入官方入口，浏览器保留系统语言和内核默认信息；时区按所选策略生效。');};
$('#newForm').elements.loginMethod.onchange=()=>{const f=$('#newForm'),importing=f.elements.loginMethod.value==='cookie';f.elements.cookies.closest('details').open=importing;$('#loginHint').textContent=importing?'粘贴 JSON / Netscape，或读取 .apis 加密文件。Cookie 必须属于所选平台；导入后再核验登录。':'打开环境即自动记录；取得登录凭据后收入账号库，抖音需完成后台登录确认。关闭未完成环境会取消创建。';};
$('#newForm').elements.openAfterSave.onchange=()=>{if(!editing)$('#newForm button[type=submit]').textContent=$('#newForm').elements.openAfterSave.checked?'创建并打开账号':'保存待创建环境';};
function renderNodes(data){
 if(!data)return;const key=JSON.stringify(data.nodes.map(n=>[n.id,n.revision,n.name,n.notes]));if(key!==nodeOptionsKey){const selected=$('#nodeSelect').value;$('#nodeSelect').innerHTML='<option value="">不选节点（新建默认系统代理）</option>'+data.nodes.map(n=>`<option value="${n.id}">${esc(n.name)}${n.notes?" · "+esc(n.notes):""}</option>`).join('');$('#nodeSelect').value=selected;nodeOptionsKey=key;nodeSelectionChanged();}
 $('#monitorToggle').textContent=data.monitor.enabled?'停止监控':'开启监控';if(document.activeElement!==$('#monitorInterval'))$('#monitorInterval').value=String(data.monitor.intervalSeconds);
 $('#nodeList').innerHTML=data.nodes.map(n=>{const r=n.last,label=n.checking?'检测中…':!r?'尚未检测':r.status==='passed'?'隧道与出口正常（不代表目标网页已通过）':r.status==='connected'?'连接正常，出口未读到':'检测未完成';return `<div class="card"><h3>${esc(n.name)} <span class="pill">${esc(n.geography?.status==='detected'?'自动识别':'地区待检测')}</span></h3><div class="meta">${esc(n.notes||"无备注")}<br>${esc(n.geography?.city||"")}${n.geography?.source?" · 地区来源 "+esc(n.geography.source):""}<br>${esc(n.proxyLabel)} · ${n.hasCredentials?'已保存认证':'无认证'}<br>${label}${r?.route?' · '+esc(r.route==='system-to-socks'?'系统代理 → SOCKS5':'本机 → SOCKS5'):''}${r?' · '+new Date(r.checkedAt).toLocaleTimeString():''}<br>延迟 ${r?.latency_ms??'--'} ms · 出口 ${esc(r?.ip||'--')} · 下载 ${r?.download_mbps??'--'} Mbps${r?.code?' · '+esc(r.code):''}${r?.download_code?' · 带宽未测得':''}</div><div class="row"><button data-node="${n.id}" data-op="check" ${n.checking?'disabled':''}>检测地区与出口</button><button data-node="${n.id}" data-op="bandwidth" ${n.checking?'disabled':''}>短时带宽测速</button><button data-node="${n.id}" data-op="edit" ${n.checking?'disabled':''}>修改</button></div></div>`;}).join('')||'<p class="help">还没有保存的节点。</p>';
}
function resetNodeForm(){nodeEditing=null;$('#nodeForm').reset();$('#saveNode').textContent='新增节点';$('#cancelNode').hidden=true;}
$('#provisionForm').onsubmit=async e=>{e.preventDefault();const b=e.target.querySelector('button');b.disabled=true;try{const result=await call('provision',{password:$('#provisionPassword').value});$('#provisionPassword').value='';render(await call('state'));message(`已导入 ${result.accounts} 个账号和 ${result.nodes} 个节点，请按需打开账号核验。`);}catch{}finally{b.disabled=false}};
$('#cancelNode').onclick=resetNodeForm;
$('#nodeForm').onsubmit=async e=>{e.preventDefault();const f=new FormData(e.target),b=$('#saveNode');b.disabled=true;try{const data={notes:f.get('notes'),proxyUrl:f.get('proxyUrl'),routeMode:f.get('routeMode')};if(nodeEditing)await call('node-update',{...data,...nodeEditing});else await call('node-create',data);resetNodeForm();render(await call('state'));message('节点已保存，正在自动识别出口地区；完成后可从下拉框选择。');}catch{}finally{b.disabled=false}};
$('#nodeList').onclick=async e=>{const b=e.target.closest('[data-node]');if(!b)return;const n=state.nodes.nodes.find(n=>n.id===b.dataset.node);if(b.dataset.op==='edit'){nodeEditing={id:n.id,revision:n.revision};$('#nodeForm').elements.notes.value=n.notes||'';$('#nodeForm').elements.routeMode.value=n.routeMode||'auto';$('#nodeForm').elements.proxyUrl.value='';$('#saveNode').textContent='保存节点修改';$('#cancelNode').hidden=false;message('链接留空保留原认证；修改节点不会自动切换账号出口。');return;}b.disabled=true;try{message('节点检测中，结果将显示在节点卡片。');await call('node-check',{id:n.id,bandwidth:b.dataset.op==='bandwidth',refreshRegion:b.dataset.op==='check'});}catch{}finally{render(await call('state'));}};
$('#monitorToggle').onclick=()=>call('node-monitor',{enabled:!state.nodes.monitor.enabled,intervalSeconds:Number($('#monitorInterval').value)}).then(()=>call('state')).then(render).catch(()=>{});
$('#monitorInterval').onchange=()=>call('node-monitor',{enabled:state.nodes.monitor.enabled,intervalSeconds:Number($('#monitorInterval').value)}).then(()=>call('state')).then(render).catch(()=>{});

// Ephemeral, debounced SOCKS preview. Never persist credentials in the UI status.
function previewFailure(result){
 const messages={
  system_proxy_required:'当前出口需要系统代理，请检查系统代理设置',
  system_proxy_unavailable:'无法读取系统代理设置',
  system_pac_requires_explicit_chain_support:'系统代理使用 PAC，无法自动确认前置线路',
  unsupported_system_proxy:'系统代理格式不受支持',
  proxy_auth_failed:'SOCKS5 认证失败，请核对节点凭据',
  proxy_connection_failed:'节点连接失败，请检查地址、端口与前置线路',
  proxy_handshake_failed:'代理握手失败',
  proxy_connection_timeout:'连接代理时超时',
  tls_failed:'出口检测服务的 TLS 连接失败',
  provider_unavailable:'出口检测服务暂时不可用',
  provider_response_invalid:'检测服务返回的地址或地区无效',
  exit_observation_conflict:'同一线路的出口结果不一致',
  exit_route_mismatch:'出口地区与可用线路不匹配',
  exit_detection_timeout:'在检测时限内未能确认出口',
  preview_process_deadline:'检测子进程未按时返回',
  probe_start_failed:'检测子进程启动失败',
  preview_unavailable:'检测子进程未返回结果',
  probe_unavailable:'无法完成出口检测'
 };
 const label=Object.hasOwn(messages,result.code)?messages[result.code]:'未能确认出口';
 return label+'。未自动选择线路。';
}
function wireProxyPreview(form,hint,modeName){
 let sequence=0,timer=null,manual=false;
 const input=form.elements.proxyUrl,mode=form.elements[modeName];
 const label=()=>{if(form.id==='newForm'&&form.elements.nodeId.options[0])form.elements.nodeId.options[0].textContent=input.value.trim()?'使用手填代理':editing?'不选节点（留空保留原出口）':'系统代理（默认）';};
 const reset=()=>{sequence++;clearTimeout(timer);manual=false;delete mode.dataset.autoDetected;hint.textContent='填好 SOCKS5 链接后自动检测出口。';label();};
 form.addEventListener('reset',()=>setTimeout(reset,0));
 input.addEventListener('input',()=>{
  const generation=++sequence;clearTimeout(timer);manual=false;delete mode.dataset.autoDetected;mode.value='auto';label();
  if(form.elements.direct&&input.value.trim())form.elements.direct.checked=false;
  const raw=input.value.trim();if(!raw){hint.textContent='未填写代理链接；新建账号使用系统代理，编辑留空保留原出口。';return;}
  let valid=false;try{if(raw.includes('|')&&!raw.includes('://')){const parts=raw.split('|');valid=parts.length===4&&!!parts[0]&&/^\d+$/.test(parts[1])&&Number(parts[1])>0&&Number(parts[1])<65536&&!!parts[2]&&!!parts[3];}else{const u=new URL(raw);valid=u.protocol==='socks5:'&&!!u.hostname&&!!u.port&&!u.search&&!u.hash&&['','/'].includes(u.pathname)&&!!u.username===!!u.password;}}catch{}
  if(!valid){hint.textContent=raw.startsWith('http:')||raw.startsWith('https:')?'HTTP/HTTPS 代理直接连接其服务器；自动测区用于 SOCKS5。':'请填完整有效的 SOCKS5 链接。';return;}
  hint.textContent='准备检测出口…';
  timer=setTimeout(async()=>{
   hint.textContent='正在通过 SOCKS5 查询出口，通常数秒，最迟约 7 秒返回…';
   try{const result=await call('node-preview',{proxyUrl:raw});if(generation!==sequence||manual||input.value.trim()!==raw)return;
    if(result.status!=='detected'){hint.textContent=previewFailure(result);return;}
    mode.value=result.upstreamMode;mode.dataset.autoDetected='true';
    const g=result.geography;hint.textContent='出口 '+g.ip+' · '+[g.country,g.region,g.city].filter(Boolean).join(' / ')+'；已选择 '+(result.upstreamMode==='direct'?'本机 → SOCKS5':'系统代理 → SOCKS5')+'。'+(result.cached?'使用5分钟内的检测结果。':'检测 '+result.duration_ms+' ms。');
   }catch{if(generation===sequence&&!manual)hint.textContent='出口检测失败，请手动选择连接方式或重新填写后重试。';}
  },650);
 });
 mode.addEventListener('change',()=>{manual=true;delete mode.dataset.autoDetected;sequence++;clearTimeout(timer);hint.textContent=mode.value==='auto'?'创建时将检测并选择路线；检测失败不会创建账号。':'已手动选择连接方式，正在进行的检测不会覆盖此选择。';});
 if(form.elements.nodeId)form.elements.nodeId.addEventListener('change',()=>{sequence++;clearTimeout(timer);label();});
 window.apis.onState(()=>label());
}
wireProxyPreview($('#newForm'),$('#proxyPreview'),'upstreamMode');
wireProxyPreview($('#nodeForm'),$('#nodeProxyPreview'),'routeMode');
