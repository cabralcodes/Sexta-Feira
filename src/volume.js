'use strict';

// Controle de volume do sistema via wpctl (PipeWire/WirePlumber).
// Fallback silencioso quando wpctl não existe.

const { execFile } = require('child_process');

function wpctl(...args) {
  return new Promise((resolve, reject) => {
    execFile('wpctl', args, { timeout: 4000 }, (err, stdout, stderr) => {
      if (err) return reject(new Error(String(stderr || err.message).slice(0, 120)));
      resolve(String(stdout).trim());
    });
  });
}

// "Volume: 0.67 [MUTED]" | "Volume: 0.67"
async function getVolume() {
  try {
    const out = await wpctl('get-volume', '@DEFAULT_AUDIO_SINK@');
    const m = out.match(/([0-9.]+)/);
    if (!m) return null;
    return { percent: Math.round(parseFloat(m[1]) * 100), muted: /MUTED/i.test(out) };
  } catch {
    return null;
  }
}

async function setPercent(percent) {
  const p = Math.max(0, Math.min(100, Math.round(Number(percent) || 0))) / 100;
  try {
    await wpctl('set-volume', '@DEFAULT_AUDIO_SINK@', String(p));
    return true;
  } catch {
    return false;
  }
}

// wpctl set-volume @DEFAULT_AUDIO_SINK@ 10%+ / 10%-
async function changeDelta(deltaPercent) {
  const d = Math.max(-100, Math.min(100, Math.round(Number(deltaPercent) || 0)));
  if (!d) return true;
  const abs = Math.abs(d);
  try {
    await wpctl('set-volume', '@DEFAULT_AUDIO_SINK@', d > 0 ? `${abs}%+` : `${abs}%-`);
    return true;
  } catch {
    return false;
  }
}

async function toggleMute() {
  try {
    await wpctl('set-mute', '@DEFAULT_AUDIO_SINK@', 'toggle');
    return true;
  } catch {
    return false;
  }
}

async function setMute(muted) {
  try {
    await wpctl('set-mute', '@DEFAULT_AUDIO_SINK@', muted ? '1' : '0');
    return true;
  } catch {
    return false;
  }
}

module.exports = { getVolume, setPercent, changeDelta, toggleMute, setMute };
