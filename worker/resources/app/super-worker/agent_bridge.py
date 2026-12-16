"""APIS Agent v1: Python client and JSON stdin/stdout entry, localhost only."""
import argparse
import os
import base64
import json
import socket
import sys
import uuid
from pathlib import Path
from urllib.error import HTTPError
from urllib.request import Request, build_opener, ProxyHandler

ROOT = Path(__file__).resolve().parent
sys.path.insert(0, str(ROOT.parent))
from proxy_credentials import crypt


class APISClient:
    def __init__(self, root=None, port=8791, timeout=120, credential_file=None):
        packaged = ROOT.parent / 'portable-layout.json'
        default_root = ROOT.parents[2] / 'data' if packaged.exists() else ROOT / '.runtime/desktop'
        self.root = Path(root or os.environ.get('APIS_DATA_ROOT') or default_root)
        if not 1 <= int(port) <= 65535:
            raise ValueError('invalid_port')
        self.credential_file=Path(credential_file or os.environ.get('APIS_AGENT_CREDENTIAL_FILE') or self.root/'agent-credential.dpapi')
        self.url = f'http://127.0.0.1:{int(port)}/api/agent/command'
        self.timeout = timeout

    def command(self, command):
        command = dict(command)
        command.setdefault('api_version', 1)
        command.setdefault('worker_id', socket.gethostname())
        if 'request_id' not in command:
            if command.get('operation') not in ['capabilities', 'status', 'request.get']:
                raise ValueError('request_id_required_for_operations')
            command['request_id'] = uuid.uuid4().hex
        token = crypt(base64.b64decode(self.credential_file.read_bytes()), decrypt=True).decode()
        data = json.dumps(command, ensure_ascii=False).encode('utf8')
        if len(data) > 2 * 1024 * 1024:
            raise ValueError('command_too_large')
        request = Request(self.url, data=data, headers={'Content-Type': 'application/json', 'Authorization': 'Bearer '+token})
        with build_opener(ProxyHandler({})).open(request, timeout=self.timeout) as response:
            return json.load(response)

    def call(self, operation, *, request_id=None, task_id=None, epoch=1,
             account_id=None, binding_revision=None, args=None):
        command = {'operation': operation}
        for name, value in [('request_id', request_id), ('task_id', task_id),
                            ('account_id', account_id), ('binding_revision', binding_revision), ('args', args)]:
            if value is not None:
                command[name] = value
        if task_id is not None:
            command['epoch'] = epoch
        return self.command(command)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--root', type=Path, help='APIS state directory; default is the local desktop store')
    parser.add_argument('--credential-file',type=Path,help='Individually issued DPAPI token; no shared-token fallback')
    parser.add_argument('--port', type=int, default=8791)
    parser.add_argument('--describe', action='store_true', help='Print the local JSON Schema without opening a browser')
    options = parser.parse_args()
    sys.stdout.reconfigure(encoding='utf-8')
    try:
        if options.describe:
            print((ROOT / 'agent-schema.json').read_text(encoding='utf8'))
            return 0
        raw = sys.stdin.buffer.read(2 * 1024 * 1024 + 1)
        if len(raw) > 2 * 1024 * 1024:
            raise ValueError('command_too_large')
        reply = APISClient(options.root, options.port,credential_file=options.credential_file).command(json.loads(raw.decode('utf-8-sig')))
        print(json.dumps(reply, ensure_ascii=False))
        return 0 if reply.get('status') == 'completed' else 2
    except (ValueError, TypeError):
        print(json.dumps({'status': 'rejected', 'code': 'invalid_client_command'}))
        return 2
    except HTTPError as error:
        print(json.dumps({'status': 'rejected', 'code': 'http_rejected', 'http_status': error.code}))
        return 2
    except Exception:
        # A timeout cannot establish whether a side effect happened. Never retry automatically.
        print(json.dumps({'status': 'unknown', 'code': 'query_original_request_before_retry'}))
        return 3


if __name__ == '__main__':
    sys.exit(main())
