const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('jarvis', {
  minimize: () => ipcRenderer.send('window:minimize'),
  close: () => ipcRenderer.send('window:close'),
  toggleAlwaysOnTop: (value) => ipcRenderer.send('window:toggle-always-on-top', value),
  sendMessage: (text, meta) => ipcRenderer.invoke('brain:send', text, meta),
  onVoiceToggle: (callback) => {
    ipcRenderer.on('voice:toggle', () => callback());
  },
  onVoiceWake: (callback) => {
    ipcRenderer.on('voice:wake', () => callback());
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
    setState: (listening) => ipcRenderer.invoke('stt:state', Boolean(listening)),
  },
  music: {
    toggle: () => ipcRenderer.invoke('music:toggle'),
    next: () => ipcRenderer.invoke('music:next'),
    previous: () => ipcRenderer.invoke('music:previous'),
    status: () => ipcRenderer.invoke('music:status'),
  },
  panel: {
    expand: () => ipcRenderer.send('jarvis:panel', 'expand'),
    collapse: () => ipcRenderer.send('jarvis:panel', 'collapse'),
    initial: () => ipcRenderer.sendSync('jarvis:panel-get'),
    onState: (cb) => ipcRenderer.on('jarvis:panel-state', (_e, state) => cb(state)),
  },
  platform: process.platform,
  noise: {
    config: () => ipcRenderer.invoke('noise:config'),
  },
});
