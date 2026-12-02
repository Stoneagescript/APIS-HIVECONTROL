"""DPAPI stdin/stdout helper, no secrets in command arguments."""
import base64
from pathlib import Path
import sys
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from proxy_credentials import crypt

if __name__=='__main__':
    data=sys.stdin.buffer.read()
    if sys.argv[1]=='seal':
        sys.stdout.buffer.write(base64.b64encode(crypt(data)))
    elif sys.argv[1]=='open':
        sys.stdout.buffer.write(crypt(base64.b64decode(data),decrypt=True))
    else:raise ValueError('invalid operation')
