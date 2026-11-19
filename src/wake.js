'use strict';

// Serviço persistente do wake word (microfone sempre ouvindo "hey jarvis").
// Espelha o padrão de stt.js (processo Python persistente, JSON por linha):
// o modelo fica carregado na RAM e a detecção acontece em ~80 ms de áudio por frame.
// Se a palavra for detectada, dispara `onWake()` — o main usa isso para iniciar a
// mesma escuta do F9 (push-to-talk automático).
//
// Desliga/liga: SEXTA_FEIRA_WAKE=0 desliga (padrão: ligado).
// Backend: SEXTA_FEIRA_WAKE_BACKEND=openwakeword (padrão, "hey jarvis" ML)
//          | vosk (experimental, "jarvis" sozinho via gramática)
// Threshold: SEXTA_FEIRA_WAKE_THRESHOLD=0.5 · Cooldown: SEXTA_FEIRA_WAKE_COOLDOWN=2.0

const { spawn } = require('child_process');
const path = require('path');

const PYTHON = `${process.env.HOME ?? ''}/.local/share/sexta-feira/vosk/venv/bin/python`;
const HELPER = path.join(__dirname, 'wake_helper.py');
const SEGMENT_TIMEOUT_MS = 8000;

let proc = null;
let buf = '';
let onWake = () => {};
let intentionalStop = false;
let restartAttempts = 0;
let wakePendingResumeMs = 0; // main agenda retomada mesmo se a escuta nunca iniciar (falha no mic)

function killProc() {
  if (proc) {
    try {
      proc.stdin.write(JSON.stringify({ cmd: 'quit' }) + '\n');
    } catch { /* já morto */ }
    try { proc.kill(); } catch { /* já morto */ }
    proc = null;
  }
}

function start(onWakeCallback) {
  if (process.env.SEXTA_FEIRA_WAKE === '0') {
    console.log('[wake] desativado (SEXTA_FEIRA_WAKE=0)');
    return false;
  }
  if (onWakeCallback) onWake = onWakeCallback;
  intentionalStop = false;

  try {
    proc = spawn(PYTHON, [HELPER], {
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
      env: { ...process.env },
    });
  } catch (err) {
    console.error('[wake] não consegui iniciar o serviço:', err.message);
    return false;
  }

  buf = '';
  proc.stdout.setEncoding('utf8');
  proc.stdout.on('data', (chunk) => {
    buf += chunk;
    let idx;
    while ((idx = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, idx).trim();
      buf = buf.slice(idx + 1);
      if (!line) continue;
      let msg;
      try { msg = JSON.parse(line); } catch { continue; }
      if (msg.type === 'ready') {
        restartAttempts = 0;
        console.log(`[wake] ouvindo (${msg.backend}${msg.model ? `/${msg.model}` : ''})`);
      } else if (msg.type === 'error') {
        console.error('[wake] erro do detector:', msg.error);
      } else if (msg.type === 'wake') {
        console.log(`[wake] detectado (score ${msg.score}) — iniciando escuta`);
        wakePendingResumeMs = Date.now() + SEGMENT_TIMEOUT_MS;
        try { onWake(msg); } catch (err) { console.error('[wake] erro no callback:', err); }
      }
    }
  });
  proc.stderr.on('data', (d) => {
    const s = String(d).trim();
    if (s) console.error('[wake][helper]', s);
  });
  proc.on('error', (err) => console.error('[wake] falha no processo:', err.message));
  proc.on('exit', (code, signal) => {
    proc = null;
    if (intentionalStop) return;
    if (restartAttempts < 5) {
      restartAttempts += 1;
      console.warn(`[wake] helper caiu (code=${code}) — reiniciando em 2s (tentativa ${restartAttempts}/5)`);
      setTimeout(() => start(), 2000);
    } else {
      console.error('[wake] helper caiu 5x — desistindo desta sessão');
    }
  });
  return true;
}

function send(cmd) {
  if (!proc || proc.exitCode !== null) return false;
  try {
    proc.stdin.write(JSON.stringify({ cmd }) + '\n');
    return true;
  } catch {
    return false;
  }
}

function pause() { return send('pause'); }
function resume() { wakePendingResumeMs = 0; return send('resume'); }
function stop() { intentionalStop = true; killProc(); }
function status() { return { available: Boolean(proc) && proc.exitCode === null, backend: process.env.SEXTA_FEIRA_WAKE_BACKEND || 'openwakeword' }; }

// Retoma o wake automaticamente se a escuta não começou (mic indisponível, falha etc.)
setInterval(() => {
  if (wakePendingResumeMs && Date.now() > wakePendingResumeMs) {
    console.log('[wake] retomando por timeout de segurança');
    resume();
  }
}, 1000).unref?.();

module.exports = { start, stop, pause, resume, status };
