"""One Win32 observation for an APIS parent. No window titles, UI input or persistent loop."""
import ctypes as c
from ctypes import wintypes as w
import json
import os
import sys

u=c.WinDLL('user32',use_last_error=True)
k=c.WinDLL('kernel32',use_last_error=True)


def bind(dll,name,result,*args):
    f=getattr(dll,name)
    f.restype=result
    f.argtypes=args
    return f


HW=w.HWND
D=w.DWORD
P=c.POINTER
pid_for=bind(u,'GetWindowThreadProcessId',D,HW,P(D))
desktop=bind(u,'GetThreadDesktop',w.HANDLE,D)
input_desktop=bind(u,'OpenInputDesktop',w.HANDLE,D,w.BOOL,D)
close_desktop=bind(u,'CloseDesktop',w.BOOL,w.HANDLE)
get_name=bind(u,'GetUserObjectInformationW',w.BOOL,w.HANDLE,c.c_int,c.c_void_p,D,P(D))
front=bind(u,'GetForegroundWindow',HW)
related=bind(u,'GetWindow',HW,HW,w.UINT)
last_popup=bind(u,'GetLastActivePopup',HW,HW)
style=bind(u,'GetWindowLongPtrW',c.c_ssize_t,HW,c.c_int)
visible=bind(u,'IsWindowVisible',w.BOOL,HW)
minimized=bind(u,'IsIconic',w.BOOL,HW)
enabled=bind(u,'IsWindowEnabled',w.BOOL,HW)
to_session=bind(k,'ProcessIdToSessionId',w.BOOL,D,P(D))
open_process=bind(k,'OpenProcess',w.HANDLE,D,w.BOOL,D)
close=bind(k,'CloseHandle',w.BOOL,w.HANDLE)
times=bind(k,'GetProcessTimes',w.BOOL,w.HANDLE,*([P(w.FILETIME)]*4))


def require(value):
    if not value:raise ValueError('unverified_window')
    return value


def name(handle):
    buf=c.create_unicode_buffer(512)
    if handle and get_name(handle,2,buf,c.sizeof(buf),c.byref(D())):
        return buf.value.casefold()
    return ''


def interactive(tid):
    current=input_desktop(0,False,1)  # DESKTOP_READOBJECTS
    if not current:return False
    try:return name(current)==name(desktop(tid))=='default'
    finally:close_desktop(current)


def session(pid):
    sid=D()
    require(to_session(pid,c.byref(sid)))
    return sid.value


def birth(pid):
    handle=require(open_process(0x1000,False,pid))
    try:
        fields=[w.FILETIME() for _ in range(4)]
        require(times(handle,*[c.byref(t) for t in fields]))
        return str((fields[0].dwHighDateTime<<32)+fields[0].dwLowDateTime)
    finally:close(handle)


def thread(hwnd,pid):
    owner=D()
    tid=require(pid_for(hwnd,c.byref(owner)))
    require(owner.value==pid)
    return tid


def belongs(child,hwnd,pid):
    for _ in range(16):
        if not child:return False
        if child==hwnd:return True
        owner=D()
        if not pid_for(child,c.byref(owner)) or owner.value!=pid:return False
        child=related(child,4)  # GW_OWNER
    return False


def dialog(hwnd,pid):
    # A disabled owner may have several nested native modal dialogs.
    for candidate in (front(),related(hwnd,6),last_popup(hwnd)):
        if candidate and candidate!=hwnd and visible(candidate) and enabled(candidate) and belongs(candidate,hwnd,pid):
            return candidate
    return None


def read(hwnd,pid):
    tid=thread(hwnd,pid)
    sid=session(pid)
    require(session(os.getpid())==sid)
    allowed=bool(sid and interactive(tid))
    popup=dialog(hwnd,pid)
    target=popup or hwnd
    if popup:allowed=allowed and interactive(thread(popup,pid))
    c.set_last_error(0)
    flags=style(target,-20)
    if not flags:require(not c.get_last_error())
    actual=front() or 0
    return dict(pid=pid,birth=birth(pid),session=sid,hwnd=str(hwnd),interactive=allowed,
                target=str(target),popup=bool(popup),enabled=bool(enabled(target)),front=str(actual),
                focused=actual==target,visible=bool(visible(target)),minimized=bool(minimized(target)),
                topmost=bool(flags&8))


def activate_dialog(hwnd,pid,expected):
    # Electron handles its own BrowserWindows. Native modals have no BrowserWindow.
    # Act only on a still-visible popup owned by the requesting parent itself.
    require(os.getppid()==pid)
    snapshot=read(hwnd,pid)
    require(snapshot['popup'] and snapshot['interactive'] and snapshot['enabled'])
    require(expected==[snapshot['birth'],str(snapshot['session']),snapshot['target']])
    popup=int(snapshot['target'])
    if snapshot['minimized']:
        bind(u,'ShowWindowAsync',w.BOOL,HW,c.c_int)(popup,9)
    if not snapshot['topmost']:
        position=bind(u,'SetWindowPos',w.BOOL,HW,HW,c.c_int,c.c_int,c.c_int,c.c_int,w.UINT)
        position(popup,-1,0,0,0,0,0x4013)  # async, no size/move/activation
    if (front()!=popup and enabled(popup) and visible(popup) and belongs(popup,hwnd,pid)
            and interactive(thread(popup,pid))):
        bind(u,'SetForegroundWindow',w.BOOL,HW)(popup)


if __name__=='__main__':
    try:
        pid,hwnd=map(int,sys.argv[1:3])
        require(pid>0 and hwnd>0)
        if len(sys.argv)>3:activate_dialog(hwnd,pid,sys.argv[3:])
        print(json.dumps(read(hwnd,pid)))
    except (ValueError,OSError,OverflowError):
        print('{"error":"window_unverified"}')
