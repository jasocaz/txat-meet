import { afterEach, expect, it, vi } from 'vitest';
import { startSonioxSession } from './startSonioxSession';

afterEach(() => vi.unstubAllGlobals());

function setup() {
  const sent: Array<string | ArrayBuffer> = [];
  let wsInstance: {
    url: string;
    protocols: string[];
    readyState: number;
    send: ReturnType<typeof vi.fn>;
    close: ReturnType<typeof vi.fn>;
    onopen: (() => void) | null;
    onmessage: ((event: { data: string }) => void) | null;
    onerror: (() => void) | null;
    onclose: (() => void) | null;
  } | null = null;

  class FakeWebSocket {
    static OPEN = 1;
    url: string;
    protocols: string[];
    readyState = 1;
    send = vi.fn((data: string | ArrayBuffer) => {
      sent.push(data);
    });
    close = vi.fn();
    onopen: (() => void) | null = null;
    onmessage: ((event: { data: string }) => void) | null = null;
    onerror: (() => void) | null = null;
    onclose: (() => void) | null = null;
    constructor(url: string, protocols: string[]) {
      this.url = url;
      this.protocols = protocols;
      wsInstance = this;
    }
  }

  const fakeScriptNode = {
    onaudioprocess: null as ((event: any) => void) | null,
    connect: vi.fn(),
    disconnect: vi.fn(),
  };
  const fakeAudioCtx = {
    state: 'running',
    sampleRate: 16000,
    destination: {},
    createMediaStreamSource: vi.fn(() => ({ connect: vi.fn(), disconnect: vi.fn() })),
    createGain: vi.fn(() => ({ gain: { value: 1 }, connect: vi.fn(), disconnect: vi.fn() })),
    createScriptProcessor: vi.fn(() => fakeScriptNode),
    close: vi.fn(async () => {}),
  };

  vi.stubGlobal('WebSocket', FakeWebSocket);
  vi.stubGlobal('AudioContext', function () {
    return fakeAudioCtx;
  });
  vi.stubGlobal('MediaStream', class {});

  const track = { stop: vi.fn() };
  const callbacks = { onTurn: vi.fn(), onLive: vi.fn(), onError: vi.fn() };
  return {
    sent,
    getWs: () => wsInstance!,
    fakeAudioCtx,
    track,
    callbacks,
  };
}

it('authenticates via soniox-api-key subprotocol, streams turns, and preserves LiveKit track', async () => {
  const { sent, getWs, fakeAudioCtx, track, callbacks } = setup();
  vi.stubGlobal(
    'fetch',
    vi.fn().mockResolvedValueOnce(Response.json({ apiKey: 'temp-soniox-key', model: 'stt-rt-v6' })),
  );

  const close = startSonioxSession(track as unknown as MediaStreamTrack, callbacks);
  await vi.waitFor(() => expect(getWs()).toBeTruthy());

  const ws = getWs();
  expect(ws.url).toBe('wss://stt-rt.soniox.com/transcribe-websocket');
  expect(ws.protocols).toEqual(['soniox-api-key', 'temp-soniox-key']);

  await ws.onopen?.();
  expect(callbacks.onLive).toHaveBeenCalledOnce();
  const config = JSON.parse(String(sent[0]));
  expect(config.model).toBe('stt-rt-v6');
  expect(config.audio_format).toBe('pcm_s16le');
  expect(config.enable_endpoint_detection).toBe(true);
  expect(config.enable_language_identification).toBe(true);

  ws.onmessage?.({
    data: JSON.stringify({
      tokens: [
        { text: 'Buenos días', is_final: true, language: 'es' },
        { text: '<end>', is_final: true },
      ],
    }),
  });
  expect(callbacks.onTurn).toHaveBeenCalledWith(
    expect.objectContaining({
      text: 'Buenos días',
      isFinal: true,
      languages: ['es'],
    }),
  );

  close();
  expect(ws.close).toHaveBeenCalledOnce();
  expect(fakeAudioCtx.close).toHaveBeenCalledOnce();
  expect(track.stop).not.toHaveBeenCalled();
  expect(callbacks.onError).not.toHaveBeenCalled();
});

it('surfaces server startup errors cleanly', async () => {
  const { track, callbacks } = setup();
  vi.stubGlobal(
    'fetch',
    vi.fn().mockResolvedValueOnce(Response.json({ error: 'Soniox API key missing.' }, { status: 503 })),
  );

  startSonioxSession(track as unknown as MediaStreamTrack, callbacks);
  await vi.waitFor(() =>
    expect(callbacks.onError).toHaveBeenCalledWith('Soniox API key missing.'),
  );
});
