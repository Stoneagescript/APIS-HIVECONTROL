'use strict';
// Keep the original controls, event handlers and form ownership intact.
(()=>{
  const byId=id=>document.getElementById(id);
  const create=(tag,text,cls)=>Object.assign(document.createElement(tag),{textContent:text||'',className:cls||''});
  const form=byId('newForm'),fields=form.elements,workspace=byId('workspace');
  const grid=form.closest('.grid'),side=byId('accounts').parentElement;
  const label=key=>fields[key].closest('label');
  const fold=(title,id)=>{
    const details=create('details',null,'extension disclosure');
    details.id=id;details.append(create('summary',title));
    return details;
  };
  const intro=workspace.querySelector(':scope>.intro');
  intro.querySelector('p').textContent='每个账号独立保存登录状态、代理与网站数据。';
  grid.classList.add('accountLayout');
  side.classList.add('accountSide');
  side.querySelector('h2').remove();
  byId('accounts').remove();
  const nodes=byId('nodeForm').closest('details');
  nodes.open=false;
  const network=byId('networkInfo').closest('details');
  const mode=label('mode'),saver=label('dataSaver'),zone=label('timezonePolicy');
  const browser=fold('浏览器与加载设置','browserSettings');
  mode.before(browser);
  browser.append(mode,mode.nextElementSibling,saver,saver.nextElementSibling,zone,zone.nextElementSibling);
  const proxy=label('proxyUrl'),direct=label('direct');
  const manual=fold('手动设置连接','manualConnection');
  proxy.before(manual);
  manual.append(proxy,byId('proxyPreview'),label('upstreamMode'),direct,direct.nextElementSibling);
  const security=fields.privacyMode.closest('details');
  security.before(browser);
  security.querySelector('summary').textContent='隐私保护';
  // Keep actionable warnings next to the controls. Only static help moves.
  const explain=(panel,title,hint)=>{
    const paragraphs=panel.querySelectorAll(':scope>p.help:not([id]):not([role])');
    if(!paragraphs.length)return;
    const brief=create('p',hint,'help settingsHint');
    const more=create('details',null,'settingsHelp');
    more.append(create('summary',title),...paragraphs);
    panel.append(brief,more);
  };
  explain(manual,'连接方式说明','选择已保存的节点后，会使用该节点的设置。编辑账号时，代理链接留空会保留原出口。');
  explain(browser,'加载方式与时区说明','抖音始终全量加载。其他网站需要扫码或图片验证时，请关闭省流并刷新网页。');
  explain(security,'保护范围与限制','开启后仍保留登录状态。地图、在线特效和部分编辑器可能受影响。更改后重新打开账号生效。');
  const info=fold('浏览器版本与说明','browserInfo');
  const footer=byId('sessionHelp');
  info.append(byId('engineInfo'));
  if(footer)info.append(footer);
  network.after(info);
  const row=create('div',null,'identityFields');
  label('name').before(row);
  row.append(label('name'),label('platform'));
  label('name').firstChild.textContent='账号名称';
  label('name').querySelector('input').placeholder='输入账号名称';
  label('nodeId').firstChild.textContent='代理节点';
  const connection=create('div',null,'connectionFields');
  label('startURL').before(connection);
  connection.append(label('startURL'),label('nodeId'));
  fields.startURL.placeholder='可留空';
  // Keep import and validation in the ordinary tab order, above the action.
  const imported=fields.cookies.closest('details');
  manual.before(imported);
  const footerRow=create('div',null,'saveEnvironment');
  const openLabel=label('openAfterSave');
  openLabel.title=openLabel.textContent.trim();
  openLabel.lastChild.textContent=' 添加后立即打开';
  fields.openAfterSave.setAttribute('aria-description',openLabel.title);
  manual.before(footerRow);
  footerRow.append(openLabel,byId('cancelEdit'),form.querySelector('button[type=submit]'));
  // Controls further down the page must not scroll behind the fixed tab bar.
  const reveal=target=>{
    const rect=target.getBoundingClientRect();
    if(rect.width && (rect.top<document.querySelector('.top').getBoundingClientRect().bottom+8 ||
        rect.bottom>innerHeight-8))target.scrollIntoView({block:'center',inline:'nearest'});
  };
  grid.addEventListener('focusin',event=>requestAnimationFrame(()=>{
    if(document.activeElement===event.target)reveal(event.target);
  }));
  const badge=(details,text)=>{
    const summary=details.querySelector('summary');
    let note=summary.querySelector('small');
    if(!note){note=create('small');summary.append(note);}
    note.textContent=text;
  };
  const refresh=()=>{
    badge(browser,fields.dataSaver.checked&&!fields.dataSaver.disabled?'轻量省流':'全量加载');
    badge(manual,fields.nodeId.value?'使用节点设置':fields.direct.checked?'直接访问':
      fields.proxyUrl.value?'自定义代理':byId('cancelEdit').hidden?'系统代理':'保留原出口');
    badge(security,fields.privacyMode.value==='off'?'已关闭':fields.privacyMode.value==='on'?'已开启':'默认开启');
    badge(nodes,byId('monitorToggle').textContent.includes('停止')?'监控中':'');
    badge(network,byId('networkToggle').textContent.includes('停止')?'记录中':'');
  };
  for(const type of ['input','change','reset'])form.addEventListener(type,()=>queueMicrotask(refresh));
  form.addEventListener('invalid',event=>{
    const parent=event.target.closest('details');
    if(parent&&!parent.hidden)parent.open=true;
  },true);
  // Keep the same shortcut at every window size. It
  // lives outside the form and points at the existing, stateful controls.
  const title=byId('formTitle'),head=create('div',null,'environmentHeading');
  const jump=create('select',null,'settingsJump');
  jump.setAttribute('aria-label','跳转到更多设置');
  const placeholder=new Option('更多设置','',true,true);
  placeholder.disabled=true;
  jump.add(placeholder);
  const groups=[manual,browser,security];
  let openedFromJump=null;
  groups.forEach((group,index)=>{
    group.addEventListener('toggle',event=>{
      if(openedFromJump===group&&event.target===group&&!group.open)openedFromJump=null;
    });
    const caption=group.querySelector('summary').firstChild.textContent.trim();
    jump.add(new Option(caption,String(index)));
    const back=create('button','↑ 返回基本设置','backToBasics');
    back.type='button';
    back.addEventListener('click',()=>{
      if(openedFromJump===group)openedFromJump=null;
      group.open=false;
      const first=jump.checkVisibility()?jump:fields.name;
      first.focus({preventScroll:true});
      head.scrollIntoView({block:'start',inline:'nearest'});
    });
    group.append(back);
  });
  jump.addEventListener('change',()=>{
    const group=groups[jump.value];
    jump.selectedIndex=0;
    if(!group||group.hidden)return;
    // Only auto-close a group opened here. A manually expanded panel or
    // one with a validation error must stay available when jumping elsewhere.
    if(openedFromJump!==group){
      if(openedFromJump&&!openedFromJump.querySelector(':invalid'))openedFromJump.open=false;
      openedFromJump=group.open?null:group;
    }
    group.open=true;
    const summary=group.querySelector('summary');
    summary.focus({preventScroll:true});
    // Include the preceding collapsed headings if the whole selection fits.
    const room=innerHeight-document.querySelector('.top').getBoundingClientRect().bottom-30;
    const first=groups.slice(0,groups.indexOf(group)+1).find(item=>
      !item.hidden&&group.getBoundingClientRect().bottom-item.getBoundingClientRect().top<=room);
    (first?.querySelector('summary')||summary).scrollIntoView({block:'start',inline:'nearest'});
  });
  title.before(head);
  head.append(title,jump);
  window.apis.onState(()=>queueMicrotask(refresh));
  document.addEventListener('apis-workspace-changed',()=>queueMicrotask(refresh));
  refresh();
  const style=create('style');
  style.textContent=`
    #workspace[data-view=dashboard]{max-width:1160px;padding:28px clamp(22px,3vw,44px) 42px}
    #workspace>.intro h1{font-size:25px;line-height:1.35;margin:0 0 6px}
    #workspace>.intro p{margin:0}
    #workspace>.intro .pill{padding:8px 14px}
    #workspace .accountLayout{grid-template-columns:minmax(0,1.15fr) minmax(320px,1fr);align-items:start;gap:26px;margin-top:26px}
    .accountLayout>.panel{min-width:0;padding:26px 28px;background:#162135;border:1px solid #2c3d55;box-shadow:none}
    .accountLayout h2{margin:0 0 20px}
    .accountLayout .environmentHeading{display:flex;align-items:center;justify-content:space-between;gap:16px;margin:0 0 20px}
    .accountLayout .environmentHeading h2{margin:0}
    .accountLayout .settingsJump{display:block;flex:none;max-width:46%;width:116px;height:34px;margin:0;padding:4px 8px;background:#1d2d44;color:#deebfa;border:1px solid #394d68;border-radius:8px;font-size:14px;cursor:pointer}
    .accountLayout .settingsJump:hover{border-color:#9eb0c8}
    .accountLayout .settingsJump:focus-visible{outline:2px solid #eabb64;outline-offset:3px}
    #workspace[data-view=dashboard] .accountSide.fitsScreen{position:sticky;top:calc(var(--chrome-height,78px) + 18px)}
    .accountLayout .backToBasics{display:block;width:fit-content;margin:14px 0 0 auto;padding:6px 8px;border:0;background:none;color:#b9d5f5;font-size:13px}
    .accountLayout .backToBasics:hover{color:#ffda8e;background:#203049}
    .accountLayout .environmentHeading{scroll-margin-top:calc(var(--chrome-height,78px) + 26px)}
    .accountLayout .identityFields{display:grid;grid-template-columns:minmax(0,1.2fr) minmax(0,1fr);gap:16px}
    .accountLayout label{margin-top:18px;font-size:14px}
    .accountLayout .identityFields label{margin:0;min-width:0}
    .accountLayout .connectionFields label{min-width:0}
    .accountLayout .connectionFields select{width:100%;text-overflow:ellipsis}
    .accountLayout :is(summary,input,select,textarea,button){scroll-margin-block:calc(var(--chrome-height,78px) + 12px) 16px}
    .accountLayout :is(summary,button):focus-visible{outline:2px solid #eabb64;outline-offset:3px;border-radius:6px}
    .accountLayout label>input:not([type=checkbox]),.accountLayout label>select{height:40px;min-width:0;border-radius:8px}
    .accountLayout #loginHint{margin:8px 0 0;line-height:1.65}
    .accountLayout .help{color:#99afc9;font-size:12px;overflow-wrap:anywhere}
    .accountLayout .settingsHint{margin:12px 0 6px;line-height:1.75;color:#b8c9dd}
    .accountLayout .settingsHelp{margin:0;padding:0;border:0;background:transparent}
    .accountLayout .settingsHelp>summary{display:flex;align-items:center;gap:10px;cursor:pointer;list-style:none;width:fit-content;padding:9px 4px 9px 2px;font-size:13px;color:#b9d5f5}
    .accountLayout .settingsHelp>summary:hover{color:#ffda8e}
    .accountLayout .settingsHelp>summary:before{content:'';width:6px;height:6px;border:solid currentColor;border-width:0 1.5px 1.5px 0;transform:rotate(-45deg)}
    .accountLayout .settingsHelp[open]>summary:before{transform:rotate(45deg);margin-top:-3px}
    .accountLayout .settingsHelp>p.help{padding:0 0 0 14px;border-left:2px solid #425772;line-height:1.8;margin:8px 0 14px}
    .accountLayout details.extension{border:0;border-top:1px solid #304058;background:transparent;padding:0;margin:0;border-radius:0}
    #newForm>details.extension:first-of-type{margin-top:20px}
    .accountLayout #manualConnection{margin-top:20px}
    .accountLayout .extension[open]{padding-bottom:18px}
    .accountLayout details.extension>summary{display:flex;align-items:center;gap:12px;list-style:none;padding:14px 2px;font-weight:500;font-size:14px;color:#deebfa}
    .accountLayout details.extension>summary:after{content:'';display:inline-block;width:7px;height:7px;flex:none;border:solid #99aec7;border-width:0 1.5px 1.5px 0;transform:rotate(45deg);margin:-4px 4px 0 0}
    .accountLayout details[open].extension>summary:after{transform:rotate(-135deg);margin-top:4px}
    .accountLayout details.extension>summary:hover{color:#ffda8e}
    .accountLayout summary small{font-size:12px;color:#9db0c8;margin-left:auto;font-weight:400}
    .accountLayout #browserInfo>summary:after{margin-left:auto}
    .accountLayout .extension[open]>summary+label{margin-top:0}
    .accountLayout .saveEnvironment{display:flex;align-items:center;gap:12px;flex-wrap:wrap;padding-top:22px}
    .accountLayout .saveEnvironment label{margin:0 auto 0 0;font-size:13px}
    .accountLayout .saveEnvironment .submit{height:42px;width:auto;min-width:132px;margin:0;padding-inline:20px}
    @media(max-height:760px){
      #workspace[data-view=dashboard]{padding-top:20px}
      #workspace .accountLayout{margin-top:20px}
      .accountLayout .connectionFields{display:grid;grid-template-columns:minmax(0,1.2fr) minmax(0,1fr);gap:16px}
      #workspace>.intro>div:first-child{display:flex;align-items:baseline;flex-wrap:wrap;gap:8px 18px}
      #workspace>.intro h1{margin-bottom:0}
    }
    @media(max-width:995px){#workspace .accountLayout{gap:18px;grid-template-columns:minmax(0,1.12fr) minmax(0,1fr)}.accountLayout>.panel{padding:22px}.accountLayout .identityFields,.accountLayout .connectionFields{gap:12px}}
  `;
  document.head.append(style);
})();
