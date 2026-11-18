const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('sextaFeira', {
  minimize: () => ipcRenderer.send('window:minimize'),
  close: () => ipcRenderer.send('window:close'),
  toggleAlwaysOnTop: (value) => ipcRenderer.send('window:toggle-always-on-top', value),
  sendMessage: (text) => ipcRenderer.invoke('brain:send', text),
  onVoiceToggle: (callback) => {
    ipcRenderer.on('voice:toggle', () => callback());
  },
  voice: {
    status: () => ipcRenderer.invoke('voice:status'),
    say: (text) => ipcRenderer.invoke('voice:say', text),
  },
  stt: {
    status: () => ipcRenderer.invoke('stt:status'),
    start: () => ipcRenderer.invoke('stt:start'),
    chunk: (bytes) => ipcRenderer.invoke('stt:chunk', bytes),
    stop: () => ipcRenderer.invoke('stt:stop'),
  },
  music: {
    toggle: () => ipcRenderer.invoke('music:toggle'),
    next: () => ipcRenderer.invoke('music:next'),
    previous: () => ipcRenderer.invoke('music:previous'),
    status: () => ipcRenderer.invoke('music:status'),
  },
  platform: process.platform,
});
