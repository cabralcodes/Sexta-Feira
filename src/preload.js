const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('sextaFeira', {
  minimize: () => ipcRenderer.send('window:minimize'),
  close: () => ipcRenderer.send('window:close'),
  toggleAlwaysOnTop: (value) => ipcRenderer.send('window:toggle-always-on-top', value),
  platform: process.platform,
});
