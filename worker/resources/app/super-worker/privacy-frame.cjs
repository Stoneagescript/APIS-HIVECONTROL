'use strict';
const {contextBridge,ipcRenderer}=require('electron');
const installed=contextBridge.executeInMainWorld({func:function(){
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

  installPageGuard(false);
  return true;
}});
if(installed===true&&process.isMainFrame)ipcRenderer.send('apis-privacy-frame-ready');
