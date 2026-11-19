import { describe, it, expect } from 'vitest';
import { matchSpotifyIntent, normalizeIntent, matchSpeechIntent } from '../src/intents.js';

describe('normalizeIntent', () => {
  it('remove acentos, pontuação e normaliza espaços', () => {
    expect(normalizeIntent('  Abra, o  Spotify!! ')).toBe('abra o spotify');
    expect(normalizeIntent('PAUSE a música?')).toBe('pause a musica');
  });
});

describe('matchSpotifyIntent — abrir', () => {
  const abrir = [
    'abre o spotify',
    'abra o spotify',
    'abrir o spotify',
    'abrir spotify',
    'quero abrir o spotify',
    'quero que abra o spotify',
    'pode abrir o spotify',
    'jarvis, abre o spotify',
    'abre o spotify pra mim',
    'inicia o spotify',
    'iniciar o spotify',
    'liga o spotify',
    'ligar o spotify',
    'executa o spotify',
    'executar spotify',
    'roda o spotify',
    'abre o spotify e me avisa',
  ];
  for (const frase of abrir) {
    it(`"${frase}" → open`, () => expect(matchSpotifyIntent(frase)).toBe('open'));
  }

  it('"abre o spotify e toca blinding lights" → unknown (é pedido de música, IA resolve)', () => {
    expect(matchSpotifyIntent('abre o spotify e toca blinding lights')).toBe('unknown');
    expect(matchSpotifyIntent('liga o spotify e reproduz the weeknd')).toBe('unknown');
    expect(matchSpotifyIntent('abre o spotify e depois toca eu sei')).toBe('unknown');
  });
});

describe('matchSpotifyIntent — fechar', () => {
  const fechar = [
    'fecha o spotify',
    'feche o spotify',
    'fechar o spotify',
    'quero fechar o spotify',
    'quero que feche o spotify',
    'manda fechar o spotify',
    'encerra o spotify',
    'encerrar o spotify',
    'desliga o spotify',
    'desligar o spotify',
    'mata o spotify',
    'matar o spotify',
    'finaliza o spotify',
    'fecha o spotify pra mim',
  ];
  for (const frase of fechar) {
    it(`"${frase}" → close`, () => expect(matchSpotifyIntent(frase)).toBe('close'));
  }
});

describe('matchSpotifyIntent — pausar / retomar', () => {
  it('"pausa o spotify" → pause', () => expect(matchSpotifyIntent('pausa o spotify')).toBe('pause'));
  it('"pausar o spotify" → pause', () => expect(matchSpotifyIntent('pausar o spotify')).toBe('pause'));
  it('"pausa o spotify agora" → pause', () => expect(matchSpotifyIntent('pausa o spotify agora')).toBe('pause'));
  it('"para o spotify" → unknown (ambíguo: IA decide)', () => expect(matchSpotifyIntent('para o spotify')).toBe('unknown'));
  it('"despausa o spotify" → play', () => expect(matchSpotifyIntent('despausa o spotify')).toBe('play'));
  it('"retoma o spotify" → play', () => expect(matchSpotifyIntent('retoma o spotify')).toBe('play'));
  it('"retomar o spotify" → play', () => expect(matchSpotifyIntent('retomar o spotify')).toBe('play'));
});

describe('matchSpotifyIntent — regressões do bug "responde Pausado"', () => {
  it('nenhuma frase de abrir/fechar pode cair em pause/play/toggle', () => {
    const frases = ['abre o spotify', 'quero abrir o spotify', 'liga o spotify', 'fecha o spotify', 'quero fechar o spotify'];
    for (const f of frases) {
      expect(matchSpotifyIntent(f)).not.toBe('pause');
      expect(matchSpotifyIntent(f)).not.toBe('play');
      expect(matchSpotifyIntent(f)).not.toBe('unknown');
    }
  });

  it('pedidos que não mencionam spotify → unknown', () => {
    expect(matchSpotifyIntent('abre o chrome')).toBe('unknown');
    expect(matchSpotifyIntent('que horas são')).toBe('unknown');
  });

  it('pedidos ambíguos de spotify → unknown (nunca toggle)', () => {
    expect(matchSpotifyIntent('o que tem no spotify')).toBe('unknown');
    expect(matchSpotifyIntent('quero o spotify')).toBe('unknown');
  });
});

describe('matchSpeechIntent — pausar/retomar a fala (TTS)', () => {
  const pausar = [
    'pausa a fala',
    'pausar a fala',
    'pause a fala',
    'pausa a voz',
    'pausar a voz',
  ];
  for (const frase of pausar) {
    it(`"${frase}" → pause`, () => expect(matchSpeechIntent(frase)).toBe('pause'));
  }

  const parar = [
    'para de falar',
    'pare de falar',
    'parar de falar',
    'cale a boca',
    'cale-se',
    'silêncio',
    'silencio',
    'cala a boca',
    'pare a fala',
    'para a fala',
    'chega de falar',
  ];
  for (const frase of parar) {
    it(`"${frase}" → stop`, () => expect(matchSpeechIntent(frase)).toBe('stop'));
  }

  const retomar = [
    'retoma a fala',
    'retomar a fala',
    'continua a fala',
    'continuar a fala',
    'despausa a fala',
    'resume a fala',
    'volta a fala',
  ];
  for (const frase of retomar) {
    it(`"${frase}" → resume`, () => expect(matchSpeechIntent(frase)).toBe('resume'));
  }

  it('não confunde com mídia/spotify nem com outras frases', () => {
    expect(matchSpeechIntent('pausa a música')).toBeNull();
    expect(matchSpeechIntent('pausa o spotify')).toBeNull();
    expect(matchSpeechIntent('toca something')).toBeNull();
    expect(matchSpeechIntent('cala a boca')).toBe('stop'); // agora é comando de parar a fala, por pedido do usuário
    expect(matchSpeechIntent('que horas são')).toBeNull();
  });
});
