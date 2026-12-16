'use strict';
// This is part of the trusted Standard shell. No preload, history or bookmark
// content is ever injected into a site's renderer or an opener's blank popup.
(()=>{
  const el=(tag,cls,label='')=>Object.assign(document.createElement(tag),{className:cls,textContent:label});
  const shapes={
    find:'M18 10a8 8 0 1 1-16 0 8 8 0 1 1 16 0Zm-2 6 6 6',
    arrow:'M4 12h16m-7-7 7 7-7 7',
    bookmark:'M6 3h12v18l-6-4-6 4z',
    history:'M3 11a9 9 0 1 1 2 7M3 5v6h6m3-4v6l4 2',
    page:'M5 3h10l4 4v14H5zM14 3v6h5M9 13h6m-6 4h4',
    tab:'M3 5h7l2 3h9v12H3z',
    profile:'M16 7a4 4 0 1 1-8 0 4 4 0 1 1 8 0ZM4 21a8 7 0 0 1 16 0'
  };
  function icon(name){
    const ns='http://www.w3.org/2000/svg';
    const svg=document.createElementNS(ns,'svg'),path=document.createElementNS(ns,'path');
    svg.setAttribute('viewBox','0 0 24 24');svg.setAttribute('aria-hidden','true');
    path.setAttribute('d',shapes[name]);svg.append(path);return svg;
  }
  const button=(label,cls,action)=>{
    const item=el('button',cls,label);
    item.type='button';item.onclick=action;return item;
  };
  const panel=el('section','');
  panel.id='startPage';panel.hidden=true;panel.setAttribute('aria-label','新标签页');
  const area=el('div','startBody');
  const header=el('header','startHeader');
  const name=el('span','startName');
  const identity=el('span','startIdentity');
  identity.append(icon('profile'),name);
  header.append(el('h1','','继续浏览'),identity);
  const form=el('form','startSearch');
  const input=el('input','');
  input.id='startInput';input.type='search';input.autocomplete='off';input.spellcheck=false;
  input.maxLength=8192;input.placeholder='搜索当前账号的收藏和历史，或输入网址';
  input.setAttribute('aria-label',input.placeholder);
  const submit=el('button','startSubmit');submit.type='submit';submit.title='打开网址或首个匹配项';
  submit.setAttribute('aria-label',submit.title);submit.append(icon('arrow'));
  form.append(icon('find'),input,submit);
  const columns=el('div','startColumns');
  const lists={};
  const notice=el('div','startNotice');notice.setAttribute('role','status');
  const foot=el('footer','startFoot');
  for(const [keys,title] of [['Ctrl + L','地址栏'],['Ctrl + Tab','切换网页'],['Ctrl + Shift + T','恢复网页']]){
    const hint=el('span','');hint.append(el('kbd','',keys),el('span','',title));foot.append(hint);
  }
  const all=section=>window.openStartLibrary?.(section);
  for(const [section,title,shape] of [['bookmarks','收藏夹','bookmark'],['history','最近访问','history']]){
    const box=el('section','startColumn');
    const bar=el('div','startColumnHead');
    const more=button('查看全部','startMore',()=>all(section));
    more.setAttribute('aria-label','查看全部'+title);
    bar.append(icon(shape),el('h2','',title),more);
    const rows=lists[section]=el('div','startRows');
    box.append(bar,rows);columns.append(box);
  }
  area.append(header,form,notice,columns,foot);
  panel.append(area);document.body.append(panel);
  let context=null,version=0,library=null,first=null,busy=false;
  function scope(s){
    const row=s.accounts?.find(r=>r.id===s.selectedId),page=s.webTabs?.find(t=>t.active);
    if(!row?.active||s.overlay||row.hive_owner||row.busy||row.automationPaused||!page?.start)return null;
    return {id:row.id,source:page.key,name:row.name};
  }
  function current(){
    const row=scope(state);
    return !!row&&row.id===context?.id&&row.source===context.source;
  }
  async function visit(section,entry){
    if(!current()||busy)return;
    const epoch=version;
    busy=true;
    try{
      if(entry)await call('web-tab',{id:context.id,source:context.source,op:'start-visit',section,key:entry.id});
      else await call('navigate',{id:context.id,source:context.source,url:input.value.trim()});
    }catch{
      if(epoch===version)notice.textContent='未能打开，请检查网址或重新选择。';
    }finally{if(epoch===version)busy=false;}
  }
  function draw(){
    first=null;
    if(!library)return;
    const search=input.value.trim().toLocaleLowerCase();
    let total=0;
    for(const [section,container] of Object.entries(lists)){
      container.replaceChildren();
      const entries=library[section].filter(r=>(r.title+' '+r.host+r.path).toLocaleLowerCase().includes(search));
      total+=entries.length;
      for(const entry of entries.slice(0,4)){
        first??={section,entry};
        const row=button('','startRow',()=>visit(section,entry));
        const text=el('span','startText');
        const title=el('strong','',entry.title||entry.host);
        const host=el('small','',entry.host+entry.path);
        title.dir='auto';host.dir='ltr';
        text.append(title,host);
        const glyph=el('span','startGlyph');glyph.append(icon('page'));
        row.append(glyph,text);
        if(section==='history'&&Number.isFinite(Date.parse(entry.at))){
          const date=new Date(entry.at),now=new Date();
          const caption=date.toDateString()===now.toDateString()?
            date.toLocaleTimeString('zh-CN',{hour:'2-digit',minute:'2-digit',hour12:false}):
            (date.getMonth()+1)+'月'+date.getDate()+'日';
          row.append(el('time','',caption));
        }
        container.append(row);
      }
      if(!entries.length){
        const empty=search?'没有匹配项':section==='bookmarks'?'在网页上按 Ctrl+D 添加收藏':
          library.remember?'访问的网页会显示在这里':'已暂停记录浏览历史';
        container.append(el('p','startEmpty',empty));
      }
    }
    notice.textContent=library.fault||(search?'在当前账号找到 '+total+' 条记录':'');
  }
  input.oninput=draw;
  input.onkeydown=event=>{
    if(event.isComposing||event.keyCode===229)return;
    if(event.key==='ArrowDown'&&first){event.preventDefault();columns.querySelector('.startRow')?.focus();}
    if(event.key==='Escape'){input.value='';draw();}
  };
  form.onsubmit=e=>{
    e.preventDefault();
    const value=input.value.trim();
    if(!value||!current())return;
    if(/^(?:https?:\/\/|localhost(?:[:/]|$)|\[[:\da-f]+\]|[^\s./:@]+(?:\.[^\s./:@]+)+(?=[:/?#]|$))/i.test(value)&&!/\s/.test(value)){
      void visit();
    }else if(first)void visit(first.section,first.entry);
    else notice.textContent='没有找到匹配的记录。访问网站时请输入完整网址。';
  };
  async function update(s){
    const next=scope(s);
    if(next&&next.id===context?.id&&next.source===context.source)return;
    const epoch=++version;
    context=next;panel.hidden=!next;
    input.value='';name.textContent='';notice.textContent='';
    library=null;first=null;busy=false;
    for(const container of Object.values(lists))container.replaceChildren();
    if(!next)return;
    name.textContent=next.name;panel.scrollTop=0;
    try{
      const list=await window.apis.call('web-tab',{id:next.id,source:next.source,op:'start-list'});
      if(epoch!==version||!current())return;
      library=list;draw();
    }catch{if(epoch===version)notice.textContent='当前账号的浏览资料暂时不可用。';}
  }
  window.apis.onFocusBar(action=>{
    if(action==='filter'&&current()){input.focus();input.select();}
  });
  window.apis.onState(update);update(state);
  document.head.append(el('style','',[
    '#startPage{position:fixed;inset:var(--chrome-height,168px) 0 0;overflow:auto;background:radial-gradient(ellipse at 50% 0%,#1d2d45 0%,#101a2b 46%,#0e1523 87%);color:#e7edf7}',
    '#startPage[hidden]{display:none}#startPage *{box-sizing:border-box}#startPage svg{width:18px;height:18px;fill:none;stroke:currentColor;stroke-width:1.65;stroke-linejoin:round;stroke-linecap:round;flex:none}',
    '#startPage .startBody{width:min(860px,88%);margin:clamp(36px,9vh,92px) auto 26px}#startPage button{display:flex;align-items:center;font-weight:400;box-shadow:none;background:none;border:0}',
    '#startPage .startHeader,.startIdentity,.startColumnHead,.startSearch,.startFoot,.startFoot>span,.startGlyph{display:flex;align-items:center}',
    '#startPage .startHeader{gap:20px;justify-content:space-between;margin-bottom:22px}#startPage h1{margin:0;font-size:28px;font-weight:650;letter-spacing:.01em}',
    '.startIdentity{color:#b9c8dd;gap:8px;max-width:55%;font-size:13px}.startName,.startText>*{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
    '#startPage .startSearch{padding:6px 7px 6px 18px;gap:14px;border:1px solid #465c79;background:#111c2d;border-radius:13px;box-shadow:0 8px 20px #050b151f}',
    '#startPage .startSearch:focus-within{border-color:#cca254;box-shadow:0 0 0 3px #f3c56a13}#startPage .startSearch>svg{color:#a4b5cb;width:21px;height:21px}',
    '#startPage #startInput{background:transparent;border:0;box-shadow:none;outline:none;padding:0;min-width:0;height:42px;flex:1;color:#fff;font-size:15px}#startInput::placeholder{color:#9cacc2}',
    '#startPage .startSubmit{height:38px;width:42px;border-radius:9px;background:#f3c56a;color:#272015;justify-content:center}#startPage .startSubmit:hover{background:#ffda8c}',
    '.startNotice{color:#b5c6dc;height:34px;line-height:32px;font-size:12px}.startColumns{display:grid;grid-template-columns:1fr 1fr;gap:44px}.startColumn{min-width:0}',
    '#startPage .startColumnHead{gap:10px;color:#f3c56a;padding:0 0 11px;border-bottom:1px solid #2b3b53}#startPage h2{font-size:16px;line-height:26px;margin:0;color:#e7edf7;font-weight:600}',
    '#startPage .startMore{color:#a4b5cb;font-size:12px;margin-left:auto;padding:4px 0 4px 12px}#startPage .startMore:hover{color:#f3c56a}',
    '#startPage .startRow{gap:12px;width:100%;padding:11px 8px;text-align:left;border-radius:9px;color:#e7edf7}#startPage .startRow:hover,#startPage .startRow:focus-visible{background:#1c2a40}',
    '.startRows{min-height:138px;padding:5px 0}.startGlyph{color:#8baac9;width:32px;height:34px;background:#22334d;border-radius:7px;justify-content:center;flex:none}.startColumn:first-child .startGlyph{color:#f3c56a;background:#37332a}',
    '.startText{min-width:0}.startText>*{display:block}.startText strong{font-size:14px;font-weight:500}.startText small,.startRow time,.startEmpty{font-size:12px;color:#9caec6}.startText small{margin-top:3px}.startRow time{margin-left:auto;white-space:nowrap;flex:none}',
    '.startFoot{gap:30px;justify-content:center;margin:24px 0;color:#9aacc3;font-size:12px}.startFoot>span{gap:8px}.startFoot kbd{font:12px "Segoe UI",sans-serif;color:#b9c7db;background:#19263b;border:1px solid #2a3b53;border-radius:5px;padding:3px 6px}',
    '@media(max-height:760px){#startPage .startBody{margin:20px auto 8px}#startPage .startHeader{margin-bottom:14px}.startNotice{height:28px}.startRows{min-height:105px}#startPage .startRow{padding-block:8px}.startFoot{margin:14px 0}}'
  ].join('\n')));
})();
