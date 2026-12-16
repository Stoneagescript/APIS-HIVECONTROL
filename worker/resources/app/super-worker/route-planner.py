"""Select only the route to the SOCKS server; website egress always stays SOCKS."""
import socket,sys
from pathlib import Path
from urllib.parse import urlsplit,unquote
sys.path.insert(0,str(Path(__file__).resolve().parent.parent/'tools'))
sys.path.insert(0,str(Path(__file__).resolve().parent.parent))
from alqq_system_proxy import WindowsProxy
from socks5_probe import negotiate

def system_front():
    settings=WindowsProxy().read()
    value=lambda key:(settings.get(key) or {}).get('value')
    if value('AutoConfigURL'):raise ValueError('system_pac_requires_explicit_chain_support')
    if not value('ProxyEnable') or not value('ProxyServer'):raise ValueError('enable_system_proxy_for_foreign_node')
    raw=value('ProxyServer').strip()
    if '=' in raw:
        entries=dict(item.split('=',1) for item in raw.split(';') if '=' in item)
        scheme=next((key for key in ['https','http','socks'] if entries.get(key)),None)
        if not scheme:raise ValueError('unsupported_system_proxy')
        raw=entries[scheme];raw=raw if '://' in raw else ('socks5://' if scheme=='socks' else 'http://')+raw
    elif '://' not in raw:raw='http://'+raw
    p=urlsplit(raw)
    if p.scheme not in ['http','socks5'] or not p.hostname or not p.port:raise ValueError('unsupported_system_proxy')
    return raw

def choose(url,mode='auto',region='',front_reader=system_front):
    if mode not in ['auto','direct','system']:raise ValueError('invalid_upstream_mode')
    p=urlsplit(url);region=region.strip().lower()
    domestic=any(word in region for word in ['中国','国内','福建','广州','广东','上海','北京','浙江','深圳','china']) or region in ['cn','mainland']
    foreign=any(word in region for word in ['泰国','香港','澳门','台湾','美国','日本','韩国','新加坡','英国','德国','境外','海外','thailand','hong kong','singapore','japan']) or len(region)==2 and region.isascii() and region.isalpha() and region!='cn'
    if mode=='direct' or p.hostname in ['127.0.0.1','localhost','::1'] or mode=='auto' and domestic:return None,'direct-to-socks'
    if mode=='system' or foreign:return front_reader(),'system-to-socks'
    # Unknown geography is discovery-only. Prefer the available system front;
    # browser account admission requires a measured country before opening.
    try:return front_reader(),'system-to-socks'
    except ValueError as error:
        if str(error)!='enable_system_proxy_for_foreign_node':raise
        return None,'direct-to-socks'
