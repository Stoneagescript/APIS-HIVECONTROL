// A local misclick guard, not authentication. Only the trusted shell has this IPC.
const accountDeleteDialog=document.createElement('dialog');accountDeleteDialog.id='accountDeleteDialog';
accountDeleteDialog.setAttribute('aria-labelledby','accountDeleteTitle');
accountDeleteDialog.innerHTML=`<form id="accountDeleteForm"><h2 id="accountDeleteTitle">确认删除账号</h2><p id="accountDeleteSummary"></p><ul id="accountDeleteTargets"></ul><p class="help">仅删除本机 APIS 账号记录，不会注销平台账号。历史备份和浏览器缓存不在本次清理范围内。</p><label for="accountDeletePassword">输入 admin 确认（仅防误触）</label><input id="accountDeletePassword" type="password" autocomplete="off" required placeholder="admin"><p id="accountDeleteError" role="alert"></p><div class="row"><button id="accountDeleteCancel" type="button">取消</button><button id="accountDeleteConfirm" class="danger" type="submit" disabled>确认删除</button></div></form>`;
document.body.append(accountDeleteDialog);
directoryStyle.textContent+=` .directory-selection{margin:12px 0;gap:12px}.directory-selection label,.directory-account h3 label{display:flex;align-items:center;gap:8px}.directory-selection input,.directory-account h3 input{width:auto;accent-color:#edbf61}#accountDeleteDialog{width:min(520px,85vw);max-height:85vh;border:1px solid #53617b;border-radius:18px;background:#142035;color:#e7edf7;padding:24px}#accountDeleteDialog::backdrop{background:#040915b3;backdrop-filter:blur(5px)}#accountDeleteTargets{max-height:220px;overflow:auto;padding-left:22px;overflow-wrap:anywhere}#accountDeletePassword{display:block;width:100%;box-sizing:border-box;margin:12px 0;padding:12px;background:#0d1628;color:#fff;border:1px solid #61718a;border-radius:8px}#accountDeleteError{color:#ffb1b1;min-height:1.5em}.directory-account .danger,#directoryDeleteSelected,#accountDeleteConfirm{color:#ffc0c0;border-color:#9a555b}`;
let accountDeleteTargets=[],accountDeleteSubmitting=false;
function openAccountDelete(ids){
 if(accountDeleteDialog.open||accountDeleteSubmitting)return;
 const rows=ids.map(id=>state.accounts.find(a=>a.id===id)).filter(Boolean);if(!rows.length)return;
 accountDeleteTargets=rows.map(a=>({id:a.id,revision:a.revision||1}));
 $('#accountDeleteForm').reset();$('#accountDeleteConfirm').disabled=true;$('#accountDeleteError').textContent='';
 $('#accountDeleteSummary').textContent=`将删除以下 ${rows.length} 个账号，请核对清单：`;
 $('#accountDeleteTargets').innerHTML=rows.map(a=>`<li>${esc(a.name)} · ${esc(APIS_PLATFORMS[a.platform]?.label||a.platform)}${a.expectedUsername?' · '+esc(a.expectedUsername):''} · ${esc(a.id.slice(0,8))}</li>`).join('');
 accountDeleteDialog.showModal();$('#accountDeleteCancel').focus();
}
$('#accountDeletePassword').oninput=()=>{$('#accountDeleteConfirm').disabled=accountDeleteSubmitting||$('#accountDeletePassword').value!=='admin';$('#accountDeleteError').textContent='';};
function closeAccountDelete(){$('#accountDeletePassword').value='';accountDeleteTargets=[];accountDeleteDialog.close();}
$('#accountDeleteCancel').onclick=()=>{if(!accountDeleteSubmitting)closeAccountDelete();};
accountDeleteDialog.addEventListener('cancel',e=>{if(accountDeleteSubmitting)e.preventDefault();});
accountDeleteDialog.addEventListener('close',()=>{if(!accountDeleteDialog.open){$('#accountDeletePassword').value='';accountDeleteTargets=[];}});
$('#accountDeleteForm').onsubmit=async e=>{
 e.preventDefault();if(accountDeleteSubmitting)return;
 const password=$('#accountDeletePassword').value;if(password!=='admin'){$('#accountDeleteError').textContent='确认密码错误，请输入 admin';return;}
 accountDeleteSubmitting=true;$('#accountDeleteConfirm').disabled=true;$('#accountDeleteCancel').disabled=true;
 try{
  const result=await call('account-delete',{accounts:accountDeleteTargets.map(a=>({...a})),password});
  for(const id of result.removed)directorySelected.delete(id);
  closeAccountDelete();render(await call('state'));directoryKey='';refreshDirectory();message(`已删除 ${result.count} 个本机账号。`);
 }catch(error){$('#accountDeleteError').textContent=error.message;}
 finally{accountDeleteSubmitting=false;$('#accountDeleteCancel').disabled=false;$('#accountDeleteConfirm').disabled=$('#accountDeletePassword').value!=='admin';}
};
$('#directoryRows').addEventListener('change',e=>{const input=e.target.closest('[data-select-account]');if(!input)return;input.checked?directorySelected.add(input.dataset.selectAccount):directorySelected.delete(input.dataset.selectAccount);refreshDirectory();});
$('#directorySelectAll').onchange=e=>{for(const id of directoryVisible)e.target.checked?directorySelected.add(id):directorySelected.delete(id);refreshDirectory();};
$('#directoryClearSelection').onclick=()=>{directorySelected.clear();refreshDirectory();};
$('#directoryDeleteSelected').onclick=()=>openAccountDelete([...directorySelected]);
