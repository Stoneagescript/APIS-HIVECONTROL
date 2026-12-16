"""Check public source bytes and contracts offline. Never connects to APIS."""
from pathlib import Path, PurePosixPath
import ast
import gzip
import hashlib
import json
import re

ROOT=Path(__file__).resolve().parent
SW=ROOT/'resources'/'app'/'super-worker'

def check(condition, name):
    if not condition:
        raise ValueError(name)

def digest(data):
    return hashlib.sha256(data).hexdigest()

def main():
    names=set()
    for line in (ROOT/'SHA256SUMS.txt').read_text('utf-8').splitlines():
        expected, name=line.split('  ',1)
        rel=PurePosixPath(name)
        check(not rel.is_absolute() and '..' not in rel.parts and '\\' not in name and ':' not in name, 'unsafe path')
        check(name not in names and re.fullmatch('[a-f0-9]{64}',expected),name)
        names.add(name)
        path=ROOT/rel
        check(path.resolve(strict=True)==path and path.is_file(),name)
        data=path.read_bytes()
        check(digest(data)==expected,name)
        if name.endswith('.py'):
            ast.parse(data,filename=name)
        if name.endswith('.json'):
            json.loads(data)
    catalog=json.loads(gzip.decompress((SW/'agent-mcp/catalog.json.gz').read_bytes()))
    schema=json.loads((SW/'agent-schema.json').read_bytes())
    check(catalog['version']=='0.9.0-alpha.25' and catalog['apiVersion']==1,'catalog version')
    check(catalog['schema']==schema,'API schema mismatch')
    tools=catalog['tools']
    check(len(tools)==len({tool['name'] for tool in tools.values()})==62 and tools.keys()==catalog['operations'].keys(),'tool list')
    sdk=SW/'workpack-host/sdk'
    indexes=[ROOT/name for name in names if name.endswith('/files.json') and (ROOT/name).is_relative_to(sdk)]
    check(len(indexes)==1,'SDK index count')
    raw=indexes[0].read_bytes()
    folder=indexes[0].parent
    check(digest(raw)==folder.name,'SDK directory')
    files=json.loads(raw)
    check(len(files)==7 and set(files)|{'files.json'}=={p.name for p in folder.iterdir()},'SDK entries')
    for filename,expected in files.items():
        path=folder/filename
        check(path.resolve()==path and path.parent==folder and digest(path.read_bytes())==expected,filename)
    print(f'OK: {len(names)} source files, {len(tools)} API operations, {len(files)} SDK scripts. Offline checks only.')

if __name__=='__main__':
    main()
