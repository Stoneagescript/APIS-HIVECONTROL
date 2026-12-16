"""Interactive SOCKS5 latency and download monitor. Python standard library only."""
import concurrent.futures
import http.client
import socket
import ssl
import sys
import threading
import time
from pathlib import Path
from urllib.parse import unquote, urlsplit

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from socks5_probe import negotiate

INTERVAL = 0.5
TARGET = 'speed.cloudflare.com'
TLS = ssl.create_default_context()
APIS = [('api.ipify.org', '/'), ('checkip.amazonaws.com', '/'),
        ('www.cloudflare.com', '/cdn-cgi/trace'), ('www.baidu.com', '/')] 
DOWNLOADS = [(TARGET, '/__down?bytes=100000000'),
             ('speedtest.tele2.net', '/10MB.zip'),
             ('proof.ovh.net', '/files/10Mb.dat')]


def https_connection(proxy, host, timeout=8):
    raw = tunnel(proxy, timeout=timeout, target=host)
    try:
        conn = http.client.HTTPSConnection(host, timeout=timeout, context=TLS)
        conn.sock = TLS.wrap_socket(raw, server_hostname=host)
        return conn
    except BaseException:
        raw.close()
        raise


def check_apis(proxy):
    print('先检测 HTTPS 连通性（所有请求均经过代理）：')
    def check(item):
        host, path = item
        conn = None
        begin = time.perf_counter()
        try:
            conn = https_connection(proxy, host)
            conn.request('GET', path, headers={'User-Agent': 'Mozilla/5.0'})
            response = conn.getresponse()
            response.read(1024)
            elapsed = (time.perf_counter() - begin) * 1000
            ok = response.status == 200
            return host, ok, f'HTTP {response.status} / {elapsed:.0f} ms' + ('' if ok else '（已连接，但服务拒绝或重定向）')
        except Exception as exc:
            return host, False, type(exc).__name__
        finally:
            if conn:
                conn.close()
    with concurrent.futures.ThreadPoolExecutor(max_workers=4) as executor:
        results = list(executor.map(check, APIS))
    for host, ok, detail in results:
        print(f"  {host}: {'通过' if ok else '未通过'} — {detail}")
    good = [host for host, ok, detail in results if ok]
    print(f'HTTPS 接口通过 {len(good)}/{len(results)}；未通过不等于代理无网络。')
    return good[0] if good else TARGET



def parse_proxy(value):
    p = urlsplit(value.strip() if '://' in value else 'socks5://' + value.strip())
    if p.scheme not in ('socks5', 'socks5h') or not p.hostname or not p.port:
        raise ValueError('请输入 socks5://[用户名:密码@]主机:端口')
    if p.path not in ('', '/') or p.query or p.fragment:
        raise ValueError('地址不能含路径；密码中的 @、#、: 等字符请使用 URL 编码')
    auth = None
    if p.username is not None:
        auth = (unquote(p.username).encode(), unquote(p.password or '').encode())
        if not all(1 <= len(v) <= 255 for v in auth):
            raise ValueError('用户名和密码必须各为 1–255 字节')
    return p.hostname, p.port, auth


def tunnel(proxy, timeout=3, target=TARGET):
    host, port, auth = proxy
    sock = socket.create_connection((host, port), timeout=timeout)
    try:
        negotiate(sock, target, 443, auth)
        return sock
    except BaseException:
        sock.close()
        raise


def run(proxy):
    latency_target = check_apis(proxy)
    print("延迟检测目标：", latency_target)
    stop = threading.Event()
    lock = threading.Lock()
    stats = dict(total=0, ok=0, failed=0, latency=None, speed_status='连接中', bytes=0, downloading=False)

    def ping():
        begin = time.perf_counter()
        success = False
        try:
            with tunnel(proxy, target=latency_target):
                success = True
        except Exception:
            pass
        with lock:
            stats['total'] += 1
            stats['ok' if success else 'failed'] += 1
            stats['latency'] = (time.perf_counter() - begin) * 1000 if success else None

    def download():
        source_index = 0
        while not stop.is_set():
            connection = None
            raw = None
            try:
                host, path = DOWNLOADS[source_index]
                with lock:
                    stats['downloading'] = False
                    stats['speed_status'] = '连接 ' + host
                connection = https_connection(proxy, host)
                connection.request('GET', path, headers={
                    'Accept-Encoding': 'identity', 'Cache-Control': 'no-cache',
                    'User-Agent': 'Mozilla/5.0'})
                response = connection.getresponse()
                if response.status != 200:
                    raise RuntimeError('HTTP ' + str(response.status))
                with lock:
                    stats['speed_status'] = host
                    stats['downloading'] = True
                while not stop.is_set():
                    chunk = response.read1(65536)
                    if not chunk:
                        break
                    with lock:
                        stats['bytes'] += len(chunk)
            except Exception as exc:
                source_index = (source_index + 1) % len(DOWNLOADS)
                with lock:
                    stats['downloading'] = False
                    stats['speed_status'] = '重试: ' + (str(exc) if isinstance(exc, RuntimeError) else type(exc).__name__)
                stop.wait(1)
            finally:
                if connection:
                    connection.close()
                if raw:
                    raw.close()

    worker = threading.Thread(target=download, daemon=True)
    pool = concurrent.futures.ThreadPoolExecutor(max_workers=12)
    pending = set()
    worker.start()
    start = previous_time = time.monotonic()
    previous_bytes = 0
    next_tick = start
    print('\n每 500ms 发起延迟测试并刷新；Ctrl+C 停止。带宽测试持续消耗流量。')
    print('延迟 = 连接代理 + SOCKS5 握手 + 连接目标站（非 ICMP ping）。')
    print('下载 = 单连接实测吞吐，受目标站和线路影响；测速同时进行时延迟可能升高。\n')
    try:
        while True:
            pending = {f for f in pending if not f.done()}
            if len(pending) < 12:
                pending.add(pool.submit(ping))
            with lock:
                s = stats.copy()
            now = time.monotonic()
            rate = (s['bytes'] - previous_bytes) / max(now - previous_time, 0.001)
            previous_bytes, previous_time = s['bytes'], now
            latency = '--' if s['latency'] is None else f"{s['latency']:.0f} ms"
            loss = s['failed'] / max(s['total'], 1) * 100
            speed = f"{rate * 8 / 1e6:.2f} Mbps" if s['downloading'] else '不可用/连接中'
            line = (f"延迟 {latency:>9} | 下载 {speed} "
                    f"| 失败 {s['failed']}/{s['total']} "
                    f"({loss:.1f}%) | 流量 {s['bytes'] / 1048576:.1f} MiB | {s['speed_status']}")
            print('\r' + line.ljust(150), end='', flush=True)
            next_tick += INTERVAL
            stop.wait(max(0, next_tick - time.monotonic()))
    except KeyboardInterrupt:
        print('\n已停止。')
    finally:
        stop.set()
        pool.shutdown(wait=False, cancel_futures=True)


def main():
    print('SOCKS5 延迟 / 下载带宽监测（不保存代理账号密码）')
    print('格式：socks5://127.0.0.1:1080 或 socks5://user:password@host:port')
    while True:
        try:
            value = input('\n请输入 SOCKS5 地址：').strip()
            if not value:
                continue
            proxy = parse_proxy(value)
            break
        except ValueError as exc:
            print('地址无效：', exc)
        except (EOFError, KeyboardInterrupt):
            return
    run(proxy)


if __name__ == '__main__':
    main()
