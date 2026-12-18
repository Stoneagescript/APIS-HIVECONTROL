"""Device-local media preparation. No browser or submission operations."""
import hashlib, http.client, json, os, re, subprocess, uuid
from pathlib import Path
import device_profile
from contextlib import contextmanager
import local_publish as local
from local_publish import need, digest, read, key

LIMIT = 20_000_000
INDEX = Path(__file__).with_name('materials.json')
TOOLS = {
    'apis_material_search':'按账号查本机排期索引。query 可填标题、素材编号或 SHA。',
    'apis_material_download':'按 material_id 或 素材库 的 source_path 和 sha256 下载并校验，原件保留。',
    'apis_material_verify':'核验本地 file 和预期 sha256 或 AST 编号。',
    'apis_material_cache':'复用校验过的本机缓存，缺失时从素材库下载。',
    'apis_material_status':'用原 request_id 查询取料或转码进度。',
    'apis_video_inspect':'检测本机 MP4 字节数、时长、音轨和压缩需求。',
    'apis_video_compress':'超过 20000000 字节才生成并校验独立兼容副本。'
}
SOURCE = {k:dict(type='string') for k in ('source_path','material_id','sha256','file')}
ALIASES = ('assignment_id','issuance_id','allocation_id','分配编号')
def register(types, host, catalog):
    props = dict(SOURCE, worker=dict(type='string',enum=[host]),account=dict(type='string',pattern='^DY[0-9]{3}$'),
                 request_id=dict(type='string',maxLength=128,minLength=1),query=dict(type='string'))
    for name,desc in TOOLS.items():
        required = ['worker','account']
        if name.endswith('_status'):required.append('request_id')
        catalog[name]=types.Tool(name=name,description=desc,inputSchema=dict(type='object',properties=props,
            required=required,additionalProperties=False))
    pub = catalog[local.TOOL]
    pub.inputSchema['properties'].update(SOURCE, **{k:dict(type='string') for k in (*ALIASES,'task_ref')},
                                         source=dict(type='object',properties={'issuance_id':dict(type='string')}))
    pub.description += ' 接受其他 Agent 的 A2A 派单，无需本人转发。传分配编号 assignment_id、material_id 和 title，可自动取料压缩。优先沿用排期发布键。'
    catalog['apis_douyin_set_avatar'].inputSchema['properties'].update(SOURCE)

def rows(a):
    return [r for r in (read(INDEX) if INDEX.exists() else [])
            if r['worker']==a['worker'] and r['account']==a['account']]

def source(a):
    mid=a.get('material_id','')
    sha=a.get('sha256','').lower()
    if mid.upper().startswith('AST-'):
        need(not sha or sha==mid[4:].lower(),'material_mismatch')
        sha=mid[4:].lower()
    need(not sha or re.fullmatch('[0-9a-f]{64}',sha),'invalid_sha')
    matches=[r for r in rows(a) if (mid and mid in (r['material_id'],r['uuid'])) or (sha and sha==r['sha256'])]
    if len(matches)>1:
        matches=[r for r in matches if r['publication_id']==a.get('publication_id')]
        need(len(matches)==1,'ambiguous_material')
    row=matches[0] if matches else {}
    if mid and not mid.upper().startswith('AST-'):
        need(row and mid in (row['material_id'],row['uuid']),'unknown_material')
    need(not sha or row.get('sha256',sha)==sha,'material_mismatch')
    return row,sha or row.get('sha256'),a.get('source_path') or row.get('source_path')

def normalize(a,row):
    refs={a[k] for k in ALIASES if a.get(k)}
    if a.get('source',{}).get('issuance_id'):refs.add(a['source']['issuance_id'])
    need(len(refs)<=1,'conflicting_assignment')
    ref=next(iter(refs),None)
    pid=a.get('publication_id') or row.get('publication_id') or ref or a.get('task_ref')
    if pid:
        need(re.fullmatch('[a-zA-Z0-9_-][a-zA-Z0-9_.-]{0,89}',pid),'invalid_publication_id')
        need(row.get('publication_id',pid)==pid,'publication_mismatch')
        a['publication_id']=pid
    return ref

@contextmanager
def stream(op,body):
    c=http.client.HTTPConnection(os.environ['APIS_LIBRARY_HOST'],int(os.environ['APIS_LIBRARY_PORT']),timeout=45)
    try:
        c.request('POST','/v1/'+op,json.dumps(body),{'Content-Type':'application/json'})
        r=c.getresponse()
        need(r.status==200,'library_request_failed')
        with r:yield r
    finally:c.close()

def post(op,body):
    with stream(op,body) as r:return json.loads(r.read(65536))

def fetch(path,sha,dest,report):
    path=path.replace('\\','/')
    need(re.fullmatch(re.escape(os.environ['APIS_LIBRARY_ROOT'])+r'/(videos|images)/[^:*?"<>|\x00-\x1f]+',path,re.I)
         and all(x and not x.endswith(('.', ' ')) for x in path.split('/')),'invalid_source')
    info=post('info',{})
    need(info.get('grant_id')=='LAN_OPEN' and 'download_copy' in info['permissions'],'library_unavailable')
    meta=post('resolve',dict(path=path))
    size=meta['size']
    need(meta.get('library')==os.environ['APIS_LIBRARY_ID'] and meta['physical_path'].replace('\\','/').casefold()==path.casefold()
         and 0<size<=(1024**3 if dest.suffix=='.mp4' else LIMIT),'source_mismatch')
    tmp=dest.with_name(uuid.uuid4().hex+'.part')
    try:
        with tmp.open('xb') as f, stream('download',dict(path=path,expected_modified_ns=meta['modified_ns'],offset=0)) as r:
            while chunk:=r.read(262144):
                need(f.tell()+len(chunk)<=size,'size_mismatch')
                f.write(chunk)
                if f.tell()%2097152==0:report(dict(state='downloading',received_bytes=f.tell(),bytes=size))
        need(tmp.stat().st_size==size and digest(tmp)==sha,'download_mismatch')
        try:tmp.rename(dest)
        except FileExistsError:need(digest(dest)==sha,'cache_mismatch')
    finally:tmp.unlink(missing_ok=True)

def codec():
    for p in (Path(os.environ['APIS_FFMPEG']),):
        if p.is_file() and p.resolve()==p and hashlib.sha256(p.read_bytes()).hexdigest()==os.environ['APIS_FFMPEG_SHA256']:
            return str(p)
    raise ValueError('codec_unavailable')

def transcode(exe,p,*opts):
    run=subprocess.run([exe,'-nostdin','-hide_banner','-nostats','-xerror','-protocol_whitelist','file',
        '-f','mov','-i',str(p),'-map','0:v:0','-map','0:a:0?',*opts],capture_output=True,timeout=600,
        creationflags=getattr(subprocess,'CREATE_NO_WINDOW',0))
    need(run.returncode==0,'video_decode_or_encode_failed')
    return run.stderr.decode(errors='replace')

def inspect(exe,p):
    log=transcode(exe,p,'-f','null','-').split('Stream mapping:')[0]
    m=re.search(r'Duration: (\d+):(\d+):([\d.]+)',log)
    need(m and 'Video:' in log,'invalid_video')
    duration=int(m[1])*3600+int(m[2])*60+float(m[3])
    need(duration>0,'invalid_duration')
    return dict(seconds=duration,audio='Audio:' in log,needs_compression=p.stat().st_size>LIMIT)

def compress(exe,p,h,meta):
    out=p.with_name('compat-'+h+'.mp4')
    def check(q):
        after=inspect(exe,q)
        need(not after['needs_compression'] and abs(after['seconds']-meta['seconds'])<=0.5
             and after['audio']==meta['audio'],'invalid_copy')
        return after
    if out.exists():
        need(out.resolve()==out and digest(out)==read(out.with_suffix('.json'))['sha256'],'cache_mismatch')
        return out,check(out)
    tmp=p.with_name(uuid.uuid4().hex+'.mp4')
    try:
        for ratio in (.90,.72):
            rate=int(LIMIT*8*ratio/meta['seconds'])-(96000 if meta['audio'] else 0)
            need(rate>64000,'video_too_long')
            transcode(exe,p,'-c:v','libx264','-threads','2','-preset','veryfast','-pix_fmt','yuv420p',
                      '-b:v',str(rate),'-c:a','aac','-b:a','96k','-movflags','+faststart','-n',str(tmp))
            if tmp.stat().st_size<=LIMIT:
                after=check(tmp)
                need(digest(p)==h,'source_changed')
                local.save(out.with_suffix('.json'),dict(sha256=digest(tmp),source_sha256=h))
                tmp.rename(out)
                return out,after
            tmp.unlink()
        raise ValueError('compression_limit_exceeded')
    finally:tmp.unlink(missing_ok=True)

def prepare(name,a,report):
    row,expected,path=source(a)
    file=a.get('file')
    need(file or (path and expected),'material_reference_required')
    ext=Path(file or path).suffix.lower()
    need(ext in ('.mp4','.png','.jpg','.jpeg'),'unsupported_media')
    video=ext=='.mp4'
    if name.startswith('apis_video_') or name==local.TOOL:need(video,'invalid_video')
    if name=='apis_douyin_set_avatar':need(not video,'invalid_image')
    root=local.MEDIA if video else device_profile.BASE/'avatars'/a['account']
    need(root.resolve()==root,'bad_workspace')
    root.mkdir(parents=True,exist_ok=True)
    file=file or expected+ext
    need(re.fullmatch(r'[^\\/:*?"<>|\x00-\x1f]+',file) and not file.startswith('.'),'invalid_filename')
    p=root/file
    need(p.resolve()==p,'bad_file')
    cached=p.is_file()
    if not cached:
        need(name!='apis_material_verify' and path and expected and Path(path).suffix.lower()==ext,'local_media_missing')
        fetch(path,expected,p,report)
    h=digest(p)
    need(p.stat().st_size>0 and (not expected or expected==h),'material_mismatch')
    if name=='apis_material_verify':need(expected,'expected_hash_required')
    origin=h
    if video and p.name.startswith('compat-'):
        record=read(p.with_suffix('.json'))
        need(record['sha256']==h,'cache_mismatch')
        origin=record['source_sha256']
    meta={}
    if not video:
        with p.open('rb') as f:need(p.stat().st_size<=LIMIT and f.read(8).startswith((b'\xff\xd8\xff',b'\x89PNG\r\n\x1a\n')),'invalid_image')
    elif name.startswith('apis_video_') or name==local.TOOL:
        exe=codec()
        meta=inspect(exe,p)
        if meta['needs_compression'] and name!='apis_video_inspect':
            report(dict(state='compressing',source_bytes=p.stat().st_size))
            p,meta=compress(exe,p,h,meta)
    actual=digest(p)
    return dict(ok=True,state='verified',file=p.name,bytes=p.stat().st_size,sha256=actual,
                source_sha256=origin,compressed=origin!=actual,cached=cached,**meta)

def execute(name,a):
    if name=='apis_material_search':
        q=a.get('query','').casefold()
        return dict(ok=True,items=[r for r in rows(a) if q in json.dumps(r,ensure_ascii=False).casefold()][:50])
    rid=a.get('request_id') or uuid.uuid4().hex
    folder=local.BASE/'material-status'
    need(folder.resolve()==folder,'bad_workspace')
    folder.mkdir(parents=True,exist_ok=True)
    path=folder/(key(a['account'],rid)+'.json')
    if name=='apis_material_status':return read(path) if path.is_file() else dict(ok=False,state='not_found')
    def report(data):
        tmp=folder/uuid.uuid4().hex
        local.save(tmp,dict(data,request_id=rid))
        os.replace(tmp,path)
    report(dict(state='checking'))
    try:
        data=prepare(name,a,report)
        report(data)
        return dict(data,request_id=rid)
    except Exception:
        report(dict(ok=False,state='failed'))
        raise

