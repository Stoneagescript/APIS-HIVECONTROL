"""Explicit same-parent continuation; never changes APIS ownership or replay state."""
import argparse,datetime as dt,hashlib,json,os,socket,subprocess,sys,uuid,re,sqlite3,urllib.parse
from pathlib import Path

def load(p):return json.loads(Path(p).read_text('utf-8-sig'))
def sha(p):return hashlib.sha256(Path(p).read_bytes()).hexdigest()
def future(value):return dt.datetime.fromisoformat(value.replace('Z','+00:00'))>dt.datetime.now(dt.timezone.utc)
def identity_marker(live):
 m=live.get('evidence')or{}
 assert m.get('reason')=='cookie_identity_changed' and m.get('at') and m.get('identity')=='verification_required','identity_marker_missing'
 return {k:m[k]for k in ['at','reason','identity']}

def confirm_pending_identity(ref,job,session,live,initial=False,source_publication_id=None):
 assert sha(ref['path'])==ref['sha256'],'identity_manifest_changed'
 proof=load(ref['path']);assert proof['source_publication_id']==(source_publication_id or job['publication_id']),'identity_source_publication_changed';art=proof['artifacts']
 def artifact(name,binary=False):
  item=art[name];assert sha(item['path'])==item['sha256'],'identity_artifact_changed:'+name
  return Path(item['path']).read_bytes()if binary else load(item['path'])
 account=artifact('live_account');binding=job['binding'];owner=live.get('hive_owner')or{}
 assert account['id']==live['id']==binding['account_id'] and account['revision']==live['revision']==binding['expected_revision'],'identity_revision_changed'
 assert account['proxyLabel']==live['proxyLabel']==binding['proxy_label'] and account.get('hive_owner')==owner,'identity_owner_or_route_changed'
 assert owner.get('principal_id')==session['principal'] and owner.get('task_id')==(session.get('execution_task_id')or session['task']) and owner.get('epoch')==session.get('execution_epoch',1),'identity_execution_changed'
 assert identity_marker(account)==identity_marker(live),'identity_marker_changed'
 assert not any(live.get(k)for k in ['automationPaused','loginPending']),'verification_not_cleared'
 read=artifact('read_receipt');rc=artifact('read_command');shot=artifact('screenshot_receipt');sc=artifact('screenshot_command');png=artifact('png',True);artifact('journal',True)
 for command,receipt,op in [(rc,read,'page.read'),(sc,shot,'page.screenshot')]:
  assert command.get('operation')==op and command.get('request_id')==receipt.get('request_id') and receipt.get('status')=='completed','identity_request_not_completed'
  assert command.get('worker_id','').upper()==binding['worker'].upper() and command.get('account_id')==binding['account_id'] and command.get('binding_revision')==binding['expected_revision'],'identity_command_binding_changed'
  assert command.get('task_id')==owner['task_id'] and command.get('epoch')==owner['epoch'],'identity_command_owner_changed'
 assert not any(x in read['result'].get('text','')for x in ['请输入短信验证码','使用原设备扫码','安全验证','扫码登录','拖动滑块']),'identity_read_has_verification'
 url=urllib.parse.urlsplit(read['result']['url']);assert url.hostname=='creator.douyin.com'and url.path=='/creator-micro/home','not_creator_self_home'
 uids=set(re.findall(r'(?m)^[ \t]*抖音号[：: \t]+([^\s]+)',read['result'].get('text','')));assert uids=={str(binding['platform_uid'])},'actual_UID_mismatch'
 assert shot['result'].get('bytes')==len(png) and art['png'].get('original_path',art['png']['path'])==shot['result']['path'],'identity_PNG_source_mismatch'
 dbp=Path(art['journal']['path']);con=sqlite3.connect(dbp.resolve().as_uri()+'?mode=ro',uri=True)
 try:events=[json.loads(r[0])for r in con.execute('select payload from events where publication_id=?',(proof['source_publication_id'],))]
 finally:con.close()
 times=[]
 for command,receipt in [(rc,read),(sc,shot)]:
  rid=command['request_id'];assert any(e.get('request_id')==rid and e.get('operation')==command['operation'] and e.get('receipt')==receipt for e in events),'identity_receipt_not_in_original_journal'
  intents=[e['at']for e in events if e.get('request_id')==rid and e.get('operation')==command['operation']and e.get('intent')];assert len(intents)==1,'identity_source_timestamp_missing';times.append(dt.datetime.fromisoformat(intents[0].replace('Z','+00:00')))
 assert 0<=(times[1]-times[0]).total_seconds()<=120,'identity_capture_context_mismatch'
 if initial:assert all(0<=(dt.datetime.now(dt.timezone.utc)-x).total_seconds()<=300 for x in times),'identity_capture_stale'
 return {'manifest':ref,'actual_read_uid':next(iter(uids)),'identity_marker':identity_marker(live),'account_id':live['id'],'revision':live['revision'],'original_owner':owner,'read_request_id':rc['request_id'],'screenshot_request_id':sc['request_id'],'source_publication_id':proof['source_publication_id']}

def validate(session,job,live,policy):
 ref=session['window_continuation'];p=Path(ref['path']);assert sha(p)==ref['sha256'],'handoff_changed';h=load(p);first=h['first_job'];owner=h['live_account']['hive_owner'];scope=load(session['scope_reference']);bind=job['binding'];pub=job['publication_id']
 assert h['schema_version']==1 and first['state']=='submitted' and first.get('submit_request_id'),'first_not_submitted'
 assert h['actual_submit_receipt']['status']=='completed' and h['actual_submit_receipt']['result']==first['receipt'],'first_receipt_missing'
 assert '/content/manage' in h['management_page'].get('url',''),'first_management_not_confirmed'
 assert first['publication_id']!=pub and job.get('state') not in ('unknown','submission_intent','submitted','user_reported_published') and not job.get('submit_request_id'),'unknown_or_existing_second_submission'
 assert first['binding']==bind,'binding_or_identity_changed'
 assert session['borrowed_credential'] is True and session['task']=='batch-'+pub,'original_publication_task_changed'
 assert session['principal']==h['principal_id']==scope['principal_id']==owner['principal_id'],'parent_changed'
 assert sha(h['scope_reference'])==h['scope_sha256'] and h['scope_reference']==session['scope_reference'],'original_scope_changed'
 assert future(scope['expiresAt']) and {first['publication_id'],pub}==set(scope['publications']) and scope['accounts']==[bind['account_id']],'scope_not_exact_pair_or_expired'
 assert session['execution_task_id']==h['execution_task_id']==owner['task_id'] and session['execution_epoch']==h['execution_epoch']==owner['epoch'],'execution_owner_changed'
 assert live['id']==bind['account_id'] and live['revision']==bind['expected_revision'] and live['proxyLabel']==bind['proxy_label'],'live_binding_changed'
 assert live.get('active') and not any(live.get(k)for k in ['busy','opening','automationPaused','loginPending']),'live_not_usable'
 assert live.get('hive_owner')==owner,'foreign_owner_or_epoch'
 if policy is None:return h,None
 g=next(x for x in policy['grants']if x['id']==session['execution_grant']['id']);assert g==session['execution_grant'],'grant_changed'
 assert not g.get('revoked') and future(g['expiresAt']) and g['principal_id']==session['principal'] and g['task_id']==owner['task_id'] and g['accounts']==[bind['account_id']],'grant_binding_or_expiry'
 assert pub in g['publication_ids'] and set(g['publication_ids'])<={first['publication_id'],pub},'wrong_publication_grant'
 assert {'page.read','page.click','page.fill','page.press','publish.upload','publish.submit_once'}<=set(g['operations']),'grant_operations_missing'
 return h,g

def capture_evidence(job,session,scope,page,live,events,identity_confirmation=None):
 assert job['state']=='submitted' and job.get('submit_request_id'),'original_successful_submit_required'
 assert future(scope['expiresAt']) and scope['principal_id']==session['principal'],'expired_or_changed_parent'
 assert '/content/manage' in page.get('url',''),'management_page_required'
 owner=live.get('hive_owner')or{};binding=job['binding']
 assert live.get('active') and not any(live.get(k)for k in ['busy','opening','automationPaused','loginPending']),'verification_or_unusable_window'
 identity_info=None
 assert owner=={'principal_id':session['principal'],'task_id':session['task'],'epoch':1},'original_owner_required'
 assert live['id']==binding['account_id'] and live['revision']==binding['expected_revision'] and live['proxyLabel']==binding['proxy_label'],'live_binding_changed'
 found=[e['receipt']for e in events if e.get('operation')=='publish.submit_once'and e.get('request_id')==job['submit_request_id']and e.get('receipt',{}).get('status')=='completed']
 assert len(found)==1 and found[0]['result']==job['receipt'],'actual_completed_submit_receipt_required'
 assert job['receipt'].get('side_effect_state')=='submission_attempted','submission_unknown'
 return {'identity_confirmation':identity_info,'schema_version':1,'created_at':dt.datetime.now(dt.timezone.utc).isoformat(),'first_job':job,'actual_submit_receipt':found[0],'management_page':page,'live_account':live,'principal_id':session['principal'],'execution_task_id':owner['task_id'],'execution_epoch':owner['epoch'],'scope_reference':session['scope_reference'],'scope_sha256':sha(session['scope_reference']),'source_publication_task_id':session['task']}

def main():
 q=argparse.ArgumentParser();q.add_argument('--out',required=True);q.add_argument('--account',required=True);q.add_argument('--handoff');q.add_argument('--handoff-sha256');q.add_argument('--apis-root',required=True);q.add_argument('--execute',action='store_true');q.add_argument('--manager-authorized',action='store_true');q.add_argument('--grant-id');q.add_argument('--capture',action='store_true');q.add_argument('--identity-confirmation');q.add_argument('--identity-confirmation-sha256');a=q.parse_args()
 O=Path(a.out);R=Path(a.apis_root);P=Path(__file__).parent;import importlib.util
 spec=importlib.util.spec_from_file_location('b',P/'douyin-sql-batch.py');b=importlib.util.module_from_spec(spec);spec.loader.exec_module(b)
 with b.db(O)as c:jobs=[json.loads(r[0])for r in c.execute('select payload from jobs where account=?',(a.account,))]
 assert len(jobs)==1;j=jobs[0];assert socket.gethostname().upper()==j['binding']['worker'].upper(),'wrong_actual_worker'
 if a.capture:
  sp=O/(a.account+'-session.json');session=load(sp);scope=load(session['scope_reference']);assert future(scope['expiresAt']) and session['borrowed_credential'] is True and session['task']=='batch-'+j['publication_id']
  ap=b.APIS(a.apis_root,O,j);page=ap.read();live=ap.account()
  with b.db(O)as c:events=[json.loads(r[0])for r in c.execute('select payload from events where publication_id=?',(j['publication_id'],))]
  ref={'path':a.identity_confirmation,'sha256':a.identity_confirmation_sha256}if a.identity_confirmation else None;h=capture_evidence(j,session,scope,page,live,events,ref);target=O/'keep-open-handoff.json'
  if a.execute:
   if target.exists():assert load(target)['first_job']['submit_request_id']==j['submit_request_id'],'existing_handoff_conflict'
   else:b.write(target,h)
   j.update(window_preserved=True,official_close=None,continuation_handoff=str(target),continuation_handoff_sha256=sha(target),keep_open_after_management=True);b.state(O,j)
  print(json.dumps({'captured':a.execute,'path':str(target),'sha256':sha(target)if target.exists()else None,'publish_operations':0}));return
 assert a.handoff and a.handoff_sha256,'handoff_arguments_required'
 assert not j.get('upload_request_id')and not j.get('submit_request_id')and j['state']=='ready','original_activity_preserved'
 sp=O/(a.account+'-session.json');s=load(sp);assert 'window_continuation'not in s,'original_continuation_preserved';assert sha(a.handoff)==a.handoff_sha256;h=load(a.handoff);scope=load(s['scope_reference']);assert s['principal']==h['principal_id'] and future(scope['expiresAt'])
 sys.path.insert(0,str(R/'resources/app/super-worker'));from agent_bridge import APISClient
 client=APISClient(R/'data',credential_file=s['token'],timeout=30);r=client.call('status');assert r['status']=='completed';live=next(x for x in r['result']['accounts']if x['id']==j['binding']['account_id']);assert live['hive_owner']==h['live_account']['hive_owner']
 def admin(op,x):
  z=subprocess.run([str(R/'APIS.exe'),str(R/'resources/app/super-worker/security-admin.cjs'),str(R/'data'),op],input=json.dumps(x).encode(),capture_output=True,env=dict(os.environ,ELECTRON_RUN_AS_NODE='1'),timeout=30);assert not z.returncode,'official_admin_rejected';return json.loads(z.stdout)
 status=client.call('publish.status',request_id=uuid.uuid4().hex,task_id=h['execution_task_id'],epoch=h['execution_epoch'],account_id=j['binding']['account_id'],binding_revision=live['revision'],args={'publication_id':j['publication_id']});b.write(O/'continuation-publication-status.json',status);assert status['status']=='completed' and status['result'].get('side_effect_state')=='not_started','original_publication_unknown_or_started'
 preflight=dict(s,execution_task_id=h['execution_task_id'],execution_epoch=h['execution_epoch'],window_continuation={'path':str(Path(a.handoff)),'sha256':a.handoff_sha256});validate(preflight,j,live,None)
 created_grant=False
 policy=admin('list',{});g=next((x for x in policy['grants']if x['id']==a.grant_id),None)if a.grant_id else None
 if not g:
  assert h['principal_id']==s['principal'] and h['execution_task_id']==live['hive_owner']['task_id'];assert {h['first_job']['publication_id'],j['publication_id']}==set(scope['publications'])
  if not a.execute:print(json.dumps({'dry_run':True,'official_grant_required':True,'execution_task_id':h['execution_task_id'],'publication_id':j['publication_id']}));return
  assert a.manager_authorized,'manager_authorization_required'
  g=admin('grant',{'principal_id':s['principal'],'task_id':h['execution_task_id'],'accounts':[j['binding']['account_id']],'operations':['page.read','page.click','page.fill','page.press','publish.upload','publish.submit_once'],'publication_ids':[j['publication_id']],'expiresAt':scope['expiresAt']});created_grant=True;policy=admin('list',{})
 candidate=dict(s,execution_task_id=h['execution_task_id'],execution_epoch=h['execution_epoch'],execution_grant=g,window_continuation={'path':str(Path(a.handoff)),'sha256':a.handoff_sha256})
 try:
  current=client.call('status');assert current['status']=='completed';live=next(x for x in current['result']['accounts']if x['id']==j['binding']['account_id']);validate(candidate,j,live,policy)
 except Exception:
  if created_grant:admin('revoke-grant',{'id':g['id']})
  raise
 if a.execute:
  assert a.manager_authorized;backup=sp.with_suffix('.before-window-continuation.json');assert not backup.exists();backup.write_bytes(sp.read_bytes());b.write(sp,candidate);j.update(publication_task_id=s['task'],execution_task_id=h['execution_task_id'],execution_epoch=h['execution_epoch']);b.state(O,j)
 print(json.dumps({'prepared':a.execute,'publication_id':j['publication_id'],'execution_task_id':h['execution_task_id'],'owner_modified':False}))
if __name__=='__main__':main()
