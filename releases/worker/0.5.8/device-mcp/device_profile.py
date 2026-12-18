"""Per-field edits in one's own Douyin profile. Only explicit start changes data."""
import datetime as dt,hashlib,json,os,re,subprocess,time,uuid
from pathlib import Path
from urllib.parse import urlsplit
BASE=(Path(os.environ['APIS_DATA_HOME'])/'apis-profile')
URL='https://www.douyin.com/user/self'
TOOLS={'apis_douyin_set_'+f:f for f in ('avatar','bio','nickname')}
class Blocked(Exception):pass
def need(ok,msg):
    if not ok:raise Blocked(msg)
def definitions(types,worker):
    for name,field in TOOLS.items():
        props=dict(worker=dict(type='string',enum=[worker]),account=dict(type='string',pattern='^DY[0-9]{3}$'),
                   action=dict(type='string',enum=['check','start','result']),request_id=dict(type='string',pattern='^[0-9a-f]{32}$'))
        props.update(dict(file=dict(type='string'),sha256=dict(type='string')) if field=='avatar' else {field:dict(type='string')})
        yield types.Tool(name=name,description='修改抖音本人资料的'+dict(avatar='头像',bio='简介',nickname='昵称')[field]+
            '。check 查条件，start 用唯一 request_id 保存一次，result 只查原记录。头像使用指定目录中的 PNG/JPEG 和 SHA256。',
            inputSchema=dict(type='object',properties=props,required=['worker','account','action'],additionalProperties=False),
            annotations=types.ToolAnnotations(readOnlyHint=False,destructiveHint=True,idempotentHint=False))
def one(items):
    matches=[x['selector']for x in items if x.get('selector') and not x.get('disabled')]
    need(len(matches)==1,'ambiguous_control')
    return matches[0]
def label(p,s):return [e for e in p.get('elements',[]) if e.get('label','').strip()==s]
def crop(p):return bool({'修改头像','头像预览'}&set(p.get('text','').splitlines()))
def identity(p):
    ids=re.findall(r'(?m)抖音号[：: \t]+([^\s]+)',p['text'])
    need(len(ids)==1,'identity_unverified')
    return ids[0]
def edit(call,uid,field,value,save):
    def wait(test):
        for i in range(25):
            p=call('page.read',dict(max_chars=32000))
            if any(k in p['text']for k in ('安全验证','拖动滑块','扫码登录','请输入短信验证码')):raise Blocked('human_verification')
            u=urlsplit(p.get('url',''))
            if u.scheme=='https' and u.hostname=='www.douyin.com' and u.path.startswith('/user/') and test(p):
                need(identity(p)==uid,'identity_mismatch')
                return p
            time.sleep(2)
        raise Blocked('page_not_confirmed')
    def click(xs):call('page.click',dict(selector=one(xs),method='dom'))
    def editor(p):return label(p,'记得填写昵称')
    def controls(p):
        m=re.search(r'([^\n]+)\n(?:[\d.万]+\s*\n)?关注\n',p['text'])
        return label(p,'编辑资料') or [x for x in p.get('iconTargets',[]) if x.get('label')=='编辑资料' or
            (m and x.get('nearbyText','').strip()==m[1].strip())]
    call('page.navigate',dict(url=URL,timeout_ms=60000))
    p=wait(lambda p:'抖音号'in p['text'] and controls(p))
    click(controls(p))
    p=wait(editor)
    if field=='avatar':
        x=one(e for e in p.get('uploadTargets',[])if any(t in e.get('accept','').lower()for t in ('image','.png','.jpeg','.jpg')))
        call('publish.upload',dict(selector=x,files=[str(value)]))
        p=wait(lambda p:crop(p) and label(p,'保存'))
        save('crop_save_intent')
        click(label(p,'保存'))
        p=wait(lambda p:editor(p) and not crop(p))
    else:
        x=one(editor(p) if field=='nickname' else [e for e in p['elements'] if e.get('role')=='combobox'])
        call('page.fill',dict(selector=x,text=value))
        p=wait(lambda p:editor(p) and (value in p['text'] if field=='bio' else any(e.get('value')==value for e in editor(p))))
    save('save_intent')
    click(label(p,'保存'))
    wait(lambda p:not editor(p) and not crop(p) and controls(p))
    save('saved_pending_verification')
    call('page.navigate',dict(url=URL,timeout_ms=60000))
    p=wait(lambda p:not editor(p) and controls(p))
    if field=='avatar':return 'saved_avatar_unverified'
    return 'verified' if value in [s.strip() for s in p['text'].splitlines()] else 'saved_pending_verification'

def execute(root,owner,policy,snapshot,name,args):
    field=TOOLS[name];code=args['account'];host=policy.worker
    need(args['worker']==host and code in policy.accounts and re.fullmatch('DY[0-9]{3}',code),'wrong_account')
    rid=args.get('request_id','')
    action=args['action']
    need(action in ('check','result','start'),'invalid_action')
    if action!='check':need(re.fullmatch('[0-9a-f]{32}',rid),'request_id_required')
    base=dict(worker=host,account=code,field=field,request_id=rid)
    folder=BASE/'jobs'/rid
    path=folder/'progress.json'
    if action=='result' or (rid and folder.exists()):
        if not path.exists():return dict(base,ok=False,state='unknown' if folder.exists() else 'not_found',retryable=False)
        old=json.loads(path.read_bytes())
        need(all(old.get(k)==v for k,v in base.items()),'original_request_required')
        return dict(old,read_only=True)
    state=policy.decide(host,code,snapshot,action=action,task_id=rid,journal=None)
    if state!='ready':return dict(base,ok=False,state=state)
    media=BASE/'avatars'/code
    if action=='check':return dict(base,ok=True,state='ready_for_input',avatar_directory=str(media) if field=='avatar' else None)
    if field=='avatar':
        file=args.get('file','')
        need(re.fullmatch(r'[^\\/:*?"<>|\x00-\x1f]+\.(jpg|jpeg|png)',file,re.I),'invalid_filename')
        p=media/file
        need(p.resolve(strict=True)==p and p.stat().st_nlink==1 and 0<p.stat().st_size<=20000000,'invalid_media')
        data=p.read_bytes()
        need(hashlib.sha256(data).hexdigest()==args.get('sha256') and data.startswith((b'\xff\xd8\xff',b'\x89PNG\r\n\x1a\n')),'invalid_image')
    else:
        value=args.get(field,'')
        need(value.strip() and '\x00' not in value and (field!='nickname' or '\n' not in value),'invalid_text')
    need(folder.resolve()==folder,'invalid_path')
    folder.mkdir(parents=True,exist_ok=False)
    if field=='avatar':
        value=folder/('avatar'+p.suffix)
        with value.open('xb')as f:f.write(data)
    token=folder/'session.dpapi'
    task='profile-'+rid
    binding=policy.accounts[code];account=binding['account_id']
    def save(state,**extra):
        result=dict(base,state=state,ok=state in ('verified','saved_avatar_unverified'),retryable=False,**extra)
        tmp=path.with_suffix('.tmp')
        tmp.write_text(json.dumps(result),'utf8');tmp.replace(path)
        return result
    save('starting')
    def admin(op,**data):
        result=subprocess.run([str(root/'APIS.exe'),str(root/'resources/app/super-worker/security-admin.cjs'),str(root/'data'),op],
            input=json.dumps(data).encode(),env=dict(os.environ,ELECTRON_RUN_AS_NODE='1'),capture_output=True,check=True,timeout=30,creationflags=0x08000000)
        return json.loads(result.stdout)
    opened=False;principal=None;last=None
    try:
        from agent_bridge import APISClient
        exp=(dt.datetime.now(dt.timezone.utc)+dt.timedelta(hours=1)).isoformat()
        writes=['page.click','publish.upload' if field=='avatar' else 'page.fill']
        principal=admin('issue',label=task,operations=['status','request.get','account.open','account.close','resources.status',
            'page.navigate','page.read']+writes,accounts=[account],mediaRoots=[str(folder)],expiresAt=exp,tokenFile=str(token))['credential']['id']
        admin('grant',principal_id=principal,task_id=task,accounts=[account],operations=writes,expiresAt=exp)
        client=APISClient(root=root/'data',port=owner['port'],credential_file=token,timeout=90)
        def call(op,params):
            nonlocal last
            row=policy.resolve(host,code,client.call('status')['result'])
            if op=='account.open':
                need(not any(row.get(k) for k in ('active','busy','opening','hive_owner','automationPaused','loginPending')),'account_busy')
            else:
                who=row.get('hive_owner') or {}
                need(who.get('principal_id')==principal and who.get('task_id')==task and who.get('epoch')==1 and not row.get('automationPaused'),'owner_changed')
            last=uuid.uuid4().hex
            with (folder/'requests.jsonl').open('a')as f:f.write(json.dumps([op,last])+'\n')
            v=client.call(op,task_id=task,epoch=1,request_id=last,account_id=account,binding_revision=row['revision'],args=params)
            need(v.get('status')=='completed','reconcile_original')
            return v['result']
        opened=True
        call('account.open',dict(data_saver=False))
        need(call('resources.status',{})['enabled'] is False,'full_mode_required')
        result=edit(call,str(binding['platform_uid']),field,value,save)
        if result=='verified':
            call('account.close',{})
            opened=False
        return save(result,window_preserved=opened)
    except Exception as e:
        return save('needs_review',reason=str(e)if isinstance(e,Blocked)else 'inspect_original_request',last_request_id=last,window_preserved=opened)
    finally:
        if principal and not opened:
            admin('revoke',id=principal)
            token.unlink(missing_ok=True)
