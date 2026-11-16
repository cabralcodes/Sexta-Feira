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
    Ainda estou em fase inicial — por enquanto converso por texto.</p>
  </div>`;

const PLACEHOLDER_REPLIES = [
  'Recebi sua mensagem. Meu cérebro de verdade chega na próxima etapa do desenvolvimento — por enquanto eu só aponto na direção certa.',
  'Entendi. Ainda não tenho o cérebro conectado (isso vem no passo 2: núcleo texto → resposta). Mas a interface já está de pé.',
  'Anotado. Quando o núcleo de IA estiver pronto, vou responder de verdade — e depois vou até falar.',
];

let placeholderReplyIndex = 0;
let isListening = false;

/* ---------- Utilitários de UI ---------- */

function clearEmptyState() {
  const empty = conversation.querySelector('.empty-state');
  if (empty) empty.remove();
}

function scrollToBottom() {
  conversation.scrollTop = conversation.scrollHeight;
}

function addMessage(role, text) {
  clearEmptyState();
  const bubble = document.createElement('div');
  bubble.className = `msg msg--${role}`;
  bubble.textContent = text; // textContent escapa HTML — seguro contra injeção
  conversation.appendChild(bubble);
  scrollToBottom();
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

function sendMessage() {
  const text = input.value.trim();
  if (!text) return;

  addMessage('user', text);
  input.value = '';
  input.focus();

  const reply = PLACEHOLDER_REPLIES[placeholderReplyIndex % PLACEHOLDER_REPLIES.length];
  placeholderReplyIndex += 1;

  // Pequena latência para sensação de resposta natural
  setTimeout(() => addMessage('assistant', reply), 600 + Math.random() * 500);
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
