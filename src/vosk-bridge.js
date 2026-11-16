'use strict';

// Ponte com a escuta offline (Vosk, pt_BR) no processo principal.
// Instalação: packaging/install-vosk.sh → ~/.local/share/sexta-feira/vosk/
// O helper Python (src/vosk_helper.py) roda em um venv isolado e conversa
// por JSON-por-linha (stdin/stdout).

const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const os = require('os');

const BASE = path.join(os.homedir(), '.local', 'share', 'sexta-feira', 'vosk');
const PYTHON = path.join(BASE, 'venv', 'bin', 'python');
const MODEL = path.join(BASE, 'vosk-model-small-pt-0.3');
const MODEL_MARKER = path.join(MODEL, 'final.mdl');
const HELPER = path.join(__dirname, 'vosk_helper.py');

const TIMEOUT_MS = 8000;
const IDLE_MS = 5 * 60 * 1000; // descarrega o modelo 5 min após o último uso
let idleTimer = null;

function status() {
  const python = fs.existsSync(PYTHON);
  const model = fs.existsSync(MODEL_MARKER);
  return { available: python && model, python, model, dir: BASE };
}

let helper = null;
let stdoutBuf = '';
let pendingFinal = null;

function handleLine(line) {
  let msg;
  try {
    msg = JSON.parse(line);
  } catch {
    return;
  }
  if (msg?.type === 'final' && pendingFinal) {
    const resolve = pendingFinal;
    pendingFinal = null;
    resolve({ text: String(msg.text ?? '') });
  }
}

function ensureHelper() {
  if (helper && !helper.killed && helper.exitCode === null) return helper;

  if (idleTimer) clearTimeout(idleTimer);
  helper = spawn(PYTHON, [HELPER, MODEL], { stdio: ['pipe', 'pipe', 'pipe'] });
  helper.stdout.on('data', (d) => {
    stdoutBuf += d.toString('utf8');
    const lines = stdoutBuf.split('\n');
    stdoutBuf = lines.pop() ?? '';
    for (const line of lines) {
      if (line.trim()) handleLine(line);
    }
  });
  helper.stderr.on('data', (d) => console.error('[vosk]', String(d).trim()));
  helper.on('exit', () => {
    helper = null;
    stdoutBuf = '';
    if (pendingFinal) {
      const resolve = pendingFinal;
      pendingFinal = null;
      resolve({ text: '' });
    }
  });
  return helper;
}

function send(obj) {
  ensureHelper().stdin.write(JSON.stringify(obj) + '\n');
}

function scheduleIdleKill() {
  if (idleTimer) clearTimeout(idleTimer);
  idleTimer = setTimeout(() => {
    if (helper) {
      try {
        helper.stdin.write(JSON.stringify({ cmd: 'quit' }) + '\n');
      } catch { /* já morto */ }
      helper = null;
    }
  }, IDLE_MS);
}

function start() {
  if (!status().available) {
    throw new Error('Escuta offline não instalada (rode packaging/install-vosk.sh)');
  }
  if (idleTimer) clearTimeout(idleTimer); // novo uso: cancela o desligamento por inatividade
  send({ cmd: 'reset' });
  return { ok: true };
}

function chunk(bytes) {
  if (!helper) return { skipped: true };
  const base64 = Buffer.from(bytes.buffer ?? bytes, bytes.byteOffset ?? 0, bytes.byteLength).toString('base64');
  send({ cmd: 'pcm', audio: base64 });
  return { ok: true };
}

function stop() {
  if (!helper) return Promise.resolve({ text: '' });

  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      pendingFinal = null;
      reject(new Error('o reconhecimento demorou demais'));
    }, TIMEOUT_MS);

    pendingFinal = (msg) => {
      clearTimeout(timer);
      scheduleIdleKill(); // descarrega o modelo após 5 min sem uso
      resolve({ text: String(msg.text ?? '') });
    };

    send({ cmd: 'final' });
  });
}

module.exports = { status, start, chunk, stop };
