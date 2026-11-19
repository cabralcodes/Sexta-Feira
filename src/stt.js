'use strict';

// Escuta (STT) pluggável.
// Motores (SEXTA_FEIRA_STT_ENGINE no .env):
//   whisper — faster-whisper "small", 100% offline (padrão)
//   groq    — Whisper do Groq, online, grátis (~1000 req/dia) — requer GROQ_API_KEY
//   vosk    — legado (vosk-model-small-pt-0.3), rápido mas menos preciso
//
// O áudio é acumulado na sessão (PCM 16 kHz mono s16le) e transcrito no stop.
// O protocolo de IPC (stt:start/chunk/stop) é o mesmo — a UI não muda.

const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const vosk = require('./vosk-bridge');
const { loadEnv } = require('./env');

loadEnv(); // independente da ordem de importação — stt lê GROQ_API_KEY por conta própria

const VENV_BASE = path.join(os.homedir(), '.local', 'share', 'sexta-feira', 'vosk');
const VENV_PYTHON = path.join(VENV_BASE, 'venv', 'bin', 'python');
const WHISPER_HELPER = path.join(__dirname, 'whisper_helper.py');
const WHISPER_MODEL = process.env.SEXTA_FEIRA_WHISPER_MODEL || 'large-v3-turbo';
const GROQ_STT_MODEL = process.env.SEXTA_FEIRA_GROQ_STT_MODEL || 'whisper-large-v3-turbo';
const TMP_WAV = path.join(os.tmpdir(), 'jarvis-stt.wav');
const TIMEOUT_MS = 90000;

function resolveEngine() {
  const engine = (process.env.SEXTA_FEIRA_STT_ENGINE || 'whisper').toLowerCase();
  return ['whisper', 'groq', 'vosk'].includes(engine) ? engine : 'whisper';
}

function status() {
  const engine = resolveEngine();

  if (engine === 'whisper') {
    const available = fs.existsSync(VENV_PYTHON);
    return {
      available,
      engine,
      missing: available ? null : 'faster-whisper não instalado (rode packaging/install-whisper.sh)',
      dir: VENV_BASE,
    };
  }
  if (engine === 'groq') {
    const available = Boolean(process.env.GROQ_API_KEY);
    return {
      available,
      engine,
      missing: available ? null : 'defina GROQ_API_KEY no .env para usar o Groq Whisper',
    };
  }
  return { ...vosk.status(), engine: 'vosk' };
}

function wavBuffer(pcm16) {
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + pcm16.length, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20); // PCM
  header.writeUInt16LE(1, 22); // mono
  header.writeUInt32LE(16000, 24);
  header.writeUInt32LE(32000, 28); // byte rate = 16000 * 2
  header.writeUInt16LE(2, 32);  // block align
  header.writeUInt16LE(16, 34); // bits
  header.write('data', 36);
  header.writeUInt32LE(pcm16.length, 40);
  return Buffer.concat([header, pcm16]);
}

let capture = null; // Buffer[] | null

function start() {
  const engine = resolveEngine();
  const st = status();
  if (!st.available) {
    throw new Error(st.missing || 'motor de escuta indisponível');
  }
  capture = [];
  return { ok: true, engine };
}

function chunk(bytes) {
  if (!capture) return { skipped: true };
  capture.push(Buffer.from(bytes.buffer ?? bytes, bytes.byteOffset ?? 0, bytes.byteLength));
  return { ok: true };
}

async function stop() {
  const pcm = Buffer.concat(capture ?? []);
  capture = null;
  if (pcm.length === 0) return { text: '' };

  const engine = resolveEngine();
  if (engine === 'vosk') return transcribeVoskReplay(pcm);

  fs.writeFileSync(TMP_WAV, wavBuffer(pcm));
  try {
    if (engine === 'groq') {
      const text = await transcribeGroq(TMP_WAV);
      return { text, confidence: null };
    }
    return transcribeWhisper(TMP_WAV); // resolve { text, confidence }
  } finally {
    try { fs.unlinkSync(TMP_WAV); } catch { /* ok */ }
    scheduleWhisperIdleKill();
  }
}

// --- Whisper: helper persistente (modelo fica carregado entre usos) ---

let whisperProc = null;
let whisperBuf = '';
let pendingText = null;
let whisperIdleTimer = null;
const WHISPER_IDLE_MS = 5 * 60 * 1000; // descarrega o modelo após 5 min sem uso

function handleWhisperLine(line) {
  let msg;
  try {
    msg = JSON.parse(line);
  } catch {
    return;
  }
  if (!pendingText) return;

  if (msg?.type === 'text') {
    const p = pendingText;
    pendingText = null;
    clearTimeout(p.timer);
    p.resolve({
      text: String(msg.text ?? '').trim(),
      confidence: typeof msg.confidence === 'number' ? msg.confidence : null,
    });
  } else if (msg?.type === 'error') {
    const p = pendingText;
    pendingText = null;
    clearTimeout(p.timer);
    p.reject(new Error(String(msg.error ?? 'erro no whisper')));
  }
}

function ensureWhisper() {
  if (whisperProc && whisperProc.exitCode === null && !whisperProc.killed) return whisperProc;

  whisperIdleTimer && clearTimeout(whisperIdleTimer);
  whisperProc = spawn(VENV_PYTHON, [WHISPER_HELPER, WHISPER_MODEL], {
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  whisperProc.stdout.on('data', (d) => {
    whisperBuf += d.toString('utf8');
    const lines = whisperBuf.split('\n');
    whisperBuf = lines.pop() ?? '';
    for (const line of lines) {
      if (line.trim()) handleWhisperLine(line);
    }
  });
  whisperProc.stderr.on('data', (d) => console.error('[whisper]', String(d).trim()));
  whisperProc.on('exit', () => {
    whisperProc = null;
    whisperBuf = '';
    if (pendingText) {
      const p = pendingText;
      pendingText = null;
      clearTimeout(p.timer);
      p.reject(new Error('o serviço de transcrição caiu'));
    }
  });
  return whisperProc;
}

function scheduleWhisperIdleKill() {
  if (whisperIdleTimer) clearTimeout(whisperIdleTimer);
  whisperIdleTimer = setTimeout(() => {
    if (whisperProc) {
      try { whisperProc.stdin.write(JSON.stringify({ cmd: 'quit' }) + '\n'); } catch { /* já morto */ }
      whisperProc = null;
    }
  }, WHISPER_IDLE_MS);
}

async function transcribeWhisper(wavPath) {
  ensureWhisper();

  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      pendingText = null;
      reject(new Error('a transcrição demorou demais'));
    }, TIMEOUT_MS);

    pendingText = { resolve, reject, timer };
    whisperProc.stdin.write(JSON.stringify({ cmd: 'transcribe', wav: wavPath }) + '\n');
  });
}

async function transcribeGroq(wavPath) {
  const apiKey = process.env.GROQ_API_KEY;
  if (!apiKey) throw new Error('GROQ_API_KEY não configurada no .env');

  const audio = fs.readFileSync(wavPath);
  const form = new FormData();
  form.append('file', new Blob([audio], { type: 'audio/wav' }), 'jarvis.wav');
  form.append('model', GROQ_STT_MODEL);
  form.append('language', 'pt');
  form.append('temperature', '0');
  form.append('prompt', 'Assistente Jarvis. Comandos em português brasileiro: toque, tocar, pausa, despausar, próxima, anterior, spotify, playlist, volume, clima, previsão, jarvis.');
  form.append('response_format', 'json');

  const res = await fetch('https://api.groq.com/openai/v1/audio/transcriptions', {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey}` },
    body: form,
    signal: AbortSignal.timeout(60000),
  });
  if (!res.ok) {
    const detail = (await res.text()).slice(0, 200);
    throw new Error(`Groq HTTP ${res.status}: ${detail}`);
  }
  const json = await res.json();
  return String(json?.text ?? '').trim();
}

// Reusa o motor legado alimentando-o com o áudio gravado na sessão
async function transcribeVoskReplay(pcm) {
  await vosk.start();
  const step = 4000;
  for (let off = 0; off < pcm.length; off += step) {
    vosk.chunk(new Uint8Array(pcm.subarray(off, off + step)));
  }
  const result = await vosk.stop();
  return { text: result?.text ?? '' };
}

module.exports = { status, start, chunk, stop, resolveEngine };
