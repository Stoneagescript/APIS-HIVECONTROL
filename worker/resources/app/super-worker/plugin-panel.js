// All plugin content is rendered as text and native form controls, never HTML or JS.
(()=>{
 const panel=document.createElement('section');panel.id='localPluginsPanel';panel.className='extension';
 const title=document.createElement('h3');title.textContent='Workstation 功能插件';panel.append(title);
 const help=document.createElement('p');help.className='help';help.textContent='把插件放入 APIS 工具包的 Plugins 目录后刷新。插件更新保留独立目录；首次启用或代码改变后需要重新审阅。';panel.append(help);
 const controls=document.createElement('div');controls.className='row';const refresh=document.createElement('button');refresh.textContent='刷新插件';const choose=document.createElement('button');choose.textContent='选择 Workstation';controls.append(refresh,choose);panel.append(controls);
 const location=document.createElement('p');location.className='help';const list=document.createElement('div');panel.append(location,list);document.querySelector('#extensionsPanel').append(panel);
 const status=document.createElement('p');status.setAttribute('role','status');panel.append(status);
 let working=false;
 function render(data){location.textContent=data.root;list.replaceChildren();if(!data.plugins.length){const empty=document.createElement('p');empty.textContent='尚未发现插件。请使用 APIS 工具包的开发指南或示例。';list.append(empty);}
  for(const plugin of data.plugins){const card=document.createElement('div');card.className='card';const h=document.createElement('h3');h.textContent=plugin.name+' '+(plugin.version||'');card.append(h);const desc=document.createElement('p');desc.textContent=plugin.error||plugin.description||'';card.append(desc);
   if(!plugin.error){const toggle=document.createElement('button');toggle.textContent=plugin.enabled?'停用':'审阅并启用';toggle.onclick=async()=>{try{render(await call('plugin-enable',{id:plugin.id,hash:plugin.hash,enabled:!plugin.enabled}));}catch(e){status.textContent=e.message;}};card.append(toggle);
    for(const action of plugin.actions){const form=document.createElement('form');form.style.marginTop='16px';const heading=document.createElement('h4');heading.textContent=action.label;form.append(heading);
     for(const field of action.inputs||[]){const label=document.createElement('label');label.append(document.createTextNode(field.label));const input=document.createElement(field.type==='select'?'select':field.type==='textarea'?'textarea':'input');input.name=field.id;input.required=!!field.required;input.disabled=!plugin.enabled;if(input.tagName==='INPUT')input.type=field.type==='number'?'number':field.type==='checkbox'?'checkbox':'text';if(field.type==='select')for(const value of field.options){const option=document.createElement('option');option.value=value;option.textContent=value;input.append(option);}if(field.type==='text'||field.type==='textarea')input.maxLength=8192;label.append(input);form.append(label);}
     const run=document.createElement('button');run.type='submit';run.textContent='运行 '+action.label;run.disabled=!plugin.enabled;const result=document.createElement('pre');result.style.whiteSpace='pre-wrap';result.style.maxHeight='320px';result.style.overflow='auto';result.setAttribute('role','status');form.append(run,result);
     form.onsubmit=async e=>{e.preventDefault();if(working)return;working=true;run.disabled=true;run.textContent='运行中…';result.textContent='';const values={};for(const field of action.inputs||[]){const input=form.elements[field.id];if(field.type==='checkbox')values[field.id]=input.checked;else if(input.value!==''||field.required)values[field.id]=field.type==='number'?Number(input.value):input.value;}
      try{const reply=await call('plugin-run',{id:plugin.id,actionId:action.id,values,accountId:state.selectedId||undefined});result.textContent=JSON.stringify(reply,null,2);}catch(error){result.textContent=error.message;}finally{working=false;run.disabled=false;run.textContent='运行 '+action.label;}};card.append(form);
    }
   }list.append(card);
  }
 }
 async function load(){if(working){status.textContent='请等待当前插件执行完成。';return;}try{status.textContent='正在读取插件…';render(await call('plugin-list'));status.textContent='插件列表已更新';}catch(e){status.textContent=e.message;}}
 refresh.onclick=load;choose.onclick=async()=>{if(working)return;try{render(await call('plugin-workstation'));}catch(e){status.textContent=e.message;}};
 document.addEventListener('apis-workspace-changed',()=>{if(document.querySelector('#workspace').dataset.view==='extensions')load();});load();
})();
