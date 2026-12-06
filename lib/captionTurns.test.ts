import { expect, it } from 'vitest';
import { appendCaption } from './captionTurns';

it('keeps a hesitation within a sentence and splits after a conversational pause', () => {
  let turns = appendCaption([], 'source', 'I think', 500);
  turns = appendCaption(turns, 'source', ' so.', 1600);
  turns = appendCaption(turns, 'source', ' Next question?', 2600);
  expect(turns.map(t => t.source)).toEqual(['I think so.', ' Next question?']);
});

it('splits unpunctuated speech after a longer pause and aligns early and late translations', () => {
  let turns = appendCaption([], 'source', 'hello', 1000);
  turns = appendCaption(turns, 'translation', 'hola', 1800);
  turns = appendCaption(turns, 'translation', 'adiós', 4000);
  turns = appendCaption(turns, 'source', 'bye', 4000);
  turns = appendCaption(turns, 'translation', '.', 2200);
  expect(turns.map(t => t.translation.map(p => p.text).join(''))).toEqual(['hola.', 'adiós']);
});

it('separates translated turns while the source feed is silent and accepts resumed source', () => {
  let turns = appendCaption([], 'source', 'Wait', 100);
  turns = appendCaption(turns, 'translation', 'Espera.', 400);
  turns = appendCaption(turns, 'translation', 'Interesante.', 3600);
  turns = appendCaption(turns, 'translation', '¿Qué pasa?', 6200);
  turns = appendCaption(turns, 'source', 'What happened?', 6300);
  expect(turns.map(t => t.source)).toEqual(['Wait', '', 'What happened?']);
  expect(turns.map(t => t.translation.length)).toEqual([1, 1, 1]);
});
