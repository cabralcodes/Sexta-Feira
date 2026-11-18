'use strict';

// Sexta-Feira — renderer (lógica da UI)
// Voz: push-to-talk via botão-orbe (STT offline faster-whisper ou Groq) e fala
// via speechSynthesis (com fallback para o Piper offline).

const api = window.sextaFeira ?? {
  minimize: () => {},
  close: () => {},
  toggleAlwaysOnTop: () => {},
  sendMessage: null,
  onVoiceToggle: null,
  voice: null,
  stt: null,
  music: null,
  platform: 'unknown',
};

const conversation = document.getElementById('conversation');
const input = document.getElementById('input-message');
const btnMic = document.getElementById('btn-mic');
const btnSpeaker = document.getElementById('btn-speaker');
const iconSpeakerOn = document.getElementById('icon-speaker-on');
const iconSpeakerOff = document.getElementById('icon-speaker-off');
const btnClose = document.getElementById('btn-close');
const listeningIndicator = document.getElementById('listening-indicator');
const listeningText = document.getElementById('listening-text');
const levelBarFill = document.getElementById('level-bar-fill');
const stateLine = document.getElementById('state-line');
const responseArea = document.getElementById('response-area');
const btnCommand = document.getElementById('btn-command');
const btnMusic = document.getElementById('btn-music');
const commandPanel = document.getElementById('command-panel');
const btnChat = document.getElementById('btn-chat');
const conversationOverlay = document.getElementById('conversation-overlay');
const btnCloseOverlay = document.getElementById('btn-close-overlay');
const clockEl = document.getElementById('clock');
const dateEl = document.getElementById('date');

const EMPTY_STATE_HTML = `
  <div class="empty-state">
    <svg viewBox="0 0 32 32" aria-hidden="true">
      <circle cx="16" cy="16" r="13" fill="none" stroke="currentColor" stroke-width="1.6"/>
      <circle cx="16" cy="16" r="5.5" fill="currentColor"/>
    </svg>
    <p>Olá. Eu sou a <strong>Sexta-Feira</strong>, sua assistente pessoal.<br>
    Pergunte horas, clima e previsão — ou toque na orbe e fale.</p>
  </div>`;

let isBusy = false;

function setStateLine(text) {
  if (stateLine) stateLine.textContent = text;
}

function setResponse(text) {
  if (responseArea) responseArea.textContent = text;
}

// Função pública para plugar a IA (hoje usa o cérebro via IPC; depois pode virar qualquer API)
async function sendToAI(text) {
  if (api.sendMessage) return api.sendMessage(text);
  return { reply: '(sem backend de IA conectado)', via: 'error' };
}
window.sendToAI = sendToAI;

function toggleCommandPanel(force) {
  if (!commandPanel || !btnCommand) return;
  const show = force !== undefined ? force : commandPanel.hidden;
  commandPanel.hidden = !show;
  btnCommand.setAttribute('aria-pressed', String(show));
}

if (btnCommand) {
  btnCommand.addEventListener('click', () => toggleCommandPanel());
}

function toggleConversation(force) {
  if (!conversationOverlay) return;
  const show = force !== undefined ? force : conversationOverlay.hidden;
  conversationOverlay.hidden = !show;
  btnChat?.setAttribute('aria-pressed', String(show));
  btnChat?.classList.toggle('is-active', show);
}

if (btnChat) btnChat.addEventListener('click', () => toggleConversation());
if (btnCloseOverlay) btnCloseOverlay.addEventListener('click', () => toggleConversation(false));

// Botão de música: tocar/pausar no player MPRIS (Spotify, Firefox, Chromium…)
if (btnMusic && api.music) {
  btnMusic.addEventListener('click', async () => {
    try {
      const result = await api.music.toggle();
      addMessage('assistant', result, 'local');
      speak(result);
    } catch (err) {
      addMessage('assistant', `Não consegui controlar a música agora: ${err?.message ?? err}`, 'error');
    }
  });
}
window.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') toggleConversation(false);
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
  clockEl.textContent = now.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
  dateEl.textContent = now.toLocaleDateString('pt-BR', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  });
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
  setResponse('Processando…');

  const thinking = addThinkingBubble();
  if (window.SextaEyePulse) window.SextaEyePulse();
  try {
    const result = await sendToAI(text);
    thinking.remove();
    const replyText = result?.reply ?? '(sem resposta)';
    addMessage('assistant', replyText, result?.via);
    setResponse(replyText);
    speak(replyText);
  } catch (err) {
    thinking.remove();
    console.error('Falha ao falar com o cérebro:', err);
    addMessage('assistant', 'Tive um problema ao pensar agora. Tente de novo.', 'error');
    setResponse('Falha ao processar a sua pergunta. Veja os detalhes na conversa.');
  } finally {
    isBusy = false;
    btnMic.classList.remove('is-busy');
    if (!voiceEnabled) setStateLine('SEXTA-FEIRA online. Aguardando comando.');
    input.focus();
  }
}

async function sendMessage() {
  const text = input.value.trim();
  if (!text) return;
  input.value = '';
  await sendText(text);
}

input.addEventListener('keydown', (event) => {
  if (event.key === 'Enter') sendMessage();
});

/* ---------- Voz: escuta offline (Vosk, pt_BR) e fala ---------- */

let isListening = false;
let micStream = null;
let audioCtx = null;
let micSource = null;
let micProcessor = null;

const STT_SAMPLE_RATE = 16000;

// VAD: detecta o fim da fala (pausa de ~2s) e envia sozinho
const vadLib = window.SextaVAD ?? null;
let vad = null;
let vadFired = false;

// Preferência de voz (persistente)
let voiceEnabled = localStorage.getItem('sexta-feira.voice') !== 'off';

function renderSpeakerToggle() {
  btnSpeaker.classList.toggle('is-active', voiceEnabled);
  btnSpeaker.setAttribute('aria-pressed', String(voiceEnabled));
  iconSpeakerOn.hidden = !voiceEnabled;
  iconSpeakerOff.hidden = voiceEnabled;
}

btnSpeaker.addEventListener('click', () => {
  voiceEnabled = !voiceEnabled;
  localStorage.setItem('sexta-feira.voice', voiceEnabled ? 'on' : 'off');
  renderSpeakerToggle();
  if (!voiceEnabled) stopSpeaking();
});

function setListening(active) {
  isListening = active;
  btnMic.classList.toggle('is-listening', active);
  btnMic.setAttribute('aria-pressed', String(active));
  listeningIndicator.hidden = !active;
  setStateLine(active ? 'ouvindo…' : 'SEXTA-FEIRA online. Aguardando comando.');
  if (active && window.SextaEyePulse) window.SextaEyePulse();
}

let piperHintShown = false;
let currentAudio = null; // <audio> da fala em curso — cancelar antes de começar outra

function stopSpeaking() {
  if (window.speechSynthesis) speechSynthesis.cancel();
  if (currentAudio) {
    try {
      currentAudio.pause();
      currentAudio.src = '';
      currentAudio.load();
    } catch { /* já parado */ }
    currentAudio = null;
  }
  btnMic.classList.remove('is-speaking');
}

async function speak(text) {
  if (!voiceEnabled) {
    setStateLine('SEXTA-FEIRA online. Aguardando comando.');
    return;
  }

  // Nunca duas falas por cima: interrompe o que estiver tocando
  stopSpeaking();
  setStateLine('falando…');
  if (window.SextaEyePulse) window.SextaEyePulse();

  // 1) Vozes do sistema via speechSynthesis (se houver, ex.: espeak-ng instalado)
  const voices = window.speechSynthesis ? speechSynthesis.getVoices() : [];
  const ptVoice = voices.find((v) => /pt[-_]BR/i.test(v.lang)) || voices.find((v) => /^pt/i.test(v.lang));
  if (ptVoice) {
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = 'pt-BR';
    utterance.voice = ptVoice;
    utterance.rate = 1.02;
    btnMic.classList.add('is-speaking');
    const done = () => {
      btnMic.classList.remove('is-speaking');
      setStateLine('SEXTA-FEIRA online. Aguardando comando.');
    };
    utterance.onend = done;
    utterance.onerror = done;
    speechSynthesis.speak(utterance);
    return;
  }

  // 2) Voz via dispatcher: Fish (se FISH_API_KEY) → Piper (offline) — sem vozes no sistema
  if (!api.voice) {
    setStateLine('SEXTA-FEIRA online. Aguardando comando.');
    return;
  }
  try {
    const status = await api.voice.status();
    if (!status?.available) {
      if (!piperHintShown) {
        piperHintShown = true;
        addMessage('system', 'Sem voz disponível: defina FISH_API_KEY no .env (Fish Audio) ou rode packaging/install-piper.sh (offline).');
      }
      setStateLine('SEXTA-FEIRA online. Aguardando comando.');
      return;
    }
    const { file } = await api.voice.say(text);
    const audio = new Audio(`file://${file}`);
    currentAudio = audio;
    btnMic.classList.add('is-speaking');
    audio.onended = () => {
      if (currentAudio === audio) currentAudio = null;
      btnMic.classList.remove('is-speaking');
      setStateLine('SEXTA-FEIRA online. Aguardando comando.');
    };
    audio.onerror = () => {
      btnMic.classList.remove('is-speaking');
      setStateLine('SEXTA-FEIRA online. Aguardando comando.');
    };
    await audio.play();
  } catch (err) {
    btnMic.classList.remove('is-speaking');
    setStateLine('SEXTA-FEIRA online. Aguardando comando.');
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
  micProcessor = audioCtx.createScriptProcessor(4096, 1, 1);
  micSource.connect(micProcessor);
  micProcessor.connect(audioCtx.destination); // saída é silêncio (não escrevemos no buffer de saída)

  // VAD novo a cada sessão de escuta
  vad = vadLib ? vadLib.createVAD({ frameMs: 256, hangMs: 1300 }) : null;
  vadFired = false;
  if (listeningText) listeningText.textContent = 'ouvindo… (F9 para parar)';

  micProcessor.onaudioprocess = (event) => {
    if (!isListening) return;
    const input32 = event.inputBuffer.getChannelData(0);
    const pcm = floatTo16BitPCM(input32);
    api.stt.chunk(pcm); // fire-and-forget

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
  try { micSource?.disconnect(); } catch { /* já desconectado */ }
  micProcessor = null;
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
  } catch (err) {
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

// Atalho global (F9 por padrão, SEXTA_FEIRA_HOTKEY no .env): mesma ação do botão
if (api.onVoiceToggle) {
  api.onVoiceToggle(() => toggleListening());
}

/* ---------- Controles da janela (fullscreen: só fechar) ---------- */

btnClose.addEventListener('click', () => api.close());

/* ---------- Estado inicial ---------- */

renderSpeakerToggle();
conversation.innerHTML = EMPTY_STATE_HTML;
input.focus();
