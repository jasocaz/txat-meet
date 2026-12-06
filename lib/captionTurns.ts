import type { TranscriptSide } from './startCaptionSession';

type Fragment = { text: string; at: number };
export type CaptionTurn = {
  start: number;
  lastSourceAt?: number;
  source: string;
  translation: Fragment[];
};

function endsSentence(text: string) {
  return /[.!?…。！？][”’"')\]]*\s*$/u.test(text);
}

// Translation sessions stream continuously. Use gaps in the source transcript's
// audio-frame timestamps so a slow translation doesn't keep the speaker's turn open.
export function appendCaption(turns: CaptionTurn[], side: TranscriptSide, text: string, at: number): CaptionTurn[] {
  if (!text) return turns;
  const next = turns.slice();
  if (!next.length) next.push({ start: 0, source: '', translation: [] });
  let index = next.length - 1;
  while (index > 0 && next[index].start > at) index--;
  let turn = next[index];

  if (side === 'translation') {
    const last = turn.translation[turn.translation.length - 1];
    const translatedTail = turn.translation.slice(-4).map(fragment => fragment.text).join('');
    const gap = endsSentence(translatedTail) ? 1000 : 1800;
    if (index === next.length - 1 && last && at - last.at >= gap &&
        at - (turn.lastSourceAt ?? turn.start) >= 1800 && /[\p{L}\p{N}]/u.test(text)) {
      next.push({ start: at, source: '', translation: [{ text, at }] });
    } else {
      next[index] = { ...turn, translation: [...turn.translation, { text, at }].slice(-1200) };
    }
    return next.slice(-60);
  }

  const pauseMs = endsSentence(turn.source) ? 1000 : 1800;
  if (index === next.length - 1 && turn.lastSourceAt !== undefined &&
      at - turn.lastSourceAt >= pauseMs && /[\p{L}\p{N}]/u.test(text)) {
    // A translated fragment can arrive before its corresponding source event.
    const boundary = at;
    next[index] = { ...turn, translation: turn.translation.filter(part => part.at < boundary) };
    turn = { start: boundary, source: '', translation: turn.translation.filter(part => part.at >= boundary) };
    index = next.length;
  }
  next[index] = {
    ...turn,
    source: (turn.source + text).slice(-6000),
    lastSourceAt: /[\p{L}\p{N}]/u.test(text) ? Math.max(at, turn.lastSourceAt ?? 0) : turn.lastSourceAt,
  };
  return next.slice(-60);
}
