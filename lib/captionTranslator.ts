export const CAPTION_DATA_TOPIC = 'txat.captions.v2';

export type CaptionTranscriptMessage = {
  type: 'caption_turn';
  speaker: string;
  turnId: number;
  text: string;
  finalText: string;
  isFinal: boolean;
  languages: string[];
  at: number;
};

export type TranslatedCaptionTurn = {
  turnId: number;
  start: number;
  source: string;
  translation: string;
  isFinal: boolean;
  languages: string[];
};

const HAS_WORD = /[\p{L}\p{N}]/u;
const ENDS_CLAUSE = /[,.;:!?…。！？][”’"')\]]*\s*$/u;
const MAX_VISIBLE_TURNS = 60;
const MAX_CONTEXT_TURNS = 4;
const INTERIM_MIN_INTERVAL_MS = 650;
const INTERIM_MIN_NEW_WORDS = 4;

function countWords(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  return trimmed.split(/\s+/).length;
}

export function shouldSkipTranslation(languages: ReadonlyArray<string>, targetLanguage: string): boolean {
  return languages.length === 1 && languages[0] === targetLanguage;
}

export function shouldTriggerInterimTranslation(
  prevTranslatedSource: string,
  nextSource: string,
  elapsedMs: number,
): boolean {
  const cleaned = nextSource.trim();
  if (!cleaned || !HAS_WORD.test(cleaned)) return false;
  if (cleaned === prevTranslatedSource.trim()) return false;

  const prevWords = countWords(prevTranslatedSource);
  const nextWords = countWords(cleaned);
  const addedWords = Math.max(0, nextWords - prevWords);

  if (!prevTranslatedSource.trim()) {
    return nextWords >= INTERIM_MIN_NEW_WORDS || ENDS_CLAUSE.test(cleaned) || elapsedMs >= INTERIM_MIN_INTERVAL_MS;
  }

  if (elapsedMs < INTERIM_MIN_INTERVAL_MS) return false;
  return addedWords >= INTERIM_MIN_NEW_WORDS || (ENDS_CLAUSE.test(cleaned) && addedWords >= 1);
}

export type TranslateCaptionRequest = {
  text: string;
  target: string;
  context: string[];
  sourceLang?: string;
  signal: AbortSignal;
};

export type TranslateCaptionFn = (req: TranslateCaptionRequest) => Promise<string>;

async function defaultTranslateCaption(req: TranslateCaptionRequest): Promise<string> {
  const resp = await fetch('/api/translate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    signal: req.signal,
    body: JSON.stringify({
      text: req.text,
      target: req.target,
      context: req.context,
      sourceLang: req.sourceLang,
      mode: 'caption',
    }),
  });
  if (!resp.ok) {
    throw new Error(`Translation failed (${resp.status})`);
  }
  const data = await resp.json();
  return String(data?.translated ?? '').trim();
}

export function createCaptionTranslator(options: {
  targetLanguage: string;
  onTurnsChange: (turns: TranslatedCaptionTurn[]) => void;
  onError?: (message: string) => void;
  translate?: TranslateCaptionFn;
  now?: () => number;
}) {
  let targetLanguage = options.targetLanguage;
  const translate = options.translate ?? defaultTranslateCaption;
  const now = options.now ?? (() => performance.now());

  let turns: TranslatedCaptionTurn[] = [];
  const contextHistory: Array<{ turnId: number; text: string }> = [];
  const lastTranslatedSource = new Map<number, string>();
  const firstSeenAt = new Map<number, number>();
  const lastRequestAt = new Map<number, number>();
  const requestSeq = new Map<number, number>();
  const inFlight = new Map<number, AbortController>();
  let disposed = false;

  function emit() {
    if (!disposed) {
      options.onTurnsChange(turns.slice());
    }
  }

  function getContextBefore(turnId: number): string[] {
    return contextHistory
      .filter((entry) => entry.turnId !== turnId)
      .slice(-MAX_CONTEXT_TURNS)
      .map((entry) => entry.text);
  }

  function recordContext(turnId: number, text: string) {
    const cleaned = text.trim();
    if (!cleaned) return;
    const existing = contextHistory.findIndex((entry) => entry.turnId === turnId);
    if (existing >= 0) {
      contextHistory[existing] = { turnId, text: cleaned };
    } else {
      contextHistory.push({ turnId, text: cleaned });
      if (contextHistory.length > MAX_CONTEXT_TURNS + 2) {
        contextHistory.splice(0, contextHistory.length - (MAX_CONTEXT_TURNS + 2));
      }
    }
  }

  function cancelInFlight(turnId: number) {
    const ctrl = inFlight.get(turnId);
    if (ctrl) {
      ctrl.abort();
      inFlight.delete(turnId);
    }
  }

  function dispatchTranslation(turnId: number, text: string, languages: string[], forceAbortPrevious: boolean) {
    const cleaned = text.trim();
    if (!cleaned || !HAS_WORD.test(cleaned)) return;

    if (shouldSkipTranslation(languages, targetLanguage)) {
      cancelInFlight(turnId);
      lastTranslatedSource.set(turnId, cleaned);
      turns = turns.map((t) => (t.turnId === turnId ? { ...t, translation: cleaned } : t));
      emit();
      return;
    }

    if (inFlight.has(turnId)) {
      if (!forceAbortPrevious) return;
      cancelInFlight(turnId);
    }

    const seq = (requestSeq.get(turnId) ?? 0) + 1;
    requestSeq.set(turnId, seq);
    lastTranslatedSource.set(turnId, cleaned);
    lastRequestAt.set(turnId, now());

    const controller = new AbortController();
    inFlight.set(turnId, controller);
    const activeTarget = targetLanguage;

    void translate({
      text: cleaned,
      target: activeTarget,
      context: getContextBefore(turnId),
      sourceLang: languages.length === 1 ? languages[0] : undefined,
      signal: controller.signal,
    })
      .then((translated) => {
        if (disposed || activeTarget !== targetLanguage) return;
        if (requestSeq.get(turnId) !== seq) return;
        inFlight.delete(turnId);
        if (!translated) return;
        turns = turns.map((t) => (t.turnId === turnId ? { ...t, translation: translated } : t));
        emit();
      })
      .catch((err: any) => {
        if (inFlight.get(turnId) === controller) {
          inFlight.delete(turnId);
        }
        if (disposed || controller.signal.aborted || err?.name === 'AbortError') return;
        options.onError?.(err?.message || 'Translation failed.');
      });
  }

  function pushTurn(msg: CaptionTranscriptMessage) {
    if (disposed) return;
    const text = msg.text.trim();
    if (!text) return;

    const index = turns.findIndex((t) => t.turnId === msg.turnId);
    if (index >= 0) {
      const existing = turns[index];
      turns = turns.slice();
      turns[index] = {
        ...existing,
        source: text,
        isFinal: existing.isFinal || msg.isFinal,
        languages: msg.languages.length > 0 ? msg.languages : existing.languages,
      };
    } else {
      turns = [
        ...turns,
        {
          turnId: msg.turnId,
          start: msg.at,
          source: text,
          translation: shouldSkipTranslation(msg.languages, targetLanguage) ? text : '',
          isFinal: msg.isFinal,
          languages: msg.languages,
        },
      ].slice(-MAX_VISIBLE_TURNS);
    }
    emit();

    if (shouldSkipTranslation(msg.languages, targetLanguage)) {
      if (msg.isFinal) recordContext(msg.turnId, text);
      dispatchTranslation(msg.turnId, text, msg.languages, true);
      return;
    }

    if (msg.isFinal) {
      dispatchTranslation(msg.turnId, text, msg.languages, true);
      recordContext(msg.turnId, text);
      return;
    }

    const prevSource = lastTranslatedSource.get(msg.turnId) ?? '';
    if (!firstSeenAt.has(msg.turnId)) {
      firstSeenAt.set(msg.turnId, now());
    }
    const refTime = lastRequestAt.get(msg.turnId) ?? firstSeenAt.get(msg.turnId)!;
    const elapsed = Math.max(0, now() - refTime);
    const candidate = msg.finalText.trim() || text;

    if (shouldTriggerInterimTranslation(prevSource, candidate, elapsed)) {
      dispatchTranslation(msg.turnId, candidate, msg.languages, false);
    }
  }

  function setTargetLanguage(nextLanguage: string) {
    if (disposed || nextLanguage === targetLanguage) return;
    targetLanguage = nextLanguage;
    inFlight.forEach((ctrl) => ctrl.abort());
    inFlight.clear();
    lastTranslatedSource.clear();
    lastRequestAt.clear();

    const recentToRetranslate = turns.slice(-5);
    const retranslateIds = new Set(recentToRetranslate.map((t) => t.turnId));
    turns = turns.map((t) =>
      retranslateIds.has(t.turnId)
        ? { ...t, translation: shouldSkipTranslation(t.languages, targetLanguage) ? t.source : '' }
        : t,
    );
    emit();

    for (const turn of recentToRetranslate) {
      if (!shouldSkipTranslation(turn.languages, targetLanguage)) {
        dispatchTranslation(turn.turnId, turn.source, turn.languages, true);
      }
    }
  }

  function dispose() {
    disposed = true;
    inFlight.forEach((ctrl) => ctrl.abort());
    inFlight.clear();
  }

  return {
    pushTurn,
    setTargetLanguage,
    dispose,
  };
}
