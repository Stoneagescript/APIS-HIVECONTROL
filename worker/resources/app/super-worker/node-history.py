"""Credential-free, durable node observations and incident windows (SQLite, local only)."""
import argparse,datetime,hashlib,html,json,os,sqlite3,sys,uuid
from pathlib import Path

REASONS={
 'socks_policy_denied':'代理端规则拒绝连接（SOCKS5 REP=2）',
 'socks_auth_failed':'SOCKS5 认证失败','socks_method_rejected':'SOCKS5 认证方式被拒绝',
 'socks_network_unreachable':'代理报告网络不可达','socks_host_unreachable':'代理报告目标不可达',
 'socks_connection_refused':'代理报告目标拒绝连接','socks_ttl_expired':'代理连接超时（TTL）',
 'socks_connect_rejected':'SOCKS5 拒绝连接','socks_protocol_error':'SOCKS5 协议异常',
 'front_proxy_rejected':'系统前置代理拒绝连接','connection_timeout':'连接超时',
 'connection_refused':'连接被拒绝','dns_failed':'DNS 解析失败','tls_failed':'TLS 握手失败',
 'exit_service_unavailable':'出口查询失败（连接已建立）','probe_deadline':'检测超时',
 'probe_start_failed':'检测进程启动失败','probe_output_invalid':'检测结果异常',
 'geolocation_unavailable':'出口地区检测失败（未根据备注推断）',
 'enable_system_proxy_for_foreign_node':'系统前置代理未启用',
 'system_pac_requires_explicit_chain_support':'暂不支持系统 PAC 前置代理',
 'unsupported_system_proxy':'系统代理配置不受支持','invalid_upstream_mode':'前置连接方式无效',
 'invalid_probe_input':'检测配置无效','network_interrupted':'网络中断'}

def now():return datetime.datetime.now(datetime.timezone.utc).isoformat(timespec='milliseconds').replace('+00:00','Z')
def moment(value):return datetime.datetime.fromisoformat(value.replace('Z','+00:00')).timestamp()
def stamp(value):return datetime.datetime.fromtimestamp(moment(value),datetime.timezone.utc).isoformat(timespec='milliseconds').replace('+00:00','Z')
def clean_code(value):return value if isinstance(value,str) and value in REASONS else 'network_interrupted'
def duration(a,b):return max(0,round((moment(b)-moment(a))*1000))
def connect(root):
 directory=Path(root)/'node-monitor';directory.mkdir(parents=True,exist_ok=True)
 db=sqlite3.connect(directory/'history.sqlite3',timeout=15);db.row_factory=sqlite3.Row
 # Keep the complete accepted incident history; stop accepting writes at the cap.
 # Export/archive the database offline rather than silently dropping failures.
 db.execute('PRAGMA max_page_count='+str(max(1,(64*1024*1024)//db.execute('PRAGMA page_size').fetchone()[0])))
 db.execute('PRAGMA journal_size_limit=4194304')
 db.executescript('''CREATE TABLE IF NOT EXISTS observations (
 probe_id TEXT PRIMARY KEY,node_id TEXT NOT NULL,name TEXT NOT NULL,revision INTEGER NOT NULL,
 checked_at TEXT NOT NULL,status TEXT NOT NULL,code TEXT,reason TEXT,route TEXT,probe_ms INTEGER,source TEXT NOT NULL);
 CREATE INDEX IF NOT EXISTS observation_node_time ON observations(node_id,checked_at);
 CREATE TABLE IF NOT EXISTS incidents (
 id INTEGER PRIMARY KEY AUTOINCREMENT,node_id TEXT NOT NULL,name TEXT NOT NULL,revision INTEGER NOT NULL,
 started_at TEXT NOT NULL,last_failed_at TEXT NOT NULL,ended_at TEXT,end_type TEXT,
 last_success_before TEXT,failures INTEGER NOT NULL,first_reason TEXT NOT NULL,last_reason TEXT NOT NULL,
 max_gap_ms INTEGER NOT NULL DEFAULT 0,history_incomplete INTEGER NOT NULL DEFAULT 0);
 CREATE TABLE IF NOT EXISTS health (node_id TEXT PRIMARY KEY,revision INTEGER NOT NULL,last_at TEXT NOT NULL,last_success TEXT,active_incident INTEGER);
 ''');return db,directory

def record(root,node_id,name,result,source='probe',revision=1,history_incomplete=False):
 if not isinstance(node_id,str) or not node_id or len(node_id)>100:raise ValueError('invalid_node_id')
 at=stamp(result.get('checkedAt') or now());status=result.get('status')
 if status not in ['passed','failed','connected']:status='failed'
 code=None if status=='passed' else clean_code(result.get('code'))
 reason=None if status=='passed' else REASONS[code]
 # Never save free-form exception messages, URLs, credentials or query strings.
 name=str(name)[:100];revision=int(revision)
 route=result.get('route') if result.get('route') in ['system-to-socks','direct-to-socks'] else None
 pid=result.get('probe_id')
 if not isinstance(pid,str) or not 1<=len(pid)<=100:pid=hashlib.sha256((node_id+'|'+at+'|'+str(revision)).encode()).hexdigest()
 ms=result.get('duration_ms');ms=ms if isinstance(ms,(int,float)) and 0<=ms<=3600000 else None
 db,directory=connect(root)
 try:
  db.execute('BEGIN IMMEDIATE')
  inserted=db.execute('INSERT OR IGNORE INTO observations VALUES (?,?,?,?,?,?,?,?,?,?,?)',(pid,node_id,name,revision,at,status,code,reason,route,ms,source if source in ['probe','parent','historical'] else 'probe')).rowcount
  old=db.execute('SELECT * FROM health WHERE node_id=?',(node_id,)).fetchone()
  if inserted and (not old or at>old['last_at']):
   active=old['active_incident'] if old else None;last_success=old['last_success'] if old else None
   gap=duration(old['last_at'],at) if old else 0
   if active and old['revision']!=revision:
    db.execute('UPDATE incidents SET ended_at=?,end_type=? WHERE id=?',(at,'configuration_changed',active));active=None;last_success=None
   if old and old['revision']!=revision:last_success=None
   if active:db.execute('UPDATE incidents SET max_gap_ms=MAX(max_gap_ms,?) WHERE id=?',(gap,active))
   if status=='passed':
    if active:db.execute('UPDATE incidents SET ended_at=?,end_type=? WHERE id=?',(at,'recovered',active));active=None
    last_success=at
   elif active:
    db.execute('UPDATE incidents SET last_failed_at=?,failures=failures+1,last_reason=?,history_incomplete=MAX(history_incomplete,?) WHERE id=?',(at,reason,int(history_incomplete),active))
   else:
    active=db.execute('INSERT INTO incidents(node_id,name,revision,started_at,last_failed_at,last_success_before,failures,first_reason,last_reason,history_incomplete) VALUES (?,?,?,?,?,?,1,?,?,?)',(node_id,name,revision,at,at,last_success,reason,reason,int(history_incomplete))).lastrowid
   db.execute('INSERT OR REPLACE INTO health VALUES (?,?,?,?,?)',(node_id,revision,at,last_success,active))
  export_html(db,directory)
  db.commit()
  incident=db.execute('SELECT i.* FROM incidents i JOIN health h ON h.active_incident=i.id WHERE h.node_id=?',(node_id,)).fetchone()
  return {'recorded':bool(inserted),'probe_id':pid,'reason':reason,'incidentSince':incident['started_at'] if incident else None}
 finally:db.close()

def local(value):
 if not value:return '—'
 return datetime.datetime.fromtimestamp(moment(value),datetime.timezone(datetime.timedelta(hours=8))).strftime('%Y-%m-%d %H:%M:%S')
def elapsed(ms):
 seconds=ms//1000;return f'{seconds//3600}小时 {(seconds%3600)//60}分 {seconds%60}秒'
def export_html(db,directory):
 e=lambda value:html.escape(str(value if value is not None else '—'))
 incidents=db.execute('SELECT i.*,h.last_at FROM incidents i LEFT JOIN health h ON h.node_id=i.node_id ORDER BY i.started_at DESC LIMIT 100').fetchall()
 rows=[]
 for i in incidents:
  end=i['ended_at'] or i['last_at'];state={'recovered':'已恢复','configuration_changed':'配置已变更'}.get(i['end_type'],'未观察到恢复')
  note='历史补录/监测有空档，不能认定全程中断' if i['history_incomplete'] or i['max_gap_ms']>150000 else '按检测时点计算'
  rows.append('<tr>'+''.join('<td>'+e(v)+'</td>' for v in [i['name'],local(i['started_at']),local(i['last_failed_at']),local(i['ended_at']),elapsed(duration(i['started_at'],end)),state,i['failures'],i['first_reason'],i['last_reason'],note])+'</tr>')
 observations=db.execute('SELECT * FROM observations ORDER BY checked_at DESC LIMIT 100').fetchall()
 checks=['<tr>'+''.join('<td>'+e(v)+'</td>' for v in [local(o['checked_at']),o['name'],{'passed':'正常','failed':'失败','connected':'出口核验未完成'}[o['status']],o['reason'],o['route'],o['probe_ms']])+'</tr>' for o in observations]
 doc='''<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta http-equiv="refresh" content="30"><title>APIS 节点故障档案</title><style>body{font:14px/1.6 system-ui;margin:30px;background:#111827;color:#e5eaf4}h1{color:#ffd765}table{border-collapse:collapse;width:100%;font-size:13px;margin-bottom:30px}td,th{border:1px solid #3b4760;padding:8px;text-align:left}th{background:#25324a}p{color:#b5c4db}.scroll{overflow:auto}</style><h1>🐝 APIS 节点故障档案</h1><p>时间：北京时间（UTC+8）。每次检测留档；连续失败合并为一次故障，恢复后填写结束时间。未知原因记为“网络中断”。持续时长为检测得到的观察窗口，不能精确证明每一秒都中断。APIS 关闭、监控关闭期间不检测，也不冒充连续可用或连续故障。</p>'''
 doc+=f'<p>报告更新：{e(local(now()))}。页面显示最近100条，完整历史保存在同目录 history.sqlite3；不含账号密码、代理认证或 Cookie。</p><h2>故障起止</h2><div class="scroll"><table><tr>'+''.join('<th>'+v+'</th>' for v in ['节点','首次发现失败','最后一次失败','恢复/结束','观察窗口时长','状态','失败次数','首次原因','最近原因','说明'])+'</tr>'+''.join(rows)+'</table></div><h2>逐次检测</h2><div class="scroll"><table><tr>'+''.join('<th>'+v+'</th>' for v in ['时间','节点','结果','原因','链路','检测耗时 ms'])+'</tr>'+''.join(checks)+'</table></div></html>'
 temp=directory/('report-'+uuid.uuid4().hex+'.tmp');temp.write_text(doc,encoding='utf8');os.replace(temp,directory/'故障记录.html')

def bind(data):
 """Explicit context for new registry; fingerprint matching for the already-running older app."""
 if data.get('historyRoot') and data.get('nodeId'):return Path(data['historyRoot']),data['nodeId'],data.get('nodeName','节点'),data.get('nodeRevision',1)
 if os.environ.get('APIS_NATIVE_TEST')=='1':return None
 root=Path(os.environ.get('APIS_DATA_ROOT') or Path(__file__).resolve().parent/'.runtime/desktop')
 try:
  fingerprint=hashlib.sha256(data['proxyUrl'].encode()).hexdigest()
  nodes=json.loads((root/'nodes.json').read_text(encoding='utf8'))['nodes']
  node=next(n for n in nodes if n.get('fingerprint')==fingerprint)
  return root,node['id'],node['name'],node.get('revision',1)
 except (OSError,ValueError,KeyError,StopIteration):return None

def import_emergency(root):
 file=Path(root)/'node-monitor/emergency.jsonl'
 if not file.exists():return
 db,_=connect(root)
 try:
  with file.open(encoding='utf8') as stream:
   for line in stream:
    if not line.endswith('\n'):break
    try:
     d=json.loads(line);r=d['result'];at=stamp(r['checkedAt']);revision=int(d.get('revision',1));pid=hashlib.sha256((d['nodeId']+'|'+at+'|'+str(revision)).encode()).hexdigest()
     if db.execute('SELECT 1 FROM observations WHERE probe_id=?',(pid,)).fetchone():continue
     record(root,d['nodeId'],d['nodeName'],r,source='parent',revision=revision)
    except (ValueError,KeyError,TypeError):continue
 finally:db.close()

if __name__=='__main__':
 try:
  p=argparse.ArgumentParser();p.add_argument('command',choices=['record','list']);p.add_argument('--root',type=Path,required=True);a=p.parse_args()
  if a.command=='record':
   d=json.loads(sys.stdin.buffer.read(65537));import_emergency(a.root);print(json.dumps(record(a.root,d['nodeId'],d['nodeName'],d['result'],source='parent',revision=d.get('revision',1)),ensure_ascii=True))
  else:
   db,_=connect(a.root);print(json.dumps({'incidents':[dict(r) for r in db.execute('SELECT * FROM incidents ORDER BY id DESC LIMIT 100')]},ensure_ascii=True));db.close()
 except Exception:print(json.dumps({'status':'failed','code':'history_write_failed'}));sys.exit(2)
