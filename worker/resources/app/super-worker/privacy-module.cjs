// Fingerprint reduction: native restrictions and explicit page guards, no fake identities.
const FEATURES=['camera','microphone','geolocation','display-capture','usb','hid','serial','bluetooth','accelerometer','gyroscope','magnetometer','local-fonts','idle-detection','window-management','clipboard-read'];
function installPageGuard(allowFacebookMedia=false){
 // Explicit privacy denial, not a native-function disguise or fabricated device.
 const reject=()=>Promise.reject(new DOMException('Blocked by APIS privacy module','NotAllowedError'));
 const replace=(prototype,name,fn)=>{try{if(prototype&&name in prototype)Object.defineProperty(prototype,name,{value:fn,configurable:false,writable:false});}catch{}};
 replace(globalThis.Navigator?.prototype,'getBattery',function getBattery(){return reject();});
 let facebookDocument=false;
 if(allowFacebookMedia&&globalThis.origin===location.origin&&location.protocol==='https:'&&!location.port&&/(^|\.)facebook\.com$/.test(location.hostname)){
   try{
     let frame=globalThis;
     while(frame!==frame.top&&frame.origin===location.origin)frame=frame.parent;
     facebookDocument=frame===frame.top&&frame.origin===location.origin;
   }catch{}
 }
 if(!facebookDocument)replace(globalThis.MediaDevices?.prototype,'enumerateDevices',function enumerateDevices(){return reject();});
 replace(globalThis.GPU?.prototype,'requestAdapter',function requestAdapter(){return Promise.resolve(null);});
 replace(globalThis.USB?.prototype,'getDevices',function getDevices(){return reject();});
 replace(globalThis.HID?.prototype,'getDevices',function getDevices(){return reject();});
 replace(globalThis.Serial?.prototype,'getPorts',function getPorts(){return reject();});
 replace(globalThis.Bluetooth?.prototype,'getAvailability',function getAvailability(){return reject();});
}
const guardSource='('+installPageGuard.toString()+')();';
function classifyRegion(value){
 const text=String(value||'').trim().toLowerCase();if(!text)return 'unknown';
 if(/香港|澳门|台湾|境外|海外|国外|泰国|日本|韩国|新加坡|美国|英国|德国|法国|加拿大|澳大利亚|澳洲|马来西亚|越南|印尼|菲律宾|印度|俄罗斯|巴西|墨西哥|阿联酋|thailand|hong\s*kong|macau|macao|taiwan|singapore|japan|korea|united states|united kingdom|germany|france|canada|australia|vietnam|malaysia|indonesia/.test(text))return 'foreign';
 if(/中国|国内|大陆|福建|广东|广州|深圳|上海|北京|天津|重庆|浙江|江苏|山东|河南|河北|山西|陕西|安徽|江西|湖北|湖南|四川|云南|贵州|广西|海南|辽宁|吉林|黑龙江|内蒙古|宁夏|青海|甘肃|新疆|西藏/.test(text)||['cn','china','mainland','mainland china','中国大陆'].includes(text))return 'domestic';
 if(/^[a-z]{2}$/.test(text)&&!['zz','un','eu'].includes(text)){try{const code=text.toUpperCase(),label=new Intl.DisplayNames(['en'],{type:'region'}).of(code);if(label&&label!==code)return 'foreign';}catch{}}
 return 'unknown';
}
function policy(record={}){
 const mode=record.privacyMode||'auto',region=classifyRegion(record.proxyRegion),socks=String(record.proxyLabel||'').startsWith('socks5://')&&!record.systemProxy;
 if(!['auto','on','off'].includes(mode))throw Error('指纹保护模式无效');
 const enabled=mode!=='off';
 return {module:'apis-privacy',version:3,mode,enabled,facebookMedia:record.platform==='facebook'&&!record.hive_owner,region,regionSource:'saved-node-label',needsRegion:false,reason:mode==='auto'?'default-all-regions':'manual-'+mode,deviceIdentity:'native-consistent',deviceIdentityDescription:'Native Windows/Chromium parameters; sensitive capability restrictions, no fabricated hardware identity',webglBlocked:enabled,scope:'documents-and-frames',storagePolicy:{nativeHTTPCache:enabled?'clear-on-open-and-close':'retain',loginStorage:'preserve',thirdPartyCookies:'engine-default',fullIncognito:false},remainingSurfaces:['canvas-2d','audio','font-metrics','screen','cpu-memory-hints','worker-gpu','network-information','network-fingerprints','site-storage']};
}
function restrictValue(current='',allowMedia=false){
 const restricted=allowMedia?FEATURES.filter(n=>n!=='camera'&&n!=='microphone'):FEATURES;
 // Replace our directives with the most restrictive value; preserve unrelated policy.
 const rest=String(current).split(',').map(x=>x.trim()).filter(x=>x&&!restricted.includes(x.split('=')[0].trim().toLowerCase()));
 return [...rest,...restricted.map(name=>name+'=()')].join(', ');
}
function responseHeaders(input={},enabled=false,allowMedia=false){
 if(!enabled)return input;
 const out={...input},keys=Object.keys(out).filter(k=>k.toLowerCase()==='permissions-policy'),prior=keys.flatMap(k=>Array.isArray(out[k])?out[k]:[out[k]]).join(', ');
 for(const key of keys)delete out[key];out['Permissions-Policy']=[restrictValue(prior,allowMedia)];return out;
}
async function installPlaywright(context,enabled){
 if(!enabled)return;
 await context.addInitScript(installPageGuard);
 // Keep navigation on Chromium's original connection. APIRequestContext route.fetch
 // can use a different proxy/HTTP path and must not replay documents or login requests.
 // Native Electron adds Permissions-Policy headers; Playwright uses default-denied
 // browser permissions plus the all-frame guards above, without re-fetching pages.
 await context.clearPermissions();
}
const facebookGuardSource='('+installPageGuard.toString()+')(true);';
module.exports={facebookGuardSource,FEATURES,classifyRegion,policy,restrictValue,responseHeaders,installPlaywright,guardSource};
