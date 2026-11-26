'use strict';

// Jarvis — renderer (lógica da UI)
// Voz: push-to-talk via botão-orbe (STT offline faster-whisper ou Groq) e fala
// via speechSynthesis (com fallback para o Piper offline).

const api = window.jarvis ?? {
  minimize: () => {},
  close: () => {},
  toggleAlwaysOnTop: () => {},
  sendMessage: null,
  onVoiceToggle: null,
  onVoiceWake: null,
  voice: null,
  stt: null,
  music: null,
  panel: { expand: () => {}, collapse: () => {} },
  platform: 'unknown',
  noise: null,
};

/* Configuração de ruído/VAD (defaults afinados; o principal entrega as sobrescritas do .env) */
const DEFAULT_NOISE = {
  highpassHz: 90,
  compressorThreshold: -24,
  compressorRatio: 6,
  vadFloor: 0.0035,
  vadNoiseFactor: 1.9,
  vadFloorFactor: 1.4,
  vadHangMs: 1000,
  vadMinSpeechMs: 300,
  noSpeechTimeoutMs: 3000,
};
let noiseCfg = { ...DEFAULT_NOISE };
if (api.noise?.config) {
  api.noise.config().then((cfg) => {
    if (cfg && typeof cfg === 'object') noiseCfg = { ...DEFAULT_NOISE, ...cfg };
  }).catch(() => { /* mantém defaults */ });
}

const conversation = document.getElementById('conversation');
const input = document.getElementById('input-message');
const btnMic = document.getElementById('btn-mic');
const btnSpeaker = document.getElementById('btn-speaker');
const iconSpeakerOn = document.getElementById('icon-speaker-on');
const iconSpeakerOff = document.getElementById('icon-speaker-off');
const btnPauseSpeech = document.getElementById('btn-pause-speech');
const iconPause = document.getElementById('icon-pause');
const iconResume = document.getElementById('icon-resume');
const listeningIndicator = document.getElementById('listening-indicator');
const listeningText = document.getElementById('listening-text');
const levelBarFill = document.getElementById('level-bar-fill');
const stateLine = document.getElementById('state-line');
const appRoot = document.getElementById('app');
const clockMini = document.getElementById('clock-mini');
const clockEl = document.getElementById('clock');
const dateEl = document.getElementById('date');
const miniPill = document.getElementById('miniPill');
const miniPillTime = document.getElementById('mini-pill-time');
const musicTrackEl = document.getElementById('music-track');
const musicArtistEl = document.getElementById('music-artist');
const musicStatusEl = document.getElementById('music-status');
const musicArtEl = document.getElementById('music-art');
const btnToggleMusic = document.getElementById('btn-toggle');
const btnPrev = document.getElementById('btn-prev');
const btnNext = document.getElementById('btn-next');
const composerForm = document.getElementById('composer');
const btnSend = document.getElementById('btn-send');

const EMPTY_STATE_HTML = `
  <div class="empty-state">
    <svg viewBox="0 0 32 32" aria-hidden="true" fill="none">
      <circle cx="16" cy="16" r="13" stroke="rgba(255,190,90,.5)" stroke-width="1.4"/>
      <circle cx="16" cy="16" r="6" fill="#ffb35c"/>
      <circle cx="16" cy="16" r="2.8" fill="#ffeacc"/>
    </svg>
    <p>Olá, Senhor. Eu sou o <strong>Jarvis</strong>. Pergunte as horas, o clima, o que toca — ou diga <em>"toque algo animado pra dançar"</em>.</p>
  </div>`;

let isBusy = false;

function setStateLine(text) {
  if (stateLine) stateLine.textContent = text;
}

// Função pública para plugar a IA (hoje usa o cérebro via IPC; depois pode virar qualquer API)
let lastTranscriptConfidence = undefined;

async function sendToAI(text, confidence) {
  if (api.sendMessage) return api.sendMessage(text, { confidence });
  return { reply: '(sem backend de IA conectado)', via: 'error' };
}
window.sendToAI = sendToAI;

/* ---------- Modo compacto/expandido — estado vem do processo principal ---------- */
const COLLAPSE_FADE_MS = 190;   // duração do fade-out antes de encolher a janela
let isMini = true;              // inicia no modo mini
let collapseAnimTimer = 0;

function applyPanelMode(mode) {
  const mini = mode !== 'expanded';
  isMini = mini;
  appRoot?.classList.toggle('compact', mini);
  appRoot?.classList.toggle('expanded', !mini);
  if (!mini) setStateLine?.('JARVIS online. Aguardando comando.');
}

function clearPanelTimers() {
  if (collapseAnimTimer) { clearTimeout(collapseAnimTimer); collapseAnimTimer = 0; }
}

// recebido via preload 'panel:state' — enviado pelo principal após cada setBounds
if (api.panel?.onState) {
  api.panel.onState((mode) => applyPanelMode(mode));
}

function expandPanel() {
  clearPanelTimers();
  appRoot?.classList.remove('is-leaving');
  api.panel?.expand(); // main process: anima bounds e envia panel:state
}

function collapsePanel() {
  if (isMini) return;
  clearPanelTimers();
  appRoot?.classList.add('is-leaving');
  collapseAnimTimer = setTimeout(() => {
    collapseAnimTimer = 0;
    api.panel?.collapse(); // main process: anima bounds e envia panel:state
    appRoot?.classList.remove('is-leaving');
  }, COLLAPSE_FADE_MS);
}

function togglePanel() {
  if (isMini) expandPanel();
  else collapsePanel();
}

if (appRoot) {
  appRoot.addEventListener('pointerdown', () => {
    clearPanelTimers();
  });
}
const btnClose = document.getElementById('btn-close');
const btnCollapse = document.getElementById('btn-collapse');
// aplica o modo inicial logo na abertura (o main também emite panel:state em cada setBounds)
applyPanelMode(api.panel?.initial?.() ?? 'mini');

// Muda logger de música (MPRIS)
function refreshMusicHud() {
  if (!api.music) return;
  api.music.status().then((r) => {
    if (musicTrackEl) musicTrackEl.textContent = r?.title ?? 'Nada tocando';
    if (musicArtistEl) musicArtistEl.textContent = r?.artist ?? (r?.player ? `Player: ${r.player}` : 'Spotify');
    if (musicStatusEl) musicStatusEl.textContent = r?.status ?? '—';
  }).catch(() => {
    if (musicTrackEl) musicTrackEl.textContent = 'Player não encontrado';
  });
}

async function toggleMusic() {
  if (!api.music) return;
  try {
    const result = await api.music.toggle();
    addMessage('assistant', result, 'local');
    setTimeout(refreshMusicHud, 800);
    speak(result);
  } catch (err) {
    addMessage('assistant', `Não consegui controlar a música agora: ${err?.message ?? err}`, 'error');
  }
}
if (btnToggleMusic) btnToggleMusic.addEventListener('click', toggleMusic);
if (btnNext && api.music) btnNext.addEventListener('click', () => api.music.next().then(refreshMusicHud).catch(() => {}));
if (btnPrev && api.music) btnPrev.addEventListener('click', () => api.music.previous().then(refreshMusicHud).catch(() => {}));

async function changeMusicViaAssistant(cmd) {
  // “tosque anitta” / “pause a música” pelo gatilho direto ajudam o Jarvis a ficar interativo na UI
  sendText(cmd);
}

// Refresh leve e regular: mostra o que toca agora no widget
async function refreshMiniNow() {
  if (!api.music) return;
  try {
    const r = await api.music.status();
    const el = document.getElementById('mini-now');
    if (!el) return;
    el.textContent = r?.status === 'Playing' && r?.title ? r.title : r?.status === 'Paused' ? 'Pausado' : 'Pronto';
    el.classList.toggle('is-live', r?.status === 'Playing');
  } catch { /* MPRIS indisponível */ }
}

if (api.music) {
  refreshMusicHud();
  refreshMiniNow();
  setInterval(() => { refreshMusicHud(); refreshMiniNow(); }, 2500);
}
// Esc: colapsa para o modo mini (a bolinha espera o seu hover)
window.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') collapsePanel();
});

// Espaço: pausa/retoma a fala do Jarvis — só quando ele está falando (ou pausado)
// e quando o alvo não é um campo de texto nem um botão (o botão se ativa sozinho).
function isEditableTarget(el) {
  if (!el) return false;
  const tag = (el.tagName ?? '').toUpperCase();
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable === true;
}
window.addEventListener('keydown', (event) => {
  if (event.code !== 'Space') return;
  if (isEditableTarget(event.target)) return;
  if (event.target && typeof event.target.closest === 'function' && event.target.closest('button')) return;
  if (!isSpeechActive() && !currentSpeechPaused) return;
  event.preventDefault();
  toggleSpeechPause();
});

/* ---------- Utilitários de UI ---------- */

function clearEmptyState() {
  const empty = conversation.querySelector('.empty-state');
  if (empty) empty.remove();
}

function scrollToBottom() {
  conversation.scrollTop = conversation.scrollHeight;
}

function metaLabel(via) {
  if (via === 'local') return 'resposta instantânea · sem IA';
  if (via === 'fallback') return 'básica · sem IA configurada';
  if (via && via.startsWith('llm:')) return `IA · ${via.slice(4)} · function calling`;
  return '';
}

function addMessage(role, text, via) {
  clearEmptyState();
  const bubble = document.createElement('div');
  bubble.className = `msg msg--${role}`;

  const body = document.createElement('span');
  body.className = 'msg-body';
  body.textContent = text; // textContent escapa HTML — seguro contra injeção
  bubble.appendChild(body);

  const label = metaLabel(via);
  if (label && role === 'assistant') {
    const meta = document.createElement('span');
    meta.className = 'msg-meta';
    meta.textContent = label;
    bubble.appendChild(meta);
  }

  conversation.appendChild(bubble);
  scrollToBottom();
  return bubble;
}

function addThinkingBubble() {
  clearEmptyState();
  const bubble = document.createElement('div');
  bubble.className = 'msg msg--assistant msg--thinking';
  bubble.innerHTML = '<span class="dot"></span><span class="dot"></span><span class="dot"></span>';
  conversation.appendChild(bubble);
  scrollToBottom();
  return bubble;
}

/* ---------- HUD: relógio e data ---------- */

function updateHud() {
  const now = new Date();
  const hora = now.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
  const data = now.toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long' });
  if (clockMini) clockMini.textContent = hora;
  if (clockEl) clockEl.textContent = hora;
  if (dateEl) dateEl.textContent = data;
  if (miniPillTime) miniPillTime.textContent = hora;
}

setInterval(updateHud, 1000);
updateHud();

/* ---------- Envio de mensagem ---------- */

async function sendText(text) {
  if (!text || isBusy) return;

  addMessage('user', text);
  isBusy = true;
  btnMic.classList.add('is-busy');
  setStateLine('Processando…');

  const thinking = addThinkingBubble();
  if (window.JarvisEyePulse) window.JarvisEyePulse();
  try {
    const confidence = lastTranscriptConfidence;
    lastTranscriptConfidence = undefined;
    const result = await sendToAI(text, confidence);
    thinking.remove();
    const replyText = result?.reply ?? '(sem resposta)';
    if (result?.corrected) {
      addMessage('system', `Frase confusa — entendi: «${result.corrected}»`);
    }
    addMessage('assistant', replyText, result?.via);
    const action = result?.action;
    if (action === 'tts:pause') {
      // "pausa a fala" por voz: interrompe a fala em curso — não fala por cima
      const didPause = pauseSpeech();
      setStateLine(didPause ? 'Fala pausada — Espaço ou o botão retomam.' : 'Nada em reprodução no momento.');
    } else if (action === 'tts:resume') {
      const didResume = await resumeSpeech();
      setStateLine(didResume ? 'Retomando a fala…' : 'Nada pausado no momento.');
    } else if (action === 'tts:stop') {
      // "para de falar" / "cale a boca" / "silêncio" — mata a fala na hora, sem resposta falada
      stopSpeaking();
      setStateLine('Fala interrompida.');
    } else {
      speak(replyText);
    }
  } catch (err) {
    thinking.remove();
    console.error('Falha ao falar com o cérebro:', err);
    addMessage('assistant', 'Tive um problema ao pensar agora. Tente de novo.', 'error');
  } finally {
    isBusy = false;
    btnMic.classList.remove('is-busy');
    if (!voiceEnabled) setStateLine('JARVIS online. Aguardando comando.');
    void refreshStoreBadges();
    if (['tarefas', 'lembretes', 'habitos', 'agenda'].includes(currentView)) void renderCurrentView();
    input.focus();
  }
}

async function sendMessage() {
  const text = input.value.trim();
  if (!text) return;
  input.value = '';
  await sendText(text);
}

if (composerForm) composerForm.addEventListener('submit', (event) => { event.preventDefault(); sendMessage(); });
if (btnSend) btnSend.addEventListener('click', sendMessage);
input.addEventListener('keydown', (event) => {
  if (event.key === 'Enter') sendMessage();
});

/* ---------- Mini-pill: clique alterna o painel ---------- */
if (miniPill) {
  miniPill.addEventListener('click', togglePanel);
  miniPill.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); togglePanel(); }
  });
}

/* ---------- Nav: feedback visual ---------- */
document.querySelectorAll('.nav-item').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.nav-item').forEach((b) => b.classList.toggle('is-active', b === btn));
  });
});

/* ---------- Voz: escuta offline (Vosk, pt_BR) e fala ---------- */

let isListening = false;
let micStream = null;
let audioCtx = null;
let micSource = null;
let micProcessor = null;
let vadTap = null;

const STT_SAMPLE_RATE = 16000;

// VAD: detecta o fim da fala (pausa de ~2s) e envia sozinho
const vadLib = window.JarvisVAD ?? null;
let vad = null;
let vadFired = false;

// Preferência de voz (persistente)
let voiceEnabled = (localStorage.getItem('jarvis.voice') ?? localStorage.getItem('sexta-feira.voice')) !== 'off';

function renderSpeakerToggle() {
  btnSpeaker.classList.toggle('is-active', voiceEnabled);
  btnSpeaker.setAttribute('aria-pressed', String(voiceEnabled));
  iconSpeakerOn.hidden = !voiceEnabled;
  iconSpeakerOff.hidden = voiceEnabled;
}

btnSpeaker.addEventListener('click', () => {
  voiceEnabled = !voiceEnabled;
  localStorage.setItem('jarvis.voice', voiceEnabled ? 'on' : 'off');
  renderSpeakerToggle();
  if (!voiceEnabled) stopSpeaking();
});
if (btnPauseSpeech) {
  btnPauseSpeech.addEventListener('click', () => toggleSpeechPause());
  // estado inicial do botão: já vem `disabled` no HTML — sem tocar em let/const aqui (TDZ)
}

function setListening(active) {
  isListening = active;
  btnMic.classList.toggle('is-listening', active);
  btnMic.setAttribute('aria-pressed', String(active));
  listeningIndicator.hidden = !active;
  setStateLine(active ? 'ouvindo…' : 'JARVIS online. Aguardando comando.');
  if (active && window.JarvisEyePulse) window.JarvisEyePulse();
  // Avisa o processo principal (o wake word pausa/retoma com a escuta)
  if (api.stt?.setState) api.stt.setState(active).catch(() => {});
}

let piperHintShown = false;
let currentAudio = null; // <audio> da fala em curso — cancelar antes de começar outra

/* ---------- Orbe pulsando com a fala ---------- */
// window.__jarvisSpeechAmp (0..1) é lido pelo fx.js a cada frame.
// Caminho real (arquivo Fish/Piper): analisador de áudio mede a amplitude de verdade.
// Caminho speechSynthesis (vozes do sistema): não dá pra "ouvir" a fala —
// geramos um envelope sintético de sílaba pra dar a mesma sensação.

let speechAmpCtx = null;
let speechAmpRaf = 0;
let pulseMode = null;       // 'analyser' | 'synthetic' | null — com o que o orbe está pulsando
let pulseAnalyser = null;   // { analyser, buf } quando o medidor real está plugado
let currentSpeechPaused = false;
let synthTarget = 0.28;
let synthCur = 0;
let synthNextSwap = 0;

function writeSpeechAmp(v) {
  window.__jarvisSpeechAmp = Math.min(1, Math.max(0, v));
}

function stopSpeechAmplitude() {
  if (speechAmpRaf) cancelAnimationFrame(speechAmpRaf);
  speechAmpRaf = 0;
  pulseMode = null;
  pulseAnalyser = null;
  synthCur = 0;
  synthTarget = 0.28;
  synthNextSwap = 0;
  writeSpeechAmp(0);
}

/* Loop de amplitude sobre um <audio> já plugado (start e o RESUME usam a mesma coisa) */
function runAnalyserLoop() {
  if (!pulseAnalyser) return;
  const { analyser, buf } = pulseAnalyser;
  const loop = () => {
    speechAmpRaf = requestAnimationFrame(loop);
    analyser.getByteTimeDomainData(buf);
    let sum = 0;
    for (let i = 0; i < buf.length; i += 1) {
      const v = (buf[i] - 128) / 128;
      sum += v * v;
    }
    writeSpeechAmp(Math.sqrt(sum / buf.length) * 2.6); // ganho calibrado p/ voz falada
  };
  loop();
}

function startAnalyserPulse(audioEl) {
  // Retorna promise<boolean>: true se conseguiu plugar o medidor de verdade
  return (async () => {
    try {
      if (!speechAmpCtx) speechAmpCtx = new AudioContext();
      if (speechAmpCtx.state !== 'running') {
        await speechAmpCtx.resume().catch(() => {});
      }
      // Se o contexto não subiu, NÃO pluga o grafo (senão a fala sairia muda)
      if (speechAmpCtx.state !== 'running') return false;
      const source = speechAmpCtx.createMediaElementSource(audioEl); // uma vez por elemento
      const analyser = speechAmpCtx.createAnalyser();
      analyser.fftSize = 256;
      analyser.smoothingTimeConstant = 0.5;
      source.connect(analyser);
      analyser.connect(speechAmpCtx.destination);
      pulseMode = 'analyser';
      pulseAnalyser = { analyser, buf: new Uint8Array(analyser.fftSize) };
      runAnalyserLoop();
      return true;
    } catch (err) {
      console.error('Medidor de amplitude da fala indisponível:', err);
      return false;
    }
  })();
}

function startSyntheticPulse() {
  stopSpeechAmplitude();
  pulseMode = 'synthetic';
  const loop = (ms) => {
    speechAmpRaf = requestAnimationFrame(loop);
    if (ms >= synthNextSwap) {
      synthTarget = 0.16 + Math.random() * 0.62;
      synthNextSwap = ms + 90 + Math.random() * 140;
    }
    synthCur += (synthTarget - synthCur) * 0.22;
    writeSpeechAmp(synthCur + Math.random() * 0.06);
  };
  speechAmpRaf = requestAnimationFrame(loop);
}

/* ---------- Pausar / retomar a fala ---------- */

function isSpeechActive() {
  if (currentAudio) return !currentAudio.ended;
  if (window.speechSynthesis) {
    return Boolean(speechSynthesis.speaking || speechSynthesis.pending || speechSynthesis.paused);
  }
  return false;
}

function updatePauseButton() {
  if (!btnPauseSpeech) return;
  const active = isSpeechActive() || currentSpeechPaused;
  btnPauseSpeech.disabled = !active;
  btnPauseSpeech.setAttribute('aria-pressed', String(currentSpeechPaused));
  btnPauseSpeech.title = currentSpeechPaused ? 'Retomar a fala (Espaço)' : 'Pausar a fala (Espaço)';
  if (iconPause) iconPause.hidden = currentSpeechPaused;
  if (iconResume) iconResume.hidden = !currentSpeechPaused;
}

/* Silencia o orbe e o microfone visual, mas MANTÉM a fala pausável/retomável */
function pauseSpeech() {
  if (currentSpeechPaused || !isSpeechActive()) return false;
  let paused = false;
  if (window.speechSynthesis) {
    try {
      if (speechSynthesis.speaking || speechSynthesis.pending) {
        speechSynthesis.pause();
        paused = true;
      }
    } catch { /* motor indisponível */ }
  }
  if (currentAudio && !currentAudio.paused) {
    try {
      currentAudio.pause();
      paused = true;
    } catch { /* já parado */ }
  }
  if (!paused) return false;
  if (speechAmpRaf) cancelAnimationFrame(speechAmpRaf);
  speechAmpRaf = 0;
  synthCur = 0;
  writeSpeechAmp(0);
  currentSpeechPaused = true;
  btnMic.classList.remove('is-speaking');
  setStateLine('Fala pausada — Espaço ou o botão retomam.');
  updatePauseButton();
  return true;
}

async function resumeSpeech() {
  if (!currentSpeechPaused) return false;
  let resumed = false;
  if (window.speechSynthesis && speechSynthesis.paused) {
    try {
      speechSynthesis.resume();
      resumed = true;
      // O Chromium às vezes "retoma" em silêncio (bug conhecido): se o motor não
      // voltar a falar de verdade, resetamos a UI em vez de ficar preso em "pausado".
      setTimeout(() => {
        if (!currentSpeechPaused) return;
        const engineAlive = speechSynthesis.speaking || speechSynthesis.pending || speechSynthesis.paused;
        if (!engineAlive) {
          currentSpeechPaused = false;
          stopSpeechAmplitude();
          btnMic.classList.remove('is-speaking');
          setStateLine('JARVIS online. Aguardando comando.');
          updatePauseButton();
        }
      }, 750);
    } catch { /* motor indisponível */ }
  }
  if (currentAudio && currentAudio.paused) {
    try {
      await currentAudio.play(); // resolve na primeira frame de áudio — a retomada é imediata
      resumed = true;
    } catch (err) {
      console.error('Não consegui retomar o áudio:', err);
      resumed = false;
    }
  }
  if (!resumed) {
    setStateLine('Não consegui retomar — aperte o microfone ou fale de novo.');
    updatePauseButton();
    return false;
  }
  currentSpeechPaused = false;
  if (pulseMode === 'analyser' && pulseAnalyser) runAnalyserLoop();
  else if (pulseMode === 'synthetic') startSyntheticPulse();
  btnMic.classList.add('is-speaking');
  setStateLine('falando…');
  updatePauseButton();
  return true;
}

async function toggleSpeechPause() {
  if (currentSpeechPaused) return resumeSpeech();
  return pauseSpeech();
}

function stopSpeaking() {
  if (window.speechSynthesis) speechSynthesis.cancel();
  stopSpeechAmplitude();
  currentSpeechPaused = false;
  if (currentAudio) {
    try {
      currentAudio.pause();
      currentAudio.src = '';
      currentAudio.load();
    } catch { /* já parado */ }
    currentAudio = null;
  }
  btnMic.classList.remove('is-speaking');
  updatePauseButton();
  try { api.voice?.speaking?.(false); } catch { /* ignore */ }
}

async function speak(text) {
  if (!voiceEnabled) {
    setStateLine('JARVIS online. Aguardando comando.');
    return;
  }

  // Nunca duas falas por cima: interrompe o que estiver tocando
  stopSpeaking();
  setStateLine('falando…');
  updatePauseButton();
  if (window.JarvisEyePulse) window.JarvisEyePulse();

  // 1) Vozes do sistema via speechSynthesis (se houver, ex.: espeak-ng instalado)
  const voices = window.speechSynthesis ? speechSynthesis.getVoices() : [];
  const ptVoice = voices.find((v) => /pt[-_]BR/i.test(v.lang)) || voices.find((v) => /^pt/i.test(v.lang));
  if (ptVoice) {
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = 'pt-BR';
    utterance.voice = ptVoice;
    utterance.rate = 1.02;
    btnMic.classList.add('is-speaking');
    startSyntheticPulse();
    const done = () => {
      stopSpeechAmplitude();
      btnMic.classList.remove('is-speaking');
      setStateLine('JARVIS online. Aguardando comando.');
      updatePauseButton();
      try { api.voice?.speaking?.(false); } catch { /* ignore */ }
    };
    utterance.onend = done;
    utterance.onerror = done;
    try { api.voice?.speaking?.(true); } catch { /* ignore */ }
    speechSynthesis.speak(utterance);
    updatePauseButton();
    return;
  }

  // 2) Voz via dispatcher: Fish (se FISH_API_KEY) → Piper (offline) — sem vozes no sistema
  if (!api.voice) {
    setStateLine('JARVIS online. Aguardando comando.');
    return;
  }
  try {
    const status = await api.voice.status();
    if (!status?.available) {
      if (!piperHintShown) {
        piperHintShown = true;
        addMessage('system', 'Sem voz disponível: defina FISH_API_KEY no .env (Fish Audio) ou rode packaging/install-piper.sh (offline).');
      }
      setStateLine('JARVIS online. Aguardando comando.');
      return;
    }
    const { file } = await api.voice.say(text);
    const audio = new Audio(`file://${file}`);
    const pulsePlugged = await startAnalyserPulse(audio);
    if (!pulsePlugged) startSyntheticPulse();
    currentAudio = audio;
    btnMic.classList.add('is-speaking');
    try { api.voice?.speaking?.(true); } catch { /* ignore */ }
    audio.onended = () => {
      if (currentAudio === audio) currentAudio = null;
      stopSpeechAmplitude();
      btnMic.classList.remove('is-speaking');
      setStateLine('JARVIS online. Aguardando comando.');
      updatePauseButton();
      try { api.voice?.speaking?.(false); } catch { /* ignore */ }
    };
    audio.onerror = () => {
      stopSpeechAmplitude();
      btnMic.classList.remove('is-speaking');
      setStateLine('JARVIS online. Aguardando comando.');
      updatePauseButton();
      try { api.voice?.speaking?.(false); } catch { /* ignore */ }
    };
    await audio.play();
    updatePauseButton();
  } catch (err) {
    btnMic.classList.remove('is-speaking');
    setStateLine('JARVIS online. Aguardando comando.');
    updatePauseButton();
    try { api.voice?.speaking?.(false); } catch { /* ignore */ }
    console.error('Falha na síntese de fala:', err);
  }
}

function floatTo16BitPCM(float32) {
  const buffer = new ArrayBuffer(float32.length * 2);
  const view = new DataView(buffer);
  for (let i = 0; i < float32.length; i++) {
    const s = Math.max(-1, Math.min(1, float32[i]));
    view.setInt16(i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  return new Uint8Array(buffer);
}

async function startListening() {
  if (!api.stt) {
    addMessage('system', 'Escuta não conectada nesta sessão.');
    return;
  }
  if (levelBarFill) levelBarFill.style.width = '0%';

  const status = await api.stt.status().catch(() => null);
  if (!status?.available) {
    addMessage('system', 'Escuta offline não instalada. Rode uma vez: packaging/install-whisper.sh');
    return;
  }

  try {
    await api.stt.start();
  } catch (err) {
    addMessage('system', `Não consegui iniciar a escuta: ${err?.message ?? err}`);
    return;
  }

  try {
    // Constraints de voz estilo conferência: cancela eco, suprime ruído de
    // fundo e normaliza o ganho — importante em microfones analógicos muito sensíveis
    micStream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
        channelCount: 1,
      },
    });
  } catch {
    addMessage('system', 'Sem permissão para o microfone. Autorize nas configurações.');
    try { await api.stt.stop(); } catch { /* recognizer órfão é inofensivo */ }
    return;
  }

  audioCtx = new AudioContext({ sampleRate: STT_SAMPLE_RATE });
  micSource = audioCtx.createMediaStreamSource(micStream);
  // Cadeia anti-ruído SEM perder volume da voz:
  // 1) highpass ~90 Hz — remove ronco/hum de rede elétrica e ventilador sem tocar no corpo da voz
  const highpass = audioCtx.createBiquadFilter();
  highpass.type = 'highpass';
  highpass.frequency.value = noiseCfg.highpassHz;
  highpass.Q.value = 0.707;
  // 2) compressor — suaviza picos e realça vozes mais baixas (AGC do Chromium já faz parte,
  //    mas o compressor mantém o nível estável o suficiente para o VAD e para o Whisper)
  const compressor = audioCtx.createDynamicsCompressor();
  compressor.threshold.value = noiseCfg.compressorThreshold;
  compressor.knee.value = 18;
  compressor.ratio.value = noiseCfg.compressorRatio;
  compressor.attack.value = 0.004;
  compressor.release.value = 0.18;
  micSource.connect(highpass);
  highpass.connect(compressor);
  micProcessor = audioCtx.createScriptProcessor(4096, 1, 1);
  compressor.connect(micProcessor); // STT: sinal nivelado — bom p/ o whisper
  micProcessor.connect(audioCtx.destination); // saída é silêncio (não escrevemos no buffer de saída)
  // Tap PRÉ-compressor só para o VAD/barra de nível:
  // o compressor nivela fan e voz ao mesmo volume — o VAD ficaria cego.
  vadTap = audioCtx.createScriptProcessor(4096, 1, 1);
  highpass.connect(vadTap);
  vadTap.connect(audioCtx.destination);

  // VAD novo a cada sessão de escuta
  // Endpoint rápido (~700ms) após silêncio: corta logo e manda transcrever
  vad = vadLib ? vadLib.createVAD({
    frameMs: 256,
    hangMs: noiseCfg.vadHangMs,
    minSpeechMs: noiseCfg.vadMinSpeechMs,
    noSpeechTimeoutMs: noiseCfg.noSpeechTimeoutMs,
    floor: noiseCfg.vadFloor,
    noiseMinFactor: noiseCfg.vadNoiseFactor,
    floorMinFactor: noiseCfg.vadFloorFactor,
  }) : null;
  vadFired = false;
  if (listeningText) listeningText.textContent = 'ouvindo… (F9 para parar)';

  micProcessor.onaudioprocess = (event) => {
    if (!isListening) return;
    const input32 = event.inputBuffer.getChannelData(0);
    const pcm = floatTo16BitPCM(input32);
    api.stt.chunk(pcm); // fire-and-forget
  };

  vadTap.onaudioprocess = (event) => {
    if (!isListening) return;
    const input32 = event.inputBuffer.getChannelData(0);

    const level = vadLib ? vadLib.rmsOf(input32) : 0;
    if (levelBarFill) {
      levelBarFill.style.width = `${Math.min(100, Math.round(level * 3200))}%`;
    }

    if (vad && !vadFired) {
      const state = vad.frame(level, performance.now());
      if (state === 'endpoint' || state === 'timeout' || state === 'max') {
        vadFired = true;
        if (state === 'endpoint' && listeningText) {
          listeningText.textContent = 'entendi, já ouvi — deixa eu pensar…';
        }
        stopListening();
      }
    }
  };

  setListening(true);
}

async function stopListening() {
  setListening(false);
  setStateLine('Processando…');

  try { micProcessor?.disconnect(); } catch { /* já desconectado */ }
  try { vadTap?.disconnect(); } catch { /* já desconectado */ }
  try { micSource?.disconnect(); } catch { /* já desconectado */ }
  micProcessor = null;
  vadTap = null;
  micSource = null;
  micStream?.getTracks().forEach((track) => track.stop());
  micStream = null;
  if (audioCtx) {
    try { await audioCtx.close(); } catch { /* contexto já fechado */ }
    audioCtx = null;
  }

  let text = '';
  try {
    const result = await api.stt.stop();
    text = String(result?.text ?? '').trim();
    lastTranscriptConfidence = typeof result?.confidence === 'number' ? result.confidence : undefined;
  } catch (err) {
    lastTranscriptConfidence = undefined;
    addMessage('system', `Falha ao finalizar a escuta: ${err?.message ?? err}`);
  }

  if (text) sendText(text);
  else addMessage('system', 'Não ouvi nada. Tente de novo.');
}

function toggleListening() {
  if (isListening) {
    stopListening();
    return;
  }
  stopSpeaking(); // interrompe a fala dela — sua pergunta fura a fila
  startListening();
}

btnMic.addEventListener('click', toggleListening);
if (btnCollapse) btnCollapse.addEventListener('click', collapsePanel);
if (btnClose) btnClose.addEventListener('click', () => api.close());

// Atalho global (F9 por padrão, SEXTA_FEIRA_HOTKEY no .env): mesma ação do botão — ALTERNA
if (api.onVoiceToggle) {
  api.onVoiceToggle(() => toggleListening());
}

// Wake word ("hey jarvis"): SÓ abre a escuta — nunca fecha; ignorado se já estiver ouvindo
if (api.onVoiceWake) {
  api.onVoiceWake(() => {
    if (isListening) return;
    stopSpeaking(); // interrompe a fala do Jarvis — sua voz fura a fila
    startListening();
  });
}

/* ---------- Views / Store (tarefas, lembretes, hábitos) ---------- */

const viewPanel = document.getElementById('view-panel');
const navItems = Array.from(document.querySelectorAll('.nav-item[data-view]'));
const chatEl = document.getElementById('conversation');
const composerEl = document.getElementById('composer');
const hintEl = document.querySelector('.hint');
const greetEl = document.querySelector('.greeting');
const listenEl = document.getElementById('listening-indicator');
let currentView = 'home';

function setMainVisible(visible) {
  if (greetEl) greetEl.hidden = !visible;
  if (chatEl) chatEl.hidden = !visible;
  if (composerEl) composerEl.hidden = !visible;
  if (hintEl) hintEl.hidden = !visible;
  if (listenEl) listenEl.hidden = visible ? listenEl.hidden : true;
}

function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function fmtWhen(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return escapeHtml(iso);
  return d.toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });
}

async function refreshStoreBadges() {
  if (!api.store?.summary) return;
  try {
    const s = await api.store.summary();
    const setBadge = (view, text, zero) => {
      const btn = navItems.find((n) => n.dataset.view === view);
      const badge = btn?.querySelector('.badge');
      if (!badge) return;
      badge.textContent = text;
      badge.classList.toggle('badge-zero', !!zero);
    };
    setBadge('tarefas', String(s.tasks ?? 0), (s.tasks ?? 0) === 0);
    setBadge('lembretes', String(s.reminders ?? 0), (s.reminders ?? 0) === 0);
    setBadge('habitos', String(s.habits ?? 0), (s.habits ?? 0) === 0);
    const remWidget = document.querySelector('.reminders-widget');
    if (remWidget) {
      const big = remWidget.querySelector('.widget-big');
      const hint = remWidget.querySelector('.widget-hint');
      if (big) big.textContent = String(s.reminders ?? 0);
      if (hint) hint.textContent = (s.reminders ?? 0) ? 'Pendentes' : 'Nenhum pendente';
    }
  } catch (err) {
    console.error('Falha ao atualizar badges do store:', err);
  }
}

function renderList(items, emptyText, renderItem) {
  if (!items.length) return `<p class="view-empty">${escapeHtml(emptyText)}</p>`;
  return `<ul class="view-list">${items.map(renderItem).join('')}</ul>`;
}

async function renderTasksView() {
  const items = await api.store.tasks.list({ includeDone: false });
  viewPanel.innerHTML = `
    <div class="view-head"><h2>Tarefas</h2><p>Lista local do Jarvis</p></div>
    <form id="task-form" class="view-form view-form-col">
      <input id="task-title" type="text" placeholder="Nome da tarefa..." maxlength="200" required />
      <div class="view-form-row">
        <label class="view-field"><span>Até</span><input id="task-due" type="date" /></label>
        <label class="view-field"><span>Alerta</span><input id="task-alert" type="time" /></label>
        <label class="view-field"><span>Janela (min)</span><input id="task-window" type="number" min="1" max="180" value="15" /></label>
      </div>
      <label class="view-check"><input id="task-is-habit" type="checkbox" /> Transformar em hábito (vai para Hábitos com streak)</label>
      <button type="submit">Adicionar</button>
    </form>
    ${renderList(items, 'Nenhuma tarefa pendente.', (t) => `
      <li class="view-item">
        <label><input type="checkbox" data-action="task-done" data-id="${escapeHtml(t.id)}" /> <span><strong>${escapeHtml(t.title)}</strong><div class="view-meta">${t.dueAt ? `Até ${fmtWhen(t.dueAt)}` : 'Sem data'}${t.alertTime ? ` · alerta ${escapeHtml(t.alertTime)} (${escapeHtml(String(t.alertWindowMinutes || 15))} min)` : ''}</div></span></label>
        <div class="view-actions">
          <button data-action="task-to-habit" data-id="${escapeHtml(t.id)}" title="Transformar em hábito">↻</button>
          <button class="view-del" data-action="task-del" data-id="${escapeHtml(t.id)}" title="Remover">×</button>
        </div>
      </li>`)}
  `;
  viewPanel.querySelector('#task-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const title = viewPanel.querySelector('#task-title')?.value?.trim();
    const due = viewPanel.querySelector('#task-due')?.value;
    const alertTime = viewPanel.querySelector('#task-alert')?.value;
    const alertWindowMinutes = Number(viewPanel.querySelector('#task-window')?.value || 15);
    const isHabit = viewPanel.querySelector('#task-is-habit')?.checked;
    if (!title) return;
    const dueAt = due ? new Date(`${due}T12:00:00`).toISOString() : null;
    if (isHabit) {
      await api.store.habits.add(title, { startAt: dueAt || new Date().toISOString(), alertTime, alertWindowMinutes, schedule: alertTime ? `diário ${alertTime}` : null });
    } else {
      await api.store.tasks.add(title, { dueAt, alertTime, alertWindowMinutes });
    }
    await refreshStoreBadges();
    await renderTasksView();
  });
  viewPanel.querySelectorAll('[data-action="task-done"]').forEach((el) => el.addEventListener('change', async () => {
    await api.store.tasks.complete(el.dataset.id);
    await refreshStoreBadges();
    await renderTasksView();
  }));
  viewPanel.querySelectorAll('[data-action="task-to-habit"]').forEach((el) => el.addEventListener('click', async () => {
    await api.store.tasks.convertToHabit(el.dataset.id);
    await refreshStoreBadges();
    await renderTasksView();
  }));
  viewPanel.querySelectorAll('[data-action="task-del"]').forEach((el) => el.addEventListener('click', async () => {
    await api.store.tasks.remove(el.dataset.id);
    await refreshStoreBadges();
    await renderTasksView();
  }));
}

async function renderRemindersView() {
  const items = await api.store.reminders.list({ includeFired: false });
  viewPanel.innerHTML = `
    <div class="view-head"><h2>Lembretes</h2><p>Avisos locais do Jarvis</p></div>
    <form id="rem-form" class="view-form view-form-col">
      <input id="rem-title" type="text" placeholder="Lembrete..." maxlength="200" required />
      <div class="view-form-row">
        <label class="view-field"><span>Quando</span><input id="rem-at" type="datetime-local" required /></label>
      </div>
      <button type="submit">Adicionar</button>
    </form>
    ${renderList(items, 'Nenhum lembrete pendente.', (r) => `
      <li class="view-item">
        <div><strong>${escapeHtml(r.title)}</strong><div class="view-meta">${fmtWhen(r.at)}</div></div>
        <button class="view-del" data-action="rem-del" data-id="${escapeHtml(r.id)}" title="Remover">×</button>
      </li>`)}
  `;
  viewPanel.querySelector('#rem-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const title = viewPanel.querySelector('#rem-title')?.value?.trim();
    const at = viewPanel.querySelector('#rem-at')?.value;
    if (!title || !at) return;
    await api.store.reminders.add(title, new Date(at).toISOString());
    await refreshStoreBadges();
    await renderRemindersView();
  });
  viewPanel.querySelectorAll('[data-action="rem-del"]').forEach((el) => el.addEventListener('click', async () => {
    await api.store.reminders.remove(el.dataset.id);
    await refreshStoreBadges();
    await renderRemindersView();
  }));
}

async function renderHabitsView() {
  const items = await api.store.habits.list({ includeInactive: false });
  viewPanel.innerHTML = `
    <div class="view-head"><h2>Hábitos</h2><p>Acompanhamento local do Jarvis</p></div>
    <form id="habit-form" class="view-form view-form-col">
      <input id="habit-title" type="text" placeholder="Nome do hábito..." maxlength="200" required />
      <div class="view-form-row">
        <label class="view-field"><span>Início</span><input id="habit-start" type="date" /></label>
        <label class="view-field"><span>Alerta</span><input id="habit-alert" type="time" /></label>
        <label class="view-field"><span>Janela (min)</span><input id="habit-window" type="number" min="1" max="180" value="15" /></label>
      </div>
      <button type="submit">Adicionar</button>
    </form>
    ${renderList(items, 'Nenhum hábito ativo.', (h) => `
      <li class="view-item">
        <div><strong>${escapeHtml(h.title)}</strong><div class="view-meta">Início: ${fmtWhen(h.startAt || h.createdAt)} · Streak: ${escapeHtml(String(h.streak || 0))}x${h.alertTime ? ` · alerta ${escapeHtml(h.alertTime)} (${escapeHtml(String(h.alertWindowMinutes || 15))} min)` : ''}${h.lastDoneAt ? ` · último: ${fmtWhen(h.lastDoneAt)}` : ''}</div></div>
        <div class="view-actions">
          <button data-action="habit-done" data-id="${escapeHtml(h.id)}" title="Marcar feito hoje">✓</button>
          <button class="view-del" data-action="habit-del" data-id="${escapeHtml(h.id)}" title="Remover">×</button>
        </div>
      </li>`)}
  `;
  viewPanel.querySelector('#habit-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const title = viewPanel.querySelector('#habit-title')?.value?.trim();
    const start = viewPanel.querySelector('#habit-start')?.value;
    const alertTime = viewPanel.querySelector('#habit-alert')?.value;
    const alertWindowMinutes = Number(viewPanel.querySelector('#habit-window')?.value || 15);
    if (!title) return;
    await api.store.habits.add(title, { startAt: start ? new Date(`${start}T12:00:00`).toISOString() : null, alertTime, alertWindowMinutes, schedule: alertTime ? `diário ${alertTime}` : null });
    await refreshStoreBadges();
    await renderHabitsView();
  });
  viewPanel.querySelectorAll('[data-action="habit-done"]').forEach((el) => el.addEventListener('click', async () => {
    await api.store.habits.complete(el.dataset.id);
    await refreshStoreBadges();
    await renderHabitsView();
  }));
  viewPanel.querySelectorAll('[data-action="habit-del"]').forEach((el) => el.addEventListener('click', async () => {
    await api.store.habits.remove(el.dataset.id);
    await refreshStoreBadges();
    await renderHabitsView();
  }));
}
async function renderAgendaView() {
  viewPanel.innerHTML = `
    <div class="view-head"><h2>Agenda</h2><p>Integração com Google Agenda</p></div>
    <p class="view-empty">Integração com Google Agenda entra no passo 3b. Por enquanto, use tarefas e lembretes locais.</p>
  `;
}

async function renderCurrentView() {
  if (!viewPanel) return;
  if (currentView === 'tarefas') return renderTasksView();
  if (currentView === 'lembretes') return renderRemindersView();
  if (currentView === 'habitos') return renderHabitsView();
  if (currentView === 'agenda') return renderAgendaView();
  viewPanel.hidden = true;
  viewPanel.innerHTML = '';
  setMainVisible(true);
}

async function switchView(view) {
  currentView = view;
  navItems.forEach((btn) => btn.classList.toggle('is-active', btn.dataset.view === view));
  const isStoreView = ['tarefas', 'lembretes', 'habitos', 'agenda'].includes(view);
  if (isStoreView) {
    setMainVisible(false);
    viewPanel.hidden = false;
    await renderCurrentView();
  } else {
    viewPanel.hidden = true;
    viewPanel.innerHTML = '';
    setMainVisible(true);
  }
}

navItems.forEach((btn) => {
  btn.addEventListener('click', () => { void switchView(btn.dataset.view); });
});

void refreshStoreBadges();
setInterval(refreshStoreBadges, 30000);

/* ---------- Alertas de tarefas/hábitos ---------- */
if (api.onAlert) {
  api.onAlert((data) => {
    const text = String(data?.text || '').trim();
    if (!text) return;
    addMessage('assistant', `⏰ ${text}`, 'alert');
    speak(text);
  });
}

/* ---------- Estado inicial ---------- */

renderSpeakerToggle();
conversation.innerHTML = EMPTY_STATE_HTML;
input.focus();
