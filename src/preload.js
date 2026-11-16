const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('sextaFeira', {
  minimize: () => ipcRenderer.send('window:minimize'),
  close: () => ipcRenderer.send('window:close'),
  toggleAlwaysOnTop: (value) => ipcRenderer.send('window:toggle-always-on-top', value),
  sendMessage: (text) => ipcRenderer.invoke('brain:send', text),
  platform: process.platform,
});
