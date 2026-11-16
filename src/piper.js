'use strict';

// Ponte com o Piper (TTS neural 100% offline, vozes pt_BR).
// Instalação: packaging/install-piper.sh → ~/.local/share/sexta-feira/piper/
// Usado como fallback quando o sistema não tem vozes no speechSynthesis.

const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const os = require('os');

const BASE = path.join(os.homedir(), '.local', 'share', 'sexta-feira', 'piper');
const BIN = path.join(BASE, 'piper');
const MODEL = path.join(BASE, 'pt_BR-faber-medium.onnx');
const TMP_WAV = path.join(os.tmpdir(), 'sexta-feira-voice.wav');
const TIMEOUT_MS = 25000;

function status() {
  return {
    piper: fs.existsSync(BIN) && fs.existsSync(MODEL),
    dir: BASE,
  };
}

function say(text) {
  const clean = String(text ?? '').replace(/\s+/g, ' ').trim();
  if (!clean) return Promise.reject(new Error('texto vazio'));
  if (!status().piper) {
    return Promise.reject(new Error('Piper não instalado (veja packaging/install-piper.sh)'));
  }

  return new Promise((resolve, reject) => {
    const proc = spawn(BIN, ['--model', MODEL, '--output_file', TMP_WAV, '--quiet'], {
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
      if (code === 0 && fs.existsSync(TMP_WAV)) resolve({ file: TMP_WAV });
      else reject(new Error(err.trim() || `piper saiu com código ${code}`));
    });

    proc.stdin.write(clean);
    proc.stdin.end();
  });
}

module.exports = { status, say };
