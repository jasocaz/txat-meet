export type SonioxToken = {
  text?: string;
  is_final?: boolean;
  language?: string;
};

export type SonioxTurnEvent = {
  turnId: number;
  text: string;
  finalText: string;
  isFinal: boolean;
  languages: string[];
};

const CONTROL_TOKENS = new Set(['<end>', '<fin>']);
const HAS_WORD = /[\p{L}\p{N}]/u;
const ENDS_SENTENCE = /[.!?…。！？][”’"')\]]*\s*$/u;
const MAX_MONOLOGUE_CHARS = 260;

export function createSonioxTurnAssembler(initialTurnId = 1) {
  let turnId = initialTurnId;
  let finalText = '';
  let languages = new Set<string>();
  let lastEmittedText = '';

  function resetTurn() {
    turnId += 1;
    finalText = '';
    languages = new Set<string>();
    lastEmittedText = '';
  }

  function pushTokens(tokens: ReadonlyArray<SonioxToken>): SonioxTurnEvent[] {
    const events: SonioxTurnEvent[] = [];
    let interimText = '';
    const interimLanguages = new Set<string>();

    const flushFinal = () => {
      const cleaned = finalText.trim();
      if (!cleaned) {
        finalText = '';
        languages = new Set<string>();
        return;
      }
      events.push({
        turnId,
        text: cleaned,
        finalText: cleaned,
        isFinal: true,
        languages: Array.from(languages),
      });
      resetTurn();
    };

    for (const token of tokens) {
      const raw = typeof token.text === 'string' ? token.text : '';
      if (!raw) continue;

      if (CONTROL_TOKENS.has(raw.trim())) {
        if (finalText.trim()) {
          flushFinal();
        }
        continue;
      }

      if (token.is_final) {
        finalText += raw;
        if (token.language && HAS_WORD.test(raw)) {
          languages.add(token.language);
        }
        if (finalText.trim().length >= MAX_MONOLOGUE_CHARS && ENDS_SENTENCE.test(finalText)) {
          flushFinal();
        }
      } else {
        interimText += raw;
        if (token.language && HAS_WORD.test(raw)) {
          interimLanguages.add(token.language);
        }
      }
    }

    const combined = (finalText + interimText).trim();
    if (combined && combined !== lastEmittedText) {
      lastEmittedText = combined;
      const combinedLangs = new Set<string>(languages);
      interimLanguages.forEach((lang) => combinedLangs.add(lang));
      events.push({
        turnId,
        text: combined,
        finalText: finalText.trim(),
        isFinal: false,
        languages: Array.from(combinedLangs),
      });
    }

    return events;
  }

  function finalizePending(): SonioxTurnEvent | null {
    const cleaned = finalText.trim();
    if (!cleaned) return null;
    const event: SonioxTurnEvent = {
      turnId,
      text: cleaned,
      finalText: cleaned,
      isFinal: true,
      languages: Array.from(languages),
    };
    resetTurn();
    return event;
  }

  return {
    pushTokens,
    finalizePending,
    getNextTurnId: () => turnId + (finalText.trim() ? 1 : 0),
  };
}
