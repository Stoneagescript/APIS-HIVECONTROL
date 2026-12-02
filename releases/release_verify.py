"""Use Windows CryptoAPI RSA/SHA256 verification; never execute package code."""
import base64,ctypes,hashlib,hmac,json,struct,sys
from pathlib import Path
from ctypes import wintypes as w
class SignatureError(Exception):pass
def verify(raw,signature,trust):
    try:
        s=json.loads(signature);t=trust if isinstance(trust,dict) else json.loads(Path(trust).read_text(encoding='utf8'))
        if s['schema']!=1 or s['algorithm']!='RSA-PKCS1-SHA256' or t['schema']!=1:raise ValueError()
        key=next(k for k in t['keys'] if k['id']==s['key_id'])
        canonical=json.dumps({k:key[k] for k in ['kty','n','e']},separators=(',',':')).encode()
        if not hmac.compare_digest(hashlib.sha256(canonical).hexdigest(),key['id']):raise ValueError()
        def b64(v):return base64.urlsafe_b64decode(v+'='*((4-len(v)%4)%4))
        modulus=b64(key['n']);exponent=int.from_bytes(b64(key['e']),'big');sig=base64.b64decode(s['signature'],validate=True)
        if key['kty']!='RSA' or len(modulus)<384 or len(modulus)>1024 or len(sig)!=len(modulus) or exponent!=65537:raise ValueError()
    except Exception:raise SignatureError('signature_metadata_rejected') from None
    if sys.platform!='win32':raise SignatureError('signature_verifier_requires_windows')
    api=ctypes.WinDLL('advapi32',use_last_error=True);handle=ctypes.c_size_t
    api.CryptAcquireContextW.argtypes=[ctypes.POINTER(handle),w.LPCWSTR,w.LPCWSTR,w.DWORD,w.DWORD];api.CryptAcquireContextW.restype=w.BOOL
    api.CryptImportKey.argtypes=[handle,ctypes.c_void_p,w.DWORD,handle,w.DWORD,ctypes.POINTER(handle)];api.CryptImportKey.restype=w.BOOL
    api.CryptCreateHash.argtypes=[handle,w.DWORD,handle,w.DWORD,ctypes.POINTER(handle)];api.CryptCreateHash.restype=w.BOOL
    api.CryptHashData.argtypes=[handle,ctypes.c_void_p,w.DWORD,w.DWORD];api.CryptHashData.restype=w.BOOL
    api.CryptVerifySignatureW.argtypes=[handle,ctypes.c_void_p,w.DWORD,handle,w.LPCWSTR,w.DWORD];api.CryptVerifySignatureW.restype=w.BOOL
    api.CryptDestroyHash.argtypes=[handle];api.CryptDestroyKey.argtypes=[handle];api.CryptReleaseContext.argtypes=[handle,w.DWORD]
    provider=handle();public=handle();digest=handle()
    try:
        if not api.CryptAcquireContextW(ctypes.byref(provider),None,None,24,0xF0000000):raise SignatureError('crypto_provider_unavailable')
        blob=struct.pack('<BBHIIII',6,2,0,0x2400,0x31415352,len(modulus)*8,exponent)+modulus[::-1]
        if not api.CryptImportKey(provider,blob,len(blob),0,0,ctypes.byref(public)):raise SignatureError('public_key_rejected')
        if not api.CryptCreateHash(provider,0x800c,0,0,ctypes.byref(digest)):raise SignatureError('digest_unavailable')
        message=b'APIS-PATCH-SIGNATURE-V1\0'+raw
        if not api.CryptHashData(digest,message,len(message),0):raise SignatureError('digest_failed')
        if not api.CryptVerifySignatureW(digest,sig[::-1],len(sig),public,None,0):raise SignatureError('signature_invalid')
        return {'verified':True,'key_id':key['id'],'algorithm':s['algorithm']}
    finally:
        if digest:api.CryptDestroyHash(digest)
        if public:api.CryptDestroyKey(public)
        if provider:api.CryptReleaseContext(provider,0)
