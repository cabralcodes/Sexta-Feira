'use strict';

// Ponte de voz (TTS) — escolhe o motor disponível, nesta ordem:
//   1. Fish Audio (FISH_API_KEY no .env) — voz neural excelente, online (modelo grátis s2.1-pro-free)
//   2. Piper — offline, instalado localmente (~/.local/share/sexta-feira/piper/)
// Mantém a API pública (status/say) usada pelo IPC voice:status / voice:say.

const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const fish = require('./fish');

const BASE = path.join(os.homedir(), '.local', 'share', 'sexta-feira', 'piper');
const BIN = path.join(BASE, 'piper');
const MODEL = path.join(BASE, 'pt_BR-faber-medium.onnx');
const TIMEOUT_MS = 25000;
let wavCounter = 0;

try {
  require('./env').loadEnv();
} catch { /* ambiente sem .env não é fatal */ }

function piperStatus() {
  const available = fs.existsSync(BIN) && fs.existsSync(MODEL);
  return {
    available,
    engine: 'piper',
    piper: available,
    dir: BASE,
  };
}

function status() {
  const f = fish.status();
  if (f.available) return f;
  return piperStatus();
}

function piperSay(text) {
  const clean = String(text ?? '').replace(/\s+/g, ' ').trim();
  if (!clean) return Promise.reject(new Error('texto vazio'));
  if (!piperStatus().piper) {
    return Promise.reject(new Error('Piper não instalado (veja packaging/install-piper.sh)'));
  }

  // Limpeza best-effort de falas antigas no /tmp (mais de 1h)
  try {
    for (const f of fs.readdirSync(os.tmpdir())) {
      if (f.startsWith('jarvis-voice-') && f.endsWith('.wav')) {
        try {
          const fp = path.join(os.tmpdir(), f);
          if (Date.now() - fs.statSync(fp).mtimeMs > 3600000) fs.unlinkSync(fp);
        } catch { /* arquivo alheio no meio — ignora */ }
      }
    }
  } catch { /* /tmp ilegível — não é o fim do mundo */ }

  const outWav = path.join(
    os.tmpdir(),
    `jarvis-voice-${process.pid}-${Date.now()}-${wavCounter++}.wav`
  );

  return new Promise((resolve, reject) => {
    const proc = spawn(BIN, ['--model', MODEL, '--output_file', outWav, '--quiet'], {
      stdio: ['pipe', 'ignore', 'pipe'],
    });

    let err = '';
    proc.stderr.on('data', (d) => { err += d; });

    const timer = setTimeout(() => {
      proc.kill('SIGKILL');
      reject(new Error('Piper demorou demais para gerar a fala'));
    }, TIMEOUT_MS);

    proc.on('error', (e) => { clearTimeout(timer); reject(e); });
    proc.on('close', (code) => {
      clearTimeout(timer);
      if (code === 0 && fs.existsSync(outWav)) resolve({ file: outWav });
      else reject(new Error(err.trim() || `piper saiu com código ${code}`));
    });

    proc.stdin.write(clean);
    proc.stdin.end();
  });
}

async function say(text) {
  const f = fish.status();
  if (f.available) {
    try {
      return await fish.say(text);
    } catch (err) {
      // Fish caiu/sem crédito → cai para o Piper offline
      console.warn('[voice] Fish Audio falhou, caindo para o Piper:', String(err?.message ?? err).slice(0, 120));
    }
  }
  return piperSay(text);
}

module.exports = { status, say };
