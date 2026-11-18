'use strict';

// Voz via Fish Audio API (modelo s2.1-pro-free — o mesmo da API paga, grátis
// com fair use até pelo menos 30/11/2026). Só é usado se FISH_API_KEY existir;
// senão o app cai para o Piper (offline).
//
// Não copie a chave para nenhum arquivo rastreado pelo git: ela fica no .env.

const fs = require('fs');
const os = require('os');
const path = require('path');

const ENDPOINT = 'https://api.fish.audio/v1/tts';
const DEFAULT_MODEL = 's2.1-pro-free';
const TIMEOUT_MS = 30000;
const MAX_CHARS = 600;

function loadEnvSafe() {
  try {
    const { loadEnv } = require('./env');
    loadEnv();
  } catch { /* evento sem importador não é fatal */ }
}

function status() {
  loadEnvSafe();
  const key = (process.env.FISH_API_KEY ?? '').trim();
  return {
    available: key.length > 0,
    engine: 'fish',
    model: process.env.FISH_TTS_MODEL || DEFAULT_MODEL,
    voice: (process.env.FISH_TTS_VOICE ?? '').trim() || null,
    dir: 'cloud',
  };
}

async function say(text) {
  loadEnvSafe();
  const key = (process.env.FISH_API_KEY ?? '').trim();
  if (!key) throw new Error('FISH_API_KEY não configurada no .env');

  const clean = String(text ?? '').replace(/\s+/g, ' ').trim().slice(0, MAX_CHARS);
  if (!clean) throw new Error('texto vazio');

  const model = process.env.FISH_TTS_MODEL || DEFAULT_MODEL;
  const voice = (process.env.FISH_TTS_VOICE ?? '').trim();
  const body = { text: clean, format: 'mp3' };
  if (voice) body.reference_id = voice; // voz da biblioteca Fish Audio ou clonada
  const res = await fetch(ENDPOINT, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${key}`,
      'Content-Type': 'application/json',
      model, // a API seleciona o modelo por header
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });

  if (!res.ok) {
    const detail = (await res.text()).slice(0, 200);
    throw new Error(`Fish Audio HTTP ${res.status}: ${detail}`);
  }

  const audio = Buffer.from(await res.arrayBuffer());
  if (audio.length < 512) throw new Error('áudio retornado muito curto ou vazio');

  const file = path.join(os.tmpdir(), `sexta-feira-voice-fish-${process.pid}-${Date.now()}.mp3`);
  fs.writeFileSync(file, audio);
  return { file, engine: 'fish', model };
}

module.exports = { status, say };
