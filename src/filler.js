'use strict';

// Limpeza de comandos de voz em pt-BR: remove caudas e artigos que o STT
// transcreve junto com o comando ("toque back in black no spotify pra mim"
// vira "back in black"). Usado pelo fast-path e como defesa da LLM.
const TAIL_QUALIFIERS = [
  // "… no spotify", "… no app", "… no youtube", "… no chromiuM…"
  /\s*(?:no|na|pelo|pela|pro|pra|em)(?:\s+o|\s+a)?\s*(?:spotify|youtube|yt|youtube\s+music|yt\s+music|chrome|chromium|firefox|player|app)(?:\s+que\s+te\s+falei)?\s*$/i,
  // "… pra mim", "… para eu escutar", "… pra vc"…
  /\s*(?:pra|para|pro|p\/)\s+(?:mim|me|eu|a\s+gente|vc|você)(?:\s+(?:ouvir|escutar| ouvir isso|tocar|escutar isso))?\s*$/i,
  // "… aí", "… por favor", "… hoje", "… agora"
  /\s*(?:por\s*favor|please|se\s*fizer\s*favor)\s*$/i,
  // "… no fone", "… nos fones de ouvido"
  /\s*(?:no|nos)\s+fones?(?:\s+de\s+ouvido)?\s*$/i,
  /\s*(?:aí|por\s*aí|lá|ali|aqui)\s*$/i,
  /\s*(?:agora|hoje|nesse\s*momento)\s*$/i,
  // "…, por favor" com vírgula antes
  /\s*,\s*(?:por\s*favor|please)\s*$/i,
];

const LEADING_FILLERS = new Set([
  'uma', 'um', 'o', 'a', 'essa', 'esse', 'isso', 'isto', 'este', 'esta',
  'qualquer', 'alguma', 'umas', 'uns',
  'algo', 'coisa', 'nada',
  'resto', 'continuar',
  'agora', 'hoje', 'já', 'pra', 'aí', 'lá',
]);

function stripTailQualifiers(text) {
  let s = String(text ?? '').trim();
  for (let guard = 0; guard < 12; guard += 1) {
    const before = s;
    for (const re of TAIL_QUALIFIERS) s = s.replace(re, '');
    s = s.replace(/[\s,，]+$/, '').trim();
    if (s === before) break;
  }
  return s;
}

function stripLeadingFillers(text) {
  let s = String(text ?? '').trim();
  for (let guard = 0; guard < 12; guard += 1) {
    const before = s;
    const m = s.match(/^([A-Za-zÀ-ÖØ-öø-ÿ'-]+)\s+(?=\S)/);
    if (!m) break;
    const w = m[1].toLowerCase();
    if (!LEADING_FILLERS.has(w)) break;
    s = s.slice(m[1].length).trim();
    if (s === before) break;
  }
  return s;
}

// Remove artigos soltos no início ("o back in black" → "back in black").
// Não remove "o" se sobrar algo importante depois? — o artigo é sempre
// decorativo em comandos de voz; remover é o esperado.
function stripLeadingArticle(text) {
  return String(text ?? '').replace(/^(?:o|a|os|as|um|uma|uns|umas|the)\s+/i, '').trim();
}

const LEADING_INTENT = /^(?:quero(?:\s+que\s+(?:você|vc|ela))?\s+(?:ouvir|escutar|tocar|toque|botar|colocar)(?:\s+pra\s+(?:mim|me))?|me\s+to(?:que|car)|manda(?:\s+rolar)?|coloca(?:\s+aí)?|bota(?:\s+aí)?|põe(?:\s+aí)?|ouvir|escutar)\s+/i;
const LEADING_ARTICLES = /^(?:o|a|os|as|um|uma|uns|umas|the)\s+/i;

// Frases que o STT cola DENTRO da consulta, que nunca fazem parte de faixa:
// "pra mim", "para você", "pra eu escutar", "no spotify", "no fone"…
const ANYWHERE_BENEFICIARY = /(?:^|\s)(?:pra|para|pro|p\/|p)\s*(?:mim|me|eu|gente|nós|vc|você)(?:\s+(?:ouvir|escutar|tocar))?(?:\s|$)/giu;
const ANYWHERE_SERVICE = /(?:^|\s)(?:no|na|pelo|pela|pro|pra|para|em|nos|nas)\s+(?:o\s+|a\s+|os\s+|as\s+)?(?:spotify|youtube|yt(?:\s+music)?|chrome|chromium|firefox|player|fones?(?:\s+de\s+ouvido)?)(?:\s|$)/giu;
const LEADING_PREP = /^(?:de|da|do|das|dos)\s+/i;
const LEADING_CMD = /^(?:uma|um|o|a|os|as|essa|esse|isso|isto|este|esta|qualquer|alguma|algo|coisa|nada|resto|continuar|música|musica|músicas|musicas|continuação|toque|tocar|toca|play)(?:\s+|$)/i;
const STANDALONE_COMMAND_FILLERS = /(?:^|\s)(?:uma|um|o|a|essa|esse|isso|isto|qualquer|alguma|algo|coisa|nada|resto|continuar|música|musica|músicas|musicas|continuação)(?:\s|$)/giu;

// Query de busca/playback a partir de um comando natural ("toque …").
// Retorna '' quando não sobra termo utilizável.
function cleanMusicQuery(text) {
  let s = String(text ?? '').replace(/\s+/g, ' ').trim();

  // Remove frases em QUALQUER posição, antes de cortar o resto
  for (let pass = 0; pass < 6; pass += 1) {
    const before = s;
    s = s.replace(ANYWHERE_BENEFICIARY, ' ');
    s = s.replace(ANYWHERE_SERVICE, ' ');
    s = s.replace(/\s{2,}/g, ' ').trim();
    if (s === before) break;
  }

  // Corta caudas "no spotify", "pra mim", "por favor"… (repetível)
  s = stripTailQualifiers(s);

  // Remoções encadeadas: artigos iniciais + palavras soltas típicas de fala
  for (let guard = 0; guard < 12; guard += 1) {
    const before = s;
    s = s.replace(LEADING_INTENT, '').trim();
    s = s.replace(LEADING_ARTICLES, '').trim();
    s = s.replace(LEADING_PREP, '').trim();
    s = s.replace(LEADING_CMD, '').trim();
    s = s.replace(STANDALONE_COMMAND_FILLERS, ' ').replace(/\s{2,}/g, ' ').trim();
    if (s === before) break;
  }

  return s.replace(/[\s,，;.!?]+$/, '').trim();
}

// Só "cortesia de fala" — SEM palavras de tempo ("hoje"/"agora"), usadas pelos
// comandos de clima/hora/previsão. Para queries de música (que não são tempo),
// use cleanMusicQuery, que inclui também "hoje"/"agora".
const POLITENESS_TAILS = [
  /\s*(?:por\s*favor|please|se\s*fizer\s*favor)\s*$/i,
  /\s*(?:pra|para|pro|p\/)\s+(?:mim|me|eu)\s*$/i,
  /\s*(?:aí|por\s*aí)\s*$/i,
  /\s*,\s*(?:por\s*favor|please)\s*$/i,
];

function stripPolitenessTail(text) {
  let s = String(text ?? '').trim();
  for (let guard = 0; guard < 8; guard += 1) {
    const before = s;
    for (const re of POLITENESS_TAILS) s = s.replace(re, '');
    s = s.replace(/[\s,，]+$/, '').trim();
    if (s === before) break;
  }
  return s;
}

// Heurística: a transcrição veio "confusa" (química para passar pela IA de
// correção) — ou por confiança baixa do whisper, ou por sinais de alucinação.
// Conservadora: frases normais NÃO disparam (elas não têm repetição 3x, símbolos
// predominantes nem alucinação conhecida).
const HALLUCINATION_PATTERNS = [
  /legendas?\s+(por|em|abertas)/i,
  /legendado\s+por/i,
  /amara\.org/i,
  /inscreva-?se/i,
  /su\s*bung/i,
];

function looksGarbled(text, confidence) {
  // Confiança baixa do whisper (avg_logprob mínimo) é o sinal mais forte
  if (typeof confidence === 'number' && Number.isFinite(confidence) && confidence < -0.75) return true;

  const t = String(text ?? '').trim();
  if (!t) return false; // vazio é tratado fora daqui

  // Alucinação conhecida do whisper (créditos de legenda/encerramento)
  for (const re of HALLUCINATION_PATTERNS) {
    if (re.test(t)) return true;
  }

  const words = t.split(/\s+/).filter(Boolean);
  // Mesmo token 3+ vezes seguidas — loop clássico do whisper no silêncio
  for (let i = 2; i < words.length; i += 1) {
    const a = words[i].toLowerCase();
    if (a === words[i - 1].toLowerCase() && a === words[i - 2].toLowerCase()) return true;
  }

  // Menos de ~45% de letras (removidos espaços): ruído/símbolos/ponts soltos
  const nonSpace = t.replace(/\s/g, '');
  const letters = (t.match(/[A-Za-zÀ-ÖØ-öø-ÿ]/g) ?? []).length;
  if (nonSpace.length > 0 && letters < nonSpace.length * 0.45) return true;

  return false;
}

module.exports = { stripTailQualifiers, stripLeadingFillers, stripLeadingArticle, stripPolitenessTail, cleanMusicQuery, looksGarbled };
