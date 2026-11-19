'use strict';

// Lança o Spotify e garante que ele abra na tela (monitor) que está em foco.
// Hyprland: foco por monitor via `hyprctl monitors -j` / `hyprctl clients -j`;
// mover a janela daquele modo para o workspace ativo do monitor focado.
// Tudo degrada silenciosamente se algo não estiver disponível.

const { spawn, execFile } = require('child_process');

const SPOTIFY_SEARCH_TIMEOUT_MS = 12000;
const POLL_INTERVAL_MS = 400;

function hyprctlJson(args) {
  return new Promise((resolve, reject) => {
    execFile('hyprctl', [...args, '-j'], { timeout: 5000, maxBuffer: 1024 * 1024 }, (err, stdout, stderr) => {
      if (err) return reject(new Error(String(stderr || err.message).slice(0, 160)));
      try {
        resolve(JSON.parse(stdout));
      } catch {
        reject(new Error('resposta inválida do hyprctl'));
      }
    });
  });
}

function hyprctlDispatch(dispatch, ...args) {
  return new Promise((resolve, reject) => {
    execFile('hyprctl', ['dispatch', dispatch, ...args], { timeout: 5000 }, (err, stdout, stderr) => {
      if (err) return reject(new Error(String(stderr || err.message).slice(0, 160)));
      resolve(String(stdout));
    });
  });
}

async function focusedMonitor() {
  try {
    const monitors = await hyprctlJson(['monitors']);
    const focused = monitors.find((m) => m.focused);
    if (!focused) return null;
    return { name: focused.name, workspaceId: focused.activeWorkspace?.id ?? null, workspaceName: focused.activeWorkspace?.name ?? null };
  } catch {
    return null;
  }
}

async function spotifyWindow() {
  try {
    const clients = await hyprctlJson(['clients']);
    return clients.find((c) => (c.class ?? '').toLowerCase() === 'spotify' || (c.initialClass ?? '').toLowerCase() === 'spotify') ?? null;
  } catch {
    return null;
  }
}

function launchSpotify() {
  // spawn NÃO lança erro síncrono para "binário inexistente" — ele emite o
  // evento 'error' depois. Sem listener, o processo principal cairia sozinho
  // (o try/catch não intercepta). Resolve true no 'spawn', false no 'error'.
  return new Promise((resolve) => {
    let child;
    try {
      child = spawn('spotify', [], { detached: true, stdio: 'ignore' });
    } catch {
      return resolve(false);
    }
    child.on('error', () => resolve(false));
    child.on('spawn', () => resolve(true));
    child.unref();
  });
}

async function waitForSpotifyWindow(timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const win = await spotifyWindow();
    if (win) return win;
    await new Promise((r) => setTimeout(r, POLL_INTERVAL_MS));
  }
  return null;
}

/** Garante o Spotify aberto e devolve a janela dele. */
async function ensureSpotify() {
  const existing = await spotifyWindow();
  if (existing) return existing;
  try {
    const launched = await launchSpotify();
    if (!launched) return null; // spotify não instalável/executável
  } catch {
    return null; // spotify não instalado/lançável
  }
  return waitForSpotifyWindow(SPOTIFY_SEARCH_TIMEOUT_MS);
}

/** Move a janela do Spotify para o monitor/workspace que está em foco. */
async function moveSpotifyToFocusedMonitor(win) {
  const mon = await focusedMonitor();
  if (!mon || mon.workspaceId == null) return false;
  try {
    const targetWorkspace = mon.workspaceName ?? String(mon.workspaceId);
    await hyprctlDispatch('movetoworkspacesilent', `${targetWorkspace},address:${win.address}`);
    return true;
  } catch {
    return false;
  }
}

/** Abre o Spotify na tela em foco e leva o foco até ele. Retorna true se conseguiu. */
async function ensureSpotifyOnFocusedScreen() {
  const win = await ensureSpotify();
  if (!win) return false;
  if (win.workspace && win.workspace.id == null) {
    // fallback: tenta mover sem conhecer workspace atual
  }
  await moveSpotifyToFocusedMonitor(win);
  try {
    await hyprctlDispatch('focuswindow', `address:${win.address}`);
  } catch { /* mover o foco não é obrigatório */ }
  return true;
}

module.exports = { ensureSpotify, ensureSpotifyOnFocusedScreen, focusedMonitor, spotifyWindow };
