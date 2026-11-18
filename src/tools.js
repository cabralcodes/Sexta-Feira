'use strict';

// Ferramentas locais da Sexta-Feira.
// Este módulo é Node puro (sem Electron) para poder ser testado no terminal:
//   node -e "console.log(require('./src/tools').calcular('2+2'))"

const { detectLocation } = require('./location');

const WMO = {
  0: 'céu limpo', 1: 'predominantemente limpo', 2: 'parcialmente nublado', 3: 'nublado',
  45: 'neblina', 48: 'neblina com geada',
  51: 'garoa fraca', 53: 'garoa moderada', 55: 'garoa forte',
  56: 'garoa congelante fraca', 57: 'garoa congelante forte',
  61: 'chuva fraca', 63: 'chuva moderada', 65: 'chuva forte',
  66: 'chuva congelante fraca', 67: 'chuva congelante forte',
  71: 'neve fraca', 73: 'neve moderada', 75: 'neve forte', 77: 'grãos de neve',
  80: 'pancadas fracas', 81: 'pancadas moderadas', 82: 'pancadas fortes',
  85: 'pancadas de neve fracas', 86: 'pancadas de neve fortes',
  95: 'trovoada', 96: 'trovoada com granizo', 99: 'trovoada com granizo forte',
};

/* ---------- Números por extenso (pt-BR) para a fala ---------- */
const ONES = ['', 'um', 'dois', 'três', 'quatro', 'cinco', 'seis', 'sete', 'oito', 'nove'];
const TEENS = ['dez', 'onze', 'doze', 'treze', 'catorze', 'quinze', 'dezesseis', 'dezessete', 'dezoito', 'dezenove'];
const TENS = ['', '', 'vinte', 'trinta', 'quarenta', 'cinquenta'];

function numeroPorExtenso(n) {
  if (n === 0) return 'zero';
  if (n < 10) return ONES[n];
  if (n < 20) return TEENS[n - 10];
  if (n % 10 === 0) return TENS[n / 10];
  return `${TENS[Math.floor(n / 10)]} e ${ONES[n % 10]}`;
}

function hourWord(h) {
  if (h === 0) return 'meia-noite';
  if (h === 12) return 'meio-dia';
  return numeroPorExtenso(h);
}

function getHora() {
  const now = new Date();
  const h = now.getHours();
  const m = now.getMinutes();

  if (m === 0) {
    if (h === 0) return 'É meia-noite.';
    if (h === 12) return 'É meio-dia.';
    return `São ${numeroPorExtenso(h)} horas em ponto.`;
  }
  return `São ${hourWord(h)} e ${numeroPorExtenso(m)}.`;
}

function getData() {
  const dia = new Date().toLocaleDateString('pt-BR', {
    weekday: 'long', day: 'numeric', month: 'long', year: 'numeric',
  });
  return `Hoje é ${dia}.`;
}

async function geocodeCity(city) {
  // 1) Open-Meteo Geocoding (endpoint principal)
  try {
    const res = await fetch(
      `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(city)}&count=1&language=pt&format=json`,
      { signal: AbortSignal.timeout(6000) }
    );
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const geo = await res.json();
    const loc = geo?.results?.[0];
    if (loc) {
      return {
        name: loc.admin1 ? `${loc.name}/${loc.admin1}` : loc.name,
        country: loc.country_code ?? loc.country,
        latitude: loc.latitude,
        longitude: loc.longitude,
      };
    }
  } catch {
    // endpoint inacessível nesta rede — cai para o fallback
  }

  // 2) Nominatim (OpenStreetMap) — fallback gratuito, requer User-Agent
  const res = await fetch(
    `https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(city)}&format=json&accept-language=pt-BR&limit=1&addressdetails=1`,
    {
      headers: { 'User-Agent': 'sexta-feira-mvp/0.1.0 (assistente pessoal)' },
      signal: AbortSignal.timeout(6000),
    }
  );
  if (!res.ok) throw new Error(`geocodificação falhou (HTTP ${res.status})`);
  const results = await res.json();
  const loc = Array.isArray(results) ? results[0] : null;
  if (!loc) return null;
  const addr = loc.address ?? {};
  const name = addr.city ?? addr.town ?? addr.village ?? loc.name ?? city;
  return {
    name: addr.state ? `${name}/${addr.state}` : name,
    country: (addr.country_code ?? '').toUpperCase() || addr.country || '',
    latitude: parseFloat(loc.lat),
    longitude: parseFloat(loc.lon),
  };
}

// Resolve a localização consultada: cidade/coords explícitas no argumento ou no .env
// (SEXTA_FEIRA_CITY) > detecção automática por IP (cache 24h, em location.js) > São Paulo.
async function resolveLocation(cidade) {
  const forced = (cidade && String(cidade).trim()) || process.env.SEXTA_FEIRA_CITY;

  if (forced && forced.trim()) {
    const value = forced.trim();
    const coord = value.match(/^(-?\d+(?:[.,]\d+)?)\s*,\s*(-?\d+(?:[.,]\d+)?)$/);
    if (coord) {
      return {
        name: '',
        country: '',
        latitude: parseFloat(coord[1].replace(',', '.')),
        longitude: parseFloat(coord[2].replace(',', '.')),
      };
    }
    return geocodeCity(value); // null se a cidade não existir
  }

  const detected = await detectLocation();
  if (detected) {
    const name = detected.region ? `${detected.city}/${detected.region}` : detected.city;
    return {
      name,
      country: detected.country,
      latitude: detected.latitude,
      longitude: detected.longitude,
    };
  }

  return geocodeCity('São Paulo');
}

function locationLabel(loc) {
  return loc.name ? `${loc.name} (${loc.country})` : 'local definido por você';
}

async function weatherForCoords({ name, country, latitude, longitude }) {
  const wxRes = await fetch(
    `https://api.open-meteo.com/v1/forecast?latitude=${latitude}&longitude=${longitude}`
    + '&current=temperature_2m,apparent_temperature,relative_humidity_2m,weather_code,wind_speed_10m&timezone=auto',
    { signal: AbortSignal.timeout(6000) }
  );
  if (!wxRes.ok) throw new Error(`previsão falhou (HTTP ${wxRes.status})`);
  const wx = await wxRes.json();
  const c = wx?.current;
  if (!c) throw new Error('resposta de clima sem dados atuais');

  const condicao = WMO[c.weather_code] ?? `condição ${c.weather_code}`;
  const origem = name ? `${name} (${country})` : 'local definido por você';
  return (
    `${origem}: ${Math.round(c.temperature_2m)}°C `
    + `(sensação ${Math.round(c.apparent_temperature)}°C), ${condicao}, `
    + `umidade ${c.relative_humidity_2m}%, vento ${Math.round(c.wind_speed_10m)} km/h.`
  );
}

async function getClima(cidade) {
  const forced = (cidade && String(cidade).trim()) || process.env.SEXTA_FEIRA_CITY;
  const loc = await resolveLocation(cidade);
  if (!loc) {
    return `Não encontrei a cidade "${String(forced ?? cidade).trim()}". Tente outra ortografia?`;
  }
  return weatherForCoords(loc);
}

/* ---------- Previsão (hoje/amanhã, chance de chuva) ---------- */

const pad2 = (n) => String(n).padStart(2, '0');
const wmoDay = (code) => WMO[code] ?? `condição ${code}`;

async function getPrevisao({ cidade, quando = 'ambos' } = {}) {
  if (!['hoje', 'amanha', 'ambos'].includes(quando)) quando = 'ambos';

  const forced = (cidade && String(cidade).trim()) || process.env.SEXTA_FEIRA_CITY;
  const loc = await resolveLocation(cidade);
  if (!loc) {
    return `Não encontrei a cidade "${String(forced ?? cidade).trim()}". Tente outra ortografia?`;
  }
  const label = locationLabel(loc);

  const url = `https://api.open-meteo.com/v1/forecast?latitude=${loc.latitude}&longitude=${loc.longitude}`
    + '&current=temperature_2m,weather_code'
    + '&hourly=temperature_2m,precipitation_probability,weather_code'
    + '&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,precipitation_sum'
    + '&forecast_days=3&timezone=auto';
  const res = await fetch(url, { signal: AbortSignal.timeout(6000) });
  if (!res.ok) throw new Error(`previsão falhou (HTTP ${res.status})`);
  const wx = await res.json();

  // Hora/data LOCAL no ponto consultado (usa o offset retornado pelo Open-Meteo)
  const offset = wx?.utc_offset_seconds ?? 0;
  const localNow = new Date(Date.now() + offset * 1000);
  const localDateStr = `${localNow.getUTCFullYear()}-${pad2(localNow.getUTCMonth() + 1)}-${pad2(localNow.getUTCDate())}`;
  const localHour = localNow.getUTCHours();

  const daily = wx?.daily ?? {};
  const hourly = wx?.hourly ?? {};
  const dIdx = Array.isArray(daily.time) ? daily.time.indexOf(localDateStr) : -1;

  function daySummary(i) {
    if (i < 0 || !Array.isArray(daily.time) || i >= daily.time.length) return null;
    return {
      max: Math.round(daily.temperature_2m_max[i]),
      min: Math.round(daily.temperature_2m_min[i]),
      cond: wmoDay(daily.weather_code[i]),
      rainMax: daily.precipitation_probability_max?.[i] ?? null,
      rainMm: typeof daily.precipitation_sum?.[i] === 'number' ? daily.precipitation_sum[i] : null,
    };
  }

  // Pico de chuva no restante de hoje (hora local para a frente)
  function restOfDayPeak() {
    if (!Array.isArray(hourly.time)) return null;
    let peak = null;
    for (let i = 0; i < hourly.time.length; i++) {
      if (!String(hourly.time[i]).startsWith(localDateStr)) continue;
      const h = parseInt(String(hourly.time[i]).slice(11, 13), 10);
      if (Number.isNaN(h) || h < localHour) continue;
      const prob = hourly.precipitation_probability?.[i];
      if (prob == null) continue;
      if (!peak || prob > peak.prob) peak = { hour: h, prob };
    }
    return peak;
  }

  function fmtDay(d, prefix) {
    const parts = [`${prefix}: máx ${d.max}°C / mín ${d.min}°C, ${d.cond}`];
    if (d.rainMax != null) parts.push(`chance de chuva de até ${d.rainMax}%`);
    if (d.rainMm != null && d.rainMm > 0) {
      parts.push(`~${d.rainMm.toLocaleString('pt-BR', { maximumFractionDigits: 1 })} mm`);
    }
    return parts.join(', ') + '.';
  }

  const hoje = dIdx >= 0 ? daySummary(dIdx) : null;
  const amanha = dIdx >= 0 ? daySummary(dIdx + 1) : null;

  const lines = [`${label}:`];
  if ((quando === 'hoje' || quando === 'ambos') && hoje) {
    let line = fmtDay(hoje, 'Hoje');
    const nowTemp = wx?.current?.temperature_2m;
    const nowCode = wx?.current?.weather_code;
    if (nowTemp != null && nowCode != null) {
      line += ` Agora: ${Math.round(nowTemp)}°C, ${wmoDay(nowCode)}.`;
    }
    const peak = restOfDayPeak();
    if (peak && peak.prob >= 10) {
      line += ` Para o restante do dia, o pico de chuva é de ${peak.prob}% por volta das ${pad2(peak.hour)}h.`;
    } else if (peak) {
      line += ' Para o restante do dia, chuva pouco provável.';
    }
    lines.push(line);
  }
  if ((quando === 'amanha' || quando === 'ambos') && amanha) {
    lines.push(fmtDay(amanha, 'Amanhã'));
  }

  if (lines.length === 1) return 'Não consegui obter a previsão agora. Tente em instantes.';
  return lines.join('\n');
}

/* ---------- Calculadora segura (sem eval) ---------- */

function tokenize(expr) {
  const src = String(expr)
    .trim()
    .replace(/×/g, '*').replace(/÷/g, '/').replace(/,/g, '.')
    .replace(/\s+/g, '')
    .replace(/x/gi, '*');

  const re = /(\d+(?:\.\d+)?|[+\-*/%^()])/g;
  const tokens = [];
  let m;
  let lastIndex = 0;
  while ((m = re.exec(src)) !== null) {
    if (m.index !== lastIndex) return null; // caractere inválido no meio
    tokens.push(m[0]);
    lastIndex = m.index + m[0].length;
  }
  if (lastIndex !== src.length || src.length === 0) return null;
  return tokens;
}

const PRECEDENCE = { '+': 1, '-': 1, '*': 2, '/': 2, '%': 2, '^': 3, 'u-': 4 };
const RIGHT_ASSOC = new Set(['^', 'u-']);

function toRpn(tokens) {
  const output = [];
  const ops = [];

  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];

    if (/^\d/.test(tok)) { output.push(tok); continue; }

    if (tok === '(') { ops.push(tok); continue; }
    if (tok === ')') {
      while (ops.length && ops[ops.length - 1] !== '(') output.push(ops.pop());
      if (!ops.length) return null; // parêntese sem abertura
      ops.pop();
      continue;
    }

    let op = tok;
    const prev = tokens[i - 1];
    const isUnary =
      (op === '-' || op === '+') &&
      (i === 0 || (prev && '(+-*/%^'.includes(prev)));
    if (isUnary) {
      if (op === '+') continue; // "+5" é só 5
      op = 'u-';
    }

    while (
      ops.length &&
      ops[ops.length - 1] !== '(' &&
      (PRECEDENCE[ops[ops.length - 1]] > PRECEDENCE[op]
        || (PRECEDENCE[ops[ops.length - 1]] === PRECEDENCE[op] && !RIGHT_ASSOC.has(op)))
    ) {
      output.push(ops.pop());
    }
    ops.push(op);
  }

  while (ops.length) {
    const op = ops.pop();
    if (op === '(') return null; // parêntese sem fechamento
    output.push(op);
  }
  return output;
}

function evalRpn(rpn) {
  const stack = [];
  for (const tok of rpn) {
    if (/^\d/.test(tok)) { stack.push(parseFloat(tok)); continue; }

    if (tok === 'u-') {
      if (stack.length < 1) return NaN;
      stack.push(-stack.pop());
      continue;
    }

    if (stack.length < 2) return NaN;
    const b = stack.pop();
    const a = stack.pop();
    switch (tok) {
      case '+': stack.push(a + b); break;
      case '-': stack.push(a - b); break;
      case '*': stack.push(a * b); break;
      case '/': if (b === 0) throw new Error('divisão por zero'); stack.push(a / b); break;
      case '%': if (b === 0) throw new Error('divisão por zero'); stack.push(a % b); break;
      case '^': stack.push(Math.pow(a, b)); break;
      default: return NaN;
    }
  }
  return stack.length === 1 ? stack[0] : NaN;
}

function calcular(expression) {
  const original = String(expression ?? '').trim();
  if (!original) return 'Diga o que devo calcular. Ex.: "quanto é 128 / 8".';

  const tokens = tokenize(original);
  if (!tokens) return `Não consegui entender a expressão "${original}". Use números e + − × ÷ ^ % ( ).`;

  const rpn = toRpn(tokens);
  if (!rpn) return `Parênteses desbalanceados em "${original}".`;

  let result;
  try {
    result = evalRpn(rpn);
  } catch (err) {
    return `Conta inválida: ${err.message}.`;
  }
  if (typeof result !== 'number' || Number.isNaN(result) || !Number.isFinite(result)) {
    return `Não consegui resolver "${original}".`;
  }

  const pretty = parseFloat(result.toPrecision(12)).toLocaleString('pt-BR', { maximumFractionDigits: 6 });
  return `${original} = ${pretty}`;
}

module.exports = { getHora, getData, getClima, getPrevisao, calcular };
