'use strict';
const el = id => document.getElementById(id);
const api = window.facebookBrowser;
let state = {tabs:[],activeId:null,loading:false}, editing = false, eventRevision = 0;
let errorTimer;
function error(message) {
  el('error').textContent = message;
  clearTimeout(errorTimer);
  errorTimer = setTimeout(() => {el('error').textContent = '';},3500);
}
async function send(action, fields={}) {
  const before = eventRevision;
  try {
    const result = await api.action({action,...fields});
    if (result && before === eventRevision) render(result);
  } catch { error('操作未完成，请重试'); }
}
function tabButton(tab) {
  const wrapper = document.createElement('div');
  wrapper.className = 'tab';
  const name = document.createElement('button'), close = document.createElement('button');
  name.className = 'name'; name.setAttribute('role','tab'); name.type = 'button';
  name.onclick = () => send('select',{id:tab.id});
  close.type = 'button'; close.className='close'; close.textContent='×';
  close.onclick = () => send('close',{id:tab.id});
  wrapper.addEventListener('auxclick',event => {if (event.button === 1) {event.preventDefault(); send('close',{id:tab.id});}});
  wrapper.append(name,close);
  return wrapper;
}
const nodes = new Map();
function render(next) {
  const changed = state.activeId !== next.activeId;
  state = next;
  const tabs = el('tabs'), ids = new Set(next.tabs.map(t=>t.id));
  for (const [id,node] of nodes) if (!ids.has(id)) {node.remove(); nodes.delete(id);}
  next.tabs.forEach((tab,index) => {
    let node = nodes.get(tab.id);
    if (!node) {node=tabButton(tab); nodes.set(tab.id,node);}
    if (tabs.children[index] !== node) tabs.insertBefore(node,tabs.children[index] || null);
    const active = tab.id === next.activeId, name = tab.title || tab.url || '新标签页';
    node.classList.toggle('selected',active); node.firstChild.textContent=name;
    node.firstChild.title=name; node.firstChild.setAttribute('aria-selected',String(active));
    node.firstChild.tabIndex=active?0:-1; node.lastChild.setAttribute('aria-label','关闭标签页 '+name);
    if (changed && active) node.scrollIntoView({block:'nearest',inline:'nearest'});
  });
  const current=next.tabs.find(t=>t.id===next.activeId);
  if (changed) editing=false;
  if (!editing) el('address').value=current?.url || '';
  el('back').disabled=!next.canGoBack; el('forward').disabled=!next.canGoForward;
  const reload=el('reload'), label=next.loading?'停止加载':'刷新';
  reload.textContent=next.loading?'×':'↻'; reload.title=label;reload.setAttribute('aria-label',label);reload.disabled=!current;
}
function addressFocus() {el('address').focus(); el('address').select();}
function cycle(offset) {
  const n=state.tabs.length;
  if (!n) return;
  const i=state.tabs.findIndex(t=>t.id===state.activeId);
  send('select',{id:state.tabs[(i+n+offset)%n].id});
}
el('new').onclick=()=>send('new');
el('back').onclick=()=>send('back');
el('forward').onclick=()=>send('forward');
el('reload').onclick=()=>send(state.loading?'stop':'reload');
el('address').oninput=()=>{editing=true;};
el('address').onblur=()=>{editing=false;};
el('navigation').onsubmit=event=>{
  event.preventDefault();
  const raw=el('address').value.trim();
  if(!raw) return;
  try {
    const parsed=new URL(/^[a-z][a-z\d+.\-]*:/i.test(raw) && !/^[\w.-]+:\d+(?:[/?#]|$)/.test(raw)?raw:'https://'+raw);
    if (!['http:','https:'].includes(parsed.protocol)||parsed.username||parsed.password) throw Error();
    editing=false; send('navigate',{url:parsed.href});
  } catch {error('请输入有效的 HTTP 或 HTTPS 网址');}
};
document.addEventListener('keydown',event=>{
  const key=event.key.toLowerCase(), mod=event.ctrlKey||event.metaKey;
  let action;
  if(mod&&!event.altKey) {
    if(key==='l') action=addressFocus;
    else if(key==='t') action=()=>send('new');
    else if(key==='w' && state.activeId!=null) action=()=>send('close',{id:state.activeId});
    else if(key==='r') action=()=>send('reload');
    else if(key==='tab') action=()=>cycle(event.shiftKey?-1:1);
    else if(/^[1-9]$/.test(key)) {const tab=state.tabs[key==='9'?state.tabs.length-1:Number(key)-1]; if(tab) action=()=>send('select',{id:tab.id});}
  } else if(event.altKey && ['arrowleft','arrowright'].includes(key)) action=()=>send(key==='arrowleft'?'back':'forward');
  else if(key==='f5') action=()=>send('reload');
  else if(key==='escape') action=()=>{editing=false;render(state);if(state.loading)send('stop');};
  else if(event.target.getAttribute('role')==='tab' && ['arrowleft','arrowright'].includes(key)) action=()=>cycle(key==='arrowleft'?-1:1);
  if(action){event.preventDefault();action();}
});
const unsubscribeFocus=api.onFocusAddress(addressFocus);
const unsubscribe=api.onState(next=>{eventRevision++;render(next);});
window.addEventListener('pagehide',()=>{unsubscribeFocus();unsubscribe();},{once:true});
send('state');
