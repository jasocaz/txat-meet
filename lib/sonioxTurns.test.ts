import { expect, it } from 'vitest';
import { createSonioxTurnAssembler } from './sonioxTurns';

it('replaces provisional tokens without duplicating words and finalizes on <end>', () => {
  const assembler = createSonioxTurnAssembler(1);

  const step1 = assembler.pushTokens([
    { text: 'Hola', is_final: true, language: 'es' },
    { text: ' mun', is_final: false, language: 'es' },
  ]);
  expect(step1).toEqual([
    { turnId: 1, text: 'Hola mun', finalText: 'Hola', isFinal: false, languages: ['es'] },
  ]);

  const step2 = assembler.pushTokens([
    { text: ' mundo', is_final: true, language: 'es' },
    { text: '.', is_final: true, language: 'es' },
    { text: '<end>', is_final: true },
  ]);
  expect(step2).toEqual([
    { turnId: 1, text: 'Hola mundo.', finalText: 'Hola mundo.', isFinal: true, languages: ['es'] },
  ]);
});

it('handles tokens before and after <end> in the same packet and tracks mixed languages', () => {
  const assembler = createSonioxTurnAssembler(10);

  const events = assembler.pushTokens([
    { text: 'Ayer', is_final: true, language: 'es' },
    { text: ' deadline', is_final: true, language: 'en' },
    { text: '<end>', is_final: true },
    { text: 'Next', is_final: false, language: 'en' },
  ]);

  expect(events).toEqual([
    {
      turnId: 10,
      text: 'Ayer deadline',
      finalText: 'Ayer deadline',
      isFinal: true,
      languages: ['es', 'en'],
    },
    {
      turnId: 11,
      text: 'Next',
      finalText: '',
      isFinal: false,
      languages: ['en'],
    },
  ]);
});
