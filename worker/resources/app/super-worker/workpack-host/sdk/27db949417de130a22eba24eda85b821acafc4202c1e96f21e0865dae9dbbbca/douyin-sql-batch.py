"""SQL -> local packages -> APIS serial publisher with durable submission guard.
Current APIS lacks append/Space/topic-state operations: topic selection uses the
verified suggestion workflow or human input, followed by actual visual review.
No private platform API, direct HTTP, Cookie export, or external browser.
"""
import contextlib,argparse,datetime as dt,hashlib,json,os,re,shutil,sqlite3,subprocess,sys,time,uuid
from pathlib import Path

def now():return dt.datetime.now(dt.timezone.utc).isoformat()
def digest(path):
 with Path(path).open('rb') as f:return hashlib.file_digest(f,'sha256').hexdigest()
def write(p,value):
 p=Path(p);p.parent.mkdir(parents=True,exist_ok=True);t=p.with_suffix(p.suffix+'.tmp');t.write_text(json.dumps(value,ensure_ascii=False,indent=2),encoding='utf8');t.replace(p)
def norm(value):return re.sub(r'\s|[\u200b\ufeff]','',value)
def topics(value):
 chunks=re.findall(r'[#＃]\s*([^#＃\r\n]+)',value or '')
 return list(dict.fromkeys('#'+x.strip() for x in chunks if x.strip()))
def load(p):return json.loads(Path(p).read_text(encoding='utf-8-sig'))
def resolve_upload_media(j):
 """Validate original identity first; an authorized derivative never replaces it."""
 source=Path(j['video_path']).resolve(strict=True)
 assert digest(source)==j['video_sha256'],'original_source_changed'
 v=j.get('upload_derivative')
 if not v:return str(source)
 assert isinstance(v,dict) and v.get('upload_authorized') is True,'upload_variant_not_authorized'
 assert v.get('publication_id')==j['publication_id'] and v.get('account')==j['account'],'upload_variant_wrong_publication'
 assert v.get('source_video_sha256')==j['video_sha256'],'upload_variant_wrong_source'
 assert v.get('source_video_uuid')==j['video_uuid'] and v.get('source_sql_sha256')==j['source_sql_sha256'],'upload_variant_wrong_source_identity'
 auth=v.get('authorization') or {}
 assert isinstance(auth,dict) and auth.get('user_quote') and auth.get('received_via') and auth.get('recorded_at'),'explicit_user_authorization_reference_required'
 assert v.get('provenance'),'upload_variant_provenance_required'
 target=Path(v['path']).resolve(strict=True)
 assert target.parent==source.parent,'upload_variant_outside_original_media_root'
 assert type(v.get('bytes')) is int and v['bytes']>0 and target.stat().st_size==v['bytes'],'upload_variant_size_changed'
 assert digest(target)==v.get('sha256'),'upload_variant_hash_changed'
 return str(target)
@contextlib.contextmanager
def db(root):
 c=sqlite3.connect(Path(root)/'journal.sqlite3',timeout=30);c.row_factory=sqlite3.Row
 c.execute('create table if not exists jobs (publication_id text primary key, account text, state text, payload text, updated_at text)');c.execute('create table if not exists events (id integer primary key, publication_id text, at text, payload text)')
 try:yield c;c.commit()
 except Exception:c.rollback();raise
 finally:c.close()
def state(root,j):
 with db(root) as c:
  c.execute('insert into jobs values(?,?,?,?,?) on conflict(publication_id) do update set state=excluded.state,payload=excluded.payload,updated_at=excluded.updated_at',(j['publication_id'],j['account'],j['state'],json.dumps(j,ensure_ascii=False),now()))
def previous(root,pub):
 with db(root) as c:r=c.execute('select payload from jobs where publication_id=?',(pub,)).fetchone()
 return json.loads(r[0]) if r else None
def event(root,pub,obj):
 with db(root) as c:c.execute('insert into events(publication_id,at,payload) values(?,?,?)',(pub,now(),json.dumps(obj,ensure_ascii=False)))
def prepare(a):
 root=Path(a.out).resolve();root.mkdir(parents=True,exist_ok=True);source=Path(a.sql).resolve();source_hash=digest(source)
 c=sqlite3.connect(source.as_uri()+'?mode=ro',uri=True);c.row_factory=sqlite3.Row;source_rows=[dict(r) for r in c.execute('select * from 发布排期')];c.close()
 bindings=load(a.bindings);rows=[]
 for code in a.accounts:
  rs=[r for r in source_rows if r['实际使用平台']=='抖音' and r['实际账号编号']==code and r['发布日期']==a.date]
  schedule_seq=getattr(a,'schedule_seq',None)
  if schedule_seq is not None:rs=[r for r in rs if r.get('发布序号') is not None and int(r['发布序号']) in schedule_seq]
  if len(rs)!=1:raise ValueError(code+': expected exactly one SQL schedule row')
  r=dict(rs[0]);assert r['内容语言'] in ('中文','汉语','zh'),code+': language not Chinese'
  binding=bindings[code];assert binding.get('account_id') and binding.get('platform_uid') and binding.get('proxy_label') and binding.get('worker'),code+': binding must include verified UUID, platform UID, original proxy label'
  sha=r['SHA256'];candidates=[]
  if a.material_index:
   m=sqlite3.connect(Path(a.material_index).resolve().as_uri()+'?mode=ro',uri=True)
   candidates.extend(x[0] for x in m.execute('select local_path from lookup where account=? and date=? and platform=? and kind=? and sha256=?',(code,a.date,'抖音','视频',sha)) if x[0]);m.close()
  for cache in a.cache:candidates.extend(str(p) for p in Path(cache).glob(sha+'*.mp4'))
  path=next((Path(p).resolve() for p in candidates if Path(p).is_file() and digest(p)==sha),None)
  pub='dy-sql-'+a.date+'-'+code.lower()+'-'+sha[:16]
  single_copy=getattr(a,'single_copy',False)
  title='' if single_copy else (r.get('标题') or r.get('发布文案') or '').strip()
  caption=(r.get('发布文案') or '').strip() if single_copy else title
  raw_topics=r.get('话题') or '';tags=topics(raw_topics)
  j={'publication_id':pub,'account':code,'scheduled_date':a.date,'source_sql':str(source),'source_sql_sha256':source_hash,'source_group':r['实际素材系列'],'material_id':r['视频素材ID'],'video_uuid':r.get('资源UUID'),'video_sha256':sha,'video_path':str(path) if path else None,'video_bytes':path.stat().st_size if path else None,'title':title,'topics_raw':raw_topics,'topics':tags,'caption':caption,'binding':binding,'state':'ready' if path and (caption or tags) else 'missing_material' if not path else 'missing_copy','platform_public_state':'unverified'}
  j['schedule_seq']=int(r['发布序号']) if r.get('发布序号') is not None else None
  if single_copy:j['copy_policy']='single_body'
  old=previous(root,pub)
  if old and (single_copy or old.get('submit_request_id') or old['state'] not in ('missing_material','missing_copy','ready')):j=old
  else:state(root,j)
  if path and not (single_copy and old):
   folder=root/'packages'/code;folder.mkdir(parents=True,exist_ok=True);video=folder/(code+'.mp4')
   if not video.exists() or digest(video)!=sha:shutil.copyfile(path,video)
   (folder/'发布信息.txt').write_text('账号：'+code+'\n发布日期：'+a.date+'\n来源：'+r['实际素材系列']+'\n\nSQL原文案：\n'+caption+'\n\nSQL原话题：\n'+raw_topics+'\n\n逐个录入的话题：\n'+'\n'.join(tags)+'\n\n必须逐个输入话题后按空格，看到蓝色标签再发布；不自拟文案。\n',encoding='utf-8-sig')
  rows.append(j)
 write(root/'manifest.json',{'created_at':now(),'jobs':rows});print(json.dumps({'jobs':len(rows),'ready':sum(j['state']=='ready' for j in rows),'out':str(root)},ensure_ascii=False))

class APIS:
 def __init__(self,root,out,job):
  self.root=Path(root).resolve();self.data=Path(self.registered_data_root);self.bridge=self.root/'resources/app/super-worker';self.out=Path(out).resolve();self.j=job;self.uid=job['binding']['account_id'];self.task='batch-'+job['publication_id'];self.session_path=self.out/(job['account']+'-session.json');sys.path.insert(0,str(self.bridge));from agent_bridge import APISClient
  if self.session_path.exists():self.session=load(self.session_path)
  else:
   exp=(dt.datetime.now(dt.timezone.utc)+dt.timedelta(hours=4)).isoformat();token=self.out/(job['account']+'-'+uuid.uuid4().hex[:8]+'.dpapi');ops=['capabilities','status','request.get','account.open','account.close','resources.status','page.read','page.navigate','page.click','page.fill','page.press','page.screenshot','publish.upload','publish.submit_once','publish.status']
   issued=self.admin('issue',{'label':'SQL batch '+job['account'],'operations':ops,'accounts':[self.uid],'mediaRoots':[str(Path(job['video_path']).parent)],'expiresAt':exp,'tokenFile':str(token)})
   grant=self.admin('grant',{'principal_id':issued['credential']['id'],'task_id':self.task,'accounts':[self.uid],'operations':['page.click','page.fill','page.press','publish.upload','publish.submit_once'],'publication_ids':[job['publication_id']],'expiresAt':exp});self.session={'principal':issued['credential']['id'],'token':str(token),'grant':grant,'task':self.task};write(self.session_path,self.session)
  self.client=APISClient(root=self.data,port=self.registered_port,credential_file=self.registered_credential,timeout=125)
  self.execution_epoch=1;self.authorization_grant=self.session['grant']
  if self.session.get('window_continuation'):
   import importlib.util
   spec=importlib.util.spec_from_file_location('window_continuation',Path(__file__).with_name('window_continuation.py'));w=importlib.util.module_from_spec(spec);spec.loader.exec_module(w)
   _,grant=w.validate(self.session,job,self.account(),load(self.data/'security-policy.json'))
   self.task=self.session['execution_task_id'];self.execution_epoch=self.session['execution_epoch'];self.authorization_grant=grant
 def admin(self,action,payload):
  r=subprocess.run([str(self.root/'APIS.exe'),str(self.bridge/'security-admin.cjs'),str(self.data),action],input=json.dumps(payload).encode(),capture_output=True,timeout=20,env=dict(os.environ,ELECTRON_RUN_AS_NODE='1'))
  if r.returncode:raise RuntimeError('APIS local authorization '+action+' failed')
  return json.loads(r.stdout.decode('utf-8-sig'))
 def account(self):return next(x for x in self.client.call('status')['result']['accounts'] if x['id']==self.uid)
 def call(self,op,args=None,rid=None):
  revision=self.stage_binding_revision if hasattr(self,'stage_binding_revision') else self.account()['revision'];rid=rid or uuid.uuid4().hex;event(self.out,self.j['publication_id'],{'at':now(),'operation':op,'request_id':rid,'intent':True})
  try:r=self.client.call(op,args=args or {},request_id=rid,task_id=self.task,epoch=self.execution_epoch,account_id=self.uid,binding_revision=revision)
  except OSError:
   original=self.client.call('request.get',args={'request_id':rid});event(self.out,self.j['publication_id'],{'original_request':rid,'readback':original});raise RuntimeError('original request must be reconciled: '+rid)
  event(self.out,self.j['publication_id'],{'operation':op,'request_id':rid,'receipt':r})
  if r.get('status')!='completed':raise RuntimeError(str(r.get('error_code') or r.get('code') or r.get('status')))
  return r['result']
 def read(self):
  p=self.call('page.read',{'max_chars':24000});write(self.out/(self.j['account']+'-page.json'),p)
  if any(s in p.get('text','') for s in ('拖动滑块','请输入短信验证码','使用原设备扫码','安全验证','扫码登录')):raise RuntimeError('human_verification_required')
  return p
 def wait(self,predicate,seconds):
  end=time.monotonic()+seconds
  while True:
   p=self.read()
   if predicate(p):return p
   if time.monotonic()>=end:raise RuntimeError('page_not_ready_original_window_preserved')
   time.sleep(6)
 def close(self):
  self.call('account.close');self.admin('revoke',{'id':self.session['principal']});Path(self.session['token']).unlink(missing_ok=True);self.session_path.unlink(missing_ok=True)

def verify_single_body_copy(j,page):
 if j.get('copy_policy')!='single_body':return
 elements=page.get('elements',[])
 matches=[i for i,e in enumerate(elements) if e.get('tag')=='input' and '填写作品标题' in e.get('label','')]
 assert len(matches)==1,'single_body_unique_editor_required'
 i=matches[0];assert i+1<len(elements) and elements[i+1].get('tag')=='div','single_body_editor_required'
 confirmed=(j.get('topic_confirmation') or {}).get('topics',[]) if j.get('topics') else []
 assert confirmed==j.get('topics',[]),'single_body_topics_not_confirmed'
 assert norm(elements[i+1].get('label',''))==norm(j.get('caption','')+''.join(confirmed)),'single_body_caption_or_topics_changed'

def run_job(a,j):
 root=Path(a.out).resolve();old=previous(root,j['publication_id']);j=old or j
 import socket
 if j['binding'].get('worker','').upper()!=socket.gethostname().upper():return 'wrong_worker_do_not_open'
 if j.get('submit_request_id') or j['state'] in ('submitted','unknown','user_reported_published','observed_under_review'):return 'skip_original_submission'
 if j.get('upload_request_id') and j['state'] not in ('topics_wait_user','topics_confirmed','copy_ready'):return 'original_upload_requires_readback_no_reupload'
 if not j.get('video_path'):return 'missing_or_changed_material'
 try:upload_media=resolve_upload_media(j)
 except (FileNotFoundError,AssertionError) as e:
  if isinstance(e,FileNotFoundError) or str(e)=='original_source_changed':return 'missing_or_changed_material'
  raise
 if j.get('copy_policy')=='single_body' and not getattr(a,'upload_only',False) and j['state'] not in ('topics_confirmed','copy_ready'):return 'single_body_requires_split_stages'
 ap=APIS(a.apis_root,root,j)
 try:
  live=ap.account();assert live['platform']=='douyin' and live.get('proxyLabel')==j['binding']['proxy_label'],'identity_or_route_changed'
  if getattr(a,'online_attach_only',False):
   assert live.get('revision')==j['binding']['expected_revision'],'original_binding_required'
   assert not live.get('automationPaused') and not live.get('loginPending'),'account_paused_or_login_pending'
  owner=live.get('hive_owner') or {}
  if owner and (owner.get('principal_id')!=ap.session['principal'] or owner.get('task_id')!=ap.task):raise RuntimeError('other_task_owner_preserved')
  if not live.get('active'):
   if owner:
    interrupted=live.get('manualInterruption') or {}
    if not (interrupted.get('mode')=='restart' and owner.get('epoch')==ap.execution_epoch
            and interrupted.get('revision')==live.get('revision')==j['binding']['expected_revision']
            and all(owner.get(k)==interrupted.get(k) for k in ('principal_id','task_id','epoch'))
            and not live.get('loginPending') and not live.get('automationPaused')):
     raise RuntimeError('existing_owner_reconcile_original_request')
   ap.call('account.open',{'data_saver':False})
  elif not owner:
   raise RuntimeError('unclaimed_window_preserved')
  mode=ap.call('resources.status')
  if mode.get('supported') is not True or mode.get('enabled') is not False:
   raise RuntimeError('full_browser_not_verified_window_preserved')
  if j['state'] not in ('topics_wait_user','topics_confirmed','copy_ready'):
   ap.call('page.navigate',{'url':'https://creator.douyin.com/creator-micro/home','timeout_ms':45000});p=ap.wait(lambda p:'抖音号' in p.get('text',''),90)
   uid=re.search(r'抖音号[：:\s]+([^\s]+)',p['text']);assert uid and uid[1]==j['binding']['platform_uid'],'platform_identity_mismatch'
   if getattr(a,'online_attach_only',False):
    j['online_identity']={'uid':uid[1],'account_id':ap.uid,'revision':j['binding']['expected_revision'],'task':ap.task,'epoch':ap.execution_epoch,'principal':ap.session['principal']};state(root,j)
   ap.call('page.navigate',{'url':'https://creator.douyin.com/creator-micro/content/upload','timeout_ms':45000})
   files=lambda p:[x for x in p.get('uploadTargets',[]) if 'video/mp4' in x.get('accept','')]
   p=ap.wait(lambda p:len(files(p))==1,90);j.update(state='upload_intent',upload_request_id=uuid.uuid4().hex);state(root,j);ap.call('publish.upload',{'selector':files(p)[0]['selector'],'files':[upload_media]},j['upload_request_id']);j['state']='upload_attached';state(root,j)
   if getattr(a,'online_attach_only',False):return 'upload_attached'
   p=ap.wait(lambda p:('预览视频' in p.get('text','') and '重新上传' in p.get('text','') and '取消上传' not in p.get('text','')) or '上传失败' in p.get('text',''),600)
   if '上传失败' in p.get('text',''):raise RuntimeError('platform_upload_failed_original_file_retained')
   if getattr(a,'upload_only',False):
    j.update(state='upload_ready',window_preserved=True);state(root,j);return 'upload_ready_no_copy_or_submission'
   tips=[x for x in p['elements'] if x.get('label')=='我知道了' and not x.get('disabled')]
   if len(tips)==1:ap.call('page.click',{'selector':tips[0]['selector'],'method':'dom'});p=ap.read()
   els=p['elements'];i=next(i for i,x in enumerate(els) if x['tag']=='input' and '填写作品标题' in x.get('label',''));assert els[i+1]['tag']=='div';title_sel,body_sel=els[i]['selector'],els[i+1]['selector']
   if j['title']:ap.call('page.fill',{'selector':title_sel,'text':j['title']});ap.call('page.fill',{'selector':body_sel,'text':j['caption']});ap.call('page.press',{'selector':body_sel,'key':'Tab'})
   j.update(state='topics_wait_user' if j['topics'] else 'copy_ready',topic_editor_selector=body_sel,topic_note='Current official API cannot append/press Space or inspect blue chips. Add each listed #topic plus a space manually, then confirm-topics. Do not fill plain hashtag text and call it complete.');state(root,j)
   if j['topics']:return 'topics_wait_user'
  if j['topics']:
   confirmation=j.get('topic_confirmation') or {};assert j['state']=='topics_confirmed' and confirmation.get('topics')==j['topics'],'blue_topic_confirmation_required'
   assert digest(confirmation['screenshot'])==confirmation['screenshot_sha256'],'topic_evidence_changed'
   assert (dt.datetime.now(dt.timezone.utc)-dt.datetime.fromisoformat(confirmation['at'])).total_seconds()<900,'topic_confirmation_expired'
  p=ap.read();verify_single_body_copy(j,p);assert not j['title'] or norm(j['title']) in norm(p['text']),'caption_changed'
  for tag in j['topics']:assert norm(tag) in norm(p['text']),'topic_missing_after_confirmation'
  buttons=[x for x in p['elements'] if x['tag']=='button' and x.get('label')=='发布' and not x.get('disabled')];assert len(buttons)==1,'publish_control_not_ready'
  j.update(state='submission_intent',submit_request_id=uuid.uuid4().hex,submit_intent_at=now());state(root,j)
  try:
   r=ap.call('publish.submit_once',{'selector':buttons[0]['selector'],'publication_id':j['publication_id'],'authorization_ref':ap.authorization_grant['id']},j['submit_request_id']);j.update(state='submitted',receipt=r,submitted_at=now(),window_preserved=True);state(root,j)
   # 1.0.3: avoid aborting an in-flight platform request by closing immediately.
   try:
    accepted=ap.wait(lambda p:'/content/manage' in p.get('url','') or '发布成功' in p.get('text',''),60)
    write(root/(j['account']+'-post-submit-acceptance.json'),accepted);ap.close();j.update(window_preserved=False,official_close='saved after management transition');state(root,j)
   except Exception as pending:
    j.update(state='submitted',window_preserved=True,close_pending_reason=str(pending));state(root,j)
  except Exception as e:j.update(state='unknown',error=str(e));state(root,j)
  return j['state']
 except Exception as e:
  j.update(state='unknown' if j.get('submit_request_id') else 'blocked',error=str(e),window_preserved=True);state(root,j);return j['state']
def main():
 p=argparse.ArgumentParser(description=__doc__);s=p.add_subparsers(dest='command',required=True)
 q=s.add_parser('prepare');q.add_argument('--sql',required=True);q.add_argument('--date',required=True);q.add_argument('--accounts',nargs='+',required=True);q.add_argument('--bindings',required=True);q.add_argument('--material-index');q.add_argument('--cache',action='append',default=[]);q.add_argument('--out',required=True);q.add_argument('--single-copy',action='store_true',help='Prepare SQL caption once in body, with empty title; new jobs only');q.add_argument('--schedule-seq',type=int,nargs='+',help='Filter original SQL 发布序号; each requested account must still match exactly one row')
 q=s.add_parser('run');q.add_argument('--out',required=True);q.add_argument('--apis-root',required=True);q.add_argument('--execute',action='store_true');q.add_argument('--accounts',nargs='+',required=True)
 q=s.add_parser('confirm-topics');q.add_argument('--out',required=True);q.add_argument('--account',required=True);q.add_argument('--screenshot',required=True);q.add_argument('--confirmed-by',required=True);q.add_argument('--topics',nargs='+',required=True)
 q=s.add_parser('mark-manual');q.add_argument('--out',required=True);q.add_argument('--account',required=True);q.add_argument('--evidence',required=True)
 q=s.add_parser('status');q.add_argument('--out',required=True)
 q=s.add_parser('capture-review');q.add_argument('--out',required=True);q.add_argument('--account',required=True);q.add_argument('--apis-root',required=True)
 q=s.add_parser('recover-upload');q.add_argument('--out',required=True);q.add_argument('--account',required=True);q.add_argument('--apis-root',required=True)
 a=p.parse_args()
 if a.command=='prepare':return prepare(a)
 if a.command=='status':
  with db(a.out) as c:print(json.dumps([dict(r) for r in c.execute('select account,state,updated_at from jobs')],ensure_ascii=False));return
 jobs=load(Path(a.out)/'manifest.json')['jobs']
 if a.command=='run':
  import msvcrt
  lock=Path(a.out)/'batch-run.lock';handle=lock.open('a+b');handle.seek(0,2)
  if handle.tell()==0:handle.write(b'0');handle.flush()
  handle.seek(0)
  try:msvcrt.locking(handle.fileno(),msvcrt.LK_NBLCK,1)
  except OSError:raise RuntimeError('same batch already running; use original process')
  for j in jobs:
   if j['account'] in a.accounts:print(j['account'],run_job(a,j) if a.execute else 'dry_run_no_platform_action')
  return
 j=next(x for x in jobs if x['account']==a.account);j=previous(a.out,j['publication_id']) or j
 if a.command=='mark-manual':j.update(state='user_reported_published',manual_evidence=a.evidence,manual_reported_at=now());state(a.out,j);return
 if a.command=='capture-review':
  ap=APIS(a.apis_root,Path(a.out),j);page=ap.read();targets=[x for x in page['elements'] if x['tag']=='input' and '填写作品标题' in x.get('label','')];assert len(targets)==1;ap.call('page.click',{'selector':targets[0]['selector'],'method':'dom'});page=ap.read();shot=ap.call('page.screenshot');dest=Path(a.out)/(j['account']+'-topics-review-visible.png');shutil.copyfile(shot['path'],dest);write(Path(a.out)/(j['account']+'-review-evidence.json'),{'at':now(),'screenshot':str(dest),'sha256':digest(dest),'page':page});print(dest);return
 if a.command=='recover-upload':
  assert not j.get('submit_request_id') and j.get('upload_request_id'),'original unsubmitted upload required'
  ap=APIS(a.apis_root,Path(a.out),j);page=ap.read();assert page.get('uploadTargets') or '上传失败' in page.get('text',''),'original upload still in progress or not reconciled'
  original=ap.client.call('request.get',args={'request_id':j['upload_request_id']});write(Path(a.out)/(j['account']+'-original-upload-reconciliation.json'),{'at':now(),'original_request':original,'page':page});ap.close()
  ap=APIS(a.apis_root,Path(a.out),j);status=ap.call('publish.status',{'publication_id':j['publication_id']});assert status.get('side_effect_state')=='not_started','preserve original submission'
  j.setdefault('prior_uploads',[]).append({'request_id':j['upload_request_id'],'error':j.get('error'),'reconciled_at':now(),'publication_status':status});j.pop('upload_request_id');j.update(state='ready',error=None,window_preserved=False);state(a.out,j);print('original upload reconciled not submitted; same publication ready');return
 assert j['state'] in ('topics_wait_user','topics_selected_pending_visual') and not j.get('submit_request_id'),'not_at_topic_handoff'
 assert a.topics==j['topics'],'confirmation must list exact expected blue topics'
 shot=Path(a.screenshot).resolve();assert shot.is_file(),'capture a current APIS screenshot showing blue topic chips'
 j.update(state='topics_confirmed',topic_confirmation={'at':now(),'confirmed_by':a.confirmed_by,'topics':a.topics,'screenshot':str(shot),'screenshot_sha256':digest(shot),'verification':'agent_visual_review' if a.confirmed_by.lower().startswith('codex') else 'human_confirmed_blue_chips_not_automatic_image_analysis'});state(a.out,j)
if __name__=='__main__':main()
