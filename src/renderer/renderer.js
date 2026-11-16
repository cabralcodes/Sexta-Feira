'use strict';

// Sexta-Feira — renderer (lógica da UI)
// Nesta etapa a conversa é um eco inteligente: o cérebro (IA) e a voz
// chegam nas próximas etapas do roadmap.

const api = window.sextaFeira ?? {
  minimize: () => {},
  close: () => {},
  toggleAlwaysOnTop: () => {},
  platform: 'unknown',
};

const conversation = document.getElementById('conversation');
const input = document.getElementById('input-message');
const btnSend = document.getElementById('btn-send');
const btnMic = document.getElementById('btn-mic');
const btnPin = document.getElementById('btn-pin');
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
    Pergunte pelas horas, a data, o clima ou me mande fazer uma conta.</p>
  </div>`;

let isListening = false;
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

async function sendMessage() {
  const text = input.value.trim();
  if (!text || isBusy) return;

  addMessage('user', text);
  input.value = '';
  isBusy = true;
  btnSend.disabled = true;

  const thinking = addThinkingBubble();
  try {
    const result = api.sendMessage
      ? await api.sendMessage(text)
      : { reply: 'Cérebro não conectado nesta sessão.', via: 'error' };
    thinking.remove();
    addMessage('assistant', result?.reply ?? '(sem resposta)', result?.via);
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

btnSend.addEventListener('click', sendMessage);
input.addEventListener('keydown', (event) => {
  if (event.key === 'Enter') sendMessage();
});

/* ---------- Microfone (placeholder até o passo 3) ---------- */

function setListening(active) {
  isListening = active;
  btnMic.classList.toggle('is-listening', active);
  btnMic.setAttribute('aria-pressed', String(active));
  listeningIndicator.hidden = !active;
}

btnMic.addEventListener('click', () => {
  if (isListening) {
    setListening(false);
    addMessage('system', 'Reconhecimento de voz chega na próxima etapa — por enquanto, digite sua mensagem.');
    return;
  }
  setListening(true);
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

conversation.innerHTML = EMPTY_STATE_HTML;
input.focus();
