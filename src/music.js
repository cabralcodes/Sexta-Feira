'use strict';

// Controle de mídia MPRIS pela sessão D-Bus — sem playerctl, sem instalar nada.
// Funciona com qualquer player MPRIS da sessão: Spotify, Firefox, Chromium
// (YouTube/YouTube Music), VLC, MPV… usa gdbus (ausente só em sistemas sem glib2).

const { execFile, spawn } = require('child_process');
const { ensureSpotifyOnFocusedScreen } = require('./spotify');

const MPRIS_IFACE = 'org.mpris.MediaPlayer2.Player';
const OBJ_PATH = '/org/mpris/MediaPlayer2';
const TIMEOUT_MS = 4000;

function gdbus(dest, method, ...args) {
  return new Promise((resolve, reject) => {
    execFile(
      'gdbus',
      ['call', '--session', '--dest', dest, '--object-path', OBJ_PATH, '--method', method, ...args],
      { timeout: TIMEOUT_MS, maxBuffer: 1024 * 512 },
      (err, stdout, stderr) => {
        if (err) return reject(new Error(String(stderr || err.message).replace(/\s+/g, ' ').slice(0, 160)));
        resolve(String(stdout).trim());
      }
    );
  });
}

function dbus(dest, method, ...args) {
  return gdbus(dest, method, ...args);
}

function listPlayers() {
  return new Promise((resolve, reject) => {
    execFile(
      'gdbus',
      ['call', '--session', '--dest', 'org.freedesktop.DBus', '--object-path', '/org/freedesktop/DBus', '--method', 'org.freedesktop.DBus.ListNames'],
      { timeout: TIMEOUT_MS, maxBuffer: 1024 * 512 },
      (err, stdout, stderr) => {
        if (err) return reject(new Error(String(stderr || err.message).slice(0, 160)));
        const names = String(stdout);
        const matches = names.match(/org\.mpris\.MediaPlayer2\.[A-Za-z0-9_.\-]+/g) ?? [];
        resolve([...new Set(matches)]);
      }
    );
  });
}

async function findPlayer() {
  let players = [];
  try {
    players = await listPlayers();
  } catch {
    return null;
  }
  if (players.length === 0) return null;
  const prefer = players.find((p) => /spotify|firefox|chromium|chrome|vlc|mpv/i.test(p));
  return prefer ?? players[0];
}

function cleanText(s) {
  return String(s ?? '').replace(/\\'/g, "'").replace(/\s+/g, ' ').trim();
}

function firstQuotedString(out) {
  const m = out.match(/'([^']*)'/);
  return m ? cleanText(m[1]) : null;
}

function firstQuotedStringArray(out, key) {
  // ex.: 'xesam:artist': <['GUU', 'outro']>
  const re = new RegExp(`'${key}':\\s*<\\[([^\\]]*)\\]>`);
  const m = out.match(re);
  if (!m) return null;
  const inner = m[1];
  const items = [...inner.matchAll(/'([^']*)'/g)].map((x) => cleanText(x[1]));
  return items.length ? items.join(', ') : null;
}

function singleQuotedString(out, key) {
  const re = new RegExp(`'${key}':\\s*<'([^']*)'>`);
  const m = out.match(re);
  return m ? cleanText(m[1]) : null;
}

async function playbackStatus(player) {
  try {
    const out = await dbus(player, 'org.freedesktop.DBus.Properties.Get', MPRIS_IFACE, 'PlaybackStatus');
    return firstQuotedString(out) ?? 'Stopped';
  } catch {
    return null;
  }
}

async function getMetadata(player) {
  try {
    const out = await dbus(player, 'org.freedesktop.DBus.Properties.Get', MPRIS_IFACE, 'Metadata');
    return {
      title: singleQuotedString(out, 'xesam:title'),
      artist: firstQuotedStringArray(out, 'xesam:artist'),
      album: singleQuotedString(out, 'xesam:album'),
    };
  } catch {
    return { title: null, artist: null, album: null };
  }
}

function shortLabel(player) {
  const m = player.match(/^org\.mpris\.MediaPlayer2\.([A-Za-z0-9_]+)/);
  const base = m ? m[1] : 'player';
  return base.charAt(0).toUpperCase() + base.slice(1);
}

function truncate(s, n) {
  return s.length > n ? `${s.slice(0, n - 1)}…` : s;
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function play() {
  const p = await findPlayer();
  if (p) {
    try {
      await dbus(p, `${MPRIS_IFACE}.Play`);
      return 'Tocando.';
    } catch (err) {
      return `Não consegui tocar agora (${err.message}).`;
    }
  }
  const ok = await ensureSpotifyOnFocusedScreen();
  if (!ok) return 'Nenhum player aberto. Não consegui abrir o Spotify (ou ele não está instalado).';

  // Aguarda o MPRIS do Spotify registrar e dá play
  const deadline = Date.now() + 9000;
  let spotifyPlayer = null;
  while (Date.now() < deadline) {
    try {
      const players = await listPlayers();
      spotifyPlayer = players.find((x) => /spotify/i.test(x)) ?? null;
      if (spotifyPlayer) break;
    } catch { /* tenta de novo */ }
    await sleep(300);
  }
  if (spotifyPlayer) {
    try {
      await dbus(spotifyPlayer, `${MPRIS_IFACE}.Play`);
      return 'Spotify aberto na tela em foco, tocando.';
    } catch {
      return 'Spotify aberto na tela em foco.';
    }
  }
  return 'Spotify aberto na tela em foco.';
}

async function pause() {
  const p = await findPlayer();
  if (!p) return 'Nenhum player aberto para pausar.';
  try {
    await dbus(p, `${MPRIS_IFACE}.Pause`);
    return 'Pausado.';
  } catch {
    return 'Não consegui pausar agora.';
  }
}

// Só ABRIR o Spotify (sem tocar nada no que está tocando no momento)
async function openSpotify() {
  const ok = await ensureSpotifyOnFocusedScreen();
  if (!ok) return 'Não consegui abrir o Spotify (ou ele não está instalado).';
  return 'Spotify aberto na tela em foco.';
}

// "Toque <algo>": abre a busca do Spotify com o termo
async function searchSpotify(term) {
  const clean = String(term ?? '').replace(/["'.,,!?]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!clean) return play();
  spawn('xdg-open', [`spotify:search:${encodeURIComponent(clean)}`], {
    detached: true,
    stdio: 'ignore',
  }).unref();
  return `Abri o Spotify na busca por "${clean}".`;
}

async function toggle() {
  const p = await findPlayer();
  if (p) {
    try {
      await dbus(p, `${MPRIS_IFACE}.PlayPause`);
      const st = await playbackStatus(p);
      return st === 'Playing' ? 'Tocando.' : 'Pausado.';
    } catch (err) {
      return `Não consegui alternar agora (${err.message}).`;
    }
  }

  // Nenhum player rodando → abre o Spotify na tela que está em foco
  const ok = await ensureSpotifyOnFocusedScreen();
  if (!ok) return 'Nenhum player aberto. Não consegui abrir o Spotify (ou ele não está instalado).';

  // Aguarda o MPRIS do Spotify registrar e dá play
  const deadline = Date.now() + 9000;
  let spotifyPlayer = null;
  while (Date.now() < deadline) {
    try {
      const players = await listPlayers();
      spotifyPlayer = players.find((x) => /spotify/i.test(x)) ?? null;
      if (spotifyPlayer) break;
    } catch { /* tenta de novo */ }
    await sleep(300);
  }
  if (spotifyPlayer) {
    try {
      await dbus(spotifyPlayer, `${MPRIS_IFACE}.Play`);
      return 'Spotify aberto na tela em foco.';
    } catch {
      return 'Spotify aberto na tela em foco.';
    }
  }
  return 'Spotify aberto na tela em foco.';
}

async function next() {
  const p = await findPlayer();
  if (!p) return 'Nenhum player encontrado agora.';
  try {
    await dbus(p, `${MPRIS_IFACE}.Next`);
    return 'Próxima.';
  } catch {
    return 'Não consegui pular para a próxima.';
  }
}

async function previous() {
  const p = await findPlayer();
  if (!p) return 'Nenhum player encontrado agora.';
  try {
    await dbus(p, `${MPRIS_IFACE}.Previous`);
    return 'Anterior.';
  } catch {
    return 'Não consegui voltar para a anterior.';
  }
}

async function status() {
  const p = await findPlayer();
  if (!p) return 'Nenhum player encontrado agora.';
  const [st, meta] = await Promise.all([playbackStatus(p), getMetadata(p)]);
  const label = shortLabel(p);
  if (!meta.title) {
    return st === 'Playing'
      ? `Tem algo tocando no ${label}, mas não consegui ler o que é.`
      : 'Pausado ou parado no momento.';
  }
  const verb = st === 'Playing' ? 'Tocando agora' : st === 'Paused' ? 'Pausado' : 'Parado';
  const artist = meta.artist ? `${meta.artist} — ` : '';
  return `${verb}: ${artist}${truncate(meta.title, 90)}.`;
}

module.exports = { toggle, play, pause, openSpotify, searchSpotify, next, previous, status };
