"""Copy allowed media from the verified open Windows handle into private staging."""
import ctypes,json,os,stat,sys,uuid
from pathlib import Path
def fail(code):raise ValueError(code)
def checked_path(value,roots):
    p=Path(value)
    if not p.is_absolute() or any(x in {'.','..'} for x in p.parts) or ':' in str(p)[2:]:fail('media_path_rejected')
    cursor=Path(p.anchor)
    for part in p.parts[1:]:
        cursor/=part;s=cursor.lstat()
        if stat.S_ISLNK(s.st_mode) or getattr(s,'st_file_attributes',0)&1024:fail('media_reparse_rejected')
    real=p.resolve(strict=True)
    if not any(real.is_relative_to(r) for r in roots):fail('media_root_forbidden')
    return real
def handle_path(fd,fallback):
    if os.name!='nt':return Path(os.readlink('/proc/self/fd/'+str(fd))).resolve()
    import msvcrt
    from ctypes import wintypes as w
    f=ctypes.WinDLL('kernel32',use_last_error=True).GetFinalPathNameByHandleW;f.argtypes=[w.HANDLE,w.LPWSTR,w.DWORD,w.DWORD];f.restype=w.DWORD
    buffer=ctypes.create_unicode_buffer(32768);n=f(msvcrt.get_osfhandle(fd),buffer,len(buffer),0)
    if not n or n>=len(buffer):fail('media_handle_unavailable')
    value=buffer.value
    if value.startswith('\\\\?\\UNC\\'):value='\\\\'+value[8:]
    elif value.startswith('\\\\?\\'):value=value[4:]
    return Path(value).resolve()
def stage(spec):
    roots=[Path(p).resolve(strict=True) for p in spec['roots']]
    if not roots:fail('media_root_forbidden')
    target=Path(spec['stage']).resolve();target.mkdir(parents=True,exist_ok=True)
    for p in [target,*target.parents]:
        if p.is_symlink() or getattr(p.stat(),'st_file_attributes',0)&1024:fail('staging_reparse_rejected')
    existing=sum(p.stat().st_size for p in target.iterdir() if p.is_file());quota=2*1024**3
    result=[]
    try:
        for value in spec['files']:
            source=checked_path(value,roots)
            if source.suffix.lower() not in {'.mp4','.mov','.webm','.jpg','.jpeg','.png','.webp'}:fail('unsupported_media')
            fd=os.open(source,os.O_RDONLY|getattr(os,'O_BINARY',0)|getattr(os,'O_NOFOLLOW',0))
            with os.fdopen(fd,'rb') as reader:
                opened=handle_path(reader.fileno(),source)
                if opened!=source or not any(opened.is_relative_to(r) for r in roots):fail('media_handle_outside_root')
                metadata=os.fstat(reader.fileno())
                if not stat.S_ISREG(metadata.st_mode):fail('unsupported_media')
                if existing+metadata.st_size>quota:fail('media_staging_capacity')
                out=target/(uuid.uuid4().hex+source.suffix.lower());result.append(str(out));total=0
                with out.open('xb') as writer:
                    while True:
                        chunk=reader.read(1024*1024)
                        if not chunk:break
                        total+=len(chunk)
                        if total>metadata.st_size or existing+total>quota:fail('media_changed_during_read')
                        writer.write(chunk)
                    writer.flush();os.fsync(writer.fileno())
                after=os.fstat(reader.fileno())
                if total!=metadata.st_size or after.st_mtime_ns!=metadata.st_mtime_ns:fail('media_changed_during_read')
                existing+=total
        return {'files':result,'bytes':sum(Path(p).stat().st_size for p in result)}
    except Exception:
        for name in result:Path(name).unlink(missing_ok=True)
        raise
if __name__=='__main__':
    try:print(json.dumps(stage(json.load(sys.stdin))))
    except Exception as e:print(json.dumps({'error_code':str(e) if isinstance(e,ValueError) else 'media_stage_failed'}));sys.exit(1)
