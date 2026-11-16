'use strict';

// Sexta-Feira — renderer (lógica da UI)
// Voz: push-to-talk via SpeechRecognition (pt-BR) + fala via speechSynthesis
// (com fallback para o Piper offline, se instalado).

const api = window.sextaFeira ?? {
  minimize: () => {},
  close: () => {},
  toggleAlwaysOnTop: () => {},
  sendMessage: null,
  voice: null,
  platform: 'unknown',
};

const conversation = document.getElementById('conversation');
const input = document.getElementById('input-message');
const btnSend = document.getElementById('btn-send');
const btnMic = document.getElementById('btn-mic');
const btnPin = document.getElementById('btn-pin');
const btnSpeaker = document.getElementById('btn-speaker');
const iconSpeakerOn = document.getElementById('icon-speaker-on');
const iconSpeakerOff = document.getElementById('icon-speaker-off');
const btnMinimize = document.getElementById('btn-minimize');
const btnClose = document.getElementById('btn-close');
const listeningIndicator = document.getElementById('listening-indicator');
const clockEl = document.getElementById('clock');
const dateEl = document.getElementById('date');

const EMPTY_STATE_HTML = `
  <div class="empty-state">
    <svg viewBox="0 0 32 32" aria-hidden="true">
      <circle cx="16" cy="16" r="13" fill="none" stroke="currentColor" stroke-width="1.6"/>
      <circle cx="16" cy="16" r="5.5" fill="currentColor"/>
    </svg>
    <p>Olá. Eu sou a <strong>Sexta-Feira</strong>, sua assistente pessoal.<br>
    Pergunte pelas horas, a data, o clima — ou toque no microfone e fale.</p>
  </div>`;

let isBusy = false;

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
  btnSend.disabled = true;

  const thinking = addThinkingBubble();
  try {
    const result = api.sendMessage
      ? await api.sendMessage(text)
      : { reply: 'Cérebro não conectado nesta sessão.', via: 'error' };
    thinking.remove();
    const replyText = result?.reply ?? '(sem resposta)';
    addMessage('assistant', replyText, result?.via);
    speak(replyText);
  } catch (err) {
    thinking.remove();
    console.error('Falha ao falar com o cérebro:', err);
    addMessage('assistant', 'Tive um problema ao pensar agora. Tente de novo.', 'error');
  } finally {
    isBusy = false;
    btnSend.disabled = false;
    input.focus();
  }
}

async function sendMessage() {
  const text = input.value.trim();
  if (!text) return;
  input.value = '';
  await sendText(text);
}

btnSend.addEventListener('click', sendMessage);
input.addEventListener('keydown', (event) => {
  if (event.key === 'Enter') sendMessage();
});

/* ---------- Voz: push-to-talk (SpeechRecognition) e fala ---------- */

const SpeechRecognitionImpl = window.SpeechRecognition || window.webkitSpeechRecognition || null;
let recognition = null;
let isListening = false;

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
  if (!voiceEnabled && window.speechSynthesis) speechSynthesis.cancel();
});

function setListening(active) {
  isListening = active;
  btnMic.classList.toggle('is-listening', active);
  btnMic.setAttribute('aria-pressed', String(active));
  listeningIndicator.hidden = !active;
}

let piperHintShown = false;

async function speak(text) {
  if (!voiceEnabled) return;

  // 1) Vozes do sistema via speechSynthesis (se houver, ex.: espeak-ng instalado)
  const voices = window.speechSynthesis ? speechSynthesis.getVoices() : [];
  const ptVoice = voices.find((v) => /pt[-_]BR/i.test(v.lang)) || voices.find((v) => /^pt/i.test(v.lang));
  if (ptVoice) {
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = 'pt-BR';
    utterance.voice = ptVoice;
    utterance.rate = 1.02;
    speechSynthesis.cancel();
    speechSynthesis.speak(utterance);
    return;
  }

  // 2) Fallback: Piper offline (sem vozes no sistema)
  if (!api.voice) return;
  try {
    const status = await api.voice.status();
    if (!status?.piper) {
      if (!piperHintShown) {
        piperHintShown = true;
        addMessage('system', 'Sem voz no sistema: rode packaging/install-piper.sh uma vez para ativar a fala offline (pt_BR).');
      }
      return;
    }
    const { file } = await api.voice.say(text);
    await new Audio(`file://${file}`).play();
  } catch (err) {
    console.error('Falha na síntese de fala:', err);
  }
}

btnMic.addEventListener('click', () => {
  if (!SpeechRecognitionImpl) {
    addMessage('system', 'Este ambiente não oferece reconhecimento de fala.');
    return;
  }

  if (isListening) {
    try { recognition?.stop(); } catch { /* já parou */ }
    return;
  }

  try {
    recognition = new SpeechRecognitionImpl();
  } catch {
    addMessage('system', 'Não consegui iniciar o reconhecimento de fala.');
    return;
  }

  recognition.lang = 'pt-BR';
  recognition.interimResults = false;
  recognition.maxAlternatives = 1;
  recognition.continuous = false;

  recognition.onstart = () => setListening(true);

  recognition.onresult = (event) => {
    const transcript = Array.from(event.results ?? [])
      .map((result) => result?.[0]?.transcript ?? '')
      .join(' ')
      .trim();
    if (transcript) sendText(transcript);
  };

  recognition.onerror = (event) => {
    const code = event?.error ?? 'desconhecido';
    const messages = {
      'no-speech': 'Não ouvi nada. Tente de novo.',
      'not-allowed': 'Sem permissão para o microfone. Autorize nas configurações.',
      'service-not-allowed': 'Serviço de reconhecimento indisponível neste sistema.',
      'audio-capture': 'Não encontrei um microfone.',
      'network': 'O reconhecimento de fala precisa de internet nesta versão.',
      'aborted': null,
    };
    const msg = code in messages ? messages[code] : `Erro no reconhecimento (${code}).`;
    if (msg) addMessage('system', msg);
  };

  recognition.onend = () => setListening(false);

  try {
    recognition.start();
  } catch {
    setListening(false);
    addMessage('system', 'O microfone já estava ocupado. Tente de novo.');
  }
});

/* ---------- Controles da janela ---------- */

let alwaysOnTop = true;

btnPin.addEventListener('click', () => {
  alwaysOnTop = !alwaysOnTop;
  api.toggleAlwaysOnTop(alwaysOnTop);
  btnPin.classList.toggle('is-active', alwaysOnTop);
  btnPin.setAttribute('aria-pressed', String(alwaysOnTop));
});

btnMinimize.addEventListener('click', () => api.minimize());
btnClose.addEventListener('click', () => api.close());

/* ---------- Estado inicial ---------- */

renderSpeakerToggle();
conversation.innerHTML = EMPTY_STATE_HTML;
input.focus();
