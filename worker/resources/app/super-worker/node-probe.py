"""Bounded APIS adapter for our existing tools/socks5-speed.py and socks5_probe.py."""
import importlib.util,json,sys,time,ipaddress,threading,socket,ssl,re,uuid
from pathlib import Path
ROOT=Path(__file__).resolve().parent
sys.path.insert(0,str(ROOT.parent))
spec=importlib.util.spec_from_file_location('local_speed',ROOT.parent/'tools/socks5-speed.py')
speed=importlib.util.module_from_spec(spec);spec.loader.exec_module(speed)
route_spec=importlib.util.spec_from_file_location('route_planner',ROOT/'route-planner.py');planner=importlib.util.module_from_spec(route_spec);route_spec.loader.exec_module(planner)
from alqq_system_proxy import connect_socks
history_spec=importlib.util.spec_from_file_location('node_history',ROOT/'node-history.py');history=importlib.util.module_from_spec(history_spec);history_spec.loader.exec_module(history)
geo_spec=importlib.util.spec_from_file_location('node_geo',ROOT/'node-geography.py');geography=importlib.util.module_from_spec(geo_spec);geo_spec.loader.exec_module(geography)

def error_code(error):
    message=str(error)
    reply=re.fullmatch(r'SOCKS5 CONNECT failed: (\d+)',message)
    if reply:return {2:'socks_policy_denied',3:'socks_network_unreachable',4:'socks_host_unreachable',5:'socks_connection_refused',6:'socks_ttl_expired'}.get(int(reply[1]),'socks_connect_rejected')
    if message=='SOCKS5 authentication failed':return 'socks_auth_failed'
    if message=='Unsupported SOCKS5 authentication':return 'socks_method_rejected'
    if message.startswith('HTTP proxy CONNECT failed:'):return 'front_proxy_rejected'
    if message.startswith('Invalid SOCKS5'):return 'socks_protocol_error'
    if message in history.REASONS:return message
    if isinstance(error,socket.gaierror):return 'dns_failed'
    if isinstance(error,TimeoutError):return 'connection_timeout'
    if isinstance(error,ConnectionRefusedError):return 'connection_refused'
    if isinstance(error,ssl.SSLError):return 'tls_failed'
    return 'network_interrupted'

def _run(data):
    proxy=speed.parse_proxy(data['proxyUrl']);result={'status':'failed','engine':'tools/socks5-speed.py','latency_ms':None,'ip':None,'download_mbps':None}
    begin=time.monotonic()
    try:via,route=planner.choose(data['proxyUrl'],data.get('upstreamMode','auto'),data.get('region',''))
    except ValueError as error:
        result['code']=error_code(error);return result
    result['route']=route
    cached=data.get('geography') or {}
    try:
        # Location is refreshed at most daily by automatic monitoring; an explicit check can refresh.
        if data.get('discoverRegion'):
            result['geography']=geography.locate(data['proxyUrl'],via)
            measured=result['geography']['countryCode']
            via,route=planner.choose(data['proxyUrl'],data.get('upstreamMode','auto'),measured)
            result['route']=route;result['region']=measured
        elif cached.get('status')=='detected':result['geography']=cached
    except Exception as error:
        result['geography']={'status':'failed','code':error_code(error)}
        result['code']=str(error) if str(error)=='enable_system_proxy_for_foreign_node' else 'geolocation_unavailable'
        return result
    if via:speed.tunnel=lambda proxy,timeout=3,target=speed.TARGET:connect_socks(data['proxyUrl'],target,443,via=via)
    try:
        connect_begin=time.monotonic()
        with speed.tunnel(proxy,timeout=4,target='www.baidu.com'):pass
        result.update(status='connected',latency_ms=round((time.monotonic()-connect_begin)*1000))
    except Exception as error:
        result['code']=error_code(error);return result
    for host,route in [('api.ipify.org','/'),('checkip.amazonaws.com','/'),('www.cloudflare.com','/cdn-cgi/trace')]:
        conn=None;timer=None
        try:
            conn=speed.https_connection(proxy,host,timeout=5)
            timer=threading.Timer(6,conn.close);timer.daemon=True;timer.start()
            conn.request('GET',route,headers={'User-Agent':'APIS/0.3','Connection':'close'})
            response=conn.getresponse();text=response.read(4096).decode('utf8',errors='replace').strip()
            if response.status!=200:continue
            if route.endswith('/trace'):text=next((x[3:] for x in text.splitlines() if x.startswith('ip=')),'')
            ip=ipaddress.ip_address(text)
            if not ip.is_global:continue
            result.update(status='passed',ip=str(ip),exit_source=host);break
        except Exception:continue
        finally:
            if timer:timer.cancel()
            if conn:conn.close()
    if not result['ip']:result['code']='exit_service_unavailable'
    if result.get('ip') and result.get('geography',{}).get('status')=='detected' and result['ip']!=result['geography']['ip']:
        try:result['geography']=geography.locate(data['proxyUrl'],via,result['ip']);result['region']=result['geography']['countryCode']
        except Exception:result['geography']={'status':'failed','code':'exit_ip_changed'};result.update(status='connected',code='geolocation_unavailable')
    if data.get('bandwidth'):
        conn=timer=None
        try:
            conn=speed.https_connection(proxy,speed.TARGET,timeout=5)
            timer=threading.Timer(10,conn.close);timer.daemon=True;timer.start()
            conn.request('GET','/__down?bytes=262144',headers={'Accept-Encoding':'identity','Cache-Control':'no-cache'})
            response=conn.getresponse()
            if response.status!=200:raise ValueError('download_http_status')
            received=0;started=time.monotonic()
            while received<262144 and time.monotonic()-started<8:
                chunk=response.read1(min(16384,262144-received))
                if not chunk:break
                received+=len(chunk)
            elapsed=time.monotonic()-started
            if received:result.update(download_mbps=round(received*8/max(elapsed,.001)/1e6,3),download_bytes=received,download_seconds=round(elapsed,3),download_source=speed.TARGET)
            else:result['download_code']='empty_download'
        except Exception:result['download_code']='download_unavailable'
        finally:
            if timer:timer.cancel()
            if conn:conn.close()
    result['duration_ms']=round((time.monotonic()-begin)*1000);return result

def run(data):
    original=speed.tunnel;started=time.monotonic()
    try:result=_run(data)
    finally:speed.tunnel=original
    result['duration_ms']=round((time.monotonic()-started)*1000)
    if result['status']!='passed':result['reason']=history.REASONS[history.clean_code(result.get('code'))]
    return result

if __name__=='__main__':
    data={}
    try:data=json.loads(sys.stdin.buffer.read(65537));result=run(data)
    except Exception:result={'status':'failed','code':'invalid_probe_input','reason':history.REASONS['invalid_probe_input']}
    result.update(probe_id=uuid.uuid4().hex,checkedAt=history.now())
    context=history.bind(data)
    if context:
        try:
            root,node_id,name,revision=context
            history.import_emergency(root)
            saved=history.record(root,node_id,name,result,revision=revision)
            result.update(historySaved=True,reason=saved['reason'],incidentSince=saved['incidentSince'])
        except Exception:result.update(historySaved=False,historyCode='history_write_failed')
    print(json.dumps(result))
