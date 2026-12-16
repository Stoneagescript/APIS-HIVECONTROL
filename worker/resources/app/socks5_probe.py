"""SOCKS5 CONNECT + verified HTTPS probe; no system proxy or direct fallback."""
from __future__ import annotations

import http.client
import ipaddress
import os
import socket
import ssl
import struct
import time


ENDPOINTS = {'aws': 'checkip.amazonaws.com', 'icanhazip': 'ipv4.icanhazip.com', 'ipify': 'api.ipify.org'}


class ProbeError(Exception):
    """Only fixed, credential-free error codes may leave this module."""


def credentials(proxy, vault=None):
    if proxy['auth_mode'] == 'none':
        return None
    try:
        def resolve(ref):
            return os.environ[ref] if ref in os.environ else vault.read(ref) if vault else ''
        user = resolve(proxy['username_env']).encode('utf-8')
        password = resolve(proxy['password_env']).encode('utf-8')
    except (OSError, ValueError, UnicodeError):
        raise ProbeError('credentials_unavailable') from None
    if not (1 <= len(user) <= 255 and 1 <= len(password) <= 255):
        raise ProbeError('credentials_missing_or_invalid')
    return user, password


def recv_exact(sock, count):
    result = bytearray()
    while len(result) < count:
        part = sock.recv(count - len(result))
        if not part:
            raise ProbeError('proxy_closed_connection')
        result.extend(part)
    return bytes(result)


def negotiate(sock, host, port, auth):
    # Offer exactly the configured method: authenticated entries cannot downgrade.
    method = 2 if auth else 0
    sock.sendall(bytes((5, 1, method)))
    if recv_exact(sock, 2) != bytes((5, method)):
        raise ProbeError('socks_method_rejected')
    if auth:
        user, password = auth
        sock.sendall(bytes((1, len(user))) + user + bytes((len(password),)) + password)
        if recv_exact(sock, 2) != b'\x01\x00':
            raise ProbeError('socks_auth_failed')
    domain = host.encode('idna')
    sock.sendall(b'\x05\x01\x00\x03' + bytes((len(domain),)) + domain + struct.pack('!H', port))
    version, reply, reserved, address_type = recv_exact(sock, 4)
    if version != 5 or reserved != 0:
        raise ProbeError('socks_invalid_reply')
    if reply:
        raise ProbeError('socks_connect_rejected')
    if address_type == 1:
        recv_exact(sock, 4)
    elif address_type == 4:
        recv_exact(sock, 16)
    elif address_type == 3:
        recv_exact(sock, recv_exact(sock, 1)[0])
    else:
        raise ProbeError('socks_invalid_reply')
    recv_exact(sock, 2)


def probe(proxy, endpoint='ipify', timeout=12, vault=None):
    """Return only a public IP and duration, or a fixed ProbeError code.

    A watchdog closes even a trickling peer after the deadline. Proxy hostname
    resolution uses the OS resolver; destination DNS is delegated to SOCKS5.
    """
    import threading

    started = time.monotonic()
    sock = tls = response = timer = None
    stage = 'tcp_connect'
    expired = threading.Event()
    try:
        host = ENDPOINTS[endpoint]
        auth = credentials(proxy, vault)
        sock = socket.create_connection((proxy['host'], proxy['port']), timeout=timeout)

        def expire():
            expired.set()
            try:
                sock.shutdown(socket.SHUT_RDWR)
            except OSError:
                pass
            sock.close()

        timer = threading.Timer(max(.001, timeout - (time.monotonic() - started)), expire)
        timer.daemon = True
        timer.start()
        stage = 'socks_handshake'
        negotiate(sock, host, 443, auth)
        stage = 'tls_handshake'
        tls = ssl.create_default_context().wrap_socket(sock, server_hostname=host, do_handshake_on_connect=False)
        # wrap_socket transfers ownership of the native socket. Watchdog must use it.
        sock = tls
        tls.do_handshake()
        stage = 'https_response'
        tls.sendall((f'GET / HTTP/1.1\r\nHost: {host}\r\nConnection: close\r\n'
                     'User-Agent: LocalSocksInventory/1.0\r\n\r\n').encode('ascii'))
        response = http.client.HTTPResponse(tls)
        response.begin()
        if response.status != 200:
            raise ProbeError('ip_service_http_error')
        payload = response.read(129)
        if len(payload) > 128:
            raise ProbeError('ip_service_invalid_response')
        try:
            ip = ipaddress.ip_address(payload.decode('ascii').strip())
        except (ValueError, UnicodeError):
            raise ProbeError('ip_service_invalid_response') from None
        if not ip.is_global:
            raise ProbeError('ip_service_nonpublic_ip')
        return {'ip': str(ip), 'latency_ms': round((time.monotonic() - started) * 1000)}
    except ProbeError:
        raise
    except (socket.timeout, TimeoutError):
        raise ProbeError(stage + '_timeout') from None
    except ssl.SSLError:
        raise ProbeError('tls_failed') from None
    except ConnectionResetError:
        raise ProbeError(stage + ('_timeout' if expired.is_set() else '_reset')) from None
    except ConnectionRefusedError:
        raise ProbeError(stage + '_refused') from None
    except (OSError, ValueError, http.client.HTTPException):
        raise ProbeError(stage + ('_timeout' if expired.is_set() else '_failed')) from None
    finally:
        if timer:
            timer.cancel()
        if response:
            response.close()
        if tls:
            tls.close()
        if sock:
            sock.close()
