const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('api', {
  switchMode: (mode) => ipcRenderer.invoke('switch-mode', mode),
  sendManualCommand: (position) => ipcRenderer.invoke('send-manual-command', position),
  cancelOrder: (orderId) => ipcRenderer.invoke('cancel-order', orderId),
  getCounts: () => ipcRenderer.invoke('get-counts'),
  getHealth: () => ipcRenderer.invoke('get-health'),
  getConfig: () => ipcRenderer.invoke('get-config'),
  resetCounts: () => ipcRenderer.invoke('reset-counts'),
  getCurrentMode: () => ipcRenderer.invoke('get-current-mode')
});
