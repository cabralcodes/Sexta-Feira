'use strict';

// VAD (Voice Activity Detection) mínimo e adaptativo.
// Funciona no browser (window.SextaVAD) e no Node (module.exports) — dá para testar no terminal.
//
// Estratégia: limiar de energia = max(piso fixo, ruído de fundo estimado × razão).
// O ruído de fundo é uma média móvel exponencial dos frames "de silêncio" —
// adapta-se à sala (ventilador, ar-condicionado) sem cortar a última palavra.
//
// Estados retornados por frame():
//   'idle'     — ainda não ouviu fala, aguardando
//   'hearing'  — ouviu fala, ainda pode continuar
//   'endpoint' — fala detectada e silêncio persistiu (hangMs) → pode encerrar e enviar
//   'timeout'  — abriu o microfone e não ouviu nada por noSpeechTimeoutMs
//   'max'      — duração máxima atingida

(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.SextaVAD = factory();
})(typeof self !== 'undefined' ? self : globalThis, function () {
  function createVAD(options) {
    const opts = options ?? {};

    const floor = opts.floor ?? 0.004;        // piso absoluto de energia (RMS 0..1) — microfones analógicos são quietos
    const ratio = opts.ratio ?? 2.2;          // limiar = ruído de fundo × ratio
    const maxFloor = opts.maxFloor ?? 0.06;   // teto do limiar adaptativo (ruído constante não vira "fala fantasma")
    const hangMs = opts.hangMs ?? 1300;       // silêncio para considerar a fala encerrada
    const minSpeechMs = opts.minSpeechMs ?? 350; // fala mínima para habilitar o endpoint
    const noSpeechTimeoutMs = opts.noSpeechTimeoutMs ?? 8000;
    const maxMs = opts.maxMs ?? 25000;
    const frameMs = opts.frameMs ?? 256;      // duração típica de 4096 amostras a 16 kHz

    let noiseEMA = 0.005;
    let speechFrames = 0;
    let lastVoiceAt = -1;
    let startAt = -1;
    let state = 'idle';

    function frame(rms, now) {
      if (startAt < 0) startAt = now;

      const threshold = Math.min(maxFloor, Math.max(floor, noiseEMA * ratio));
      const isVoice = rms > threshold;

      if (isVoice) {
        speechFrames += 1;
        lastVoiceAt = now;
      } else {
        // média móvel só do que é "silêncio" — fala alta não contamina a referência
        noiseEMA = noiseEMA * 0.95 + rms * 0.05;
      }

      const speechMs = speechFrames * frameMs;

      if (lastVoiceAt >= 0) {
        if (now - lastVoiceAt >= hangMs && speechMs >= minSpeechMs) {
          state = 'endpoint';
        } else if (now - startAt > maxMs) {
          state = 'max';
        } else {
          state = 'hearing';
        }
      } else {
        state = now - startAt > noSpeechTimeoutMs ? 'timeout' : 'idle';
      }

      return state;
    }

    function reset() {
      noiseEMA = 0.005;
      speechFrames = 0;
      lastVoiceAt = -1;
      startAt = -1;
      state = 'idle';
    }

    return {
      frame,
      reset,
      get state() { return state; },
    };
  }

  function rmsOf(float32) {
    let sum = 0;
    for (let i = 0; i < float32.length; i += 1) sum += float32[i] * float32[i];
    return Math.sqrt(sum / float32.length);
  }

  return { createVAD, rmsOf };
});
