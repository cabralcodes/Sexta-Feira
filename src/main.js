const { app, BrowserWindow, ipcMain, screen, session } = require('electron');
const path = require('path');
const { reply } = require('./brain');
const piper = require('./piper');
const stt = require('./vosk-bridge');

const WINDOW = { width: 400, height: 640, margin: 24 };

function createWindow() {
  const workArea = screen.getPrimaryDisplay().workArea;
  const win = new BrowserWindow({
    width: WINDOW.width,
    height: WINDOW.height,
    minWidth: 340,
    minHeight: 480,
    x: workArea.x + workArea.width - WINDOW.width - WINDOW.margin,
    y: workArea.y + workArea.height - WINDOW.height - WINDOW.margin,
    frame: false,
    alwaysOnTop: true,
    backgroundColor: '#0b0f17',
    title: 'Sexta-Feira',
    icon: path.join(__dirname, '..', 'assets', 'sexta-feira.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      autoplayPolicy: 'no-user-gesture-required', // <audio> toca sem gesto prévio (respostas faladas)
    },
  });

  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));

  ipcMain.on('window:minimize', () => win.minimize());
  ipcMain.on('window:close', () => win.close());
  ipcMain.on('window:toggle-always-on-top', (event, value) => {
    win.setAlwaysOnTop(Boolean(value));
  });

  // Núcleo: texto → resposta (fast-path local ou LLM com function calling)
  ipcMain.handle('brain:send', async (_event, text) => {
    const input = typeof text === 'string' ? text.slice(0, 1000) : '';
    return reply(input);
  });

  // Voz (fallback Piper): status + sintetizar fala em arquivo WAV
  ipcMain.handle('voice:status', () => piper.status());
  ipcMain.handle('voice:say', async (_event, text) => {
    const input = typeof text === 'string' ? text.slice(0, 600) : '';
    return piper.say(input);
  });

  // Escuta offline (Vosk, pt_BR): start/chunk/stop
  ipcMain.handle('stt:status', () => stt.status());
  ipcMain.handle('stt:start', async () => stt.start());
  ipcMain.handle('stt:chunk', async (_event, bytes) => stt.chunk(bytes));
  ipcMain.handle('stt:stop', async () => stt.stop());
}

app.whenReady().then(() => {
  // Permite apenas a permissão de microfone ('media'); tudo o mais é negado
  session.defaultSession.setPermissionRequestHandler((_webContents, permission, callback) => {
    callback(permission === 'media');
  });

  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
