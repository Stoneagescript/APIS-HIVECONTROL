"""Device-local Codex publishing. No manager receipt or approval fields in the input."""
import asyncio,datetime as dt,hashlib,json,os,re,socket,sqlite3,subprocess,sys,shutil,time,uuid
from pathlib import Path

HERE=Path(__file__).resolve().parent
sys.path.insert(0,str(HERE))
R=HERE.parent/'runtime'
BASE=(Path(os.environ['APIS_DATA_HOME'])/'')/(socket.gethostname().lower()+'-local')
MEDIA=BASE/'media'
JOBS=BASE/'jobs'
CODES=tuple(json.loads((HERE.parent/'douyin-mcp-v1/bindings.json').read_bytes())['accounts'])
HOST=socket.gethostname().upper()
BJT=dt.timezone(dt.timedelta(hours=8))
TOOL='apis_douyin_publish'
START='start'
def need(x,error):
    if not x:raise ValueError(error)
def digest(p):
    need(p.resolve(strict=True)==p and p.stat().st_nlink==1,'bad_file')
    with p.open('rb')as f:return hashlib.file_digest(f,'sha256').hexdigest()
def read(p):
    need(p.resolve(strict=True)==p and p.stat().st_nlink==1 and p.stat().st_size<2000000,'bad_record')
    return json.loads(p.read_bytes())
def save(p,data):
    with p.open('x',encoding='utf8')as f:
        json.dump(data,f,ensure_ascii=False);f.flush();os.fsync(f.fileno())
def machine():
    need(socket.gethostname().upper()==HOST==os.environ.get('COMPUTERNAME',HOST).upper(),'not_local')
    need(BASE.resolve()==BASE and JOBS.resolve()==JOBS and MEDIA.resolve()==MEDIA,'bad_workspace')
    need(HERE==Path(os.environ['APIS_RUNTIME']).parent/'mcp-device-v1','bad_root')
    need(not sys.flags.optimize and sys.flags.isolated and (sys.flags.no_site or Path(sys.executable)==Path(read(HERE.parent/"douyin-mcp-v1/bindings.json")["python"])),'isolated_only')
def current():
    return dt.datetime.now(BJT)
def key(*values):
    return hashlib.sha256(json.dumps(values,ensure_ascii=True).encode()).hexdigest()
def video(name):
    need(type(name)is str and 4<len(name)<=180 and not re.search(r'[/\\:\x00-\x1f*?"<>|]',name)
         and name.lower().endswith('.mp4') and not name.startswith('.'),'invalid_media_name')
    p=MEDIA/name
    need(p.is_file() and p.resolve()==p and p.stat().st_nlink==1 and p.stat().st_size>0,'local_media_missing')
    return p
def get_binding(account):
    b=read(R.parent/'douyin-mcp-v1/bindings.json')
    need(b['worker']==HOST and account in CODES,'wrong_account')
    return dict(b['accounts'][account],worker=HOST)
def validate(data):
    a=data['account'];pid=data.get('publication_id')
    need(a in CODES and data.get('worker')==HOST,'wrong_account')
    need(type(pid)is str and re.fullmatch('[a-zA-Z0-9_-][a-zA-Z0-9_.-]{0,89}',pid),'publication_id_required')
    p=video(data['file'])
    for n,limit in [('title',200),('caption',5000),('topics',1000)]:
        need(isinstance(data.get(n,''),str) and len(data.get(n,''))<=limit,'invalid_copy')
    need(data.get('title','').strip(),'title_required')
    h=digest(p)
    if data.get('sha256'):need(h==data['sha256'],'different_video')
    return dict(account=a,publication_id=pid,worker=HOST,file=p.name,sha256=h,bytes=p.stat().st_size,
                **({'source_sha256':data['source_sha256']} if 'source_sha256' in data else {}),
                title=data['title'],caption=data.get('caption',''),topics=data.get('topics',''),
                date=current().date().isoformat())
def result(folder):
    row=read(folder/'request.json')
    p=folder/(row['account']+'-pair-progress.json')
    if p.exists():
        info=read(p)
        need(info.get('account')==row['account'] and info.get('worker')==HOST,'wrong_receipt')
        return info.get('state','unknown')
    return 'unknown' if (folder/'failed.json').exists()else 'scheduled' if (folder/'scheduled.json').exists()else 'starting'
def schedule(slot):
    need(re.fullmatch('[a-f0-9]{64}',slot),'invalid_job')
    script=r"""
$ErrorActionPreference='Stop'
$u=[Security.Principal.WindowsIdentity]::GetCurrent().Name
if($u -ne (Get-CimInstance Win32_ComputerSystem).UserName){throw 'user'}
$n='APIS-Local-@KEY@'
$a=New-ScheduledTaskAction -Execute '@PY@' -WorkingDirectory '@DIR@' -Argument '-I -B -S -X utf8 "@DIR@\local_publish.py" @KEY@'
$p=New-ScheduledTaskPrincipal -UserId $u -LogonType Interactive -RunLevel Limited
$s=New-ScheduledTaskSettingsSet -Hidden -ExecutionTimeLimit ([TimeSpan]::Zero)
Register-ScheduledTask -TaskName $n -Principal $p -Settings $s -Action $a|Out-Null
Start-ScheduledTask -TaskName $n
"""
    for k,v in dict(KEY=slot,PY=R/'runtime/python/python.exe',DIR=HERE).items():script=script.replace('@'+k+'@',str(v))
    ps=Path(os.environ['SystemRoot'])/'System32/WindowsPowerShell/v1.0/powershell.exe'
    subprocess.run([str(ps),'-NoProfile','-NonInteractive','-Command',script],stdin=subprocess.DEVNULL,
                   capture_output=True,timeout=45,creationflags=0x08000000,check=True)
def dispatch(data):
    machine()
    account=data['account'];pid=data.get('publication_id');action=data.get('action','check')
    need(account in CODES and data.get('worker')==HOST and action in ('check','start','result'),'wrong_target')
    base=dict(worker=HOST,account=account,publication_id=pid,mode='local',retryable=False,
              manager_signature_required=False,material_approval_required=False)
    slot=key(account,pid)
    folder=JOBS/slot
    if pid and folder.exists():
        need(folder.resolve()==folder,'invalid_job')
        row=read(folder/'request.json')
        need(row['account']==account and row['publication_id']==pid,'wrong_receipt')
        return dict(base,ok=action=='result',state=result(folder),replayed=False,read_only=True)
    if action=='result':return dict(base,ok=False,state='not_found')
    if action=='check' and not data.get('file'):
        return dict(base,ok=True,state='ready_for_input',media_directory=str(MEDIA),
                    required=['file_or_material_id','title'],submitted=False)
    MEDIA.mkdir(parents=True,exist_ok=True)
    JOBS.mkdir(exist_ok=True)
    row=validate(data)
    get_binding(account)
    import worker_publish
    for archived in worker_publish.ROOT.glob('*/job/worker-plan.json'):
        for item in read(archived).get('tasks',[]):
            need(item.get('account')!=account or (item.get('source_sha256') not in (row['sha256'],row.get('source_sha256',row['sha256'])) and
                 item.get('publication_id')!=pid),'original_receipt_required')
    for entry in worker_publish.ROOT.glob('*/publisher-grant.json'):
        need(pid not in read(entry)['permit']['publication_ids'],'original_receipt_required')
    media_mark=BASE/('media-'+key(account,row.get('source_sha256',row['sha256'])))
    need(not media_mark.exists() and not (BASE/('media-'+key(account,row['sha256']))).exists(),'original_receipt_required')
    if action=='check':return dict(base,ok=True,state='ready',sha256=row['sha256'],submitted=False)
    from worker_client import probe_local
    proof=probe_local(HOST)
    need(proof.get('ok')and proof['verified'],'instance_unverified')
    try:
        folder.mkdir()
    except FileExistsError:
        return dict(base,ok=False,state='in_progress',read_only=True,replayed=False)
    try:
        save(folder/'request.json',dict(row,pid=proof['pid']))
        save(media_mark,dict(slot=slot))
        schedule(slot)
        save(folder/'scheduled.json',{'at':current().isoformat()})
        return dict(base,ok=True,state='scheduled',submitted=False)
    except Exception:
        return dict(base,ok=False,state='unknown',next_action='result')
def execute(slot):
    import msvcrt
    machine()
    need(re.fullmatch('[0-9a-f]{64}',slot),'bad_slot')
    d=JOBS/slot
    need(d.resolve(strict=True)==d,'wrong_root')
    save(d/'once.json',dict(at=current().isoformat()))
    try:
        with (BASE/'local.lock').open('a+b')as f:
            f.seek(0);msvcrt.locking(f.fileno(),msvcrt.LK_NBLCK,1)
            run(d,slot)
    except Exception as exc:
        save(d/'failed.json',dict(reason=type(exc).__name__,
             detail=str(exc) if isinstance(exc,ValueError) and re.fullmatch('[a-z_]+',str(exc)) else 'inspect_original_request'))
        raise
def run(d,slot):
    from worker_client import probe_local
    row=read(d/'request.json')
    a=row['account'];pub=row['publication_id']
    need(key(a,pub)==slot and row==dict(validate(row),pid=row['pid']),'changed_request')
    need(read(BASE/('media-'+key(a,row.get('source_sha256',row['sha256']))))['slot']==slot,'wrong_receipt')
    proof=probe_local(HOST)
    need(proof.get('pid')==row['pid'],'wrong_instance')
    import device_receipts as receipts
    need(not receipts.lookup(BASE,HOST,a,pub,row.get('source_sha256',row['sha256'])),'original_receipt_required')
    for other in JOBS.iterdir():
        if other==d or not other.is_dir():continue
        if (other/'once.json').exists():
            earlier=read(other/'request.json')
            old=receipts.lookup(BASE,HOST,earlier['account'],earlier['publication_id'])
            if not old:
                need(result(other) in ('single_public','single_under_review'),'reconcile_previous')
                old=read(other/(earlier['account']+'-pair-progress.json'))
            need(old.get('submitted_at') and old.get('state')!='unknown','reconcile_previous')
            need((current()-dt.datetime.fromisoformat(old['submitted_at'])).total_seconds()>=90,'interval_pending')
    for name,h in read(HERE/'local-files.json').items():
        p=HERE/'local-sdk'/name
        need(p.resolve().is_relative_to(HERE/'local-sdk') and digest(p)==h,'sdk_changed')
        q=d/name
        q.parent.mkdir(parents=True,exist_ok=True)
        need(not q.exists(),'conflict')
        shutil.copyfile(p,q)
        need(digest(q)==h,'sdk_changed')
    media=d/'media';media.mkdir()
    target=media/(row['sha256']+'.mp4')
    shutil.copyfile(video(row['file']),target)
    need(digest(target)==row['sha256'],'different_video')
    # Record the exact local input as provenance, without manufacturing schedule permissions.
    with sqlite3.connect(d/'source.sqlite')as db:
        db.execute('CREATE TABLE local_input(publication_id TEXT PRIMARY KEY, payload TEXT)')
        db.execute('INSERT INTO local_input VALUES (?,?)',(pub,json.dumps(row)))
    db.close()
    now=current()
    need(row['date']==now.date().isoformat(),'date_changed')
    job=dict(row,sequence=1,source_sha256=row['sha256'],binding=get_binding(a),series='local',
             material_id=row['sha256'],video_uuid=str(uuid.uuid5(uuid.NAMESPACE_URL,'local:'+row['sha256'])))
    save(d/'worker-plan.json',dict(worker=HOST,root=R.as_posix(),apis_port=proof['port'],expected_pid=proof['pid'],candidate=proof['candidate'],
                authorization_reference='local-codex',date=row['date'],source_sha256=digest(d/'source.sqlite'),
                tasks=[job],sequence=1,dispatch_mode='direct_single_v1',release_valid_from=now.isoformat(),
                release_valid_until=(now+dt.timedelta(hours=4)).isoformat()))
    py=R/'environment/.venv/Scripts/python.exe'
    with (d/'run.log').open('xb')as o:
        subprocess.run([str(py),'-E','-B','-X','utf8',str(d/'douyin_publish_pair.py'),'--base',str(d),
                       '--account',a,'--interval','90'],cwd=d,stdin=subprocess.DEVNULL,stdout=o,
                       stderr=subprocess.STDOUT,check=True,creationflags=0x08000000)
def integration(workflows):
    from types import SimpleNamespace
    def tools(host):
        for t in workflows._tools(host):
            if t.name==TOOL:
                t.description='本机直发无需经理签名和排期授权字段。check 预检，明确要求发布时 start，查原请求 result。file 为本机素材目录下的 MP4 文件名。'
                t.inputSchema['properties'].update({k:dict(type='string') for k in ('file','title','caption','topics','sha256')})
            yield t
    def invoke(name,args):
        if name!=TOOL:return workflows.invoke(name,args)
        try:
            if args.get('action')=='result' and args.get('publication_id') and not (JOBS/key(args.get('account'),args['publication_id'])).exists():
                return workflows.invoke(name,args)
            if args.get('publication_id') and not args.get('file') and not (JOBS/key(args.get('account'),args['publication_id'])).exists():
                if args.get('action','check')=='check':
                    return dispatch(args)
                return dict(ok=False,state='awaiting_material',error='local_media_missing',
                            required=['file','title'],media_directory=str(MEDIA),retryable=False)
            return dispatch(args)
        except Exception as exc:
            return dict(ok=False,state='blocked',error=str(exc)if type(exc)is ValueError else 'local_check_failed',retryable=False)
    return SimpleNamespace(_tools=tools,invoke=invoke)
if __name__=='__main__':execute(sys.argv[1])

