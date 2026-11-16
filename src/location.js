'use strict';

// Detecção leve de localização padrão da Sexta-Feira.
// Este sistema não tem geoclue/GPS — o que existe é o timezone (America/Sao_Paulo),
// que cobre meia região Sudeste. Por isso a detecção usa geolocalização por IP
// (serviços gratuitos, sem chave), com cache local de 24h.
// Para forçar um local, defina SEXTA_FEIRA_CITY no .env (cidade ou "lat,lon").

const fs = require('fs');
const os = require('os');
const path = require('path');

const CACHE_PATH = path.join(os.homedir(), '.config', 'sexta-feira', 'location.json');
const CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const TIMEOUT_MS = 6000;

async function fetchJson(url) {
  const res = await fetch(url, {
    headers: { 'User-Agent': 'sexta-feira-mvp/0.1.0 (assistente pessoal)' },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

async function detectViaIpWhoIs() {
  const j = await fetchJson('https://ipwho.is/');
  if (!j?.success || typeof j.latitude !== 'number') throw new Error('ipwho.is indisponível');
  return {
    city: j.city ?? '?',
    region: j.region ?? '',
    country: (j.country_code ?? '').toUpperCase(),
    latitude: j.latitude,
    longitude: j.longitude,
  };
}

async function detectViaIpApiCo() {
  const j = await fetchJson('https://ipapi.co/json/');
  if (j?.error || typeof j?.latitude !== 'number') throw new Error('ipapi.co indisponível');
  return {
    city: j.city ?? '?',
    region: j.region ?? '',
    country: (j.country_code ?? '').toUpperCase(),
    latitude: j.latitude,
    longitude: j.longitude,
  };
}

async function detectLocation() {
  // 1) Cache local (24h) — evita bater nos serviços a cada uso
  try {
    const cached = JSON.parse(fs.readFileSync(CACHE_PATH, 'utf8'));
    if (
      cached &&
      typeof cached.latitude === 'number' &&
      typeof cached.detectedAt === 'number' &&
      Date.now() - cached.detectedAt < CACHE_TTL_MS
    ) {
      return { ...cached, source: 'cache' };
    }
  } catch { /* sem cache ou corrompido — detecta de novo */ }

  // 2) Serviços gratuitos (ipwho.is → ipapi.co)
  for (const detect of [detectViaIpWhoIs, detectViaIpApiCo]) {
    try {
      const loc = await detect();
      try {
        fs.mkdirSync(path.dirname(CACHE_PATH), { recursive: true });
        fs.writeFileSync(CACHE_PATH, JSON.stringify({ ...loc, detectedAt: Date.now() }, null, 2));
        fs.chmodSync(CACHE_PATH, 0o600);
      } catch { /* cache é só uma otimização */ }
      return { ...loc, source: 'ip' };
    } catch { /* tenta o próximo serviço */ }
  }

  return null; // sem rede ou ambos indisponíveis
}

module.exports = { detectLocation, CACHE_PATH };
