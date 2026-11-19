'use strict';

// Roteamento de intenção de mídia em pt-BR — PURO (sem IO, sem dbus).
// Usado pelo fast-path do cérebro e testado unitariamente (vitest).
//
// Regra de ouro: NUNCA cair em "toggle" por padrão. Pedidos ambíguos
// devolvem 'unknown' → a IA decide com as ferramentas certas
// (musica_open, spotify_fechar, musica_pause…).

/** Minúsculas + sem acento + pontuação vira espaço — só para MATCH. */
function normalizeIntent(text) {
  return String(text ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[?!.,;:()"']+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const MENTIONS_SPOTIFY = /\b(spotify|spot)\b/;

// "pausa a fala" / "silencia a voz" / "para de falar" / "silêncio" → pausa o TTS.
// "retoma a fala" / "continua a voz" / "despausa a fala" → retoma o TTS.
const SPEECH_PAUSE = /\b(pausa|pausar|pause|pare|parar|silencia|silencie|cala|calar|chega)\b.{0,40}\b(fala|voz)\b|^(sil[eê]ncio|para de falar|pra de falar|pare de falar|chega de falar)(\b|\s|$)/;
const SPEECH_RESUME = /\b(retoma|retomar|continua|continuar|resume|resumir|despausa|despausar|volta)\b.{0,40}\b(fala|voz)\b/;

// "fecha/encerrar/desliga/mata/finaliza/acaba" + spotify → fechar o app.
const CLOSE_VERB = /\b(fecha|feche|fechar|encerr|deslig|mata|matar|mate|finaliza|finalize|finalizar|acabe|acaba|terminar?)\w*/;

// Verbos de abrir: "abra/inicia/liga/executa/roda/…" — NUNCA "toque/bota/coloca"
// (esses são pedido de MÚSICA → IA escolhe a faixa).
const OPEN_VERB = /\b(abre|abra|abrir|inicia|inicie|iniciar|liga|ligue|ligar|executa|execute|executar|roda|rode|rodar)\b/;

// Pausa no Spotify ("pausa o spotify", "pausar o spotify") = pausar a mídia, não fechar o app.
const PAUSE_VERB = /\b(pausa|pausar|pause|pauses|pare|parar)\b/;

// Retomar explicitamente ("retoma/despausa o spotify") → play local.
const RESUME_VERB = /\b(despausa|despausar|retoma|retomar|continua|continuar|resume|resumir)\b/;

// "abre o spotify E TOCA blinding lights" → é pedido de música, não só de abrir:
// devolve 'unknown' para a IA tratar a frase inteira (escolhe a faixa + chama musica_search).
const MUSIC_CONJUNCT = /\b(e|ainda|depois|e\s+tambem|e\s+tamb[ée]m)\s+(toca|toque|reproduz|solta|bota|p[oõ]e|coloca)\b/;

/**
 * Classifica um pedido que menciona Spotify.
 * Retorna: 'open' | 'close' | 'pause' | 'play' | 'unknown'
 *   ('unknown' → deixa a IA decidir; nunca faz toggle por engano)
 */
function matchSpotifyIntent(text) {
  const t = normalizeIntent(text);
  if (!MENTIONS_SPOTIFY.test(t)) return 'unknown';
  if (MUSIC_CONJUNCT.test(t)) return 'unknown';
  if (CLOSE_VERB.test(t)) return 'close';
  if (OPEN_VERB.test(t)) return 'open';
  if (RESUME_VERB.test(t)) return 'play';
  if (PAUSE_VERB.test(t)) return 'pause';
  return 'unknown';
}

/**
 * Classifica pedido sobre a fala do Jarvis (TTS), não sobre mídia.
 * Retorna 'pause' | 'resume' | null
 */
function matchSpeechIntent(text) {
  const t = normalizeIntent(text);
  if (SPEECH_RESUME.test(t)) return 'resume';
  if (SPEECH_PAUSE.test(t)) return 'pause';
  return null;
}

module.exports = { normalizeIntent, matchSpotifyIntent, matchSpeechIntent, MENTIONS_SPOTIFY };
