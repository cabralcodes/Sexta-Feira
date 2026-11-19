'use strict';

// Resolução de faixa: "ARTISTA - Título" | texto livre → spotify:track:<id>
// SEM depender da Web API do Spotify (Dev Mode exige Premium desde 2026-02).
//
// Pipeline (para na primeira faixa resolvida):
//   1. Deezer — busca (artist:"X" track:"Y" quando dá) com ranking por popularidade
//      → ISRC → MusicBrainz (url-rels) → id do Spotify. Preferido: estruturado e
//      com o estúdio no topo para hits mainstream.
//   2. MusicBrainz — busca estruturada recording+artist com url-rels
//      (API de verdade; 1 req/s respeitado com sleep entre chamadas)
//   3. DuckDuckGo / Bing — HTML com site:open.spotify.com/track (último recurso:
//      pode votar na versão ao vivo em vez do estúdio)
//
// O chamador (IPC/LLM) passa o termo como veio da IA — "AC DC - Back in Black"
// — e aqui a gente extrai artista/título quando possível:
//   "Artista - Título" (também – e —) → split direto
//   "Título de Artista" / "Título do Artista" (pt-BR) → split no preposição
//   senão → texto livre (o MusicBrainz ranqueia sozinho)

const FETCH_UA = 'Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0';
const API_UA = 'Jarvis/1.1 (assistente pessoal; uso local)';
const TRACK_RE = /open\.spotify\.com\/track\/([A-Za-z0-9]{22})/;
const TRACK_CACHE = new Map(); // term normalizado (lowercase) → id | null
const CACHE_LIMIT = 300;

const IS_TEST = Boolean(process.env.VITEST);
function sleep(ms) {
  return IS_TEST ? Promise.resolve() : new Promise((r) => setTimeout(r, ms));
}

function safeDecode(s) {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

/** Minúsculas + sem acentos + espaços colapsados — só para MATCH, o exibível fica como veio. */
function normalize(s) {
  return String(s ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/["'“”‘’]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Separa "artista - título" (ou "título de artista") quando der.
 * Retorna null quando não dá para separar com confiança.
 */
function splitArtistTitle(term) {
  const raw = String(term ?? '').replace(/\s+/g, ' ').trim();
  if (!raw) return null;

  // "Artista - Título" (hifens ASCII, en-dash, em-dash)
  const dash = raw.match(/^(.{1,80}?)\s*[-–—]\s*(.{1,80})$/u);
  if (dash) {
    const a = dash[1].trim();
    const b = dash[2].trim();
    if (a && b) return { artist: a, title: b };
  }

  // "Título de Artista" / "Título do Artista" / "Título dos Artista(s)" (pt-BR)
  // Ex.: "smoke on the water do deep purple" → título "smoke on the water", artista "deep purple".
  const prep = raw.match(/^(.{3,80}?)\s+(?:de|da|do|das|dos|by)\s+(.{2,80})$/i);
  if (prep) {
    const title = prep[1].trim();
    const artist = prep[2].trim();
    // Evita falsos splits óbvios ("o dia em que..." não casa — só "de/do/da/by")
    if (title && artist) return { artist, title };
  }

  return null;
}

/** Gera as variantes de busca em ordem de confiança. */
function buildVariants(term) {
  const raw = String(term ?? '').replace(/\s+/g, ' ').trim();
  const norm = normalize(raw);
  const variants = [];
  const split = splitArtistTitle(raw);
  if (split) {
    variants.push({ kind: 'artist-title', artist: normalize(split.artist), title: normalize(split.title), full: norm });
  }
  variants.push({ kind: 'full', full: norm });
  return { raw, norm, split, variants };
}

function extractTrackId(html) {
  if (!html) return null;
  for (const text of [html, safeDecode(html)]) {
    const m = text.match(TRACK_RE);
    if (m) return m[1];
  }
  return null;
}

async function fetchWithTimeout(url, timeoutMs, headers) {
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: ac.signal, headers, redirect: 'follow' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res;
  } finally {
    clearTimeout(t);
  }
}

async function fetchText(url, timeoutMs = 8000) {
  const res = await fetchWithTimeout(url, timeoutMs, { 'User-Agent': FETCH_UA, Accept: 'text/html' });
  return res.text();
}

async function fetchJson(url, timeoutMs = 8000, headers = {}) {
  const res = await fetchWithTimeout(url, timeoutMs, { 'User-Agent': API_UA, Accept: 'application/json', ...headers });
  return res.json();
}

// O MusicBrainz limita a ~1 req/s e de vez responde 503/429. Uma retentativa
// com folga transforma o caminho (que devolve o estúdio) em algo confiável.
async function fetchJsonMb(url) {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const res = await fetchWithTimeout(url, 9000, { 'User-Agent': API_UA, Accept: 'application/json' });
      if (res.status === 429 || res.status >= 500) {
        await sleep(1600 * (attempt + 1));
        continue;
      }
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return res.json();
    } catch {
      if (attempt === 2) throw new Error('musicbrainz indisponível');
      await sleep(1600 * (attempt + 1));
    }
  }
  throw new Error('musicbrainz indisponível');
}

/** Pega IDs de track Spotify nas url-rels de um objeto de recording do MusicBrainz. */
function trackIdsFromRelations(relations) {
  const ids = [];
  for (const rel of relations ?? []) {
    const m = TRACK_RE.exec(rel?.url?.resource ?? '');
    if (m) ids.push(m[1]);
  }
  return ids;
}

/**
 * MusicBrainz: busca recordings (com url-rels embutidas). Uma requisição só.
 * Orçamento: 1 req/s (rate limit do MB) — aqui só há 1 ou 2 chamadas por resolução.
 */
async function resolveViaMusicBrainz(variant) {
  const queries = [];
  if (variant.kind === 'artist-title') {
    const { artist, title } = variant;
    queries.push(`recording:"${title.replace(/"/g, '')}" AND artist:"${artist.replace(/"/g, '')}"`);
    // Com acento original? MB entende bem com aspas; se falhar, o full-text abaixo cobre.
  }
  queries.push(variant.full); // full sempre como reforço (quando existir)

  for (const query of queries) {
    if (!query) continue;
    try {
      const url = `https://musicbrainz.org/ws/2/recording/?query=${encodeURIComponent(query)}&limit=8&fmt=json&inc=url-rels`;
      const mb = await fetchJsonMb(url);
      const recordings = mb?.recordings ?? [];
      // Pontua candidatos: estúdio > ao vivo, título exato > prefixo, artista bateu > não bateu
      const candidates = [];
      for (const rec of recordings) {
        const ids = trackIdsFromRelations(rec?.relations);
        if (!ids.length) continue;
        const title = normalize(rec?.title);
        const artistCredit = Array.isArray(rec?.['artist-credit'])
          ? rec['artist-credit'].map((c) => (typeof c === 'string' ? c : c?.name) ?? '').join(' ')
          : String(rec?.['artist-credit'] ?? '');
        const artist = normalize(artistCredit);
        let s = (Number(rec?.score) || 0) / 100; // rank do próprio MB, peso pequeno
        if (variant.kind === 'artist-title') {
          if (title === variant.title) s += 10;
          else if (title.startsWith(variant.title)) s += 6;
          else if (title.includes(variant.title)) s += 3;
          if (artist === variant.artist) s += 6;
          else if (artist.includes(variant.artist)) s += 3;
          if (EDITION_RE.test(title) && !EDITION_RE.test(variant.title)) s -= 8;
        } else {
          const words = String(variant.full ?? '').split(' ').filter((w) => w.length >= 2);
          const hay = `${artist} ${title}`;
          s += words.filter((w) => title.includes(w)).length * 2;
          s += words.filter((w) => artist.includes(w)).length * 3;
          s += words.filter((w) => hay.includes(w)).length * 0.5;
          if (EDITION_RE.test(title)) s -= 4;
        }
        candidates.push({ id: ids[0], s });
      }
      candidates.sort((a, b) => b.s - a.s);
      if (candidates.length) return candidates[0].id;
    } catch {
      // MB indisponível/timeout — segue para o próximo caminho
    }
    await sleep(1100); // respeita o rate limit do MB entre queries
  }
  return null;
}

// Palavras que indicam edição NÃO-estúdio. Se o pedido não pediu nada disso,
// o estúdio é a resposta (o usuário pediu "o nome certo da música").
const EDITION_RE = /\b(live|ao\s+vivo|unplugged|remaster(ed)?|remix|acoustic|karaoke|cover|instrumental|edit|version|demo)\b/;

function scoreDeezerTrack(t, variant) {
  const artist = normalize(t?.artist?.name);
  const title = normalize(t?.title);
  if (variant.kind === 'artist-title') {
    let s = 0;
    if (title === variant.title) s += 6;
    else if (title.startsWith(variant.title) || variant.title.startsWith(title)) s += 4;
    else if (title.includes(variant.title) || variant.title.includes(title)) s += 2;
    if (artist === variant.artist) s += 5;
    else if (artist.includes(variant.artist) || variant.artist.includes(artist)) s += 2;
    if (EDITION_RE.test(title) && !EDITION_RE.test(variant.title)) s -= 8;
    return s;
  }
  const words = String(variant.full ?? '').split(' ').filter((w) => w.length >= 2);
  let s = 0;
  if (title === variant.full) s += 5; // o usuário falou o nome certinho — priorize o track original
  const hay = `${artist} ${title}`;
  s += words.filter((w) => artist.includes(w)).length * 3;
  s += words.filter((w) => title.includes(w)).length * 2;
  s += words.filter((w) => hay.includes(w)).length;
  return s;
}

/** Deezer (busca) → ISRC → MusicBrainz /isrc (relações URL) → id do Spotify. */
async function resolveViaDeezerMusicBrainz(variant) {
  let deezer;
  try {
    const q = variant.kind === 'artist-title'
      ? `artist:"${variant.artist}" track:"${variant.title}"`
      : variant.full;
    deezer = await fetchJson(`https://api.deezer.com/search?q=${encodeURIComponent(q)}&limit=8`, 6000);
  } catch {
    return null;
  }

  let results = deezer?.data ?? [];
  // Sem operadores (ou sem match) → tenta texto livre
  if (!results.length && variant.kind === 'artist-title') {
    try {
      deezer = await fetchJson(`https://api.deezer.com/search?q=${encodeURIComponent(variant.full ?? `${variant.title} ${variant.artist}`)}&limit=8`, 6000);
      results = deezer?.data ?? [];
    } catch {
      return null;
    }
  }
  if (!results.length) return null;

  const scored = results
    .map((t) => ({ t, score: scoreDeezerTrack(t, variant) }))
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score);

  const isrcs = [];
  for (const { t } of scored) {
    const isrc = t?.isrc;
    if (isrc && !isrcs.includes(isrc)) isrcs.push(isrc);
    if (isrcs.length >= 3) break;
  }

  for (let i = 0; i < isrcs.length; i += 1) {
    // MusicBrainz: 1 req/s — dorme ANTES de cada chamada (i>0 e também a primeira)
    await sleep(1100);
    try {
      const mb = await fetchJsonMb(
        `https://musicbrainz.org/ws/2/isrc/${encodeURIComponent(isrcs[i])}?inc=url-rels&fmt=json`
      );
      for (const rec of mb?.recordings ?? []) {
        for (const rel of rec?.relations ?? []) {
          const m = TRACK_RE.exec(rel?.url?.resource ?? '');
          if (m) return m[1];
        }
      }
    } catch { /* tenta o próximo ISRC */ }
  }
  return null;
}

// Caminho HTML (bot-challenge possível) — DuckDuckGo e Bing, com a query citada.
async function resolveViaSearchEngines(variant) {
  const phrase = variant.kind === 'artist-title' ? `${variant.artist} ${variant.title}` : variant.full;
  const exact = variant.kind === 'artist-title' ? `"${variant.artist}" "${variant.title}"` : `"${phrase}"`;
  const queries = [
    `site:open.spotify.com/track ${exact}`,
    `site:open.spotify.com/track ${phrase}`,
  ];
  for (const q of queries) {
    const encoded = encodeURIComponent(q);
    const endpoints = [
      `https://html.duckduckgo.com/html/?q=${encoded}`,
      `https://lite.duckduckgo.com/lite/?q=${encoded}`,
      `https://www.bing.com/search?q=${encoded}`,
    ];
    for (const url of endpoints) {
      try {
        const id = extractTrackId(await fetchText(url));
        if (id) return id;
      } catch { /* tenta o próximo endpoint */ }
    }
  }
  return null;
}

/**
 * Resolve o termo → id de faixa do Spotify (ou null).
 * Aceita "ARTISTA - Título", "Título de Artista" (pt-BR) ou texto livre.
 */
async function resolveTrackId(term) {
  const { norm, variants } = buildVariants(term);
  const key = normalize(term);
  if (!key) return null;
  if (TRACK_CACHE.has(key)) return TRACK_CACHE.get(key);

  const order = [resolveViaDeezerMusicBrainz, resolveViaMusicBrainz, resolveViaSearchEngines];
  let id = null;
  for (const variant of variants) {
    for (const fn of order) {
      try {
        // eslint-disable-next-line no-await-in-loop
        id = await fn(variant);
      } catch {
        id = null;
      }
      if (id) break;
    }
    if (id) break;
  }

  if (TRACK_CACHE.size >= CACHE_LIMIT) TRACK_CACHE.clear();
  TRACK_CACHE.set(key, id);
  return id;
}

module.exports = { resolveTrackId, splitArtistTitle, normalize, buildVariants, extractTrackId };
