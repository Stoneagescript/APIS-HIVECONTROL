(() => {
 'use strict';
 const KEY='apis.dragon-intro.v1.played';
 let stage=null,timer=null,previousFocus=null;
 const reduced=()=>matchMedia('(prefers-reduced-motion: reduce)').matches;
 function finish(){
  clearTimeout(timer);
  if(!stage)return;
  const old=stage;stage=null;
  old.close();old.remove();
  if(previousFocus?.isConnected)previousFocus.focus({preventScroll:true});
  previousFocus=null;
 }
 function play(){
  if(stage)return;
  previousFocus=document.activeElement;
  stage=document.createElement('dialog');stage.id='apisDragonIntro';
  stage.setAttribute('aria-label','APIS 龙娘开场');
  stage.innerHTML='<div class="dragon-rake" aria-hidden="true"></div><div class="dragon-word" aria-hidden="true">APIS</div><div class="dragon-portrait"><img alt="银发黑角的龙娘，身穿红黑外套，抬手迎接你" draggable="false"></div><div class="dragon-slash" aria-hidden="true"></div><div class="dragon-copy"><span class="dragon-sign">龙娘 · 到场</span><h1>轮到我们<br>登场了。</h1><p>准备好，把想法变成作品。</p></div><div class="dragon-footer"><span>APIS / 创作现场</span><button type="button" autofocus>进入工作台 <span>↵ / Esc</span></button></div><div class="dragon-progress" aria-hidden="true"></div>';
  stage.querySelector('img').src="dragon-mascot.png";
  stage.addEventListener('cancel',e=>{e.preventDefault();finish();});
  stage.addEventListener('keydown',e=>{if(e.key==='Enter'||e.key==='Escape'){e.preventDefault();e.stopPropagation();finish();}},true);
  stage.addEventListener('click',finish);
  stage.querySelector('img').addEventListener('error',finish,{once:true});
  document.body.append(stage);
  stage.showModal();
  timer=setTimeout(finish,reduced()?1100:4200);
 }
 function mark(){try{sessionStorage.setItem(KEY,'1');}catch{}}
 function played(){try{return sessionStorage.getItem(KEY)==='1';}catch{return false;}}
 async function start(){
  if(played())return;
  mark();
  // A UI hot reload must not interrupt an account window or an in-flight task.
  if(window.apis){
   try{
    const s=await Promise.race([window.apis.call('state'),new Promise((_,reject)=>setTimeout(()=>reject(Error('state_timeout')),1200))]);
    if(s.accounts?.some(a=>a.active||a.busy||a.hive_owner))return;
   }catch{return;}
  }
  play();
 }
 // A replay is explicit and keeps native account windows untouched.
 window.APISDragonIntro=Object.freeze({play,finish,get active(){return !!stage;}});
 function addReplay(){
  const nav=document.querySelector('.bold-command-menu nav');
  if(!nav||document.querySelector('#dragonIntroReplay'))return;
  const b=document.createElement('button');b.id='dragonIntroReplay';b.textContent='龙娘开场';
  b.onclick=async()=>{
   try{const s=await window.apis.call('state');if(s.accounts?.some(a=>a.active||a.busy||a.hive_owner)){b.textContent='关闭账号窗口后可重播';setTimeout(()=>b.textContent='龙娘开场',2200);return;}}catch{return;}
   b.closest('details')?.removeAttribute('open');play();
  };
  nav.append(b);
 }
 Promise.resolve(window.APISStudioReady).then(addReplay).catch(()=>{});
 if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',start,{once:true});else start();
})();
