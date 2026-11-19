'use strict';

// Controle de mídia MPRIS pela sessão D-Bus — sem playerctl, sem instalar nada.
// Funciona com qualquer player MPRIS da sessão: Spotify, Firefox, Chromium
// (YouTube/YouTube Music), VLC, MPV… usa gdbus (ausente só em sistemas sem glib2).

const { execFile, spawn } = require('child_process');
const fs = require('fs');
// --- "Toque <faixa>" sem Web API oficial (Dev Mode exige Premium desde 2026-02):
// a resolução nome → spotify:track:<id> vive em ./track-resolver.js:
// MusicBrainz (estruturado) → Deezer→ISRC→MB → DuckDuckGo/Bing (último recurso).
const { resolveTrackId } = require('./track-resolver');
const { cleanMusicQuery } = require('./filler');
const { ensureSpotifyOnFocusedScreen, spotifyWindow } = require('./spotify');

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
  // PRIORIDADE: Spotify (experiência principal do usuário prefere spotify)
  const spotify = players.find((p) => /spotify/i.test(p));
  if (spotify) return spotify;
  const prefer = players.find((p) => /firefox|chromium|chrome|vlc|mpv/i.test(p));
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

// Abre uma URI spotify: no app nativo. `xdg-open` faz a URI cair no Helium
// (x-scheme-handler/unknown), então preferimos o `gio launch` no .desktop.
const SPOTIFY_DESKTOP_CANDIDATES = [
  '/usr/share/applications/spotify.desktop',
  '/usr/local/share/applications/spotify.desktop',
  `${process.env.HOME ?? ''}/.local/share/applications/spotify.desktop`,
].filter(Boolean);

function spawnDetached(cmd, args) {
  try {
    const child = spawn(cmd, args, { detached: true, stdio: 'ignore' });
    child.on('error', () => { /* binário ausente/falhou — nunca derruba o processo principal */ });
    child.unref();
    return true;
  } catch {
    return false;
  }
}

function openSpotifyUri(uri) {
  for (const desktop of SPOTIFY_DESKTOP_CANDIDATES) {
    try {
      if (fs.existsSync(desktop)) {
        return spawnDetached('gio', ['launch', desktop, uri]);
      }
    } catch { /* tenta o próximo */ }
  }
  if (spawnDetached('spotify', [`--uri=${uri}`])) return true;
  spawnDetached('xdg-open', [uri]);
  return false;
}

async function play() {
  // 1) Spotify já aberto? → despause silencioso
  const ps = await listPlayers().catch(() => []);
  const sp = ps.find((p) => /spotify/i.test(p));
  if (sp) {
    const st = await playbackStatus(sp);
    if (st === 'Playing') return 'Spotify já está tocando, Senhor.';
    try {
      await dbus(sp, `${MPRIS_IFACE}.Play`);
      return 'Spotify despausado.';
    } catch (err) {
      return `Não consegui despausar agora (${err.message}).`;
    }
  }

  // 2) Spotify não está aberto → abrir (preferência do usuário)
  const opened = await ensureSpotifyOnFocusedScreen();
  if (opened) {
    const deadline = Date.now() + 9000;
    let sp2 = null;
    while (Date.now() < deadline) {
      const ps2 = await listPlayers().catch(() => []);
      sp2 = ps2.find((p) => /spotify/i.test(p));
      if (sp2) break;
      await sleep(300);
    }
    if (sp2) {
      // Retry Play — Spotify demora 1-2s para ficar pronto entre registration→PlaybackStatus
      for (let attempt = 1; attempt <= 4; attempt += 1) {
        try {
          await dbus(sp2, `${MPRIS_IFACE}.Play`);
          const st = await playbackStatus(sp2);
          if (st === 'Playing') return 'Spotify aberto, despausando.';
        } catch { /* tenta de novo */ }
        await sleep(600);
      }
      return 'Spotify aberto na tela em foco (a fazer o despausar manualmente).';
    }
    return 'Spotify aberto na tela em foco.';
  }

  // 3) Sem Spotify — fallback híbrido: qualquer player em execução
  const p = ps.find((x) => /firefox|chromium|chrome|vlc|mpv/i.test(x));
  if (p) {
    try {
      await dbus(p, `${MPRIS_IFACE}.Play`);
      return 'Tocando.';
    } catch (err) {
      return `Não consegui despausar agora (${err.message}).`;
    }
  }
  return 'Nenhum player disponível.';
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

// Fecha o Spotify graciosamente (SIGTERM no processo principal — o app encerra
// com segurança, salva posição/estado sozinho); fallback: pedido de close à janela.
async function closeSpotify() {
  let win = null;
  try {
    win = await spotifyWindow();
  } catch {
    win = null;
  }
  if (!win) return 'O Spotify não está aberto, Senhor.';

  try {
    process.kill(win.pid, 'SIGTERM');
  } catch (err) {
    try {
      await new Promise((resolve, reject) => {
        execFile('hyprctl', ['dispatch', 'closewindow', `address:${win.address}`], { timeout: 4000 }, (e, _stdout, stderr) => {
          if (e) return reject(new Error(String(stderr || e.message).slice(0, 120)));
          resolve();
        });
      });
      return 'Fechei o Spotify, Senhor.';
    } catch (err2) {
      return `Não consegui fechar o Spotify agora (${err2?.message ?? err?.message}).`;
    }
  }

  // Confirma o encerramento (até ~4s)
  const deadline = Date.now() + 4000;
  while (Date.now() < deadline) {
    await sleep(300);
    try {
      const still = await spotifyWindow();
      if (!still) return 'Fechei o Spotify, Senhor.';
    } catch {
      return 'Fechei o Spotify, Senhor.';
    }
  }
  return 'Pedi o encerramento do Spotify, Senhor.';
}

// Só ABRIR o Spotify (sem tocar nada no que está tocando no momento)
async function openSpotify() {
  const ok = await ensureSpotifyOnFocusedScreen();
  if (!ok) return 'Não consegui abrir o Spotify (ou ele não está instalado).';
  return 'Spotify aberto na tela em foco.';
}

// "Toque <algo>": resolve a faixa e abre direto no Spotify (sem API oficial).
// Aceita comando natural ("back in black no spotify") — limpa a query.
// Sem match ou busca indisponível → cai de volta na busca do Spotify.
async function searchSpotify(term) {
  const clean = cleanMusicQuery(term);
  if (!clean) return play();
  let id = null;
  try {
    id = await resolveTrackId(clean);
  } catch {
    id = null;
  }
  const uri = id ? `spotify:track:${id}` : `spotify:search:${encodeURIComponent(clean)}`;
  openSpotifyUri(uri);
  return id
    ? `Tocando "${clean}" no Spotify.`
    : `Não consegui resolver a faixa, abri o Spotify na busca por "${clean}".`;
}

async function toggle() {
  const p = await findPlayer();
  if (p) {
    // Lê o estado ANTES de alternar; o MPRIS leva milissegundos a atualiza.
    // Então a mensagem que o usuário vê reflete a mudança REAL.
    const before = await playbackStatus(p);
    const target = (before === 'Playing') ? 'Pause' : 'Play';
    try {
      await dbus(p, `${MPRIS_IFACE}.${target}`);
      // deixa o MPRIS atualizar antes de ler de novo (não é estritamente necessário — só melhora UX)
      try { await sleep(400); } catch { /* fora de escopo */ }
      const after = await playbackStatus(p);
      if (target === 'Play') return after === 'Playing' ? 'Tocando.' : 'Aguardando despausar…';
      return after === 'Paused' ? 'Pausado.' : 'Aguardando pausar…';
    } catch (err) {
      return `Não consegui alternar agora (${err.message}).`;
    }
  }

  // Nenhum player rodando → abre o Spotify na tela que está em foco
  const ok = await ensureSpotifyOnFocusedScreen();
  if (!ok) return 'Nenhum player aberto. Não consegui abrir o Spotify (ou ele não está instalado).';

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

module.exports = { toggle, play, pause, openSpotify, closeSpotify, searchSpotify, next, previous, status };
