"""Discover actual SOCKS egress country, not the advertised server location."""
import json,ssl,http.client,time,ipaddress
from urllib.parse import quote
def fetch_body(proxy,host,path,via=None):
    from alqq_system_proxy import connect_socks
    bounded=getattr(_preview,'deadline',None) is not None
    opts={'limit':_limit} if bounded else {}
    if bounded:_preview.source=host
    with connect_socks(proxy,host,443,via=via,**opts) as raw:
        raw.settimeout(_limit('tls',6))
        with ssl.create_default_context().wrap_socket(raw,server_hostname=host) as tls:
            tls.settimeout(_limit('http',6))
            tls.sendall(('GET '+path+' HTTP/1.1\r\nHost: '+host+'\r\nAccept: application/json\r\nConnection: close\r\n\r\n').encode())
            response=http.client.HTTPResponse(tls);response.begin()
            if response.status!=200:raise ValueError('geolocation_service_unavailable')
            tls.settimeout(_limit('response',6))
            body=response.read(32769)
            _limit('parse',6)
            if len(body)>32768:raise ValueError('geolocation_response_invalid')
            return body
def fetch_json(proxy,host,path,via=None):
    return json.loads(fetch_body(proxy,host,path,via))

def locate_primary(proxy,via=None,expected_ip=None):
    # This request also observes the proxy exit. Never send proxy credentials to the API.
    d=fetch_json(proxy,'ipwho.is','/'+(quote(expected_ip,safe=':') if expected_ip else ''),via)
    ip=str(ipaddress.ip_address(d['ip']))
    if not ipaddress.ip_address(ip).is_global or d.get('success') is not True or expected_ip and ip!=expected_ip:raise ValueError('geolocation_response_invalid')
    country=d.get('country_code','')
    if len(country)!=2 or not country.isascii() or not country.isalpha() or country.upper()=='XX':raise ValueError('geolocation_response_invalid')
    timezone=d.get('timezone',{})
    timezone=timezone.get('id','') if isinstance(timezone,dict) else ''
    # Preserve only the provider's named timezone, not its offset or a guessed country default.
    if not isinstance(timezone,str) or len(timezone)>100:timezone=''
    return {'ip':ip,'countryCode':country.upper(),'country':str(d.get('country',''))[:80],'region':str(d.get('region',''))[:80],'city':str(d.get('city',''))[:80],'timezone':timezone,'source':'ipwho.is','checkedAt':time.strftime('%Y-%m-%dT%H:%M:%SZ',time.gmtime()),'status':'detected'}

# Lightweight form preview. Every request traverses the supplied SOCKS endpoint;
# direct/chained describe only the route TO that endpoint, never a site bypass.
def locate_trace(proxy,via=None,expected_ip=None):
    host='www.cloudflare.com'
    body=fetch_body(proxy,host,'/cdn-cgi/trace',via).decode('ascii')
    fields=dict(line.split('=',1) for line in body.splitlines() if '=' in line)
    ip=ipaddress.ip_address(fields.get('ip',''))
    country=fields.get('loc','')
    if not ip.is_global or expected_ip and ip != ipaddress.ip_address(expected_ip):
        raise ValueError('geolocation_response_invalid')
    if len(country)!=2 or not country.isascii() or not country.isalpha() or country.upper()=='XX':
        raise ValueError('country_code_unavailable')
    return {'ip':str(ip),'countryCode':country.upper(),'country':'','region':'','city':'',
            'timezone':'','source':host+'/cdn-cgi/trace',
            'checkedAt':time.strftime('%Y-%m-%dT%H:%M:%SZ',time.gmtime()),'status':'detected'}

def locate(proxy,via=None,expected_ip=None):
    try:
        return locate_primary(proxy,via,expected_ip)
    except (OSError,ValueError,KeyError,http.client.HTTPException) as error:
        if getattr(_preview,'deadline',None) is not None:
            if str(error)=='SOCKS5 authentication failed':raise
            _preview.failures.append(_failure(error))
            _limit('connect',6)
        return locate_trace(proxy,via,expected_ip)

def ipip(proxy,via=None):
    d=fetch_json(proxy,'myip.ipip.net','/json',via)
    if d.get('ret')!='ok':raise ValueError('geolocation_response_invalid')
    data=d['data'];ip=str(ipaddress.ip_address(data['ip']));location=data['location']
    if not ipaddress.ip_address(ip).is_global or not isinstance(location,list) or len(location)<3 or not all(isinstance(x,str) for x in location):raise ValueError('geolocation_response_invalid')
    countries={'中国':'CN','香港':'HK','澳门':'MO','台湾':'TW','中国香港':'HK','中国澳门':'MO','中国台湾':'TW','泰国':'TH','美国':'US','日本':'JP','韩国':'KR','新加坡':'SG','马来西亚':'MY','越南':'VN','印度尼西亚':'ID','菲律宾':'PH','德国':'DE','英国':'GB','法国':'FR','加拿大':'CA','澳大利亚':'AU'}
    country=countries.get(location[0])
    if country=='CN':
        for label,code in [('香港','HK'),('澳门','MO'),('台湾','TW')]:
            if any(label in x for x in location[1:3]):country=code
    if not country:raise ValueError('country_code_unavailable')
    return {'ip':ip,'countryCode':country,'country':location[0][:80],'region':location[1][:80],'city':location[2][:80],'timezone':'','source':'myip.ipip.net','checkedAt':time.strftime('%Y-%m-%dT%H:%M:%SZ',time.gmtime()),'status':'detected'}

def choose_preview(observations):
    for mode,geo in observations:
        if mode!=('direct' if geo['countryCode']=='CN' else 'system'):continue
        peers=[g for m,g in observations if m==mode]
        if any(g['ip']!=geo['ip'] or g['countryCode']!=geo['countryCode'] for g in peers):
            return {'status':'failed','code':'exit_observation_conflict'}
        return {'status':'detected','upstreamMode':mode,'route':'direct-to-socks' if mode=='direct' else 'system-to-socks','geography':geo}
    return None

# Assembled into node-geography.py after the original Standard providers.
import threading
_preview=threading.local()


def _limit(phase,maximum):
    deadline=getattr(_preview,'deadline',None)
    if deadline is None:return maximum
    _preview.phase=phase
    # Subtract elapsed time first. On a coarse clock, adding then subtracting
    # the start timestamp can yield a wait slightly greater than the budget.
    remaining=_preview.budget-(time.monotonic()-_preview.started)
    if remaining<=0:raise TimeoutError()
    return min(remaining,maximum)


def _failure(error):
    phase=getattr(_preview,'phase','connect')
    if str(error)=='SOCKS5 authentication failed':
        code='proxy_auth_failed'
        phase='socks'
    elif isinstance(error,TimeoutError):
        code='proxy_connection_timeout' if phase in ('connect','socks','system_proxy') else 'exit_detection_timeout'
    elif isinstance(error,ssl.SSLError) or phase=='tls':
        code='tls_failed'
        phase='tls'
    elif isinstance(error,http.client.HTTPException) or str(error)=='geolocation_service_unavailable':
        code='provider_unavailable'
        phase='http'
    elif isinstance(error,(KeyError,ValueError,UnicodeError,TypeError,AttributeError)):
        code='provider_response_invalid'
        phase='parse'
    elif isinstance(error,OSError):
        code={'connect':'proxy_connection_failed','system_proxy':'proxy_handshake_failed',
              'socks':'proxy_handshake_failed'}.get(phase,'provider_unavailable')
    else:code='probe_unavailable'
    return {'mode':_preview.mode,'provider':_preview.source,'stage':phase,'code':code}


def preview(proxy,budget=5.5,deadline_ms=None):
    import queue,importlib.util
    from pathlib import Path
    from urllib.parse import urlsplit
    started=time.monotonic()
    if deadline_ms is not None:
        budget=min(budget,deadline_ms/1000-time.time())
    deadline=started+budget
    details=[]
    def finish(result):
        return {**result,'duration_ms':round((time.monotonic()-started)*1000)}
    def fail(code,stage):
        return finish({'status':'failed','code':code,'stage':stage,'diagnostics':details})
    if budget<=0:return fail('exit_detection_timeout','startup')
    root=Path(__file__).resolve().parent
    spec=importlib.util.spec_from_file_location('preview_route',root/'route-planner.py')
    planner=importlib.util.module_from_spec(spec)
    spec.loader.exec_module(planner)
    host=urlsplit(proxy).hostname or ''
    local=host.lower()=='localhost'
    try:local=local or ipaddress.ip_address(host).is_loopback
    except ValueError:pass
    front=front_error=None
    if not local:
        try:front=planner.system_front()
        except Exception as error:
            code=str(error)
            if code!='enable_system_proxy_for_foreign_node':
                front_error=code if code in {'unsupported_system_proxy','system_pac_requires_explicit_chain_support'} else 'system_proxy_unavailable'
                details.append({'mode':'system','stage':'settings','code':front_error})
    if time.monotonic()>=deadline:return fail('exit_detection_timeout','settings')
    messages=queue.Queue()
    observations=[]
    def work(mode,via,provider,source):
        _preview.deadline=deadline
        _preview.started=started
        _preview.budget=budget
        _preview.mode=mode
        _preview.source=source
        _preview.phase='connect'
        _preview.failures=[]
        geo=None
        try:
            if mode=='system':time.sleep(_limit('connect',.35))
            _limit('connect',6)
            geo=provider(proxy,via)
        except Exception as error:
            _preview.failures.append(_failure(error))
        finally:
            messages.put((mode,geo,_preview.failures,time.monotonic()))
            _preview.deadline=None
    remaining=0
    for mode,via in [('direct',None)]+([('system',front)] if front else []):
        for provider,name in ((ipip,'myip.ipip.net'),(locate,'ipwho.is')):
            threading.Thread(target=work,args=(mode,via,provider,name),daemon=True).start()
            remaining+=1
    ready_at=None
    chosen=None
    while remaining:
        now=time.monotonic()
        until=min(ready_at,deadline) if ready_at else deadline
        try:
            mode,geo,failures,received=messages.get(timeout=max(0,until-now))
        except queue.Empty:break
        if received>deadline:break
        remaining-=1
        details.extend(failures)
        if geo:observations.append((mode,geo))
        chosen=choose_preview(observations)
        if chosen:
            if chosen['status']=='failed':return fail(chosen['code'],'consistency')
            if ready_at is None:ready_at=received+.2
    if chosen and (not remaining or time.monotonic()>=ready_at):
        providers=list(dict.fromkeys(g['source'] for m,g in observations if m==chosen['upstreamMode']))
        return finish({**chosen,'providersObserved':providers})
    if remaining:return fail('exit_detection_timeout','deadline')
    foreign=any(m=='direct' and g['countryCode']!='CN' for m,g in observations)
    if front_error:return fail(front_error,'settings')
    if foreign and not front:return fail('system_proxy_required','settings')
    # If a direct observation requires the system route, report that route's
    # failure. Never turn a foreign direct result into a permitted route.
    reasons=[d for d in details if not foreign or d['mode']=='system']
    for code in ('proxy_auth_failed','proxy_connection_timeout','proxy_connection_failed',
                 'proxy_handshake_failed','tls_failed','provider_unavailable','provider_response_invalid',
                 'exit_detection_timeout','probe_unavailable'):
        reason=next((r for r in reasons if r['code']==code),None)
        if reason:return fail(code,reason['stage'])
    return fail('exit_route_mismatch' if observations else 'probe_unavailable','selection')


if __name__=='__main__':
    import sys,os
    from pathlib import Path
    sys.path.insert(0,str(Path(__file__).resolve().parent.parent/'tools'))
    try:
        data=json.loads(sys.stdin.readline());result=preview(data['proxyUrl'],deadline_ms=data.get('deadline_ms'))
    except Exception:result={'status':'failed','code':'preview_failed'}
    print(json.dumps(result,ensure_ascii=False),flush=True)
    # Terminate outstanding bounded probe sockets with this ephemeral process.
    os._exit(0)
