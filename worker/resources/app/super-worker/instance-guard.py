"""Enumerate APIS main processes via Windows Toolhelp; never read command lines."""
import ctypes,json,sys
from ctypes import wintypes as w

def roots(entries,self_pid):
    apis={row['pid']:row for row in entries if row['name'].casefold()=='apis.exe'}
    return sorted(row['pid'] for row in apis.values() if row['pid']!=self_pid and row['parent'] not in apis)

def processes():
    class Entry(ctypes.Structure):
        _fields_=[('size',w.DWORD),('usage',w.DWORD),('pid',w.DWORD),('heap',ctypes.c_size_t),('module',w.DWORD),('threads',w.DWORD),('parent',w.DWORD),('priority',w.LONG),('flags',w.DWORD),('name',w.WCHAR*260)]
    api=ctypes.WinDLL('kernel32',use_last_error=True)
    api.CreateToolhelp32Snapshot.argtypes=[w.DWORD,w.DWORD];api.CreateToolhelp32Snapshot.restype=w.HANDLE
    api.Process32FirstW.argtypes=[w.HANDLE,ctypes.POINTER(Entry)];api.Process32FirstW.restype=w.BOOL
    api.Process32NextW.argtypes=[w.HANDLE,ctypes.POINTER(Entry)];api.Process32NextW.restype=w.BOOL
    api.CloseHandle.argtypes=[w.HANDLE]
    handle=api.CreateToolhelp32Snapshot(2,0)
    if handle==ctypes.c_void_p(-1).value:raise OSError('process_snapshot_failed')
    try:
        entry=Entry();entry.size=ctypes.sizeof(entry);rows=[]
        if not api.Process32FirstW(handle,ctypes.byref(entry)):raise OSError('process_enumeration_failed')
        while True:
            rows.append({'pid':entry.pid,'parent':entry.parent,'name':entry.name})
            if not api.Process32NextW(handle,ctypes.byref(entry)):break
        return rows
    finally:api.CloseHandle(handle)

if __name__=='__main__':
    try:print(json.dumps({'conflicting_main_pids':roots(processes(),int(sys.argv[1]))}))
    except Exception:print(json.dumps({'error_code':'instance_check_unavailable'}));sys.exit(2)
