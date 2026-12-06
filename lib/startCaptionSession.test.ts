import { afterEach, expect, it, vi } from 'vitest';
import { startCaptionSession } from './startCaptionSession';

afterEach(() => vi.unstubAllGlobals());

function setup() {
  const channel = { onmessage: (_: { data: string }) => {}, onopen: () => {}, onclose: () => {} };
  const peer = {
    addTrack: vi.fn(), createOffer: async () => ({ sdp: 'offer' }),
    setLocalDescription: vi.fn(), setRemoteDescription: vi.fn(), close: vi.fn(),
    createDataChannel: () => channel,
  };
  vi.stubGlobal('RTCPeerConnection', function () { return peer; });
  vi.stubGlobal('MediaStream', class {});
  const track = { stop: vi.fn() };
  const callbacks = { onDelta: vi.fn(), onLive: vi.fn(), onError: vi.fn() };
  const start = (lang: string) => startCaptionSession(track as unknown as MediaStreamTrack, lang, callbacks);
  return { channel, peer, track, callbacks, start };
}

it.each(['en', 'es'])('streams both transcripts for the listener target %s', async language => {
  const { channel, peer, track, callbacks, start } = setup();
  const fetch = vi.fn().mockResolvedValueOnce(Response.json({ value: 'short-lived' }))
    .mockResolvedValueOnce(new Response('answer'));
  vi.stubGlobal('fetch', fetch);
  const close = start(language);
  await vi.waitFor(() => expect(peer.setRemoteDescription).toHaveBeenCalledWith({ type: 'answer', sdp: 'answer' }));
  expect(JSON.parse(fetch.mock.calls[0][1].body)).toEqual({ language });
  expect(fetch.mock.calls[1][1].headers.Authorization).toBe('Bearer short-lived');
  channel.onopen();
  for (const [type, delta] of [['input', 'Hola'], ['output', 'Good'], ['output', ' morning']]) {
    channel.onmessage({ data: JSON.stringify({ type: 'session.' + type + '_transcript.delta', delta, elapsed_ms: 800 }) });
  }
  expect(callbacks.onDelta.mock.calls).toEqual([['source', 'Hola', 800], ['translation', 'Good', 800], ['translation', ' morning', 800]]);
  close();
  channel.onclose();
  expect(peer.close).toHaveBeenCalledOnce();
  expect(track.stop).not.toHaveBeenCalled();
  expect(callbacks.onError).not.toHaveBeenCalled();
});

it('reports startup failure and closes the connection', async () => {
  const { peer, callbacks, start } = setup();
  vi.stubGlobal('fetch', async () => Response.json({ error: 'Quota exhausted' }, { status: 429 }));
  start('es');
  await vi.waitFor(() => expect(callbacks.onError).toHaveBeenCalledWith('Quota exhausted'));
  expect(peer.close).toHaveBeenCalledOnce();
});
