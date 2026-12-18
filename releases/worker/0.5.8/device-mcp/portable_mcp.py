"""Stdio adapter for APIS API v1. Uses the local machine, never a caller-supplied URL."""
import asyncio,json,sys,uuid,re,socket
from pathlib import Path
HERE=Path(__file__).resolve().parent
sys.path.insert(0,str(HERE))
from portable_route import listener
from device_policy import DevicePolicy
import device_profile
import device_browser as browser
import device_access as access

def connect(enroll=False):
    root=HERE.parent/'runtime'
    worker=socket.gethostname().upper()
    cfg=json.loads((root.parent/'douyin-mcp-v1/bindings.json').read_bytes())
    if worker!=cfg['worker']:raise ValueError('wrong_device')
    owner=listener(root,dict(worker=worker))
    sys.path.insert(0,str(root/'resources/app/super-worker'))
    from agent_bridge import APISClient
    policy=DevicePolicy(worker,{k:dict(v,worker=worker)for k,v in cfg['accounts'].items()})
    client=access.ensure(root,owner,policy,enroll)
    cap=client.call('capabilities')['result']
    if cap['worker_id']!=worker or cap['api_version']!=1:raise ValueError('unsupported_api')
    return root,worker,owner,client,cap,policy

def probe_local(worker):
    _,host,p,c,cap,_=connect()
    if worker!=host:raise ValueError('wrong_device')
    return dict(ok=True,worker=host,pid=p['pid'],port=p['port'],verified=True,
                candidate=cap.get('candidate_version') or cap['version'],operations=list(cap['operations']))

def build():
    from mcp import types
    from mcp.server.lowlevel import Server
    import worker_client as wc,local_publish as local
    import device_material as media
    import device_receipts as receipts
    root,host,owner,client,cap,policy=connect()
    ops=cap['operations']
    scope=client.call('security.status',request_id=uuid.uuid4().hex)['result']['principal']
    allowed=set(scope['operations'])
    workflow=local.integration(wc)
    catalog={x.name:x for x in workflow._tools(host)}
    catalog.update({t.name:t for t in device_profile.definitions(types,host)})
    media.register(types,host,catalog)
    status_tool='apis_douyin_publish_status'
    catalog[status_tool]=types.Tool(name=status_tool,description='按本机账号和原 publication_id 只读查询任务及平台核验记录。不会重新投稿。under_review 审核中，public 公开，其余不算平台确认。',
        inputSchema=dict(type='object',properties={k:catalog[wc.PUBLISH].inputSchema['properties'][k] for k in ('worker','account','publication_id')},
                         required=['worker','account','publication_id'],additionalProperties=False))
    catalog[wc.PUBLISH].description+=' 已有提交返回原回执，查 apis_douyin_publish_status。结果不明禁止重投。'
    export={'download.capture','download.wait'}<=ops.keys() and (root/'resources/app/super-worker/agent-mcp/serve.py').is_file()
    catalog[wc.START].description='直接采集本机账号。支持原生导出时保存报表，其他版本采集内容管理页当前可见数据。'
    catalog[wc.GUIDE].description='查看本机绑定、可用工具和当前采集方式。'
    catalog[wc.PROBE].description='核对本机监听进程、端口和 API 能力。'
    mapping={}
    for op,spec in ops.items():
        if op in access.RENDERER:continue
        if op not in allowed and '*' not in allowed:continue
        if not re.fullmatch('[a-z][a-z0-9_.]+',op) or op.startswith(('cookies.','account.import')):continue
        name='apis_'+op.replace('.','_')
        if name in catalog:raise ValueError('duplicate_tool')
        props={k:v for k,v in cap['schema']['properties'].items()if k in ('request_id','task_id','epoch','account_id','binding_revision')}
        props['args']=dict(type='object',properties=spec.get('args',{}),additionalProperties=False)
        required=['request_id']+(['account_id'] if spec.get('account') else [])
        catalog[name]=types.Tool(name=name,description=spec.get('description',op),
            inputSchema=dict(type='object',properties=props,required=required,additionalProperties=False))
        mapping[name]=op
    extra=browser.register(types,catalog,cap)
    info=dict(ok=True,worker=host,port=owner['port'],pid=owner['pid'],api_version=1,
              browser_adapter=sorted(extra),
              candidate=cap.get('candidate_version') or cap['version'],accounts=sorted(policy.accounts),
              supported=len(ops),registered=len(catalog),export='xlsx' if export else 'visible_page',
              approval='device_once',automatic_renewal=True,automatic_task_grants=True,
              transport='stdio',recovery='query original request before resuming')
    def invoke(name,args):
        listener(root,dict(worker=host,port=owner['port'],expected_pid=owner['pid']))
        client=access.ensure(root,owner,policy)
        if name==wc.GUIDE:return info
        if name==wc.PROBE:return probe_local(args['worker'])
        snapshot=client.call('status')['result']
        if name in extra:
            return browser.execute(root,host,policy,snapshot,client,cap,name,args)
        if name==status_tool:
            name=wc.PUBLISH
            args=dict(args,action='result')
        if name in media.TOOLS or name in (wc.PUBLISH,'apis_douyin_set_avatar'):
            code=args['account']
            if args['worker']!=host or code not in policy.accounts:raise ValueError('account_not_bound')
            if args.get('action')!='result':policy.resolve(host,code,snapshot)
            if name in media.TOOLS:return media.execute(name,args)
            args=dict(args)
            if name==wc.PUBLISH:
                arguments_pid=args.get('publication_id')
                row=media.source(args)[0]
                ref=media.normalize(args,row)
                prior=receipts.lookup(local.BASE,host,code,args.get('publication_id'),row.get('sha256') or args.get('sha256'))
                if prior:
                    return receipts.reply(prior,args.get('action','check'))
                if args.get('action')=='result':
                    return workflow.invoke(name,{k:v for k,v in args.items() if k in ('worker','account','publication_id','action')})
            if args.get('action')!='result' and any(args.get(k) for k in ('file','source_path','material_id')):
                item=media.execute(name,args)
                args.update(file=item['file'],sha256=item['sha256'])
                if name==wc.PUBLISH:
                    args['source_sha256']=item['source_sha256']
                    if not row:
                        row=media.source(dict(worker=host,account=code,sha256=item['source_sha256']))[0]
                        if row and not arguments_pid:args['publication_id']=row['publication_id']
                        media.normalize(args,row)
                    args.setdefault('publication_id','local-'+code+'-'+item['source_sha256'])
                    prior=receipts.lookup(local.BASE,host,code,args['publication_id'],item['source_sha256'])
                    if prior:return receipts.reply(prior,args.get('action','check'))
                    response=workflow.invoke(name,args)
                    response.update(publication_id=args['publication_id'],assignment_id=ref,material=item)
                    return response
        if name in device_profile.TOOLS:
            return device_profile.execute(root,owner,policy,snapshot,name,args)
        if name in mapping:
            op=mapping[name]
            if ops[op].get('account') or 'account_id'in args:
                keys=[k for k,b in policy.accounts.items() if b['account_id']==args.get('account_id')]
                if len(keys)!=1:raise ValueError('account_not_bound')
                row=policy.resolve(host,keys[0],snapshot)
                if op=='account.resume' and isinstance(row.get('automationPaused'),dict) and row['automationPaused'].get('reason')=='renderer_unresponsive':
                    raise ValueError('renderer_review_required')
                if op in access.WRITES:
                    args=access.task_grant(root,access.status(client),op,args,row)
            if op=='account.open' and args.get('args',{}).get('data_saver') is not False:
                raise ValueError('explicit_full_browser_required')
            if op=='account.open' and access.RENDERER.issubset(ops):
                client=access.ensure(root,owner,policy,renderer=True)
            if op=='account.update' and args.get('args',{}).get('dataSaver'):raise ValueError('full_browser_required')
            return client.call(op,**args)
        if name not in (wc.START,wc.RESULT,wc.PUBLISH):raise ValueError('unknown_tool')
        code=args['account']
        if args['worker']!=host or code not in policy.accounts:raise ValueError('account_not_bound')
        if name!=wc.RESULT and args.get('action')!='result':
            policy.resolve(host,code,snapshot)
        return workflow.invoke(name,args)
    server=Server('APIS Device MCP',instructions='Use apis_worker_guide. Never replay unknown submissions. Use the original request for recovery.')
    @server.list_tools()
    async def tools():return list(catalog.values())
    @server.call_tool()
    async def call(name,arguments):
        try:result=await asyncio.to_thread(invoke,name,arguments)
        except Exception as exc:
            code=str(exc) if isinstance(exc,ValueError) and re.fullmatch('[a-z_]{1,65}',str(exc))else 'inspect_original_request'
            result=dict(ok=False,error=code,retryable=False,request_id=arguments.get('request_id'))
        return types.CallToolResult(content=[types.TextContent(type='text',text=json.dumps(result,ensure_ascii=False))],
          structuredContent=result,isError=result.get('ok') is False or result.get('status') in ('unknown','rejected','failed'))
    return server

async def main():
    from mcp.server.stdio import stdio_server
    server=build()
    async with stdio_server()as streams:
        await server.run(*streams,server.create_initialization_options())
if __name__=='__main__':asyncio.run(main())
