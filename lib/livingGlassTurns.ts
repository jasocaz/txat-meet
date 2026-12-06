export type GlassTurnPhase =
  | 'whispering'
  | 'crystallizing'
  | 'settled'
  | 'evaporating'
  | 'archived';

export type GlassStreamItem = {
  id: string;
  kind: 'speech' | 'typed';
  speakerIdentity: string;
  speakerName: string;
  isLocal: boolean;
  isEcho?: boolean;
  echoTargetLanguage?: string;
  echoListenerName?: string;
  source: string;
  translation: string;
  language: string;
  startedAt: number;
  updatedAt: number;
  lastTranslationAt?: number;
  phase: GlassTurnPhase;
};

export type WordToken = {
  text: string;
  isWord: boolean;
  index: number;
};

export const CRYSTALLIZE_WINDOW_MS = 900;
export const SETTLED_HOLD_MS = 7500;
export const EVAPORATE_DURATION_MS = 3000;
export const WHISPER_STALE_MS = 12000;

export function computeTurnPhase(input: {
  source: string;
  translation: string;
  updatedAt: number;
  lastTranslationAt?: number;
  now: number;
  pinned?: boolean;
}): GlassTurnPhase {
  const hasTranslation = input.translation.trim().length > 0;
  const hasSource = input.source.trim().length > 0;

  if (!hasTranslation && !hasSource) {
    return 'archived';
  }

  if (input.pinned) {
    if (!hasTranslation) return 'whispering';
    const sinceTranslation = input.now - (input.lastTranslationAt ?? input.updatedAt);
    return sinceTranslation < CRYSTALLIZE_WINDOW_MS ? 'crystallizing' : 'settled';
  }

  if (!hasTranslation) {
    return input.now - input.updatedAt >= WHISPER_STALE_MS ? 'archived' : 'whispering';
  }

  const sinceTranslation = input.now - (input.lastTranslationAt ?? input.updatedAt);
  if (sinceTranslation < CRYSTALLIZE_WINDOW_MS) {
    return 'crystallizing';
  }

  const idleMs = input.now - input.updatedAt;
  if (idleMs < SETTLED_HOLD_MS) {
    return 'settled';
  }
  if (idleMs < SETTLED_HOLD_MS + EVAPORATE_DURATION_MS) {
    return 'evaporating';
  }
  return 'archived';
}

export function mergeGlassTimeline(items: GlassStreamItem[]): GlassStreamItem[] {
  const byId = new Map<string, GlassStreamItem>();
  for (const item of items) {
    const existing = byId.get(item.id);
    if (!existing || item.updatedAt >= existing.updatedAt) {
      byId.set(item.id, item);
    }
  }
  return Array.from(byId.values()).sort((a, b) => {
    if (a.startedAt !== b.startedAt) return a.startedAt - b.startedAt;
    return a.id.localeCompare(b.id);
  });
}

export function getVisibleStageItems(
  timeline: GlassStreamItem[],
  maxItems = 3,
): GlassStreamItem[] {
  return timeline
    .filter((item) => item.phase !== 'archived')
    .slice(-maxItems);
}

export function tokenizeWords(text: string, language = 'en'): WordToken[] {
  if (!text) return [];

  const IntlWithSegmenter = Intl as typeof Intl & {
    Segmenter?: new (
      locale?: string,
      options?: { granularity: 'word' | 'grapheme' | 'sentence' },
    ) => {
      segment: (input: string) => Iterable<{
        segment: string;
        index: number;
        isWordLike?: boolean;
      }>;
    };
  };

  if (typeof IntlWithSegmenter.Segmenter === 'function') {
    try {
      const segmenter = new IntlWithSegmenter.Segmenter(language, {
        granularity: 'word',
      });
      const tokens: WordToken[] = [];
      for (const seg of segmenter.segment(text)) {
        tokens.push({
          text: seg.segment,
          isWord: Boolean(seg.isWordLike),
          index: seg.index,
        });
      }
      return tokens;
    } catch {
      // Fallback below if locale is unsupported
    }
  }

  const tokens: WordToken[] = [];
  const pattern = /(\p{L}[\p{L}\p{M}'’-]*|\p{N}+|[^\p{L}\p{N}]+)/gu;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(text)) !== null) {
    const chunk = match[0];
    tokens.push({
      text: chunk,
      isWord: /[\p{L}\p{N}]/u.test(chunk),
      index: match.index,
    });
  }
  return tokens;
}
