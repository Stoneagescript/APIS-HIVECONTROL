"""Loopback HTTP proxy -> authenticated SOCKS5, with reversible Windows settings."""
import ctypes
import http.client
import ipaddress
import json
import os
import queue
from pathlib import Path
import select
import socket
import socketserver
import ssl
import struct
import subprocess
import sys
import threading
from urllib.parse import urlsplit, unquote
from urllib.request import build_opener, ProxyHandler

OPENAI_DOMAINS=('openai.com','chatgpt.com','oaistatic.com','oaiusercontent.com')
IP_SERVICES=(('api.ipify.org','/'),('ipinfo.io','/json'),('www.cloudflare.com','/cdn-cgi/trace'))

class DetectionCancelled(Exception):
    pass

class ProbeCancellation:
    def __init__(self):
        self.event=threading.Event();self.lock=threading.Lock();self.active=True
    def cancel(self):
        with self.lock:
            if not self.active:return False
            self.event.set();return True
    def check(self):
        if self.event.is_set():raise DetectionCancelled()
    def seal(self):
        with self.lock:
            self.check();self.active=False

def cancellable_probe(kind,value,progress=None,cancel=None,via=None):
    """Isolate blocking DNS/TLS in a killable child. Credentials travel on stdin only."""
    cancel=cancel or ProbeCancellation();cancel.check()
    kwargs={'creationflags':0x08000000} if os.name=='nt' else {}
    command=[sys.executable,'--probe'] if getattr(sys,'frozen',False) else [sys.executable,'-X','utf8',str(Path(__file__).resolve()),'--probe']
    proc=subprocess.Popen(command,stdin=subprocess.PIPE,
                          stdout=subprocess.PIPE,stderr=subprocess.DEVNULL,text=True,encoding='utf-8',**kwargs)
    messages=queue.Queue()
    def reader():
        try:
            for line in proc.stdout:
                try:messages.put(json.loads(line))
                except ValueError:pass
        finally:messages.put({'type':'eof'})
    thread=threading.Thread(target=reader,daemon=True)
    try:
        proc.stdin.write(json.dumps({'kind':kind,'value':value,'via':via})+'\n');proc.stdin.close();thread.start()
        while True:
            cancel.check()
            try:message=messages.get(timeout=0.1)
            except queue.Empty:continue
            cancel.check()
            if message['type']=='progress' and progress:progress(message['text'])
            elif message['type']=='result':return message['text']
            elif message['type']=='error':raise RuntimeError(message['text'])
            elif message['type']=='eof':raise RuntimeError('检测进程提前结束，请重新检测。')
    finally:
        if proc.poll() is None:
            if os.name=='nt' and kind=='quality':subprocess.run(['taskkill','/PID',str(proc.pid),'/T','/F'],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,creationflags=0x08000000)
            else:proc.terminate()
        try:proc.wait(timeout=2)
        except subprocess.TimeoutExpired:proc.kill();proc.wait(timeout=2)
        if thread.is_alive():thread.join(timeout=1)
        if proc.stdout:proc.stdout.close()
        if proc.stdin and not proc.stdin.closed:proc.stdin.close()

def probe_worker():
    def send(kind,text):print(json.dumps({'type':kind,'text':text},ensure_ascii=False),flush=True)
    try:
        data=json.loads(sys.stdin.readline())
        progress=lambda s:send('progress',s)
        if data['kind']=='quality':
            from alqq_proxy_quality import assess
            result=assess(data['value'],progress,data.get('via'))
        else:result=probe_socks_exit(data['value'],progress,via=data.get('via')) if data['kind']=='socks' else probe_http_exit(data['value'],progress)
        send('result',result)
    except Exception as e:send('error',str(e) if isinstance(e,RuntimeError) else '检测失败：'+type(e).__name__)

def decode_exit(host,body):
    text=body.decode('utf8').strip()
    if host=='ipinfo.io':text=json.loads(text)['ip']
    elif host=='www.cloudflare.com':text=dict(line.split('=',1) for line in text.splitlines() if '=' in line)['ip']
    return str(ipaddress.ip_address(text))

def probe_socks_exit(url,progress=None,via=None):
    errors=[]
    for host,path in IP_SERVICES:
        stage='SOCKS5 连接'
        try:
            if progress:progress('正在通过 '+host+' 检测出口……')
            with connect_socks(url,host,443,via=via) as raw:
                raw.settimeout(12);stage='TLS 握手'
                with ssl.create_default_context().wrap_socket(raw,server_hostname=host) as tls:
                    stage='HTTPS 查询';tls.sendall(('GET '+path+' HTTP/1.1\r\nHost: '+host+'\r\nConnection: close\r\n\r\n').encode())
                    response=http.client.HTTPResponse(tls);response.begin()
                    if response.status!=200:raise RuntimeError('HTTP '+str(response.status))
                    return decode_exit(host,response.read(65536))
        except (OSError,ValueError,KeyError,RuntimeError,http.client.HTTPException) as e:
            errors.append(host+' / '+stage+' / '+type(e).__name__)
            if progress:progress(host+' 的查询未成功，正在尝试备用服务。')
    raise RuntimeError('多个出口查询均未成功，尚不能确认代理可用；不更改系统代理。详情：'+'；'.join(errors))

def probe_http_exit(address,progress=None):
    proxy='http://'+address;errors=[]
    for host,path in IP_SERVICES:
        try:
            if progress:progress('正在经本地转发入口查询 '+host+'……')
            with build_opener(ProxyHandler({'http':proxy,'https':proxy})).open('https://'+host+path,timeout=15) as response:
                return decode_exit(host,response.read(65536))
        except (OSError,ValueError,KeyError,RuntimeError,http.client.HTTPException) as e:errors.append(host+' / '+type(e).__name__)
    raise RuntimeError('本地转发入口的出口查询未成功：'+'；'.join(errors))

def read_n(s,n):
    b=b''
    while len(b)<n:
        x=s.recv(n-len(b))
        if not x:raise OSError('SOCKS5 closed connection')
        b+=x
    return b

def resolve_front(via):
    if not isinstance(via,dict):return via
    mode=via.get('mode','direct')
    if mode=='direct':return None
    if mode=='manual':return via.get('url') or None
    # Probe local protocol, not merely an open TCP port. Re-evaluated per connection.
    for port in (7890,10808,1080,10809):
        try:
            with socket.create_connection(('127.0.0.1',port),timeout=0.25) as sock:
                sock.settimeout(0.25);sock.sendall(b'\x05\x01\x00')
                if sock.recv(2)==b'\x05\x00':return f'socks5://127.0.0.1:{port}'
        except OSError:pass
    for port in (10809,7890,10808):
        try:
            with socket.create_connection(('127.0.0.1',port),timeout=0.25) as sock:
                sock.settimeout(0.25);sock.sendall(b'OPTIONS * HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n')
                if sock.recv(12).startswith(b'HTTP/'):return f'http://127.0.0.1:{port}'
        except OSError:pass
    return None

def connect_http(url,host,port,via=None,*,limit=None):
    import base64
    p=urlsplit(url)
    if not p.hostname or not p.port:raise ValueError('HTTP 代理需要主机和端口')
    local=p.hostname.lower() in ('localhost','::1') or p.hostname.startswith('127.')
    sock=connect_socks(via,p.hostname,p.port,limit=limit) if via and not local else socket.create_connection((p.hostname,p.port),timeout=limit('connect',15) if limit else 15)
    try:
        sock.settimeout(limit('system_proxy',20) if limit else 20)
        target=(f'[{host}]' if ':' in host else host)+':'+str(port)
        headers=f'CONNECT {target} HTTP/1.1\r\nHost: {target}\r\n'
        if p.username is not None:
            auth=base64.b64encode((unquote(p.username)+':'+unquote(p.password or '')).encode()).decode()
            headers+='Proxy-Authorization: Basic '+auth+'\r\n'
        sock.sendall((headers+'\r\n').encode())
        header=b''
        while not header.endswith(b'\r\n\r\n'):
            if limit:sock.settimeout(limit('system_proxy',20))
            chunk=sock.recv(1)
            if not chunk:raise OSError('HTTP proxy closed CONNECT')
            header+=chunk
            if len(header)>65536:raise OSError('HTTP proxy headers too large')
        status=header.split(b'\r\n',1)[0].split()
        if len(status)<2 or status[1]!=b'200':raise OSError('HTTP proxy CONNECT failed: '+(status[1].decode(errors='replace') if len(status)>1 else 'invalid response'))
        sock.settimeout(None);return sock
    except BaseException:sock.close();raise

def connect_socks(url,host,port,via=None,*,limit=None):
    via=resolve_front(via)
    p=urlsplit(url)
    if p.scheme=='http':return connect_http(url,host,port,via,limit=limit)
    if p.scheme!='socks5' or not p.hostname or not p.port:raise ValueError('需要有效 SOCKS5 地址。')
    # Loopback upstreams must stay local; never ask a remote proxy to access them.
    local=p.hostname.lower() in ('localhost','::1') or p.hostname.startswith('127.')
    if via and not local:
        v=urlsplit(via)
        if (v.hostname,v.port)==(p.hostname,p.port):raise ValueError('上游与前置代理不能是同一个远程入口。')
        s=connect_socks(via,p.hostname,p.port,limit=limit)
    else:s=socket.create_connection((p.hostname,p.port),timeout=limit('connect',15) if limit else 15)
    try:
        s.settimeout(limit('socks',20) if limit else 20);u=unquote(p.username or '').encode();pw=unquote(p.password or '').encode()
        if len(u)>255 or len(pw)>255:raise ValueError('SOCKS5 凭据过长。')
        s.sendall(b'\x05\x02\x00\x02' if u or pw else b'\x05\x01\x00')
        ver,method=read_n(s,2)
        if ver!=5:raise OSError('Invalid SOCKS5 reply')
        if method==2:
            s.sendall(b'\x01'+bytes([len(u)])+u+bytes([len(pw)])+pw)
            if read_n(s,2)!=b'\x01\x00':raise OSError('SOCKS5 authentication failed')
        elif method!=0:raise OSError('Unsupported SOCKS5 authentication')
        name=host.encode('idna')
        if not 0<len(name)<=255:raise ValueError('目标主机名无效。')
        s.sendall(b'\x05\x01\x00\x03'+bytes([len(name)])+name+struct.pack('!H',port))
        ver,reply,_,typ=read_n(s,4)
        if ver!=5 or reply!=0:raise OSError('SOCKS5 CONNECT failed: '+str(reply))
        length={1:4,4:16}.get(typ)
        if typ==3:length=read_n(s,1)[0]
        if length is None:raise OSError('Invalid SOCKS5 address')
        read_n(s,length+2);s.settimeout(None);return s
    except BaseException:s.close();raise

class Relay(socketserver.ThreadingTCPServer):
    allow_reuse_address=False
    daemon_threads=True
    def __init__(self,url,keep_openai=True,flclash='socks5://127.0.0.1:7890',port=17891,via=None):
        self.url=url;self.keep_openai=keep_openai;self.flclash=flclash;self.via=via;self.active=set();self.lock=threading.Lock()
        super().__init__(('127.0.0.1',port),Handler)
        self.thread=threading.Thread(target=self.serve_forever,daemon=True);self.thread.start()
    @property
    def address(self):return '127.0.0.1:'+str(self.server_address[1])
    def route(self,host):
        host=host.lower().rstrip('.')
        return self.flclash if self.keep_openai and any(host==d or host.endswith('.'+d) for d in OPENAI_DOMAINS) else self.url
    def close(self):
        self.shutdown();self.server_close()
        self.disconnect()
    def disconnect(self):
        with self.lock:
            for s in list(self.active):
                try:s.shutdown(socket.SHUT_RDWR)
                except OSError:pass
                s.close()

class Handler(socketserver.BaseRequestHandler):
    def handle(self):
        client=self.request;up=None;tunnel=False
        with self.server.lock:self.server.active.add(client)
        try:
            client.settimeout(15);buf=b''
            while b'\r\n\r\n' not in buf:
                if len(buf)>65536:raise ValueError('Header too large')
                data=client.recv(4096)
                if not data:return
                buf+=data
            head,tail=buf.split(b'\r\n\r\n',1);lines=head.split(b'\r\n');method,target,version=lines[0].decode('ascii').split(' ',2)
            if method=='CONNECT':
                p=urlsplit('//'+target);host=p.hostname;port=p.port or 443
            else:
                p=urlsplit(target)
                if p.scheme!='http' or p.username is not None:raise ValueError('Only HTTP absolute requests and CONNECT are supported')
                host=p.hostname;port=p.port or 80
            if not host or not 1<=port<=65535:raise ValueError('Invalid target')
            route=self.server.route(host)
            up=connect_socks(route,host,port,via=self.server.via if route==self.server.url else None)
            with self.server.lock:self.server.active.add(up)
            if method=='CONNECT':client.sendall(b'HTTP/1.1 200 Connection Established\r\n\r\n');tunnel=True
            else:
                path=(p.path or '/')+('?' + p.query if p.query else '')
                headers=[l for l in lines[1:] if l.split(b':',1)[0].lower() not in (b'proxy-authorization',b'proxy-connection',b'connection')]
                up.sendall((method+' '+path+' '+version).encode()+b'\r\n'+b'\r\n'.join(headers)+b'\r\nConnection: close\r\n\r\n')
            if tail:up.sendall(tail)
            client.settimeout(None)
            streams=[client,up]
            while streams:
                ready,_,_=select.select(streams,[],[],120)
                if not ready:break
                for source in ready:
                    data=source.recv(65536);dest=up if source is client else client
                    if not data:
                        streams.remove(source)
                        try:dest.shutdown(socket.SHUT_WR)
                        except OSError:pass
                    else:dest.sendall(data)
        except (OSError,ValueError):
            if not tunnel:
                try:client.sendall(b'HTTP/1.1 502 Bad Gateway\r\nContent-Length: 0\r\nConnection: close\r\n\r\n')
                except OSError:pass
        finally:
            with self.server.lock:
                self.server.active.discard(client)
                if up:self.server.active.discard(up)
            if up:up.close()

class WindowsProxy:
    KEY=r'Software\Microsoft\Windows\CurrentVersion\Internet Settings'
    NAMES=('ProxyEnable','ProxyServer','ProxyOverride','AutoConfigURL','AutoDetect')
    def read(self):
        import winreg
        result={}
        with winreg.OpenKey(winreg.HKEY_CURRENT_USER,self.KEY) as k:
            for name in self.NAMES:
                try:value,typ=winreg.QueryValueEx(k,name);result[name]={'value':value,'type':typ}
                except FileNotFoundError:result[name]=None
        return result
    def write(self,values):
        import winreg
        with winreg.OpenKey(winreg.HKEY_CURRENT_USER,self.KEY,0,winreg.KEY_SET_VALUE) as k:
            for name,entry in values.items():
                if entry is None:
                    try:winreg.DeleteValue(k,name)
                    except FileNotFoundError:pass
                else:winreg.SetValueEx(k,name,0,entry['type'],entry['value'])
        ctypes.windll.wininet.InternetSetOptionW(None,39,None,0)
        ctypes.windll.wininet.InternetSetOptionW(None,37,None,0)
    def enable(self,address):
        self.write({'ProxyEnable':{'value':1,'type':4},'ProxyServer':{'value':address,'type':1},
                    'ProxyOverride':{'value':'localhost;127.*;[::1]','type':1},'AutoConfigURL':None,'AutoDetect':{'value':0,'type':4}})

def restore_backup(path,settings=None):
    path=Path(path)
    if not path.exists():return False
    settings=settings or WindowsProxy();saved=json.loads(path.read_text(encoding='utf8'));current=settings.read()
    server=(current.get('ProxyServer') or {}).get('value')
    enabled=(current.get('ProxyEnable') or {}).get('value')
    if server==saved['owned_address'] and enabled==1:
        settings.write(saved['original']);path.unlink();return True
    # Another application/user has changed settings. Never overwrite their changes.
    path.unlink();return False

def watchdog(parent,path):
    kernel=ctypes.windll.kernel32
    kernel.OpenProcess.restype=ctypes.c_void_p
    handle=kernel.OpenProcess(0x00100000,False,parent)
    if handle:
        kernel.WaitForSingleObject.argtypes=[ctypes.c_void_p,ctypes.c_uint32]
        kernel.WaitForSingleObject(handle,0xFFFFFFFF)
        kernel.CloseHandle.argtypes=[ctypes.c_void_p];kernel.CloseHandle(handle)
    try:restore_backup(path)
    except Exception:pass

class SystemController:
    def __init__(self,folder):
        self.path=Path(folder)/'system-proxy-backup.json';self.relay=None;self.settings=WindowsProxy();self.watcher=None
    def start(self,url,keep_openai=True,flclash='socks5://127.0.0.1:7890',via=None):
        p=urlsplit(url)
        if p.hostname in ('localhost','127.0.0.1','::1') and p.port==17891:raise ValueError('不能把转发入口本身设为上游。')
        if self.relay:
            if not self.owned():raise RuntimeError('系统代理已被其他程序改动，请先恢复/停止本工具再启用。')
            self.relay.url=url;self.relay.keep_openai=keep_openai;self.relay.flclash=flclash;self.relay.via=via;self.relay.disconnect();return
        if self.path.exists():raise RuntimeError('发现上次代理恢复记录，请先点击“恢复原代理”。')
        relay=Relay(url,keep_openai,flclash,via=via)
        self.path.parent.mkdir(parents=True,exist_ok=True)
        try:
            with self.path.open('x',encoding='utf8') as f:json.dump({'original':self.settings.read(),'owned_address':relay.address},f)
            self.settings.enable(relay.address)
            self.watcher=subprocess.Popen([sys.executable,str(Path(__file__).resolve()),'--watchdog',str(os.getpid()),str(self.path)],
                                          creationflags=0x08000000,stdin=subprocess.DEVNULL,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
            self.relay=relay
        except BaseException:
            restore_backup(self.path,self.settings);relay.close();raise
    def stop(self):
        restored=restore_backup(self.path,self.settings)
        if self.relay:self.relay.close();self.relay=None
        if self.watcher and self.watcher.poll() is None:self.watcher.terminate();self.watcher.wait(timeout=5)
        self.watcher=None
        return restored
    def owned(self):
        now=self.settings.read()
        return bool(self.relay and (now.get('ProxyEnable') or {}).get('value')==1 and (now.get('ProxyServer') or {}).get('value')==self.relay.address)

if __name__=='__main__':
    if len(sys.argv)==4 and sys.argv[1]=='--watchdog':watchdog(int(sys.argv[2]),sys.argv[3])
    elif sys.argv[1:]==['--probe']:probe_worker()
    elif sys.argv[1:]==['--restore']:
        p=Path(os.environ['LOCALAPPDATA'])/'ALQQProxySwitcher'/'system-proxy-backup.json'
        print('已恢复原系统代理。' if restore_backup(p) else '没有本工具占用的待恢复代理；未覆盖当前设置。')
