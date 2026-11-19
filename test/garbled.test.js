import { describe, it, expect } from 'vitest';
import { looksGarbled } from '../src/filler.js';

describe('looksGarbled — quando a transcrição precisa de correção por IA', () => {
  it('confiança baixa do whisper → confusa', () => {
    expect(looksGarbled('toque algo bom', -0.9)).toBe(true);
    expect(looksGarbled('que horas são', -1.5)).toBe(true);
  });

  it('confiança boa → não é confusa, mesmo com texto curto', () => {
    expect(looksGarbled('toque blinding lights', -0.3)).toBe(false);
    expect(looksGarbled('que horas são', -0.1)).toBe(false);
  });

  it('loop de repetição do whisper (mesmo token 3x) → confusa', () => {
    expect(looksGarbled('toque toque toque')).toBe(true);
    expect(looksGarbled('música música música boa')).toBe(true);
  });

  it('alucinação de legenda → confusa', () => {
    expect(looksGarbled('legenda por alguém famoso')).toBe(true);
    expect(looksGarbled('legendado por alguém')).toBe(true);
  });

  it('gibberish de símbolos → confusa', () => {
    expect(looksGarbled('###???%%% !!!!')).toBe(true);
    expect(looksGarbled('... --- ...')).toBe(true);
  });

  it('frases normais (sem confiança informada) → NÃO são confusas', () => {
    expect(looksGarbled('abre o spotify')).toBe(false);
    expect(looksGarbled('toque blinding lights do the weeknd')).toBe(false);
    expect(looksGarbled('que horas são')).toBe(false);
    expect(looksGarbled('fecha o spotify pra mim')).toBe(false);
    expect(looksGarbled('me diga a previsão')).toBe(false);
    expect(looksGarbled('quero ceva')).toBe(false); // erro de ditado não é confusão de STT
    expect(looksGarbled('boa noite')).toBe(false);
  });

  it('texto vazio → não é "confuso" (tratado como "não ouvi" em outro lugar)', () => {
    expect(looksGarbled('')).toBe(false);
    expect(looksGarbled('   ')).toBe(false);
  });
});
