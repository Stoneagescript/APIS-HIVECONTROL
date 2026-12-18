"""MCP extensions over the installed API. Never attach to a browser directly."""
import hashlib, json, re, time, uuid
from pathlib import Path
import device_access as access
from device_access import require

FIND='apis_page_find'
WAIT='apis_page_wait_for'
SCROLL='apis_page_scroll'
REVIEW='apis_account_review_renderer'
RECOVER='apis_account_recover_renderer'
DIAG='apis_renderer_status'
STR=dict(type='string',minLength=1,maxLength=500)
REF=dict(type='string',pattern='^[a-f0-9]{32}$')

def register(types,catalog,cap):
    ops=cap['operations']
    extra=set()
    def add(name,desc,fields,required):
        if name in catalog:return
        props={k:v for k,v in cap['schema']['properties'].items()
               if k in ('account_id','request_id','task_id','epoch','binding_revision')}
        need=['account_id','request_id']
        if name!=DIAG:need+=['task_id','epoch','binding_revision']
        props['args']=dict(type='object',properties=fields,required=required,additionalProperties=False)
        if required:need.append('args')
        catalog[name]=types.Tool(name=name,description=desc,inputSchema=dict(
            type='object',properties=props,required=need,additionalProperties=False))
        extra.add(name)
    add(DIAG,'只读检查渲染暂停、当前设备能力和原任务归属。',{},[])
    if access.RENDERER.issubset(ops):
        add(REVIEW,'只处理原任务 page.read 无响应。获取原页面截图并核对，禁止跳过验证。关闭的窗口仅在可全量复开时复开。',
            dict(page_ref=REF),[])
        add(RECOVER,'仅实际查看截图确认普通页面后，60 秒内用原 review_id 恢复，绝不重复提交。',
            dict(review_id=REF,reviewed_by=STR,ordinary_page_no_verification=dict(type='boolean',const=True)),
            ['review_id','reviewed_by','ordinary_page_no_verification'])
    if 'apis_page_read' in catalog:
        add(FIND,'在当前页面可读文本中搜索，返回位置和片段，不移动页面。',
            dict(text=STR,match_case=dict(type='boolean')),['text'])
        add(WAIT,'等待当前页可读文字或 APIS 返回的控件 selector 出现。超时保留原页。',
            dict(text=STR,selector=dict(type='string',minLength=1,maxLength=2000),
                 timeout_ms=dict(type='integer',minimum=0,maximum=30000)),[])
        if 'apis_page_press' in catalog:
            add(SCROLL,'对当前文档发送一次上下方向键。需 expected_url 与当前地址一致。仅确认按键，不承诺位移。',
                dict(direction=dict(type='string',enum=['up','down']),expected_url=dict(type='string',maxLength=4096,minLength=1)),
                ['direction','expected_url'])
    return extra

def full_reopen(root):
    code=(root/'resources/app/super-worker/agent-api.cjs').read_text('utf8')
    block=code.partition("case 'account.review_renderer':")[2].partition('const proof=recovery.consume')[0]
    return 'rendererReviewURL' in block and 'dataSaver:false' in block and 'dataSaver:true' not in block

def matches(page,args):
    if args.get('selector'):
        return [e['selector'] for e in page.get('elements',[]) if e.get('selector')==args['selector']]
    text=page.get('text','')
    flags=0 if args.get('match_case') else re.IGNORECASE
    return [m.start() for m in re.finditer(re.escape(args['text']),text,flags)]

def page_action(name,args,call):
    if name==WAIT:require(bool(args.get('text'))!=bool(args.get('selector')),'one_condition_required')
    start=time.monotonic()
    limit=args.get('timeout_ms',10000)/1000
    count=0
    while True:
        page=call('page.read',dict(max_chars=100000))
        count+=1
        if name==SCROLL:
            require(page.get('url')==args['expected_url'],'page_changed')
            require(not re.search('验证码|扫码登录|安全验证|拖动滑块',page.get('text','')),'manual_verification')
            key={'up':'ArrowUp','down':'ArrowDown'}[args['direction']]
            call('page.press',dict(selector='body',key=key),True)
            return dict(ok=True,method='keyboard',key=key,position_verified=False)
        found=matches(page,args)
        if name==FIND:
            text=page.get('text','')
            return dict(ok=True,scope='readable_text',count=len(found),untrusted_content=True,
                        hits=[dict(offset=i,snippet=text[max(0,i-30):i+len(args['text'])+30]) for i in found[:20]])
        left=limit-(time.monotonic()-start)
        if found or left<=0:
            return dict(ok=True,matched=bool(found),timed_out=not found,reads=count,scope='readable_snapshot')
        time.sleep(min(.8,left))

def renderer(root,name,row,scope,base,args,call):
    pause=row.get('automationPaused') or {}
    require(isinstance(pause,dict) and pause.get('reason')=='renderer_unresponsive','renderer_pause_required')
    require(pause.get('source_operation')=='page.read' and pause.get('source_request_id') and pause.get('pause_id'),
            'original_reconciliation_required')
    require(access.RENDERER.issubset(scope['operations']),'original_device_scope_required')
    bound=dict(principal_id=scope['id'],pause_id=pause['pause_id'],
               **{k:base[k] for k in ('account_id','binding_revision','task_id','epoch')})
    require(all(pause.get(k)==v for k,v in bound.items()),'original_owner_required')
    require(not any(row.get(k) for k in ('loginPending','busy','opening')),'preserve_window')
    owner=row.get('hive_owner') or {}
    if row.get('active'):
        require(all(owner.get(k)==bound[k] for k in ('principal_id','task_id','epoch')),'original_owner_required')
    folder=root.parent/'mcp-renderer-reviews'
    require(folder.resolve()==folder,'invalid_review_path')
    folder.mkdir(exist_ok=True)
    if name==REVIEW:
        if not row.get('active'):
            require(not owner and full_reopen(root),'full_browser_reopen_unavailable')
            ticket=access.admin(root,'issue-recovery',**bound,purpose='review')['ticket']
            call('account.review_renderer',dict(ticket=ticket))
        ref=dict(page_ref=args['page_ref']) if args.get('page_ref') else {}
        page=call('page.read',dict(max_chars=24000,**ref))
        require(page.get('url')==pause.get('source_url') and page.get('text') and
                not re.search('验证码|扫码登录|安全验证|拖动滑块|验证手机号|加载中',page['text']),'preserve_window')
        shot=Path(call('page.screenshot',ref)['path'])
        require(shot.resolve(strict=True)==shot and shot.is_relative_to(root/'data/artifacts/agent')
                and shot.suffix.lower()=='.png','invalid_screenshot')
        rid=uuid.uuid4().hex
        proof=dict(bound=bound,captured=access.now().isoformat(),sha=access.digest(shot),path=str(shot))
        access.save(folder/(rid+'.json'),proof)
        return dict(ok=True,review_id=rid,screenshot=str(shot),expires_in_seconds=60,recovered=False)
    require(row.get('active') and args.get('ordinary_page_no_verification') is True,'visual_review_required')
    rid=args['review_id']
    require(re.fullmatch('[0-9a-f]{32}',rid),'invalid_review')
    f=folder/(rid+'.json')
    require(f.resolve()==f and f.is_file(),'review_not_found')
    proof=json.loads(f.read_bytes())
    require(proof['bound']==bound and 0<=(access.now()-access.parse(proof['captured'])).total_seconds()<60
            and access.digest(Path(proof['path']))==proof['sha'],'review_expired_or_changed')
    f.rename(f.with_suffix('.spent'))
    ticket=access.admin(root,'issue-recovery',**bound,purpose='recover',reviewed_at=proof['captured'],
          reviewed_by=args['reviewed_by'],reviewed_url=pause['source_url'],review='ordinary_page_no_verification',
          reviewed_capture_sha256=proof['sha'])['ticket']
    result=call('account.recover_renderer',dict(ticket=ticket),True)
    require(result.get('recovered') is True and result.get('paused') is False,'reconcile_original')
    return dict(ok=True,recovered=True,replayed=False)

def execute(root,host,policy,snapshot,client,cap,name,params):
    codes=[k for k,b in policy.accounts.items() if b['account_id']==params['account_id']]
    require(len(codes)==1,'account_not_bound')
    row=policy.resolve(host,codes[0],snapshot)
    scope=access.status(client)
    pause=row.get('automationPaused') or {}
    if name==DIAG:
        supported=access.RENDERER.issubset(cap['operations'])
        return dict(ok=True,account=codes[0],active=bool(row.get('active')),paused=bool(pause),
                    reason=pause.get('reason') if isinstance(pause,dict) else None,
                    native_recovery=supported,full_reopen=supported and full_reopen(root),
                    scope_ready=access.RENDERER.issubset(scope['operations']),
                    original_owner=(row.get('hive_owner') or {}).get('principal_id')==scope['id'])
    require(row['revision']==params['binding_revision'],'binding_changed')
    args=params.get('args',{})
    base={k:v for k,v in params.items() if k!='args'}
    def call(op,values,write=False):
        req=dict(base,args=values)
        if not write:req['request_id']=uuid.uuid4().hex
        if op=='page.press':req=access.task_grant(root,scope,op,req,row)
        reply=client.call(op,**req)
        require(reply.get('status')=='completed','reconcile_original')
        return reply['result']
    if name in (REVIEW,RECOVER):
        return renderer(root,name,row,scope,base,args,call)
    owner=row.get('hive_owner') or {}
    require(row.get('active') and owner.get('principal_id')==scope['id'] and
            all(owner.get(k)==base[k] for k in ('task_id','epoch')),'original_owner_required')
    require(not pause and not row.get('loginPending'),'preserve_window')
    return page_action(name,args,call)

