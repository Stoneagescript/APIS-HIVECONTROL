const {contextBridge,ipcRenderer}=require('electron');
contextBridge.exposeInMainWorld('apis',Object.freeze({
  call:(action,data={})=>ipcRenderer.invoke('apis-command',{action,data}),
  onState:fn=>ipcRenderer.on('apis-state',(_event,state)=>fn(state)),
  onFocusBar:fn=>ipcRenderer.on('apis-focus-bar',(_event,action)=>fn(action)),
  onNewTab:fn=>ipcRenderer.on('apis-new-tab',(_event,url)=>fn(url)),
  onMessage:fn=>ipcRenderer.on('apis-message',(_event,message)=>fn(message))
}));
