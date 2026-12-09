'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('posewearClient', {
  retry: () => ipcRenderer.invoke('client:retry-site'),
  info: () => ipcRenderer.invoke('client:info'),
  openExternal: (url) => ipcRenderer.invoke('client:open-external', url),
  openSetup: () => ipcRenderer.invoke('client:open-settings'),
  openUpdate: () => ipcRenderer.invoke('client:open-settings'),
  openMcp: () => ipcRenderer.invoke('client:open-settings', 'mcp'),
  onSourceState: (callback) => {
    if (typeof callback !== 'function') return () => {};
    const listener = (_event, state) => callback(state);
    ipcRenderer.on('source:state', listener);
    return () => ipcRenderer.removeListener('source:state', listener);
  },
});
