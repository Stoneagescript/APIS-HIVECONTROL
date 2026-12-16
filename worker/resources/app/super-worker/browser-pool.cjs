// Independent browser manager. No platform publishing or ALQQ credential access.
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const bundledBrowsers=path.join(__dirname,'runtime','browser-cache');
if(fs.existsSync(bundledBrowsers))process.env.PLAYWRIGHT_BROWSERS_PATH=bundledBrowsers;

function proxyOptions(proxy, env = process.env) {
  if (!proxy) throw Error('explicit proxy required (or direct: true for local testing)');
  if (proxy.system === true) return undefined;
  if (proxy.direct === true) return undefined;
  let u;
  try { u = new URL(proxy.server); } catch { throw Error('invalid proxy server'); }
  if (!['socks5:', 'http:', 'https:'].includes(u.protocol) || u.username || u.password || u.search || u.hash || !['','/'].includes(u.pathname))
    throw Error('proxy must be an endpoint without embedded credentials');
  if (u.protocol === 'socks5:' && (proxy.usernameEnv || proxy.passwordEnv))
    throw Error('authenticated SOCKS5 requires an explicit local bridge; no direct fallback');
  const result = {server: u.origin === 'null' ? `${u.protocol}//${u.host}` : u.origin};
  for (const key of ['username', 'password']) {
    if (proxy[key + 'Env']) {
      const value = env[proxy[key + 'Env']];
      if (!value) throw Error('missing proxy credential environment variable');
      result[key] = value;
    }
  }
  return result;
}

function validateCookies(cookies, allowedDomains) {
  if (!Array.isArray(cookies) || !Array.isArray(allowedDomains) || !allowedDomains.length)
    throw Error('cookie array and explicit domain scope required');
  return cookies.map(c => {
    if (typeof c.name !== 'string' || typeof c.value !== 'string') throw Error('invalid cookie');
    let host;
    if (c.url) {
      const u = new URL(c.url);
      if (!['http:', 'https:'].includes(u.protocol)) throw Error('invalid cookie URL');
      host = u.hostname;
    } else host = (c.domain || '').replace(/^\./, '');
    if (!allowedDomains.includes(host)) throw Error('cookie domain outside account scope');
    // Pass only documented browser fields, not ALQQ metadata or credentials.
    return Object.fromEntries(['name','value','url','domain','path','expires','httpOnly','secure','sameSite','partitionKey']
      .filter(k => c[k] !== undefined).map(k => [k, c[k]]));
  });
}

// On Windows, verify and rename the same file object with writes/deletes denied.
function archiveManagerLock(lockPath, raw, inode) {
  const archive=lockPath+'.abandoned-'+crypto.randomUUID();
  if (process.platform !== 'win32') {
    if (fs.readFileSync(lockPath,'utf8')!==raw) throw Error('manager lock changed');
    fs.renameSync(lockPath,archive);
    return;
  }
  const python=path.resolve(__dirname,'../../../environment/.venv/Scripts/python.exe');
  const script=String.raw`
import ctypes as c, sys, os, hashlib, msvcrt
from ctypes import wintypes as w
from pathlib import Path
src,dst,digest,identity=sys.argv[1:]
if not Path(src).is_absolute() or Path(src).name!='manager.lock' or Path(src).parent!=Path(dst).parent:
    raise ValueError('invalid archive path')
k=c.WinDLL('kernel32',use_last_error=True)
openfile=k.CreateFileW
openfile.argtypes=[w.LPCWSTR,w.DWORD,w.DWORD,w.LPVOID,w.DWORD,w.DWORD,w.HANDLE]
openfile.restype=w.HANDLE
handle=openfile(src,0x80010000,1,None,3,0x00200000,None)
if handle==c.c_void_p(-1).value: raise c.WinError(c.get_last_error())
fd=msvcrt.open_osfhandle(handle,os.O_RDONLY|os.O_BINARY)
with os.fdopen(fd,'rb') as stream:
    stat=os.fstat(stream.fileno())
    if not stat.st_ino or stat.st_ino!=int(identity) or stat.st_size>8192 or hashlib.sha256(stream.read(8193)).hexdigest()!=digest:
        raise ValueError('manager lock changed')
    class RenameInfo(c.Structure):
        _fields_=[('replace',w.DWORD),('parent',w.HANDLE),('size',w.DWORD),('filename',w.WCHAR*1)]
    name=dst.encode('utf-16-le')
    buf=c.create_string_buffer(max(c.sizeof(RenameInfo),RenameInfo.filename.offset+len(name)+2))
    header=RenameInfo.from_buffer(buf)
    header.size=len(name)
    c.memmove(c.addressof(buf)+RenameInfo.filename.offset,name,len(name))
    rename=k.SetFileInformationByHandle
    rename.argtypes=[w.HANDLE,c.c_int,w.LPVOID,w.DWORD]
    rename.restype=w.BOOL
    if not rename(handle,3,buf,len(buf)): raise c.WinError(c.get_last_error())
`;
  const result=require('node:child_process').spawnSync(python,['-I','-S','-c',script,lockPath,archive,
    crypto.createHash('sha256').update(raw).digest('hex'),String(inode)],{windowsHide:true,timeout:15000,encoding:'utf8'});
  if (result.status!==0 || result.error) throw Error('manager lock archive unverified');
  if (fs.readFileSync(archive,'utf8')!==raw) throw Error('manager lock archive changed');
}

// An occupied PID can belong to a different process after Windows reboots.
function previousBootPidReused(owner, lockPath) {
  if (process.platform !== 'win32') return false;
  const lockTime = Date.parse(owner.createdAt);
  if (!Number.isFinite(lockTime)) return false;
  const shell = path.join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const query = [
    "$ErrorActionPreference='Stop'",
    "$boot=(Get-CimInstance Win32_OperatingSystem).LastBootUpTime",
    "$p=Get-CimInstance Win32_Process -Filter 'ProcessId=" + owner.pid + "'",
    "if (!$boot -or !$p.CreationDate) {exit 1}",
    "[pscustomobject]@{pid=$p.ProcessId;name=$p.Name;boot=$boot.ToUniversalTime().ToString('o');started=$p.CreationDate.ToUniversalTime().ToString('o')} | ConvertTo-Json -Compress"
  ].join(';');
  const info = require('node:child_process').spawnSync(shell, ['-NoProfile','-NonInteractive','-Command',query],
    {encoding:'utf8', timeout:10000, windowsHide:true});
  if (info.error || info.status !== 0) return false;
  try {
    const p = JSON.parse(info.stdout.trim());
    const boot = Date.parse(p.boot), started = Date.parse(p.started);
    return p.pid === owner.pid && typeof p.name === 'string' && p.name.length > 0 &&
      !/^apis\.exe$/i.test(p.name) && lockTime < boot && fs.statSync(lockPath).mtimeMs < boot &&
      boot <= started && started <= Date.now();
  } catch { return false; }
}

class BrowserPool {
  constructor(config, {chromium, freeMemory = os.freemem} = {}) {
    this.cfg = {maxActive: null, groupSize: 5, reserveGiB: 400/1024, mode: 'persistent', headless: true, ...config};
    if (this.cfg.maxActive!==null && (!Number.isInteger(this.cfg.maxActive) || this.cfg.maxActive < 1) ||
        !Number.isInteger(this.cfg.groupSize) || this.cfg.groupSize < 1 ||
        !Number.isFinite(this.cfg.reserveGiB) || this.cfg.reserveGiB < 0 ||
        !['persistent','pooled'].includes(this.cfg.mode)) throw Error('invalid pool config');
    if (!this.cfg.root) throw Error('dedicated profile root required');
    this.root = path.resolve(this.cfg.root);
    fs.mkdirSync(this.root, {recursive:true});
    // Exclusive manager ownership; stale locks deliberately require inspection.
    this.lockPath = path.join(this.root, 'manager.lock');
    // Native host holds Electron's OS single-instance lock before opting into recovery.
    if(this.cfg.recoverStale && fs.existsSync(this.lockPath)){
      const inode=fs.lstatSync(this.lockPath,{bigint:true}).ino;
      const raw=fs.readFileSync(this.lockPath,'utf8');let owner;try{owner=JSON.parse(raw);}catch{throw Error('invalid manager lock; inspection required');}
      if(!Number.isSafeInteger(owner.pid)||owner.pid<1)throw Error('invalid manager lock owner');
      let dead=false, inaccessible=false;
      try { process.kill(owner.pid,0); }
      catch (e) {
        if (e.code==='ESRCH') dead=true;
        else if (e.code==='EPERM' || e.code==='EACCES') inaccessible=true;
        else throw Error('manager owner cannot be verified');
      }
      if (!dead) dead=previousBootPidReused(owner,this.lockPath);
      if (inaccessible && !dead) throw Error('manager owner cannot be verified');
      if(dead){if(fs.readFileSync(this.lockPath,'utf8')!==raw)throw Error('manager lock changed');archiveManagerLock(this.lockPath,raw,inode);}
    }
    this.lock = fs.openSync(this.lockPath, 'wx');
    fs.writeSync(this.lock, JSON.stringify({pid:process.pid, createdAt:new Date().toISOString()}));
    this.chromium = chromium;
    this.freeMemory = freeMemory;
    this.active = new Map(); this.groups = []; this.tail = Promise.resolve(); this.closed = false;
  }
  serial(fn) {
    const p = this.tail.then(fn);
    this.tail = p.catch(() => {});
    return p;
  }
  sample() {
    return {sampledAt:new Date().toISOString(),freeGiB:this.freeMemory()/2**30,
      totalGiB:os.totalmem()/2**30,active:this.active.size,maxActive:this.cfg.maxActive,
      groups:this.groups.length,mode:this.cfg.mode};
  }
  open(account) { return this.serial(async () => {
    if (this.closed) throw Error('pool closed');
    if (!account || typeof account.id !== 'string' || !account.id) throw Error('account id required');
    if (this.active.has(account.id)) throw Error('account already active');

    require('./admission.cjs').admitWindow(this);
    let proxy = proxyOptions(account.proxy, account.proxyEnv || process.env);
    let cookies;
    if (account.cookies?.length) cookies = validateCookies(account.cookies, account.cookieDomains);
    if (account.cookieFile) cookies = validateCookies(JSON.parse(fs.readFileSync(account.cookieFile, 'utf8').replace(/^\uFEFF/,'')), account.cookieDomains);
    const chromium = this.chromium || require('playwright').chromium;
    const launch = {headless:this.cfg.headless, timeout:30000,args:['--disable-quic','--proxy-bypass-list=<-loopback>','--force-webrtc-ip-handling-policy=disable_non_proxied_udp']};
    if(this.cfg.softwareRendering===true) launch.args.push('--disable-gpu');
    const privacyEnabled=!!account.privacy?.enabled;
    if(privacyEnabled)launch.args.push('--disable-webgl');
    const networkMode=account.proxy?.system?'system':account.proxy?.direct?'direct':'fixed';
    // All website traffic uses the per-account policy gateway.
    if(this.cfg.channel !== 'headless-shell') launch.channel=this.cfg.channel || 'chrome';
    const contextOptions = {proxy, viewport:{width:1024,height:768}, acceptDownloads:false};
    if(account.environment?.timezoneId)contextOptions.timezoneId=account.environment.timezoneId;
    if(privacyEnabled)contextOptions.serviceWorkers='block';
    if(this.cfg.mode==='pooled'&&account.storageState)contextOptions.storageState=account.storageState;
    let context, group, egress;
    try {
      const guarded=await require('./egress-guard.cjs').accountGuard(account,{proxy,fixture:!!this.cfg.isolatedFixtureNetwork});egress=guarded.guard;proxy=guarded.proxy;contextOptions.proxy=proxy;
      if (this.cfg.mode === 'persistent') {
        const dir = path.join(this.root, crypto.createHash('sha256').update(account.id).digest('hex'));
        context = await chromium.launchPersistentContext(dir, {...launch,...contextOptions});
      } else {
        group = this.groups.find(g=>g.networkMode===networkMode && !!g.privacyEnabled===privacyEnabled && g.browser.isConnected() && g.count < this.cfg.groupSize);
        if (!group) {
          group = {browser:await chromium.launch(launch),count:0,networkMode,privacyEnabled}; this.groups.push(group);
        }
        context = await group.browser.newContext(contextOptions);
        group.count++;
      }
      if(privacyEnabled)await require('./privacy-module.cjs').installPlaywright(context,true);
      if (account.replaceCookies) await context.clearCookies();
      if (cookies) await context.addCookies(cookies);
      const page = context.pages()[0] || await context.newPage();
      page.setDefaultTimeout(20000);
      const session = {context,page,group,networkGuard:egress,accountId:account.id,identity:'unknown',egress:'unknown'};
      context.on?.('close',()=>{session.contextClosed=true;egress.close().catch(()=>{});});
      this.active.set(account.id,session);
      return session;
    } catch (err) {
      await egress?.close();
      if (context) {
        try { await context.close(); if (group) group.count--; }
        catch { this.active.set(account.id,{context,group,accountId:account.id,quarantined:true}); }
      }
      if (group && !group.count) {
        try { await group.browser.close(); this.groups = this.groups.filter(g=>g!==group); } catch {}
      }
      // Do not echo upstream error strings which may contain proxy credentials or cookies.
      throw Error('browser open failed; session may require inspection');
    }
  }); }
  close(accountId) { return this.serial(async () => {
    const s = this.active.get(accountId);
    if (!s) return;
    const release=await s.context.close();await s.networkGuard?.close(); // Failure retains lock, no silent re-open.
    this.active.delete(accountId);
    if (s.group && --s.group.count === 0) {
      await s.group.browser.close(); this.groups=this.groups.filter(g=>g!==s.group);
    }
    return release;
  }); }
  shutdown() { return this.serial(async () => {
    this.closed = true;
    for (const s of this.active.values()){await s.context.close();await s.networkGuard?.close();}
    for (const g of this.groups) await g.browser.close();
    this.active.clear(); this.groups=[];
    fs.closeSync(this.lock); fs.unlinkSync(this.lockPath);
  }); }
}
module.exports = {BrowserPool, proxyOptions, validateCookies};
