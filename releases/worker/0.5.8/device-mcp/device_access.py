"""Device enrollment and renewal for the local APIS stdio connector."""
import contextlib,datetime as dt,hashlib,json,os,re,subprocess,uuid
from pathlib import Path

BUSINESS=set("""capabilities status security.status request.get authorization.inspect request.cancel
account.open account.inspect account.close account.pause account.resume login.status
resources.status privacy.status network.status node.list node.monitor
page.read page.navigate page.screenshot page.click page.fill page.press page.history page.find
page.zoom page.scroll page.wait_for tab.list tab.open tab.select tab.move tab.mute tab.close
publish.status publish.upload publish.submit_once download.capture download.wait""".split())
RENDERER={'account.review_renderer','account.recover_renderer'}
BUSINESS.update(RENDERER)
WRITES=set("page.click page.fill page.press publish.upload publish.submit_once download.capture account.resume page.scroll".split())

def require(ok,code):
    if not ok:raise ValueError(code)

def now():return dt.datetime.now(dt.timezone.utc)
def parse(value):return dt.datetime.fromisoformat(value.replace('Z','+00:00'))
def digest(p):return hashlib.sha256(p.read_bytes()).hexdigest()

@contextlib.contextmanager
def locked(folder):
    import msvcrt
    with (folder/'device-access.lock').open('a+b')as fp:
        fp.seek(0)
        msvcrt.locking(fp.fileno(),msvcrt.LK_LOCK,1)
        try:yield
        finally:
            fp.seek(0)
            msvcrt.locking(fp.fileno(),msvcrt.LK_UNLCK,1)

def admin(root,operation,**kwargs):
    proc=subprocess.run([str(root/'APIS.exe'),str(root/'resources/app/super-worker/security-admin.cjs'),
                         str(root/'data'),operation],input=json.dumps(kwargs).encode(),capture_output=True,
        env=dict(os.environ,ELECTRON_RUN_AS_NODE='1'),timeout=35,creationflags=0x08000000)
    require(proc.returncode==0,'device_policy_unavailable')
    return json.loads(proc.stdout.decode('utf-8-sig'))

def status(client):
    return client.call('security.status',request_id=uuid.uuid4().hex)['result']['principal']

def verify(entry,worker,accounts):
    require(entry['worker']==worker and sorted(entry['accounts'])==sorted(accounts) and accounts and
            '*' not in accounts and len(set(accounts))==len(accounts),'device_accounts_changed')
    require(set(entry['operations'])<=BUSINESS and 'security.status' in entry['operations'],'operation_scope_changed')

def authorized(record,live):
    require(live.get('id')==record['id'] and live.get('revoked') is False,'device_revoked')
    for k in ('operations','accounts'):
        require(sorted(record[k])==sorted(live[k]),'device_scope_changed')

def save(path,data):
    tmp=path.with_suffix('.'+uuid.uuid4().hex+'.tmp')
    with tmp.open('x')as f:
        json.dump(data,f);f.flush();os.fsync(f.fileno())
    os.replace(tmp,path)

def ensure(root,owner,policy,enroll=False,renderer=False):
    from agent_bridge import APISClient
    host=policy.worker
    folder=Path.home()/'.codex/local-tools/apis-native'/host
    require(folder.resolve(strict=True)==folder,'wrong_device_state')
    path=folder/'device-v1.json'
    accounts=sorted(b['account_id'] for b in policy.accounts.values())
    def make(p):return APISClient(root=root/'data',port=owner['port'],credential_file=p,timeout=125)
    with locked(folder):
        if path.exists():
            entry=json.loads(path.read_bytes())
            verify(entry,host,accounts)
            token=folder/entry['file']
            require(token.parent==folder and token.resolve(strict=True)==token and digest(token)==entry['sha256'],'device_identity_changed')
            extend=renderer and not RENDERER.issubset(entry['operations'])
            if parse(entry['expiresAt'])>now()+dt.timedelta(days=2) and not extend:
                return make(token)
            original=next((v for v in admin(root,'list')['credentials'] if v['id']==entry['id']),{})
            authorized(entry,original)
            if parse(original['expiresAt'])>now():
                active=make(token).call('status')['result']['accounts']
                if any((a.get('hive_owner') or {}).get('principal_id')==entry['id'] or
                       (a.get('automationPaused') and a.get('id') in accounts) for a in active):
                    return make(token)
            ops=entry['operations']
            if extend:
                require(RENDERER.issubset(make(token).call('capabilities')['result']['operations']),'unsupported_renderer')
                ops=sorted(set(ops)|RENDERER)
        else:
            require(enroll,'device_not_enrolled')
            client=make(folder/'identity.dpapi')
            initial=status(client)
            require(sorted(initial['accounts'])==accounts,'device_accounts_changed')
            caps=client.call('capabilities')['result']
            require(caps['worker_id']==host and caps['api_version']==1,'wrong_worker')
            ops=sorted(BUSINESS.intersection(caps['operations']))
            require('status'in ops and 'security.status'in ops,'missing_status')
            entry=None
        new=folder/('device-'+uuid.uuid4().hex+'.dpapi')
        media=(Path(os.environ['APIS_DATA_HOME'])/'')/(host.lower()+'-local')/'media'
        require(media.resolve()==media,'unsafe_media_directory')
        media.mkdir(parents=True,exist_ok=True)
        oldmedia=(Path(os.environ['APIS_DATA_HOME'])/'apis-orders')
        roots=[str(media)]
        if oldmedia.is_dir() and oldmedia.resolve()==oldmedia:roots.append(str(oldmedia))
        issued=admin(root,'issue',label='APIS device MCP '+host,accounts=accounts,operations=ops,
                     expiresAt=(now()+dt.timedelta(days=29)).isoformat(),mediaRoots=roots,tokenFile=str(new))['credential']
        try:
            current=make(new)
            scope=status(current)
            rec=dict(worker=host,id=issued['id'],accounts=accounts,operations=ops,file=new.name,
                     sha256=digest(new),expiresAt=issued['expiresAt'],generation=1 if not entry else entry['generation']+1)
            verify(rec,host,accounts)
            authorized(rec,issued)
            require(scope['id']==rec['id'] and set(scope['operations'])==set(ops),'identity_not_effective')
            require(current.call('capabilities')['result']['worker_id']==host,'wrong_worker')
            save(path,rec)
            return current
        except Exception:
            admin(root,'revoke',id=issued['id'])
            raise

def task_grant(root,scope,op,params,row):
    """Only mint a task grant for a matching live owner. Never replay its action."""
    require(op in WRITES and op in scope['operations'],'unsupported_operation')
    account=params.get('account_id')
    task=params.get('task_id')
    owner=row.get('hive_owner') or {}
    require(account==row['id'] and account in scope['accounts'] and task and row.get('active')
            and owner.get('principal_id')==scope['id'] and owner.get('task_id')==task
            and owner.get('epoch')==params.get('epoch',1) and row.get('revision')==params.get('binding_revision'),
            'original_owner_required')
    require(not row.get('automationPaused') or op=='account.resume','manual_handoff')
    args=dict(params.get('args') or {})
    pub=args.get('publication_id')
    if pub is not None or op=='publish.submit_once':
        require(isinstance(pub,str) and re.fullmatch('[a-zA-Z0-9_-]{1,100}',pub),'publication_id_required')
    actions=[op] if op!='download.capture' else ['page.click',op]
    require(set(actions)<=set(scope['operations']),'unsupported_operation')
    with locked(root.parent/'mcp-device-v1'):
        prior=[g for g in admin(root,'list')['grants'] if g['principal_id']==scope['id'] and
               g['task_id']==task and g['accounts']==[account] and op in g['operations'] and
               g.get('publication_ids',[])==([pub] if pub else [])]
        require(not any(g.get('revoked') for g in prior),'task_revoked')
        grant=next((g for g in prior if parse(g['expiresAt'])>now()+dt.timedelta(seconds=10)
                    and set(actions)<=set(g['operations'])),None)
        if not grant:
            end=min(parse(scope['expiresAt']),now()+dt.timedelta(hours=1))
            grant=admin(root,'grant',principal_id=scope['id'],task_id=task,accounts=[account],
                        operations=actions,publication_ids=[pub] if pub else [],expiresAt=end.isoformat())
        if op=='publish.submit_once' or 'authorization_ref' in args:
            args['authorization_ref']=grant['id']
    return dict(params,args=args)

