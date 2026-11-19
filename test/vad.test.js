import { describe, it, expect } from 'vitest';
import { createVAD, rmsOf } from '../src/renderer/vad.js';

const SILENCE = 0.001;
const SPEECH = 0.06;
const LOUD_ROOM = 0.086; // medido no seu ambiente (ventilador/PC, constante)
const LOUD_SPEECH = 0.25; // sua voz em ~um microfone analógico sensível

function drive(vad, level, ms, start) {
  const frameMs = 256;
  let t = start;
  let last = 'idle';
  for (let i = 0; i < Math.ceil(ms / frameMs); i += 1) {
    last = vad.frame(level, t);
    t += frameMs;
  }
  return { state: last, t };
}

describe('createVAD — ambiente quieto', () => {
  it('calibra no silêncio e detecta fala → endpoint após 1s de pausa', () => {
    const vad = createVAD({ hangMs: 1000, minSpeechMs: 300, noSpeechTimeoutMs: 8000, frameMs: 256 });
    drive(vad, SILENCE, 1200, 0);
    expect(vad.noiseFloor).toBeGreaterThan(0);
    const speech = drive(vad, SPEECH, 1000, 1200);
    expect(speech.state).toBe('hearing');
    const after = drive(vad, SILENCE, 1200, speech.t);
    expect(after.state).toBe('endpoint');
  });

  it('ruído baixo não é voz; estoura timeout de silêncio', () => {
    const vad = createVAD({ hangMs: 1000, minSpeechMs: 300, noSpeechTimeoutMs: 3000, frameMs: 256 });
    drive(vad, SILENCE, 1500, 0);
    const r = drive(vad, 0.002, 2500, 1500);
    expect(r.state).not.toBe('hearing');
    const t = drive(vad, SILENCE, 4000, r.t);
    expect(t.state).toBe('timeout');
  });
});

describe('createVAD — sala barulhenta constante (0.086, medida no seu PC)', () => {
  it('ruído constante NÃO conta como voz — endpoint acontece depois da fala', () => {
    const vad = createVAD({ hangMs: 1000, minSpeechMs: 300, noSpeechTimeoutMs: 5000, frameMs: 256 });
    drive(vad, LOUD_ROOM, 1200, 0); // calibra no ruído constante
    expect(vad.noiseFloor).toBeCloseTo(LOUD_ROOM, 2);
    const r = drive(vad, LOUD_ROOM, 2000, 1200);
    expect(r.state).not.toBe('hearing'); // fan NÃO dispara
    const t = drive(vad, LOUD_ROOM, 4500, r.t);
    expect(t.state).toBe('timeout');      // desiste sem nunca abrir a fala
  });

  it('sua voz (~0.25) passa o limiar e encerra com 1s de pausa', () => {
    const vad = createVAD({ hangMs: 1000, minSpeechMs: 300, noSpeechTimeoutMs: 5000, frameMs: 256 });
    drive(vad, LOUD_ROOM, 1200, 0);
    const speech = drive(vad, LOUD_SPEECH, 800, 1200);
    expect(speech.state).toBe('hearing');
    const after = drive(vad, LOUD_ROOM, 1200, speech.t);
    expect(after.state).toBe('endpoint');
  });
});

describe('createVAD — escuta abre no meio da fala (wake word)', () => {
  it('calibração mista fala→pausa mantém a voz detectável', () => {
    const vad = createVAD({ hangMs: 1000, minSpeechMs: 300, noSpeechTimeoutMs: 5000, frameMs: 256 });
    // começa falando (2 frames) e pausa (2 frames) — a metade baixa pega a pausa
    const mixed = drive(vad, SPEECH, 512, 0);
    drive(vad, SILENCE, 512, mixed.t);
    expect(vad.noiseFloor).toBeLessThan(0.01); // piso NÃO inflamado
    const speech = drive(vad, SPEECH, 600, 1024);
    expect(speech.state).toBe('hearing');
    const after = drive(vad, SILENCE, 1200, speech.t);
    expect(after.state).toBe('endpoint');
  });
});

describe('rmsOf', () => {
  it('silêncio ≈ 0; senoidal alt=0.5 > 0.3', () => {
    const zeros = new Float32Array(512);
    expect(rmsOf(zeros)).toBe(0);
    const sine = new Float32Array(512);
    for (let i = 0; i < sine.length; i += 1) sine[i] = Math.sin(i * 0.2) * 0.5;
    expect(rmsOf(sine)).toBeGreaterThan(0.3);
  });
});
