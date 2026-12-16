'use strict';
(()=>{
  const host=document.getElementById('workspace');
  const make=(tag,label)=>Object.assign(document.createElement(tag),{textContent:label});
  const pane=make('section',''),summary=make('h1','下载记录'),rows=make('div','');
  const toggle=make('button','下载');
  toggle.id='downloadsToggle';
  toggle.title='下载记录 (Ctrl+J)';
  toggle.setAttribute('aria-controls','apisDownloads');
  document.getElementById('extensions').before(toggle);
  const back=make('button','返回网页');
  back.className='panel-collapse';
  back.onclick=()=>active&&call('activate',{id:active}).catch(()=>{});
  pane.id='apisDownloads';
  pane.className='panel';
  pane.hidden=true;
  const scope=make('p','');
  scope.className='help';
  pane.append(back,summary,scope,rows);
  host.append(pane);
  workspaceSections.downloads={panel:pane,button:toggle};
  toggle.onclick=()=>openWorkspace('downloads').catch(()=>{});
  const css=make('style','#workspace[data-view="downloads"]>:not(#apisDownloads){display:none!important}#apisDownloads{max-width:980px;margin:auto}#apisDownloads h1{font-size:22px;margin:0 0 10px}#apisDownloads>div>div{border-top:1px solid #ffffff18}#apisDownloads .help{margin-bottom:20px}');
  document.head.append(css);
  const labels={progressing:'下载中',paused:'已暂停',cancelled:'已取消',interrupted:'已中断',completed:'已保存',unknown:'待核实'};
  const size=n=>n<1024?n+' B':n<1048576?(n/1024).toFixed(1)+' KB':(n/1048576).toFixed(1)+' MB';
  let active=null,generation=0,timer,last='';
  const visible=()=>active&&!pane.hidden&&!host.hidden;
  function render(list,id,version) {
    rows.replaceChildren();
    if(!list.length)rows.append(make('p','此窗口还没有下载记录。'));
    for(const row of list) {
      const line=make('div','');
      line.style.cssText='display:flex;gap:10px;flex-wrap:wrap;align-items:center;padding:8px 0';
      const title=make('span',row.name);
      title.dir='auto';
      title.style.cssText='flex:1 1 150px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis';
      title.title=row.name;
      const running=['progressing','paused'].includes(row.state);
      const bytes=size(row.bytes)+(row.total>0?' / '+size(row.total):'')+(row.speed?' · '+size(row.speed)+'/s':'');
      line.append(title,make('span',(labels[row.state]||'待核实')+' · '+bytes));
      function action(op,caption) {
        const button=make('button',caption);
        button.type='button';
        button.style.cssText='padding:4px 8px;font-size:12px';
        button.onclick=async()=>{
          if(version!==generation)return;
          button.disabled=true;
          try { await window.apis.call('downloads',{id,op,key:row.id}); }
          catch { if(version===generation)message('下载状态有变化，请检查原文件。'); }
          finally { if(version===generation)refresh(); }
        };
        line.append(button);
      }
      if(running){
        if(row.state==='paused')action('resume','继续');else action('pause','暂停');
        action('cancel','取消');
      }else if(row.saved)action('reveal','打开所在文件夹');
      rows.append(line);
    }
  }
  async function poll(version){
    if(!visible()||version!==generation)return;
    const id=active;
    try {
      const list=await window.apis.call('downloads',{id});
      if(!visible()||version!==generation)return;
      const stamp=JSON.stringify(list);
      if(stamp!==last){last=stamp;render(list,id,version);}
    }catch{
      if(version===generation){last='';rows.textContent='当前会话无法读取下载记录。';}
    }
    if(version===generation&&visible())timer=setTimeout(()=>poll(version),900);
  }
  function refresh(){
    clearTimeout(timer);
    last='';
    poll(++generation);
  }
  function select(state){
    const account=state.accounts.find(a=>a.id===state.selectedId);
    const next=account?.active&&!account.hive_owner&&!account.busy?account.id:null;
    toggle.disabled=!next;
    back.disabled=!next;
    scope.textContent=next?account.name+' · 仅显示本次会话的下载':'请先选择可操作的账号窗口。';
    if(next===active)return;
    rows.replaceChildren();
    active=next;
    refresh();
  }
  const observer=new MutationObserver(refresh);
  for(const el of [host,pane])observer.observe(el,{attributes:true,attributeFilter:['hidden']});
  window.apis.onState(select);
  select(state);
})();
