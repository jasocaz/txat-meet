import { captionLanguages } from './captionLanguages';
import { createSonioxTurnAssembler, type SonioxToken, type SonioxTurnEvent } from './sonioxTurns';

const SONIOX_WS_URL = 'wss://stt-rt.soniox.com/transcribe-websocket';
const TARGET_SAMPLE_RATE = 16000;
const KEEPALIVE_INTERVAL_MS = 5000;
const MAX_RECONNECT_ATTEMPTS = 2;

export type SonioxSessionCallbacks = {
  onTurn: (turn: SonioxTurnEvent) => void;
  onLive: () => void;
  onError: (message: string) => void;
};

export function downsampleToPcm16(input: Float32Array, inputSampleRate: number): ArrayBuffer {
  const ratio = inputSampleRate / TARGET_SAMPLE_RATE;
  const outputLength = Math.max(1, Math.floor(input.length / ratio));
  const out = new Int16Array(outputLength);
  for (let i = 0; i < outputLength; i++) {
    const pos = i * ratio;
    const idx = Math.floor(pos);
    const frac = pos - idx;
    const s0 = input[idx] ?? 0;
    const s1 = input[Math.min(idx + 1, input.length - 1)] ?? s0;
    const sample = Math.max(-1, Math.min(1, s0 + (s1 - s0) * frac));
    out[i] = sample < 0 ? sample * 0x8000 : sample * 0x7fff;
  }
  return out.buffer;
}

export function startSonioxSession(
  track: MediaStreamTrack,
  callbacks: SonioxSessionCallbacks,
): () => void {
  let stopped = false;
  let ws: WebSocket | null = null;
  let audioCtx: AudioContext | null = null;
  let sourceNode: MediaStreamAudioSourceNode | null = null;
  let processorNode: AudioNode | null = null;
  let silentGain: GainNode | null = null;
  let keepaliveTimer: ReturnType<typeof setInterval> | undefined;
  let reconnectTimer: ReturnType<typeof setTimeout> | undefined;
  let controller = new AbortController();
  let lastAudioSentAt = 0;
  let reconnectAttempts = 0;
  let nextTurnId = Math.max(1, Math.floor(Date.now() % 1_000_000) * 100);

  function cleanupAudio() {
    try {
      sourceNode?.disconnect();
    } catch {}
    try {
      processorNode?.disconnect();
    } catch {}
    try {
      silentGain?.disconnect();
    } catch {}
    try {
      void audioCtx?.close();
    } catch {}
    sourceNode = null;
    processorNode = null;
    silentGain = null;
    audioCtx = null;
  }

  function cleanupSocket() {
    clearInterval(keepaliveTimer);
    keepaliveTimer = undefined;
    const current = ws;
    ws = null;
    if (current) {
      current.onopen = null;
      current.onmessage = null;
      current.onerror = null;
      current.onclose = null;
      try {
        if (current.readyState === WebSocket.OPEN) {
          current.send('');
        }
        current.close();
      } catch {}
    }
  }

  function close() {
    if (stopped) return;
    stopped = true;
    clearTimeout(reconnectTimer);
    controller.abort();
    cleanupAudio();
    cleanupSocket();
  }

  function fail(message: string) {
    if (stopped) return;
    console.error('[soniox] Caption session failed:', message);
    close();
    callbacks.onError(message);
  }

  function sendAudioChunk(buffer: ArrayBuffer) {
    if (stopped || !ws || ws.readyState !== WebSocket.OPEN) return;
    lastAudioSentAt = Date.now();
    ws.send(buffer);
  }

  async function attachAudioCapture() {
    cleanupAudio();
    const AudioCtx =
      globalThis.AudioContext ||
      (globalThis as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) {
      throw new Error('Browser does not support Web Audio capture.');
    }

    // Use the device's native sample rate to avoid cross-sample-rate errors in
    // createMediaStreamSource; the PCM worklet and fallback resampler convert to 16kHz.
    audioCtx = new AudioCtx();
    if (audioCtx.state === 'suspended') {
      await audioCtx.resume().catch(() => {});
    }

    // Wrap LiveKit's track without taking ownership (never call track.stop()).
    sourceNode = audioCtx.createMediaStreamSource(new MediaStream([track]));
    silentGain = audioCtx.createGain();
    silentGain.gain.value = 0;

    let attachedWorklet = false;
    if (audioCtx.audioWorklet && typeof AudioWorkletNode !== 'undefined') {
      try {
        await audioCtx.audioWorklet.addModule('/pcm-worklet.js');
        if (stopped || !audioCtx) return;
        const worklet = new AudioWorkletNode(audioCtx, 'pcm16-worklet-processor');
        worklet.port.onmessage = (event: MessageEvent<ArrayBuffer>) => {
          if (event.data instanceof ArrayBuffer) {
            sendAudioChunk(event.data);
          }
        };
        sourceNode.connect(worklet);
        worklet.connect(silentGain);
        silentGain.connect(audioCtx.destination);
        processorNode = worklet;
        attachedWorklet = true;
      } catch {
        attachedWorklet = false;
      }
    }

    if (!attachedWorklet && audioCtx && sourceNode && silentGain) {
      const scriptNode = audioCtx.createScriptProcessor(4096, 1, 1);
      const sampleRate = audioCtx.sampleRate;
      scriptNode.onaudioprocess = (event: AudioProcessingEvent) => {
        const input = event.inputBuffer.getChannelData(0);
        if (input && input.length > 0) {
          sendAudioChunk(downsampleToPcm16(input, sampleRate));
        }
      };
      sourceNode.connect(scriptNode);
      scriptNode.connect(silentGain);
      silentGain.connect(audioCtx.destination);
      processorNode = scriptNode;
    }
  }

  async function connect() {
    if (stopped) return;
    controller = new AbortController();
    const signal = controller.signal;
    const assembler = createSonioxTurnAssembler(nextTurnId);

    const resp = await fetch('/api/soniox-session', {
      method: 'POST',
      signal,
    });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok || typeof data.apiKey !== 'string') {
      throw new Error(data.error || `Could not start Soniox session (${resp.status}).`);
    }
    if (stopped) return;

    const model = typeof data.model === 'string' && data.model ? data.model : 'stt-rt-v6';
    const socket = new WebSocket(SONIOX_WS_URL, ['soniox-api-key', data.apiKey]);
    ws = socket;

    socket.onopen = async () => {
      if (stopped || ws !== socket) return;
      try {
        socket.send(
          JSON.stringify({
            model,
            audio_format: 'pcm_s16le',
            sample_rate: TARGET_SAMPLE_RATE,
            num_channels: 1,
            enable_endpoint_detection: true,
            enable_language_identification: true,
            language_hints: captionLanguages.map(([code]) => code),
          }),
        );
        lastAudioSentAt = Date.now();
        await attachAudioCapture();
        if (stopped || ws !== socket) return;
        reconnectAttempts = 0;
        keepaliveTimer = setInterval(() => {
          if (stopped || ws !== socket || socket.readyState !== WebSocket.OPEN) return;
          if (Date.now() - lastAudioSentAt >= 4000) {
            socket.send(JSON.stringify({ type: 'keepalive' }));
          }
        }, KEEPALIVE_INTERVAL_MS);
        callbacks.onLive();
      } catch (err: any) {
        fail(err?.message || 'Could not start microphone capture.');
      }
    };

    socket.onmessage = (event: MessageEvent) => {
      if (stopped || ws !== socket || typeof event.data !== 'string') return;
      let msg: {
        tokens?: SonioxToken[];
        error_code?: number;
        error_message?: string;
        finished?: boolean;
      };
      try {
        msg = JSON.parse(event.data);
      } catch {
        return;
      }

      if (msg.error_code || msg.error_message) {
        return fail(msg.error_message || `Soniox error (${msg.error_code}).`);
      }

      if (Array.isArray(msg.tokens) && msg.tokens.length > 0) {
        const events = assembler.pushTokens(msg.tokens);
        for (const turn of events) {
          callbacks.onTurn(turn);
        }
      }

      if (msg.finished) {
        const pending = assembler.finalizePending();
        if (pending) callbacks.onTurn(pending);
      }
    };

    socket.onerror = () => {
      if (stopped || ws !== socket) return;
      // onclose handles reconnect / final error reporting.
    };

    socket.onclose = (event) => {
      if (stopped || ws !== socket) return;
      console.warn('[soniox] WebSocket closed:', event?.code, event?.reason);
      const pending = assembler.finalizePending();
      if (pending) callbacks.onTurn(pending);
      nextTurnId = assembler.getNextTurnId();
      cleanupAudio();
      cleanupSocket();

      if (reconnectAttempts < MAX_RECONNECT_ATTEMPTS) {
        reconnectAttempts += 1;
        const delayMs = 600 * reconnectAttempts;
        reconnectTimer = setTimeout(() => {
          void connect().catch((err: any) =>
            fail(err?.message || 'Soniox caption connection failed.'),
          );
        }, delayMs);
      } else {
        const detail = event?.reason ? ` (${event.reason})` : event?.code ? ` (code ${event.code})` : '';
        fail(`Soniox caption connection closed${detail}.`);
      }
    };
  }

  void connect().catch((err: any) => {
    if (!stopped) fail(err?.message || 'Could not start Soniox captions.');
  });

  return close;
}
