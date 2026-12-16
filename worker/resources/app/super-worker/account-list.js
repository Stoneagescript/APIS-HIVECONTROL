'use strict';
// One list for registered accounts and unfinished login windows. The local
// deletion dialog is still provided by account-directory.js.
const directory=document.createElement('section');
directory.id='accountDirectory';
directory.hidden=true;
directory.innerHTML=`
  <div class="consoleTitle"><h1>账号库 <span id="directoryTotal"></span></h1>
    <button id="directoryAdd" class="gold">＋ 新建账号</button></div>
  <div class="directoryFilters">
    <div id="directoryStatus" role="group" aria-label="按状态筛选"></div>
    <div class="directoryQuery"><label>
      <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10" cy="10" r="7"/><path d="M15 15l6 6"/></svg>
      <input id="directorySearch" type="search" aria-label="搜索名称、用户名或账号编号" placeholder="名称 / 编号">
    </label><select id="directoryPlatforms" aria-label="按平台筛选"><option value="">全部平台</option></select></div>
  </div>
  <div class="row directory-selection" hidden>
    <label><input id="directorySelectAll" type="checkbox"> 全选可删除账号</label>
    <span id="directorySelectedCount" role="status"></span>
    <button id="directoryDeleteSelected" class="danger" disabled>删除所选</button>
    <button id="directoryClearSelection" disabled>取消选择</button>
  </div>
  <div id="directoryRows"></div>
  <div class="directoryFoot"><span id="directoryCount" role="status"></span>
    <button id="directoryBatch">批量管理</button></div>`;
$('#workspace').prepend(directory);
const directoryButton=document.createElement('button');
directoryButton.id='accountDirectoryButton';
directoryButton.textContent='账号库';
$('#dashboard').before(directoryButton);
const directoryStyle=document.createElement('style');
document.head.append(directoryStyle);
let directoryVisible=[],directoryKey='',directoryStatus='all',batch=false;
const directorySelected=new Set();
const directoryOps=new Set();
const statusOptions={all:'全部',active:'已打开',pending:'待登录',owned:'任务中',closed:'已关闭'};
for(const [key,label] of Object.entries(statusOptions)){
  const b=document.createElement('button');
  b.dataset.filter=key;
  b.append(label,document.createElement('small'));
  $('#directoryStatus').append(b);
}
for(const [key,p] of Object.entries(APIS_PLATFORMS))$('#directoryPlatforms').add(new Option(p.label,key));
const accountInfo=document.createElement('dialog');
accountInfo.id='directoryInfo';
accountInfo.setAttribute('aria-labelledby','directoryInfoName');
document.body.append(accountInfo);
function directoryBusy(a){return !!(a.hive_owner||a.busy||a.opening||directoryOps.has(a.id));}
function removable(a){return !directoryBusy(a)&&!a.active&&!a.loginPending;}
function accountStatus(a){
  return a.hive_owner?'owned':a.loginPending?'pending':a.active?'active':'closed';
}
function platformBadge(key){
  const path={
    douyin:'M13 2h3q.5 4.5 5 5v3q-3 0-5-2v8a6.5 6.5 0 1 1-7-6v3.2a3.3 3.3 0 1 0 4 3Z',
    instagram:'M7 2h10q5 0 5 5v10q0 5-5 5H7q-5 0-5-5V7q0-5 5-5zM16 12a4 4 0 1 1-8 0 4 4 0 1 1 8 0M17.5 6.5h.1',
    facebook:'M14 22V13h3l.5-4H14V7q0-2 2-2h2V2h-3q-5 0-5 5v2H7v4h3v9Z',
    web:'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M2 12h20M12 2q-9 10 0 20 9-10 0-20'
  };
  const site=Object.hasOwn(path,key)?key:'web';
  return '<span class="siteLogo '+site+'"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="'+path[site]+'"/></svg></span>';
}
function showDirectoryInfo(a){
  const info=[
    ['账号编号',a.id],['平台',APIS_PLATFORMS[a.platform]?.label||a.platform],['用户名 / UID',a.expectedUsername],
    ['当前状态',a.state],['账号库',a.loginPending?'待登录，尚未收入账号库':'已保存'],
    ['线路',a.proxyLabel],['上游',a.upstreamRoute==='system-to-socks'?'系统代理 → SOCKS5':a.upstreamRoute?'本机 → SOCKS5':''],
    ['加载',a.mode==='pooled'?'旧无头配置 · 待转换':a.platform!=='douyin'&&(a.effectiveDataSaver??a.dataSaver)?'轻量省流':'全量加载'],
    ['时区',a.browserEnvironment?.environment?.timezoneId||'系统默认'],
    ['指纹保护',(a.privacy?.enabled?'开':'关')+(a.privacy?.needsRegion?' · 地域未确认':'')],
    ['Cookie',String(a.cookieCount||0)+' 条'+(a.cookieUpdatedAt?' · '+new Date(a.cookieUpdatedAt).toLocaleString():'')],
    ['自动记录',a.recording?.error|| (a.recording?.enabled?'开启':a.active?'已暂停':'打开后自动保存')]
  ];
  accountInfo.innerHTML='<form method="dialog"><h2 id="directoryInfoName">'+esc(a.name)+'</h2><dl>'+
    info.filter(([,v])=>v).map(([k,v])=>'<dt>'+k+'</dt><dd>'+esc(v)+'</dd>').join('')+
    '</dl><p class="help">已保存 Cookie 不代表当前登录有效。</p><button autofocus>关闭</button></form>';
  accountInfo.showModal();
}
function accountItem(a){
  const id=esc(a.id),name=esc(a.name),status=accountStatus(a),enabled=!directoryBusy(a);
  const click=(op,label,available=true,cls='')=>'<button type="button" data-action="'+op+'" data-id="'+id+'" class="'+cls+'"'+(available?'':' disabled')+'>'+label+'</button>';
  const site=esc(APIS_PLATFORMS[a.platform]?.label||a.platform);
  const meta=site+' · '+esc(a.expectedUsername||a.id.slice(0,8));
  const select=batch?'<input type="checkbox" aria-label="选择 '+name+'" data-select-account="'+id+'"'+
    (directorySelected.has(a.id)?' checked':'')+(removable(a)?'':' disabled')+'>':'';
  const enter=a.active?'activate':'open';
  const primary=a.hive_owner||a.active&&a.mode==='pooled'?'':click(enter,a.loginPending?'继续登录':a.active?'进入':'打开',enabled,a.active?'enter':'');
  const extra=[
    click('info','账号详情'),
    a.active?click('inspect','核验',enabled):'',
    !a.loginPending&&a.platform!=='web'?click('login','登录 / 换节点',enabled):'',
    a.active?click('close',a.mode==='pooled'?'关闭后台':'关闭窗口',enabled):click('edit','账号设置',enabled),
    !a.loginPending?click('export','导出 Cookie',enabled):'',
    !a.loginPending?click('remove','删除账号',removable(a),'danger'):''
  ].join('');
  const phase=a.manualInterruption&&!a.active?(a.manualInterruption.mode==='restart'?'等待重开':'待对账'):a.hive_owner?'任务占用':a.opening?'打开中':a.busy||directoryOps.has(a.id)?'处理中':statusOptions[status];
  const route=esc(a.proxyLabel||'未标记线路');
  return `<article class="directory-account" data-account-id="${id}">
    <div class="directoryName">${select}${platformBadge(a.platform)}
      <div><strong title="${name}">${name}</strong><small title="${meta}">${meta}</small></div></div>
    <div class="directoryRoute" title="${route}">${route}</div>
    <div><span class="directoryState ${status}" title="${esc(a.state)}">${phase}</span></div>
    <div class="directoryActions">${primary}<button class="accountMore" aria-label="${name} 更多操作" aria-expanded="false">···</button>
      <div class="accountChoices" popover="auto">${extra}</div></div></article>`;
}
function refreshDirectory(){
  if(directory.hidden||$('#workspace').hidden)return;
  const rows=state.accounts,query=$('#directorySearch').value.trim().toLocaleLowerCase(),platform=$('#directoryPlatforms').value;
  const eligible=new Set(rows.filter(removable).map(a=>a.id));
  for(const id of directorySelected)if(!eligible.has(id))directorySelected.delete(id);
  const key=JSON.stringify([rows,platform,query,directoryStatus,batch,[...directorySelected],[...directoryOps]]);
  if(directoryKey===key)return;
  directoryKey=key;
  const searched=rows.filter(a=>(!platform||a.platform===platform)&&
    (!query||[a.name,a.expectedUsername,a.id].some(t=>String(t||'').toLocaleLowerCase().includes(query))));
  for(const b of $('#directoryStatus').children){
    const which=b.dataset.filter;
    b.setAttribute('aria-pressed',String(which===directoryStatus));
    b.lastElementChild.textContent=which==='all'?searched.length:searched.filter(a=>accountStatus(a)===which).length;
  }
  const found=searched.filter(a=>directoryStatus==='all'||directoryStatus===accountStatus(a));
  directoryVisible=found.filter(removable).map(a=>a.id);
  const check=$('#directorySelectAll');
  check.checked=!!directoryVisible.length&&directoryVisible.every(id=>directorySelected.has(id));
  check.indeterminate=!check.checked&&directoryVisible.some(id=>directorySelected.has(id));
  check.disabled=!directoryVisible.length;
  $('#directorySelectedCount').textContent='已选 '+directorySelected.size+' 个';
  $('#directoryDeleteSelected').disabled=!directorySelected.size;
  $('#directoryClearSelection').disabled=!directorySelected.size;
  const empty=!rows.length;
  $('#directoryTotal').textContent=rows.length;
  $('.directoryFilters').hidden=empty&&!query&&!platform&&directoryStatus==='all';
  $('.directory-selection').hidden=!batch||empty;
  $('#directoryBatch').hidden=empty;
  $('#directoryBatch').textContent=batch?'完成管理':'批量管理';
  $('#directoryCount').textContent=empty?'':'显示 '+found.length+' / '+rows.length+' 个环境'+
    (rows.some(a=>a.loginPending)?' · 待登录环境尚未收入账号库':'');
  const content=$('#directoryRows');
  const focus=document.activeElement;
  const prior=focus?.closest('[data-account-id]')?.dataset.accountId;
  const header='<div class="directoryHead"><span>账号</span><span>代理线路</span><span>状态</span><span>操作</span></div>';
  const blank=empty?'<img src="assets/apis-bee.ico" alt=""><h2>从第一个账号开始</h2><p>已有登录资料可从左侧「导入凭据」添加。</p>':
    '<h2>未找到匹配的账号</h2><button id="directoryReset">清空筛选</button>';
  const add=$('#directoryAdd');
  content.innerHTML=found.length?header+found.map(accountItem).join(''):'<div class="directoryEmpty">'+blank+'</div>';
  if(empty)$('.directoryEmpty').append(add);
  else if(!$('.consoleTitle').contains(add))$('.consoleTitle').append(add);
  for(const pop of content.querySelectorAll('.accountChoices')){
    pop.addEventListener('toggle',()=>pop.previousElementSibling.setAttribute('aria-expanded',String(pop.matches(':popover-open'))));
  }
  if(prior){
    const row=[...content.querySelectorAll('article')].find(r=>r.dataset.accountId===prior);
    const target=focus.matches('input')?row?.querySelector('input'):row?.querySelector('.accountMore');
    (target||$('#directorySearch')).focus({preventScroll:true});
  }
}
function directoryFilterChanged(){directorySelected.clear();refreshDirectory();}
$('#directoryBatch').onclick=()=>{batch=!batch;directoryFilterChanged();};
$('#directorySearch').oninput=directoryFilterChanged;
$('#directoryPlatforms').onchange=directoryFilterChanged;
$('#directoryStatus').onclick=e=>{
  const b=e.target.closest('button');if(!b)return;
  directoryStatus=b.dataset.filter;directoryFilterChanged();
};
$('#directoryRows').onclick=async e=>{
  const b=e.target.closest('button');
  if(!b||b.disabled)return;
  if(b.id==='directoryReset'){
    $('#directorySearch').value=$('#directoryPlatforms').value='';
    directoryStatus='all';directoryFilterChanged();$('#directorySearch').focus();return;
  }
  const row=b.closest('[data-account-id]');
  if(!row||directory.hidden||$('#workspace').hidden)return;
  const a=state.accounts.find(item=>item.id===row.dataset.accountId);
  if(!a)return;
  const pop=row.querySelector('.accountChoices');
  if(b.classList.contains('accountMore')){
    const r=b.getBoundingClientRect();
    pop.showPopover({source:b});
    pop.style.left=Math.max(4,r.right-pop.offsetWidth)+'px';
    pop.style.top=Math.max(4,Math.min(r.bottom+6,innerHeight-pop.offsetHeight-10))+'px';
    pop.querySelector('button').focus({preventScroll:true});return;
  }
  if(pop.contains(b)){
    if(!pop.matches(':popover-open'))return;
    pop.hidePopover();
    pop.previousElementSibling.focus({preventScroll:true});
  }
  const op=b.dataset.action;
  if(op==='info')return showDirectoryInfo(a);
  if(directoryBusy(a))return;
  if(op==='remove'){if(removable(a))openAccountDelete([a.id]);return;}
  if(op==='edit'&&(a.active||!window.accountDraft.beforeEdit(a.id)))return;
  if(op==='login'||op==='export'){if(a.loginPending)return;}
  directoryOps.add(a.id);
  try{
    if(op==='login')await call('quick-login',{id:a.id,platform:a.platform,nodeId:'__keep__'});
    else await action(e);
  }catch{/* The shell shows IPC errors. */}
  finally{directoryOps.delete(a.id);directoryKey='';refreshDirectory();}
};
document.addEventListener('apis-workspace-changed',()=>{if(directory.hidden)directory.querySelector('.accountChoices:popover-open')?.hidePopover();});
window.addEventListener('resize',()=>directory.querySelector('.accountChoices:popover-open')?.hidePopover());
document.addEventListener('scroll',()=>directory.querySelector('.accountChoices:popover-open')?.hidePopover(),true);
