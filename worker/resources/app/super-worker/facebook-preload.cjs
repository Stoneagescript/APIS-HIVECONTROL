'use strict';
const {contextBridge, ipcRenderer} = require('electron');
const actions = new Set(['state','new','select','close','navigate','back','forward','reload','stop']);
const validId = value => Number.isSafeInteger(value) || (typeof value === 'string' && value.length > 0 && value.length <= 128);
function snapshot(value) {
  if (!value || !Array.isArray(value.tabs)) return null;
  return {
    tabs: value.tabs.filter(tab => tab && validId(tab.id)).map(tab => ({
      id:tab.id, title:typeof tab.title === 'string' ? tab.title.slice(0,512) : '',
      url:typeof tab.url === 'string' ? tab.url.slice(0,8192) : ''
    })),
    activeId:validId(value.activeId) ? value.activeId : null,
    canGoBack:value.canGoBack === true, canGoForward:value.canGoForward === true, loading:value.loading === true
  };
}
contextBridge.exposeInMainWorld('facebookBrowser', {
  onFocusAddress(listener) {
    if (typeof listener !== 'function') throw new TypeError('Invalid listener');
    const handle = () => listener();
    ipcRenderer.on('facebook-browser:focus-address',handle);
    return () => ipcRenderer.removeListener('facebook-browser:focus-address',handle);
  },
  async action(input) {
    if (!input || !actions.has(input.action)) throw new TypeError('Unsupported browser action');
    const command = {action:input.action};
    if (input.id !== undefined) {
      if (!validId(input.id)) throw new TypeError('Invalid tab ID');
      command.id = input.id;
    }
    if (['select','close'].includes(command.action) && command.id === undefined) throw new TypeError('Missing tab ID');
    if (command.action === 'navigate' || input.url !== undefined) {
      if (!['navigate','new'].includes(command.action) || typeof input.url !== 'string' || input.url.length > 8192) throw new TypeError('Invalid address');
      const url = new URL(input.url);
      if (!['https:','http:'].includes(url.protocol) || url.username || url.password) throw new TypeError('Invalid address');
      command.url = url.href;
    }
    return snapshot(await ipcRenderer.invoke('facebook-browser:action',command));
  },
  onState(listener) {
    if (typeof listener !== 'function') throw new TypeError('Invalid listener');
    const handle = (_event, value) => {const state = snapshot(value); if (state) listener(state);};
    ipcRenderer.on('facebook-browser:state',handle);
    return () => ipcRenderer.removeListener('facebook-browser:state',handle);
  }
});
