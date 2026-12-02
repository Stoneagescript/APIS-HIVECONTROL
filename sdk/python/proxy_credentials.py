"""Windows current-user DPAPI credential files. No plaintext files or command args."""
from __future__ import annotations

import argparse
import ctypes
from ctypes import wintypes
import getpass
import hashlib
import os
from pathlib import Path
import re
import tempfile


def validate_ref(ref):
    if not isinstance(ref, str) or not re.fullmatch(r'[A-Za-z_][A-Za-z0-9_]{0,99}', ref):
        raise ValueError('凭据引用名称无效。')
    return ref


def crypt(payload, decrypt=False):
    if os.name != 'nt':
        raise ValueError('本机加密凭据仅支持 Windows；其他系统请使用环境变量。')

    class Blob(ctypes.Structure):
        _fields_ = [('cbData', wintypes.DWORD), ('pbData', ctypes.POINTER(ctypes.c_ubyte))]

    crypt32 = ctypes.WinDLL('crypt32', use_last_error=True)
    kernel32 = ctypes.WinDLL('kernel32', use_last_error=True)
    kernel32.LocalFree.argtypes = [ctypes.c_void_p]
    kernel32.LocalFree.restype = ctypes.c_void_p
    buffer = (ctypes.c_ubyte * len(payload)).from_buffer_copy(payload)
    source, target = Blob(len(payload), buffer), Blob()
    # CRYPTPROTECT_UI_FORBIDDEN; default scope is the current Windows user.
    if decrypt:
        function = crypt32.CryptUnprotectData
        function.argtypes = [ctypes.POINTER(Blob), ctypes.c_void_p, ctypes.c_void_p,
                             ctypes.c_void_p, ctypes.c_void_p, wintypes.DWORD, ctypes.POINTER(Blob)]
        description = None
    else:
        function = crypt32.CryptProtectData
        function.argtypes = [ctypes.POINTER(Blob), wintypes.LPCWSTR, ctypes.c_void_p,
                             ctypes.c_void_p, ctypes.c_void_p, wintypes.DWORD, ctypes.POINTER(Blob)]
        description = 'Local SOCKS5 inventory'
    function.restype = wintypes.BOOL
    try:
        if not function(ctypes.byref(source), description, None, None, None, 1, ctypes.byref(target)):
            raise ValueError('本机凭据加密或解密失败，请使用保存凭据的 Windows 用户。')
        return ctypes.string_at(target.pbData, target.cbData)
    finally:
        ctypes.memset(buffer, 0, len(payload))
        if target.pbData:
            ctypes.memset(target.pbData, 0, target.cbData)
            kernel32.LocalFree(target.pbData)


class CredentialVault:
    def __init__(self, directory):
        self.directory = Path(directory)

    def path(self, ref):
        # Environment names are case-insensitive on Windows.
        key = validate_ref(ref).upper().encode('ascii')
        return self.directory / (hashlib.sha256(key).hexdigest() + '.dpapi')

    def read(self, ref):
        path = self.path(ref)
        if not path.exists():
            return ''
        return crypt(path.read_bytes(), decrypt=True).decode('utf-8')

    def write(self, ref, value):
        target = self.path(ref)
        if not isinstance(value, str) or not 1 <= len(value.encode('utf-8')) <= 255:
            raise ValueError('SOCKS5 用户名或密码必须为 1–255 字节。')
        encrypted = crypt(value.encode('utf-8'))
        self.directory.mkdir(parents=True, exist_ok=True)
        fd, temporary = tempfile.mkstemp(prefix='.credential-', dir=self.directory)
        try:
            with os.fdopen(fd, 'wb') as stream:
                stream.write(encrypted)
            os.replace(temporary, target)
        finally:
            if os.path.exists(temporary):
                os.unlink(temporary)


def main():
    parser = argparse.ArgumentParser(description='交互保存 SOCKS5 认证信息；输入隐藏，本机 Windows 用户加密')
    parser.add_argument('--username-ref', required=True)
    parser.add_argument('--password-ref', required=True)
    args = parser.parse_args()
    vault = CredentialVault(Path(__file__).resolve().parent / 'data' / 'proxy-secrets')
    try:
        validate_ref(args.username_ref)
        validate_ref(args.password_ref)
        if args.username_ref.upper() == args.password_ref.upper():
            raise ValueError('用户名和密码需使用不同引用。')
        username = getpass.getpass('SOCKS5 用户名（隐藏输入）：')
        password = getpass.getpass('SOCKS5 密码（隐藏输入）：')
        if any(not 1 <= len(v.encode('utf-8')) <= 255 for v in (username, password)):
            raise ValueError('用户名和密码必须为 1–255 字节。')
        vault.write(args.username_ref, username)
        vault.write(args.password_ref, password)
        print('认证信息已加密保存。请重新检测关联代理，以更新出口记录。')
    except (OSError, ValueError):
        parser.exit(2, '凭据保存失败，请检查引用名称、输入长度和当前 Windows 用户。\n')


if __name__ == '__main__':
    main()
