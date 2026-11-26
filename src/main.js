const { app, BrowserWindow, ipcMain, screen, session, globalShortcut } = require('electron');
const path = require('path');
const net = require('net');
const fs = require('fs');
const os = require('os');
const { execFile } = require('child_process');

// O nome do pacote virou "jarvis"; o perfil (Local Storage, cache, etc.)
// continua no diretório histórico para não perder preferências do usuário.
app.setPath('userData', path.join(app.getPath('appData'), 'sexta-feira'));
const { reply } = require('./brain');
const piper = require('./piper');
const stt = require('./stt');
const music = require('./music');
const wake = require('./wake');
const store = require('./store');

// Suporta uma única janela: resetando o app enquanto há uma aberta não criamos
// um processo irmão (duplicado) silenciosamente — isso escuta 2x F9/socket.

// Desabilita GPU: Chromium+XWayland/Wayland aqui crasha o processo viz intermitentemente
// (mensagens “Frame latency is negative”). O orb roda bem com software rendering.
app.commandLine.appendSwitch('disable-gpu');
app.commandLine.appendSwitch('disable-gpu-swap-buffers-content');
app.disableHardwareAcceleration();
// OBS: order
const singleLock = app.requestSingleInstanceLock();
console.log('[boot] requestSingleInstanceLock =>', singleLock);
if (!singleLock) {
  for (const w of BrowserWindow.getAllWindows()) {
    if (!w.isDestroyed()) {
      if (w.isMinimized()) w.restore();
      w.focus();
    }
  }
  console.warn('[jarvis] instância já em execução — saindo');
  app.quit();
  process.exit(0);
}

// Desenvolvimento: recarrega a janela (renderer) ou reinicia o app (processo
// principal) quando um arquivo muda. Desliga com SEXTA_FEIRA_NO_WATCH=1.
const DEV_WATCH = process.env.SEXTA_FEIRA_NO_WATCH !== '1';

// --- Toggle de voz via socket Unix ---
// Wayland não permite globalShortcut de verdade (clientes não capturam teclas
// globais). No Hyprland a tecla F9 é bindada no compositor e fala com o app por
// este socket — `sexta-feira-toggle` (em ~/.local/bin) envia "toggle".
const VOICE_SOCKET_PATH = path.join(process.env.XDG_RUNTIME_DIR || os.tmpdir(), 'sexta-feira.sock');
let voiceSocketServer = null;
let lastVoiceToggleMs = 0;
let sttListening = false; // espelhado do renderer (setListening) para o wake word saber quando está ouvindo
let isSpeaking = false;   // Jarvis falando (TTS) — wake não deve reabrir por eco do próprio áudio
let isQuittingApp = false; // quando o app está saindo/saindo de verdade (vs. janela escondida no modo bandeja)

// Números do ruído/VAD — afináveis pelo .env (o renderer busca via IPC na inicialização)
function envNum(name, fallback) {
  const n = Number(process.env[name]);
  return Number.isFinite(n) ? n : fallback;
}
const NOISE_CONFIG = {
  highpassHz: envNum('SEXTA_FEIRA_NOISE_HIGHPASS_HZ', 90),
  compressorThreshold: envNum('SEXTA_FEIRA_NOISE_COMP_THRESHOLD', -24),
  compressorRatio: envNum('SEXTA_FEIRA_NOISE_COMP_RATIO', 6),
  vadFloor: envNum('SEXTA_FEIRA_VAD_FLOOR', 0.0035),
  vadNoiseFactor: envNum('SEXTA_FEIRA_VAD_NOISE_FACTOR', 1.9),
  vadFloorFactor: envNum('SEXTA_FEIRA_VAD_FLOOR_FACTOR', 1.4),
  vadHangMs: envNum('SEXTA_FEIRA_VAD_HANG_MS', 700),
  vadMinSpeechMs: envNum('SEXTA_FEIRA_VAD_MIN_SPEECH', 300),
  noSpeechTimeoutMs: envNum('SEXTA_FEIRA_VAD_NOSPEECH_MS', 3000),
};

function broadcastVoiceToggle() {
  const now = Date.now();
  if (now - lastVoiceToggleMs < 250) return; // anti-duplicata (F9 + fallback globalShortcut)
  lastVoiceToggleMs = now;
  for (const w of BrowserWindow.getAllWindows()) {
    if (!w.isDestroyed()) w.webContents.send('voice:toggle');
  }
}

function broadcastWakeStart() {
  // Wake é ABERTURA da escuta — nunca alternância: ignorada se a escuta já estiver ativa
  for (const w of BrowserWindow.getAllWindows()) {
    if (!w.isDestroyed()) w.webContents.send('voice:wake');
  }
}

function startVoiceSocket() {
  try {
    fs.unlinkSync(VOICE_SOCKET_PATH);
  } catch { /* socket não existia (ou ficou stale) — ok */ }
  try {
    voiceSocketServer = net.createServer((conn) => {
      conn.setEncoding('utf8');
      conn.setTimeout(1500, () => conn.destroy());
      let buf = '';
      conn.on('data', (chunk) => {
        buf += chunk;
        if (buf.includes('toggle')) {
          broadcastVoiceToggle();
          conn.write('ok\n');
          conn.end();
          return;
        }
        if (buf.includes('expand') || buf.includes('collapse')) {
          const action = buf.includes('expand') ? 'expand' : 'collapse';
          for (const w of BrowserWindow.getAllWindows()) handlePanel(w, action);
          conn.write('ok\n');
          conn.end();
        }
      });
      conn.on('error', () => { /* conexão perdida — ignora */ });
    });
    voiceSocketServer.on('error', (err) => {
      console.error('[voice-socket] erro:', err.message);
    });
    voiceSocketServer.listen(VOICE_SOCKET_PATH, () => {
      try {
        fs.chmodSync(VOICE_SOCKET_PATH, 0o600);
      } catch { /* permissões já restritas por umask — segue */ }
      console.log('[voice-socket] toggle de voz em', VOICE_SOCKET_PATH);
    });
  } catch (err) {
    console.error('[voice-socket] não foi possível criar o socket:', err);
  }
}

function stopVoiceSocket() {
  if (voiceSocketServer) {
    try {
      voiceSocketServer.close();
    } catch { /* já fechado */ }
    voiceSocketServer = null;
  }
  try {
    fs.unlinkSync(VOICE_SOCKET_PATH);
  } catch { /* nada a remover */ }
}
const DEV_WATCH_DEBOUNCE_MS = 600;

function watchForReload(win) {
  if (!DEV_WATCH) return;
  const fs = require('fs');
  const srcDir = __dirname;
  const rendererDir = path.join(srcDir, 'renderer');

  const mainFiles = new Set([
    'main.js', 'preload.js', 'brain.js', 'tools.js', 'location.js',
    'env.js', 'stt.js', 'vosk-bridge.js', 'piper.js', 'music.js',
    'spotify.js', 'filler.js', 'web.js',
  ]);
  const rendererFiles = new Set(['index.html', 'styles.css', 'renderer.js', 'vad.js', 'fx.js']);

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

// Padrão AGORA é o modo compacto flutuante (bola na borda direita que abre no
// hover). Tela cheia estilo JARVIS só com SEXTA_FEIRA_FULLSCREEN=1 no .env
const FULLSCREEN = process.env.SEXTA_FEIRA_FULLSCREEN === '1';
const MINI_SIZE = { width: 84, height: 32 };
const PANEL_SIZE = { width: 1024, height: 640 };
const RIGHT_MARGIN = 8;

function rightEdgeRect(width, height) {
  const { workArea } = screen.getPrimaryDisplay();
  return {
    x: Math.round(workArea.x + workArea.width - width - RIGHT_MARGIN),
    y: Math.round(workArea.y + (workArea.height - height) / 2),
    width,
    height,
  };
}

// Best-effort: float + pin + geometria no Hyprland (sem Hyprland/hyprctl, não faz nada)
function hyprGeometry(rect) {
  return new Promise((resolve) => {
    execFile('hyprctl', ['clients', '-j'], { timeout: 4000, maxBuffer: 1024 * 1024 }, (err, stdout) => {
      if (err) return resolve(false);
      let clients = null;
      try { clients = JSON.parse(String(stdout)); } catch { clients = null; }
      if (!Array.isArray(clients)) return resolve(false);
      const win = clients.find((c) => /sexta|jarvis/i.test(String(c?.class ?? '')));
      if (!win?.address) return resolve(false);
      const addr = `address:${win.address}`;
      const steps = [
        ['dispatch', 'setfloating', addr],
        ['dispatch', 'pin', addr],
        ['dispatch', 'movewindowpixel', `exact ${rect.x} ${rect.y},${addr}`],
        ['dispatch', 'resizewindowpixel', `exact ${rect.width} ${rect.height},${addr}`],
      ];
      let i = 0;
      const next = () => {
        if (i >= steps.length) return resolve(true);
        const [cmd, dispatcher, arg] = steps[i];
        i += 1;
        execFile('hyprctl', [cmd, dispatcher, arg], { timeout: 4000 }, () => next());
      };
      next();
    });
  });
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Easing para a gaveta puxada (easeOutCubic)
function easeOutCubic(t) { return 1 - Math.pow(1 - t, 3); }

// Anima setBounds em passos: a janela DESLIZA da borda (puxada por você) para o centro — ou de volta
async function animateBounds(win, from, to, durationMs = 420) {
  const fps = 60;
  const steps = Math.max(6, Math.round((durationMs / 1000) * fps));
  for (let i = 0; i <= steps; i += 1) {
    if (win.isDestroyed()) return false;
    const t = easeOutCubic(i / steps);
    const r = {
      x: Math.round(from.x + (to.x - from.x) * t),
      y: Math.round(from.y + (to.y - from.y) * t),
      width: Math.round(from.width + (to.width - from.width) * t),
      height: Math.round(from.height + (to.height - from.height) * t),
    };
    win.setBounds(r);
    await sleep(1000 / fps);
  }
  if (!win.isDestroyed()) win.setBounds(to);
  return true;
}

let currentPanelMode = 'mini';

async function handlePanel(sender, action) {
  if (!sender || sender.isDestroyed()) return;

  if (action === 'expand') {
    const to = rightEdgeRect(PANEL_SIZE.width, PANEL_SIZE.height);
    const from = rightEdgeRect(MINI_SIZE.width, MINI_SIZE.height);
    sender.setBounds(from);
    try {
      sender.setFocusable(true);
      sender.webContents.focus();
      sender.focus();
    } catch { /* ok */ }
    hyprGeometry(from);
    await animateBounds(sender, from, to, 420);
    hyprGeometry(to);
    currentPanelMode = 'expanded';
    sender.webContents.send('jarvis:panel-state', currentPanelMode);
  } else if (action === 'collapse') {
    const from = rightEdgeRect(PANEL_SIZE.width, PANEL_SIZE.height);
    const to = rightEdgeRect(MINI_SIZE.width, MINI_SIZE.height);
    await animateBounds(sender, from, to, 220);
    hyprGeometry(to);
    currentPanelMode = 'mini';
    sender.webContents.send('jarvis:panel-state', currentPanelMode);
    try { sender.setFocusable(false); } catch { /* ok */ }
  }
}

function createWindow() {
  const windowOpts = FULLSCREEN
    ? {
        frame: false,
        fullscreen: true,
        backgroundColor: '#03050a',
        title: ' ',
        icon: path.join(__dirname, '..', 'assets', 'jarvis.png'),
      }
    : {
        ...rightEdgeRect(MINI_SIZE.width, MINI_SIZE.height),
        frame: false,
        resizable: false,
        minimizable: false,
        maximizable: false,
        skipTaskbar: true,
        alwaysOnTop: true,
        transparent: true,
        backgroundColor: '#00000000',
        hasShadow: false,
        focusable: true, // sempre focável: Esc deve chegar quando o usuário clica na pill
        title: ' ',
        icon: path.join(__dirname, '..', 'assets', 'jarvis.png'),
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

  if (!FULLSCREEN) win.setAlwaysOnTop(true, 'screen-saver');

  // Modo bandeja (SEXTA_FEIRA_TRAY=1): o X só esconde a janela — o app continua
  // ouvindo o wake word em segundo plano; o wake word reabre o pill na hora.
  win.on('close', (e) => {
    if (process.env.SEXTA_FEIRA_TRAY === '1' && !isQuittingApp) {
      e.preventDefault();
      win.hide();
    }
  });

  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  // Garante foco real de teclado para Esc funcionar (integrado, X11 irá respeitar)
  win.webContents.on('did-finish-load', () => {
    try { win.focus(); } catch { /* ok */ }
  });
  watchForReload(win);
  if (!FULLSCREEN) {
    // Hyprland: garante float + pin + geometria após o mapa inicial da janela
    win.webContents.on('did-finish-load', () => {
      const rect = rightEdgeRect(MINI_SIZE.width, MINI_SIZE.height);
      setTimeout(() => hyprGeometry(rect), 350);
    });
  }

  // Alternar modo compacto ⇄ expandido (hover na borda, botão fechar mini, Esc)
  ipcMain.on('jarvis:panel', (event, action) => handlePanel(BrowserWindow.fromWebContents(event.sender), action));
  ipcMain.on('jarvis:panel-get', (event) => {
    event.returnValue = currentPanelMode;
    // envia também para garantir sync total
    event.sender.send('jarvis:panel-state', currentPanelMode);
  });

  ipcMain.on('window:minimize', () => win.minimize());
  ipcMain.on('window:close', () => win.close());
  ipcMain.on('window:toggle-always-on-top', (event, value) => {
    win.setAlwaysOnTop(Boolean(value));
  });

  // Núcleo: texto → resposta (fast-path local ou LLM com function calling)
  ipcMain.handle('brain:send', async (_event, text, meta) => {
    // meta: { confidence?: number } — confiança mínima dos segmentos do whisper (ou undefined)
    const input = typeof text === 'string' ? text.slice(0, 1000) : '';
    if (meta && typeof meta === 'object' && typeof meta.confidence === 'number') {
      return reply({ text: input, confidence: meta.confidence });
    }
    return reply(input);
  });

  // Configuração de ruído/VAD — sobrescrevível pelo .env (defaults = afinados de fábrica)
  ipcMain.handle('noise:config', () => NOISE_CONFIG);

  // Voz (fallback Piper): status + sintetizar fala em arquivo WAV
  ipcMain.handle('voice:status', () => piper.status());
  const syncWakePause = () => {
    if (sttListening || isSpeaking) wake.pause();
    else wake.resume();
  };

  ipcMain.handle('stt:state', (_event, listening) => {
    // O renderer avisa quando a escuta liga/desliga — espelha o estado p/ o wake word
    sttListening = Boolean(listening);
    syncWakePause();
    return true;
  });
  ipcMain.handle('voice:speaking', (_event, speaking) => {
    isSpeaking = Boolean(speaking);
    syncWakePause();
    return true;
  });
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

  // Store local: tarefas, lembretes, hábitos
  ipcMain.handle('store:summary', () => store.summary());
  ipcMain.handle('store:tasks:list', (_e, opts) => store.listTasks(opts || {}));
  ipcMain.handle('store:tasks:add', (_e, title, opts) => store.addTask(title, opts || {}));
  ipcMain.handle('store:tasks:complete', (_e, q) => store.completeTask(q));
  ipcMain.handle('store:tasks:remove', (_e, q) => store.removeTask(q));
  ipcMain.handle('store:tasks:convertToHabit', (_e, q, opts) => store.convertTaskToHabit(q, opts || {}));
  ipcMain.handle('store:reminders:list', (_e, opts) => store.listReminders(opts || {}));
  ipcMain.handle('store:reminders:add', (_e, title, at, opts) => store.addReminder(title, at, opts || {}));
  ipcMain.handle('store:reminders:remove', (_e, q) => store.removeReminder(q));
  ipcMain.handle('store:habits:list', (_e, opts) => store.listHabits(opts || {}));
  ipcMain.handle('store:habits:add', (_e, title, opts) => store.addHabit(title, opts || {}));
  ipcMain.handle('store:habits:complete', (_e, q) => store.completeHabit(q));
  ipcMain.handle('store:habits:remove', (_e, q) => store.removeHabit(q));
}


function inAlertWindow(alertTime, windowMinutes, now = new Date()) {
  if (!alertTime || !/^\d{2}:\d{2}$/.test(alertTime)) return false;
  const [hh, mm] = alertTime.split(':').map(Number);
  const start = new Date(now);
  start.setHours(hh, mm, 0, 0);
  const end = new Date(start.getTime() + Math.max(1, Number(windowMinutes) || 15) * 60000);
  return now >= start && now <= end;
}

function sameLocalDay(a, b) {
  const da = new Date(a), db = new Date(b);
  return da.getFullYear() === db.getFullYear() && da.getMonth() === db.getMonth() && da.getDate() === db.getDate();
}

function startAlertScheduler() {
  setInterval(() => {
    try {
      const data = store.load();
      const now = new Date();
      let changed = false;
      const alerts = [];

      for (const t of data.tasks) {
        if (t.done || !t.alertTime) continue;
        if (t.lastAlertedAt && sameLocalDay(t.lastAlertedAt, now)) continue;
        if (inAlertWindow(t.alertTime, t.alertWindowMinutes, now)) {
          t.lastAlertedAt = now.toISOString();
          changed = true;
          alerts.push(`Tarefa: ${t.title}${t.dueAt ? `, prazo ${new Date(t.dueAt).toLocaleDateString('pt-BR')}` : ''}.`);
        }
      }
      for (const h of data.habits) {
        if (!h.active || !h.alertTime) continue;
        if (h.lastAlertedAt && sameLocalDay(h.lastAlertedAt, now)) continue;
        if (inAlertWindow(h.alertTime, h.alertWindowMinutes, now)) {
          h.lastAlertedAt = now.toISOString();
          changed = true;
          alerts.push(`Hábito: ${h.title}, streak ${h.streak || 0} vezes.`);
        }
      }

      if (changed) store.save(data);
      for (const text of alerts) {
        for (const w of BrowserWindow.getAllWindows()) {
          if (!w.isDestroyed()) w.webContents.send('jarvis:alert', { text });
        }
      }
    } catch (err) {
      console.error('[alerts] erro no scheduler:', err);
    }
  }, 30000).unref?.();
}

app.on('before-quit', (e) => { isQuittingApp = true; wake.stop(); console.log('[exit] before-quit e.sender=', typeof e?.sender, 'value=', e?.value, 'type=', e?.type); });

app.whenReady().then(() => {
  // Permite apenas a permissão de microfone ('media'); tudo o mais é negado
  session.defaultSession.setPermissionRequestHandler((_webContents, permission, callback) => {
    callback(permission === 'media');
  });

  createWindow();
  startVoiceSocket();
  startAlertScheduler();

  // Wake word ("hey jarvis"): ouvinte em segundo plano; ao detectar, ABRE a escuta
  // (é ABERTURA, nunca alternância — um segundo "hey jarvis" durante o comando é ignorado,
  //  e o F9 manual continua sendo o único toggle). Pausa durante a escuta/fala.
  wake.start(() => {
    if (sttListening || isSpeaking) return;
    wake.pause();
    // se o app estiver escondido (modo bandeja), traz o pill de volta
    for (const w of BrowserWindow.getAllWindows()) {
      if (w.isDestroyed()) continue;
      if (!w.isVisible()) w.show();
      try { w.setAlwaysOnTop(true, 'screen-saver'); } catch { /* ok */ }
    }
    broadcastWakeStart();
  });

  // Atalho GLOBAL para ativar/parar a escuta (padrão: F9; troque com SEXTA_FEIRA_HOTKEY)
  const hotkey = (process.env.SEXTA_FEIRA_HOTKEY || 'F9').trim();
  try {
    const ok = globalShortcut.register(hotkey, () => broadcastVoiceToggle());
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
  stopVoiceSocket();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
