"""Explicit loopback bridge for Chromium's authenticated SOCKS5 limitation.

Reads one JSON config line from stdin; secrets referenced by environment names.
Keeps running until stdin EOF. Never changes Windows or ALQQ settings.
"""
import json
import os
from pathlib import Path
import sys
from urllib.parse import urlsplit

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'tools'))
from alqq_system_proxy import Relay
import importlib.util
spec=importlib.util.spec_from_file_location('route_planner',Path(__file__).with_name('route-planner.py'))
planner=importlib.util.module_from_spec(spec);spec.loader.exec_module(planner)

def make_bridge(config, env=os.environ):
    url = env.get(config.get('socksUrlEnv', ''))
    if not url or urlsplit(url).scheme != 'socks5' or not urlsplit(url).hostname or not urlsplit(url).port:
        raise ValueError('SOCKS5 environment reference required')
    via = None
    if 'upstreamMode' in config:
        via,_=planner.choose(url,config['upstreamMode'],config.get('region',''))
    if config.get('frontUrlEnv'):
        via = env.get(config['frontUrlEnv'])
        if not via or urlsplit(via).scheme not in ('http', 'socks5'):
            raise ValueError('explicit front proxy missing or invalid')
    # Ephemeral loopback port, one fixed upstream, no special domain/direct fallback.
    return Relay(url, keep_openai=False, port=0, via=via)

if __name__ == '__main__':
    relay = None
    try:
        relay = make_bridge(json.loads(sys.stdin.readline()))
        print(json.dumps({'status':'ready', 'server':'http://' + relay.address,'route':'system-to-socks' if relay.via else 'direct-to-socks'}), flush=True)
        for line in sys.stdin:
            if line.strip() == 'stop':
                break
    except Exception:
        print(json.dumps({'status':'error', 'code':'bridge_configuration_or_runtime_error'}), flush=True)
        sys.exit(1)
    finally:
        if relay:
            relay.close()
