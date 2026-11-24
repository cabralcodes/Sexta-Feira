'use strict';

// VAD (Voice Activity Detection) com CALIBRAÇÃO: nos primeiros ~1s a sessão
// mede o barulho de fundo do seu microfone (mediana dos frames) e define o
// limiar relativo a ele — funciona em microfones silenciosos ou altos.
// Estados retornados por frame():
//   'idle'     — calibrar ou aguardando a fala
//   'hearing'  — ouviu fala, ainda pode continuar
//   'endpoint' — fala detectada e silêncio persistiu (hangMs) → encerra e envia
//   'timeout'  — não ouviu nada por noSpeechTimeoutMs (desde a abertura do microfone)
//   'max'      — duração máxima atingida

(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.JarvisVAD = factory();
})(typeof self !== 'undefined' ? self : globalThis, function () {
  function createVAD(options) {
    const opts = options ?? {};

    const floor = opts.floor ?? 0.0035;      // piso absoluto mínimo
    const calFrames = opts.calFrames ?? 4;   // ~1s de calibração
    const floorMinFactor = opts.floorMinFactor ?? 1.4;
    const noiseMinFactor = opts.noiseMinFactor ?? 1.9;
    const silenceFactor = opts.silenceFactor ?? 0.65; // histerese: abaixo disso conta como silêncio
    const hangMs = opts.hangMs ?? 700;
    const minSpeechMs = opts.minSpeechMs ?? 350;
    const noSpeechTimeoutMs = opts.noSpeechTimeoutMs ?? 8000;
    const maxMs = opts.maxMs ?? 25000;
    const frameMs = opts.frameMs ?? 256;

    let startAt = -1;
    let noiseFloor = 0;   // definido após a calibração
    let calBuf = [];
    let lastVoiceAt = -1;
    let speechFrames = 0;
    let state = 'idle';

    function percentile50(values) {
      const sorted = [...values].sort((a, b) => a - b);
      return sorted[Math.floor(sorted.length / 2)];
    }

    function frame(rms, now) {
      if (startAt < 0) startAt = now;

      // Fase de calibração: só acumula amostras, ainda não declara fala
      if (calBuf.length < calFrames) {
        calBuf.push(rms);
        if (calBuf.length === calFrames) {
          // Piso = mediana da METADE MAIS BAIXA da calibração:
          // - sala barulhenta/constante (fan/AC): metade baixa ≈ nível do ruído → limiar acima dele ✓
          // - escuta aberta no meio da SUA fala (wake word): a metade baixa pega as pausas/respirações →
          //   a voz continua detectável ✓
          // (calibração 100% fala contínua não tem como ser salva por heurística — caso aceito e documentado)
          const sorted = [...calBuf].sort((a, b) => a - b);
          const lowerHalf = sorted.slice(0, Math.ceil(sorted.length / 2));
          noiseFloor = Math.max(floor, percentile50(lowerHalf));
        }
        state = 'idle';
        return state;
      }

      const threshold = Math.max(floor * floorMinFactor, noiseFloor * noiseMinFactor);
      const silenceThreshold = threshold * silenceFactor;
      const isVoice = rms > threshold;
      const isSilence = rms < silenceThreshold;

      if (isVoice) {
        speechFrames += 1;
        lastVoiceAt = now;
      }
      // Histerese: zona entre silenceThreshold e threshold não atualiza lastVoiceAt,
      // então o hang conta como silêncio — evita que ruído borderline prenda o mic aberto.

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
      startAt = -1;
      noiseFloor = 0;
      calBuf = [];
      lastVoiceAt = -1;
      speechFrames = 0;
      state = 'idle';
    }

    return {
      frame,
      reset,
      get state() { return state; },
      get noiseFloor() { return noiseFloor; },
    };
  }

  function rmsOf(float32) {
    let sum = 0;
    for (let i = 0; i < float32.length; i += 1) sum += float32[i] * float32[i];
    return Math.sqrt(sum / float32.length);
  }

  return { createVAD, rmsOf };
});
