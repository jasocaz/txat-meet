import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { startCaptionSession } from './startCaptionSession';
import { startRecoverableCaptions } from './liveCaptionRecovery';

vi.mock('./startCaptionSession', () => ({ startCaptionSession: vi.fn() }));
const open = vi.mocked(startCaptionSession);
beforeEach(() => {
  vi.useFakeTimers();
  open.mockReset().mockImplementation(() => vi.fn());
});
afterEach(() => vi.useRealTimers());

function join() {
  const callbacks = { onDelta: vi.fn(), onError: vi.fn(), onLive: vi.fn() };
  const close = startRecoverableCaptions({} as MediaStreamTrack, 'es', callbacks);
  const original = open.mock.calls[0][2];
  original.onDelta('source', 'Wait', 100);
  function translateWhileStalled() {
    for (let i = 0; i < 7; i++) {
      vi.advanceTimersByTime(1000);
      original.onDelta('translation', ' texto', performance.now());
    }
  }
  return { callbacks, original, close, translateWhileStalled };
}

it('continues translating until replacement source arrives and preserves the timeline', () => {
  const { callbacks, original, close, translateWhileStalled } = join();
  translateWhileStalled();
  expect(open).toHaveBeenCalledTimes(2);
  original.onDelta('translation', 'último', 7500);
  const replacement = open.mock.calls[1][2];
  replacement.onDelta('translation', 'duplicate', 300);
  expect(callbacks.onDelta).toHaveBeenLastCalledWith('translation', 'último', 7500);
  replacement.onDelta('source', 'Next turn', 500);
  expect(callbacks.onDelta).toHaveBeenLastCalledWith('source', 'Next turn', 9300);
  expect(open.mock.results[0].value).toHaveBeenCalledOnce();
  close();
  expect(open.mock.results[1].value).toHaveBeenCalledOnce();
});

it('ignores silence and cancels recovery if the original source resumes', () => {
  const { original, translateWhileStalled } = join();
  vi.advanceTimersByTime(60000);
  original.onDelta('translation', 'Hola', 61000);
  expect(open).toHaveBeenCalledTimes(1);
  translateWhileStalled();
  original.onDelta('source', 'hello', 69000);
  expect(open.mock.results[1].value).toHaveBeenCalledOnce();
  expect(open.mock.results[0].value).not.toHaveBeenCalled();
});
