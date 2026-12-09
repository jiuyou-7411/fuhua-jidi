'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('posewearSettings', {
  load: () => ipcRenderer.invoke('settings:load'),
  save: (payload) => ipcRenderer.invoke('settings:save', payload),
  sourceCheck: () => ipcRenderer.invoke('source:check'),
  sourceApply: () => ipcRenderer.invoke('source:apply'),
  sourceState: () => ipcRenderer.invoke('source:state'),
  sourceRestart: () => ipcRenderer.invoke('source:restart'),
  sourceReset: () => ipcRenderer.invoke('source:reset'),
  openLogs: () => ipcRenderer.invoke('client:open-logs'),
  openExternal: (url) => ipcRenderer.invoke('client:open-external', url),
  mcpStatus: () => ipcRenderer.invoke('mcp:status'),
  mcpConnect: (id) => ipcRenderer.invoke('mcp:connect', id),
  mcpDisconnect: (id) => ipcRenderer.invoke('mcp:disconnect', id),
  mcpSnippet: () => ipcRenderer.invoke('mcp:snippet'),
  mcpCopyText: () => ipcRenderer.invoke('mcp:copy'),
  mcpOpenConfig: (id) => ipcRenderer.invoke('mcp:open-config', id),
  onSourceState: (callback) => {
    if (typeof callback !== 'function') return () => {};
    const listener = (_event, state) => callback(state);
    ipcRenderer.on('source:state', listener);
    return () => ipcRenderer.removeListener('source:state', listener);
  },
  onFocusSection: (callback) => {
    if (typeof callback !== 'function') return () => {};
    const listener = (_event, section) => callback(section);
    ipcRenderer.on('settings:focus', listener);
    return () => ipcRenderer.removeListener('settings:focus', listener);
  },
  takeFocusSection: () => ipcRenderer.invoke('settings:take-focus'),
});
