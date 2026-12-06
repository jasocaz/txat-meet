import { describe, expect, it } from 'vitest';
import {
  CRYSTALLIZE_WINDOW_MS,
  EVAPORATE_DURATION_MS,
  SETTLED_HOLD_MS,
  computeTurnPhase,
  getVisibleStageItems,
  mergeGlassTimeline,
  tokenizeWords,
  type GlassStreamItem,
} from './livingGlassTurns';

describe('computeTurnPhase', () => {
  it('stays whispering when only source words exist', () => {
    expect(
      computeTurnPhase({
        source: 'Hola mundo',
        translation: '',
        updatedAt: 1000,
        now: 1500,
      }),
    ).toBe('whispering');
  });

  it('transitions crystallizing -> settled -> evaporating -> archived', () => {
    const base = {
      source: 'Bonjour tout le monde',
      translation: 'Hello everyone',
      updatedAt: 1000,
      lastTranslationAt: 1000,
    };

    expect(computeTurnPhase({ ...base, now: 1000 + CRYSTALLIZE_WINDOW_MS - 1 })).toBe(
      'crystallizing',
    );
    expect(computeTurnPhase({ ...base, now: 1000 + CRYSTALLIZE_WINDOW_MS + 100 })).toBe(
      'settled',
    );
    expect(computeTurnPhase({ ...base, now: 1000 + SETTLED_HOLD_MS + 100 })).toBe(
      'evaporating',
    );
    expect(
      computeTurnPhase({
        ...base,
        now: 1000 + SETTLED_HOLD_MS + EVAPORATE_DURATION_MS + 10,
      }),
    ).toBe('archived');
  });

  it('keeps pinned turns settled instead of evaporating', () => {
    expect(
      computeTurnPhase({
        source: 'Gracias',
        translation: 'Thank you',
        updatedAt: 1000,
        lastTranslationAt: 1000,
        now: 50000,
        pinned: true,
      }),
    ).toBe('settled');
  });
});

describe('mergeGlassTimeline and getVisibleStageItems', () => {
  const makeItem = (overrides: Partial<GlassStreamItem>): GlassStreamItem => ({
    id: 't1',
    kind: 'speech',
    speakerIdentity: 'alice',
    speakerName: 'Alice',
    isLocal: false,
    source: 'Hola',
    translation: 'Hello',
    language: 'en',
    startedAt: 100,
    updatedAt: 200,
    phase: 'settled',
    ...overrides,
  });

  it('merges speech and typed turns chronologically and deduplicates by id', () => {
    const merged = mergeGlassTimeline([
      makeItem({ id: 'typed-1', kind: 'typed', startedAt: 300, updatedAt: 300 }),
      makeItem({ id: 'speech-1', startedAt: 100, updatedAt: 150, translation: 'Hi' }),
      makeItem({ id: 'speech-1', startedAt: 100, updatedAt: 250, translation: 'Hi there' }),
    ]);

    expect(merged).toHaveLength(2);
    expect(merged[0].id).toBe('speech-1');
    expect(merged[0].translation).toBe('Hi there');
    expect(merged[1].id).toBe('typed-1');
  });

  it('excludes archived turns and caps stage items to latest N', () => {
    const timeline = [
      makeItem({ id: 'a', startedAt: 1, phase: 'archived' }),
      makeItem({ id: 'b', startedAt: 2, phase: 'evaporating' }),
      makeItem({ id: 'c', startedAt: 3, phase: 'settled' }),
      makeItem({ id: 'd', startedAt: 4, phase: 'crystallizing' }),
      makeItem({ id: 'e', startedAt: 5, phase: 'whispering' }),
    ];

    const visible = getVisibleStageItems(timeline, 3);
    expect(visible.map((i) => i.id)).toEqual(['c', 'd', 'e']);
  });
});

describe('tokenizeWords', () => {
  it('tokenizes English with punctuation preserved', () => {
    const tokens = tokenizeWords("That's a great idea!", 'en');
    const words = tokens.filter((t) => t.isWord).map((t) => t.text);
    expect(words).toContain('great');
    expect(words).toContain('idea');
    expect(tokens.map((t) => t.text).join('')).toBe("That's a great idea!");
  });

  it('tokenizes Japanese and Chinese without losing characters', () => {
    const ja = '今日はいい天気ですね。';
    const jaTokens = tokenizeWords(ja, 'ja');
    expect(jaTokens.some((t) => t.isWord)).toBe(true);
    expect(jaTokens.map((t) => t.text).join('')).toBe(ja);

    const zh = '我们明天见面吧！';
    const zhTokens = tokenizeWords(zh, 'zh');
    expect(zhTokens.some((t) => t.isWord)).toBe(true);
    expect(zhTokens.map((t) => t.text).join('')).toBe(zh);
  });
});
