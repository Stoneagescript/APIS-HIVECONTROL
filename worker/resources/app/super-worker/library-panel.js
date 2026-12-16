'use strict';
(()=>{
  const el=(tag,text='',cls='')=>Object.assign(document.createElement(tag),{textContent:text,className:cls});
  const button=(name,act,title=name)=>{
    const b=el('button',name);
    b.title=title;
    b.setAttribute('aria-label',title);
    b.type='button';
    b.onclick=act;
    return b;
  };
  const q=id=>document.getElementById(id);
  const panel=el('section','','panel');
  panel.id='libraryView';
  panel.hidden=true;
  const sections={history:'历史记录',bookmarks:'收藏夹',access:'网站权限'};
  let section='history',context='',scope=null,serial=0,info=null;
  const activeTab=s=>s.webTabs?.find(p=>p.active);
  function valid(s){
    const account=s.accounts.find(a=>a.id===s.selectedId);
    return account&&!account.hive_owner&&!account.busy&&!account.automationPaused&&activeTab(s);
  }
  const send=(op,args={})=>{
    if(!scope||!valid(state)||scope.id!==state.selectedId||scope.source!==activeTab(state)?.key)throw Error('网页已经切换，请重新选择');
    return window.apis.call('web-tab',{...scope,op,...args});
  };
  const report=e=>message(e.message?.replace(/^Error invoking remote method '[^']+': Error: /,'')||'页面已经切换');
  const open=async target=>{
    if(!scope)return;
    section=target;
    query.value='';
    try{await openWorkspace('library');await refresh();}catch(e){report(e);}
  };
  const toggle=button('历史与收藏',()=>open('history'));
  window.openStartLibrary=section=>open(section);
  toggle.id='libraryToggle';
  toggle.setAttribute('aria-controls',panel.id);
  const star=button('☆',()=>action('bookmark'),'收藏当前网页 (Ctrl+D)');
  star.id='bookmarkPage';
  const site=button('权限',()=>open('access'),'当前网站权限');
  site.id='siteAccess';
  q('address').before(site);
  q('address').after(star);
  q('downloadsToggle').before(toggle);
  const back=button('返回网页',()=>scope&&call('activate',{id:scope.id}).catch(()=>{}));
  const header=el('div','','libraryFlex');
  const name=el('h1','浏览资料'),account=el('span','','libraryAccount');
  header.append(name,account,back);
  const tabs=el('div','','libraryFlex sections');
  for(const [key,label] of Object.entries(sections)){
    const b=button(label,()=>{section=key;query.value='';render();});
    b.dataset.section=key;
    tabs.append(b);
  }
  const query=el('input');
  query.placeholder='搜索标题或网址';
  query.type='search';
  query.setAttribute('aria-label','搜索标题或网址');
  query.oninput=()=>render();
  tabs.append(query);
  const options=el('div','','libraryFlex options'),body=el('div');
  panel.append(header,tabs,options,body);
  q('workspace').append(panel);
  workspaceSections.library={panel,button:toggle};
  async function refresh(){
    if(!scope||panel.hidden||q('workspace').hidden)return;
    const generation=++serial;
    try{
      const result=await send('library');
      if(generation!==serial)return;
      info=result;
      render();
    }catch(e){if(generation===serial)report(e);}
  }
  async function action(op,args={}){
    const previous=context;
    try{
      await send(op,args);
      if(previous===context)await refresh();
    }catch(e){if(previous===context)report(e);}
  }
  function render(){
    if(!info||!scope)return;
    for(const b of tabs.querySelectorAll('button'))b.setAttribute('aria-pressed',String(b.dataset.section===section));
    options.replaceChildren();
    body.replaceChildren();
    query.hidden=section==='access';
    if(section==='access'){
      const {site,choices,blocked}=info.access;
      options.append(el('span',site||'此页不支持网站授权。请选择 HTTPS 网页。'));
      if(!site)return;
      for(const choice of choices){
        const line=el('div','','libraryFlex entry');
        const state=choice.granted?'允许至本次账号窗口关闭':choice.eligible?'已阻止':'隐私保护已限制';
        const control=button(choice.granted?'撤销':'本次允许',()=>action('permission',{site,permission:choice.key,enabled:!choice.granted}));
        control.disabled=!choice.eligible;
        line.append(el('strong',choice.label),el('span',state),control);
        body.append(line);
      }
      body.append(el('p','仅对当前账号下的此网站生效。撤销后，已经启用的设备可能需要在网站中停止使用。','help'));
      if(blocked)body.append(el('p','最近阻止了'+blocked+'请求。','help'));
      return;
    }
    if(info.fault)options.append(el('span',info.fault));
    else if(section==='history'){
      const clear=button('清空历史',()=>{
        const yes=button('确认清空此账号',()=>action('clear-history'));
        clear.replaceWith(yes,button('取消',render));
      });
      options.append(el('span',info.remember?'仅保留本账号最近 500 个网页，忽略查询参数和锚点。':'已暂停记录新网页。'),
                     button(info.remember?'暂停记录':'恢复记录',()=>action('remember',{enabled:!info.remember})),clear);
    }else options.append(el('span','仅显示本账号主动收藏的网页，保留收藏时的完整地址。'));
    const needle=query.value.trim().toLocaleLowerCase();
    const entries=info[section].filter(x=>(x.title+' '+x.url).toLocaleLowerCase().includes(needle));
    if(!entries.length)body.append(el('p',needle?'没有匹配的网页。':section==='history'?'暂时没有浏览记录。':'按 Ctrl+D 收藏当前网页。','help'));
    const category=section;
    for(const row of entries){
      const params={key:row.id,section:category};
      const line=el('div','','libraryFlex entry');
      const link=button('',()=>action('open-entry',params),'在本账号的新标签页中打开');
      link.className='libraryLink';
      link.append(el('strong',row.title),el('span',row.url));
      const time=el('time',new Date(row.at).toLocaleString('zh-CN',{hour12:false}));
      const remove=button('移除',()=>action('remove',params),'移除 '+row.title);
      line.append(link,time,remove);
      body.append(line);
    }
  }
  function select(s){
    const p=valid(s);
    const owner=s.accounts.find(a=>a.id===s.selectedId);
    const next=p?JSON.stringify([owner.id,p.key,owner.url]):'';
    for(const item of [toggle,star,site,back])item.disabled=!p;
    if(p?.start){star.disabled=true;site.disabled=true;}
    star.textContent=p?.bookmarked?'★':'☆';
    star.setAttribute('aria-pressed',String(!!p?.bookmarked));
    star.title=p?.bookmarked?'取消收藏 (Ctrl+D)':'收藏当前网页 (Ctrl+D)';
    star.setAttribute('aria-label',star.title);
    site.classList.toggle('siteDenied',!!p?.blocked);
    account.textContent=p?owner.name:'请先选择可操作的账号窗口';
    if(next===context)return;
    context=next;
    scope=p?{id:owner.id,source:p.key}:null;
    serial++;
    info=null;
    body.replaceChildren();
    options.replaceChildren();
    query.value='';
    refresh();
  }
  window.apis.onFocusBar(action=>{if(action==='history'||action==='bookmarks')open(action);});
  window.apis.onState(select);
  select(state);
  document.head.append(el('style',[
    '#workspace[data-view=library]>:not(#libraryView){display:none!important}',
    '#libraryView{max-width:990px;margin:auto;padding:20px 26px}#libraryView h1{margin:0;font-size:22px}',
    '#libraryView .libraryFlex{display:flex;align-items:center;gap:14px;min-width:0}',
    '#libraryView .libraryAccount{color:#f3c56a;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;margin-right:auto}',
    '#libraryView .sections{border-bottom:1px solid #3c495d;padding-top:16px;gap:18px}',
    '#libraryView .sections button{border:none;border-radius:0;background:none;border-bottom:2px solid transparent;padding:14px 0;box-shadow:none}',
    '#libraryView .sections [aria-pressed=true]{color:#f3c56a;border-color:#f3c56a}',
    '#libraryView input[type=search]{margin-left:auto;background:#101b2b;color:#e7edf7;border:1px solid #40536c;padding:8px 10px;border-radius:6px;width:36%}',
    '#libraryView .options{color:#b8c7d9;font-size:13px;min-height:58px}#libraryView .options span{margin-right:auto}',
    '#libraryView .entry{border-top:1px solid #ffffff14;padding:10px 0}#libraryView .entry>strong{margin-right:auto}',
    '#libraryView .entry span,#libraryView time{font-size:12px;color:#a4b5cb}#libraryView time{white-space:nowrap}',
    '#libraryView .libraryLink{padding:4px 0;min-width:0;flex:1;color:inherit;background:none;border:none;box-shadow:none;text-align:left}',
    '#libraryView .libraryLink>*{display:block;white-space:nowrap;text-overflow:ellipsis;overflow:hidden;line-height:1.7}',
    '#libraryView .libraryLink:hover strong,#bookmarkPage[aria-pressed=true],#siteAccess.siteDenied,#webNotice{color:#f3c56a}',
    '.top #bookmarkPage{font-size:18px}#webNotice{white-space:nowrap;text-overflow:ellipsis;overflow:hidden}'
  ].join('\n')));
})();
