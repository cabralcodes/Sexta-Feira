const { app, BrowserWindow, ipcMain, screen, session, globalShortcut } = require('electron');
const path = require('path');
const { reply } = require('./brain');
const piper = require('./piper');
const stt = require('./stt');
const music = require('./music');

// Desenvolvimento: recarrega a janela (renderer) ou reinicia o app (processo
// principal) quando um arquivo muda. Desliga com SEXTA_FEIRA_NO_WATCH=1.
const DEV_WATCH = process.env.SEXTA_FEIRA_NO_WATCH !== '1';
const DEV_WATCH_DEBOUNCE_MS = 600;

function watchForReload(win) {
  if (!DEV_WATCH) return;
  const fs = require('fs');
  const srcDir = __dirname;
  const rendererDir = path.join(srcDir, 'renderer');

  const mainFiles = new Set([
    'main.js', 'preload.js', 'brain.js', 'tools.js', 'location.js',
    'env.js', 'stt.js', 'vosk-bridge.js', 'piper.js',
  ]);
  const rendererFiles = new Set(['index.html', 'styles.css', 'renderer.js', 'vad.js']);

  let timer = null;
  let pendingMain = false;
  const schedule = (isMain) => {
    pendingMain = pendingMain || isMain;
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      if (pendingMain) {
        console.log('[dev] código principal alterado — reiniciando o app');
        app.relaunch();
        app.exit(0);
      } else if (win && !win.isDestroyed()) {
        console.log('[dev] interface alterada — recarregando a janela');
        win.webContents.reloadIgnoringCache();
      }
      pendingMain = false;
    }, DEV_WATCH_DEBOUNCE_MS);
  };

  // Watch dos DIRETÓRIOS — sobrevive a edições atômicas (rename) e a git checkout
  try {
    fs.watch(rendererDir, (_event, filename) => {
      if (filename && rendererFiles.has(filename)) schedule(false);
    });
  } catch { /* sem watch da UI */ }
  try {
    fs.watch(srcDir, (_event, filename) => {
      if (filename && mainFiles.has(filename)) schedule(true);
    });
  } catch { /* sem watch do main */ }
}

const WINDOW = { width: 400, height: 640, margin: 24 };
// Por padrão abre em tela cheia (estilo JARVIS). Desligue com SEXTA_FEIRA_FULLSCREEN=0 no .env
const FULLSCREEN = process.env.SEXTA_FEIRA_FULLSCREEN !== '0';

function createWindow() {
  const workArea = screen.getPrimaryDisplay().workArea;
  const windowOpts = FULLSCREEN
    ? {
        frame: false,
        fullscreen: true,
        backgroundColor: '#03050a',
        title: 'Sexta-Feira',
        icon: path.join(__dirname, '..', 'assets', 'sexta-feira.png'),
      }
    : {
        width: WINDOW.width,
        height: WINDOW.height,
        minWidth: 340,
        minHeight: 480,
        x: workArea.x + workArea.width - WINDOW.width - WINDOW.margin,
        y: workArea.y + workArea.height - WINDOW.height - WINDOW.margin,
        frame: false,
        alwaysOnTop: true,
        backgroundColor: '#03050a',
        title: 'Sexta-Feira',
        icon: path.join(__dirname, '..', 'assets', 'sexta-feira.png'),
      };

  const win = new BrowserWindow({
    ...windowOpts,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      autoplayPolicy: 'no-user-gesture-required', // <audio> toca sem gesto prévio (respostas faladas)
    },
  });

  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  watchForReload(win);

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

  // Música/mídia (MPRIS via D-Bus, sem playerctl)
  ipcMain.handle('music:toggle', async () => music.toggle());
  ipcMain.handle('music:next', async () => music.next());
  ipcMain.handle('music:previous', async () => music.previous());
  ipcMain.handle('music:status', async () => music.status());
}

app.whenReady().then(() => {
  // Permite apenas a permissão de microfone ('media'); tudo o mais é negado
  session.defaultSession.setPermissionRequestHandler((_webContents, permission, callback) => {
    callback(permission === 'media');
  });

  createWindow();

  // Atalho GLOBAL para ativar/parar a escuta (padrão: F9; troque com SEXTA_FEIRA_HOTKEY)
  const hotkey = (process.env.SEXTA_FEIRA_HOTKEY || 'F9').trim();
  try {
    const ok = globalShortcut.register(hotkey, () => {
      for (const w of BrowserWindow.getAllWindows()) {
        if (!w.isDestroyed()) w.webContents.send('voice:toggle');
      }
    });
    if (!ok) console.warn(`[hotkey] não foi possível registrar "${hotkey}" — outra app pode estar usando essa tecla`);
    else console.log(`[hotkey] escuta no atalho global: ${hotkey}`);
  } catch (err) {
    console.error('[hotkey] erro ao registrar', hotkey, err);
  }

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('will-quit', () => {
  globalShortcut.unregisterAll();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
