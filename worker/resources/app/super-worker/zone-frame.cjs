'use strict';
// A fresh Chromium renderer can start only after its first navigation. Check
// the effective zone at document start, before handing control to site script.
// The corresponding handler compares two strings in memory and never awaits.
const {ipcRenderer}=require('electron');
if(process.isMainFrame&&/^https?:$/.test(location.protocol)){
  let permitted=false;
  try{
    permitted=ipcRenderer.sendSync('apis-zone-document',Intl.DateTimeFormat().resolvedOptions().timeZone)===true;
  }finally{
    if(!permitted)window.stop();
  }
}
