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
  onAlert: (callback) => {
    ipcRenderer.on('jarvis:alert', (_e, data) => callback(data));
  },
  voice: {
    status: () => ipcRenderer.invoke('voice:status'),
    say: (text) => ipcRenderer.invoke('voice:say', text),
    speaking: (speaking) => ipcRenderer.invoke('voice:speaking', Boolean(speaking)),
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
  store: {
    summary: () => ipcRenderer.invoke('store:summary'),
    tasks: {
      list: (opts) => ipcRenderer.invoke('store:tasks:list', opts),
      add: (title, opts) => ipcRenderer.invoke('store:tasks:add', title, opts),
      complete: (q) => ipcRenderer.invoke('store:tasks:complete', q),
      remove: (q) => ipcRenderer.invoke('store:tasks:remove', q),
      convertToHabit: (q, opts) => ipcRenderer.invoke('store:tasks:convertToHabit', q, opts),
    },
    reminders: {
      list: (opts) => ipcRenderer.invoke('store:reminders:list', opts),
      add: (title, at, opts) => ipcRenderer.invoke('store:reminders:add', title, at, opts),
      remove: (q) => ipcRenderer.invoke('store:reminders:remove', q),
    },
    habits: {
      list: (opts) => ipcRenderer.invoke('store:habits:list', opts),
      add: (title, opts) => ipcRenderer.invoke('store:habits:add', title, opts),
      complete: (q) => ipcRenderer.invoke('store:habits:complete', q),
      remove: (q) => ipcRenderer.invoke('store:habits:remove', q),
    },
  },
});
