'use strict';
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('glag', {
  state: () => ipcRenderer.invoke('state'),
  probe: () => ipcRenderer.invoke('probe'),
  connect: (id) => ipcRenderer.invoke('connect', id),
  disconnect: () => ipcRenderer.invoke('disconnect'),
  addServer: (text) => ipcRenderer.invoke('addServer', text),
  removeServer: (id) => ipcRenderer.invoke('removeServer', id),
  saveRanges: (text) => ipcRenderer.invoke('saveRanges', text),
  setAuto: (v) => ipcRenderer.invoke('setAuto', v),
  openWgSite: () => ipcRenderer.invoke('openWgSite'),
  onState: (cb) => ipcRenderer.on('state', (_e, s) => cb(s)),
  onLog: (cb) => ipcRenderer.on('log', (_e, m) => cb(m)),
});
