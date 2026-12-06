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
