import { startCaptionSession, type TranscriptSide } from './startCaptionSession';

type Callbacks = Parameters<typeof startCaptionSession>[2];

// Keep the working interpreter until its replacement produces source words.
// Silence between utterances doesn't count as time spent waiting for source text.
export function startRecoverableCaptions(track: MediaStreamTrack, language: string, callbacks: Callbacks) {
  type Session = { close: () => void; offset?: number };
  let active: Session;
  let replacement: Session | undefined;
  let attempts = 0;
  let untranslatedSourceMs = 0;
  let lastOutput: number | undefined;
  let latestFrame = -1;
  let recoveryTimer: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;

  function discardReplacement() {
    clearTimeout(recoveryTimer);
    replacement?.close();
    replacement = undefined;
  }
  function recover() {
    attempts++;
    replacement = open();
    recoveryTimer = setTimeout(() => {
      discardReplacement();
      callbacks.onError('Source captions are delayed. Translation is still running.');
    }, 15000);
  }
  function open(): Session {
    const session: Session = { close: () => {} };
    session.close = startCaptionSession(track, language, {
      onLive: () => { if (!stopped && session === active) callbacks.onLive(); },
      onError: message => {
        if (stopped) return;
        if (session === replacement) discardReplacement();
        callbacks.onError(message);
      },
      onDelta: (side: TranscriptSide, delta, at) => {
        if (stopped) return;
        const words = /[\p{L}\p{N}]/u.test(delta);
        if (session === replacement) {
          if (side !== 'source' || !words) return;
          clearTimeout(recoveryTimer);
          active.close();
          active = session;
          replacement = undefined;
          // The new peer's elapsed_ms begins at zero. Keep history on one timeline.
          session.offset = latestFrame + 1800 - at;
          callbacks.onLive();
        }
        if (session !== active) return;
        const frame = at + (session.offset ?? 0);
        latestFrame = Math.max(frame, latestFrame);
        callbacks.onDelta(side, delta, frame);
        if (!words) return;
        if (side === 'source') {
          if (replacement) discardReplacement();
          if (attempts) callbacks.onLive();
          attempts = 0;
          untranslatedSourceMs = 0;
          lastOutput = undefined;
        } else {
          const now = performance.now();
          if (lastOutput !== undefined) untranslatedSourceMs += Math.min(1000, now - lastOutput);
          lastOutput = now;
          if (!replacement && attempts < 2 && untranslatedSourceMs >= 6000) {
            untranslatedSourceMs = 0;
            recover();
          }
        }
      },
    });
    return session;
  }
  active = open();
  return () => {
    stopped = true;
    discardReplacement();
    active.close();
  };
}
