'use strict';

// Busca na web via DuckDuckGo HTML (sem chave, sem conta, IP sem rastro).
// Devolve pares título/trecho/url para a IA consumir na hora de responder.
// Se falhar (bloqueio de bot, sem rede), avisa — nunca inventa resultado.

const FETCH_UA = 'Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0';
const TIMEOUT_MS = 8000;

const stripTags = (s) => String(s ?? '')
  .replace(/<[^>]*>/g, '')
  .replace(/&amp;/g, '&')
  .replace(/&quot;/g, '"')
  .replace(/&#x27;|&#39;/g, "'")
  .replace(/&lt;/g, '<')
  .replace(/&gt;/g, '>')
  .replace(/&nbsp;/g, ' ')
  .replace(/\s+/g, ' ')
  .trim();

const decLink = (raw) => {
  try {
    return decodeURIComponent(String(raw).replace(/&amp;/g, '&'));
  } catch {
    return String(raw).replace(/&amp;/g, '&');
  }
};

function parseDdg(html, limit = 5) {
  const items = [];
  const re = /uddg=([^&"]+)[^>]*>([\s\S]*?)<\/a>/g;
  let m;
  while ((m = re.exec(html)) && items.length < limit * 2) {
    const url = decLink(m[1]);
    const title = stripTags(m[2]);
    if (!url.startsWith('http') || title.length < 4) continue;
    if (items.some((it) => it.url === url)) continue;
    items.push({ title, url, snippet: null });
  }
  // Trechos (só o HTML principal tem; o lite devolve só títulos/urls)
  if (items.length) {
    const snippets = [];
    const reS = /<a[^>]*class="result__snippet"[^>]*>([\s\S]*?)<\/a>/g;
    let s;
    while ((s = reS.exec(html)) !== null) snippets.push(stripTags(s[1]).slice(0, 220));
    for (let i = 0; i < Math.min(items.length, snippets.length); i += 1) items[i].snippet = snippets[i];
  }
  return items.slice(0, limit);
}

async function fetchText(url) {
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      signal: ac.signal,
      redirect: 'follow',
      headers: { 'User-Agent': FETCH_UA, Accept: 'text/html', 'Accept-Language': 'pt-BR,pt;q=0.9,en;q=0.5' },
    });
    // 202 = challenge de bot — ainda é HTML; o parser vai filtrar o que não roda
    return await res.text();
  } finally {
    clearTimeout(t);
  }
}

/**
 * Busca na web. Retorna { ok, query, results, source }.
 * results: [{ title, url, snippet|null }] — vazio se nada achar.
 */
async function searchWeb(query, limit = 5) {
  const q = String(query ?? '').replace(/\s+/g, ' ').trim();
  if (!q) return { ok: false, query: q, results: [], source: null, error: 'busca vazia' };

  const endpoints = [
    ['html.duckduckgo.com', `https://html.duckduckgo.com/html/?q=${encodeURIComponent(q)}`],
    ['lite.duckduckgo.com', `https://lite.duckduckgo.com/lite/?q=${encodeURIComponent(q)}`],
  ];

  for (const [name, url] of endpoints) {
    try {
      const html = await fetchText(url);
      const results = parseDdg(html, limit);
      if (results.length) return { ok: true, query: q, results, source: name };
    } catch { /* tenta o próximo */ }
  }
  return { ok: true, query: q, results: [], source: null, error: 'nada encontrado (ou busca bloqueada)' };
}

/** Formata para a IA ler (compacto, com urls). */
function formatResults(search) {
  if (!search?.ok) return `Busca indisponível: ${search?.error ?? 'erro desconhecido'}.`;
  if (!search.results.length) return `Sem resultados para "${search.query}" (ou a busca foi bloqueada). Seja honesto sobre isso.`;
  const lines = [`Resultados da busca por "${search.query}" (fonte: DuckDuckGo; imprecisões possíveis — a resposta é sua):`];
  for (const [i, r] of search.results.entries()) {
    lines.push(`${i + 1}. ${r.title}${r.snippet ? ` — ${r.snippet}` : ''}`);
    lines.push(`   ${r.url}`);
  }
  return lines.join('\n');
}

module.exports = { searchWeb, formatResults };
