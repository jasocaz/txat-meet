import { expect, it, vi } from 'vitest';
import {
  createCaptionTranslator,
  shouldSkipTranslation,
  shouldTriggerInterimTranslation,
  type TranslateCaptionRequest,
  type TranslatedCaptionTurn,
} from './captionTranslator';

it('skips translation only when speech is strictly monolingual in the target language', () => {
  expect(shouldSkipTranslation(['en'], 'en')).toBe(true);
  expect(shouldSkipTranslation(['es'], 'en')).toBe(false);
  expect(shouldSkipTranslation(['en', 'es'], 'en')).toBe(false);
  expect(shouldSkipTranslation([], 'en')).toBe(false);
});

it('debounces short interims and translates clauses and finalized turns with rolling context', async () => {
  let clock = 1000;
  let latest: TranslatedCaptionTurn[] = [];
  const calls: Array<{ text: string; target: string; context: string[] }> = [];

  const translate = vi.fn(async (req: TranslateCaptionRequest) => {
    calls.push({ text: req.text, target: req.target, context: req.context });
    return `[${req.target}] ${req.text}`;
  });

  const translator = createCaptionTranslator({
    targetLanguage: 'en',
    onTurnsChange: (turns) => {
      latest = turns;
    },
    translate,
    now: () => clock,
  });

  // 1-word initial interim should not fire immediately.
  translator.pushTurn({
    type: 'caption_turn',
    speaker: 'alice',
    turnId: 1,
    text: 'Hola',
    finalText: 'Hola',
    isFinal: false,
    languages: ['es'],
    at: 1000,
  });
  expect(translate).not.toHaveBeenCalled();
  expect(latest[0].source).toBe('Hola');

  // Final turn translates immediately and seeds context.
  clock = 1400;
  translator.pushTurn({
    type: 'caption_turn',
    speaker: 'alice',
    turnId: 1,
    text: 'Hola, ayer hablé con María.',
    finalText: 'Hola, ayer hablé con María.',
    isFinal: true,
    languages: ['es'],
    at: 1400,
  });
  await vi.waitFor(() => expect(latest[0].translation).toBe('[en] Hola, ayer hablé con María.'));

  // Next turn receives turn 1 as context.
  clock = 2400;
  translator.pushTurn({
    type: 'caption_turn',
    speaker: 'alice',
    turnId: 2,
    text: 'Ella confirmó la reunión.',
    finalText: 'Ella confirmó la reunión.',
    isFinal: true,
    languages: ['es'],
    at: 2400,
  });
  await vi.waitFor(() => expect(latest[1].translation).toBe('[en] Ella confirmó la reunión.'));
  expect(calls[1].context).toEqual(['Hola, ayer hablé con María.']);

  // Switching target language re-translates recent turns.
  translator.setTargetLanguage('fr');
  await vi.waitFor(() => expect(latest[1].translation).toBe('[fr] Ella confirmó la reunión.'));
  translator.dispose();
});

it('evaluates interim translation thresholds predictably', () => {
  expect(shouldTriggerInterimTranslation('', 'Hola', 100)).toBe(false);
  expect(shouldTriggerInterimTranslation('', 'Hola, cómo estás hoy', 100)).toBe(true);
  expect(shouldTriggerInterimTranslation('Hola,', 'Hola, cómo', 300)).toBe(false);
  expect(shouldTriggerInterimTranslation('Hola,', 'Hola, cómo estás,', 700)).toBe(true);
});
