export type TranscriptSide = 'source' | 'translation';

export function startCaptionSession(track: MediaStreamTrack, language: string, callbacks: {
  onDelta: (side: TranscriptSide, delta: string, at: number) => void;
  onLive: () => void;
  onError: (message: string) => void;
}) {
  const pc = new RTCPeerConnection();
  const controller = new AbortController();
  const signal = controller.signal;
  const close = () => {
    if (signal.aborted) return;
    controller.abort();
    pc.close(); // LiveKit owns the microphone track.
  };
  const fail = (message: string) => {
    if (signal.aborted) return;
    close();
    callbacks.onError(message);
  };
  async function connect() {
    pc.addTrack(track, new MediaStream([track]));
    const channel = pc.createDataChannel('oai-events');
    channel.onopen = () => { if (!signal.aborted) callbacks.onLive(); };
    channel.onclose = () => fail('Caption connection closed.');
    channel.onerror = () => fail('Caption connection failed.');
    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'failed') fail('Caption connection failed.');
    };
    let clockOffset = -performance.now();
    channel.onmessage = ({ data }) => {
      if (signal.aborted) return;
      let event;
      try { event = JSON.parse(data); } catch { return; }
      if (event.type === 'error') return fail(event.error?.message || 'Live caption error.');
      if (typeof event.delta !== 'string') return;
      const now = performance.now();
      if (Number.isFinite(event.elapsed_ms)) clockOffset = event.elapsed_ms - now;
      const at = Number.isFinite(event.elapsed_ms) ? event.elapsed_ms : now + clockOffset;
      if (event.type === 'session.input_transcript.delta') callbacks.onDelta('source', event.delta, at);
      if (event.type === 'session.output_transcript.delta') callbacks.onDelta('translation', event.delta, at);
    };
    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    const secret = await fetch('/api/translation-session', {
      method: 'POST', signal, headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ language }),
    });
    const result = await secret.json();
    if (!secret.ok) throw new Error(result.error || 'Could not start live captions.');
    const answer = await fetch('https://api.openai.com/v1/realtime/translations/calls', {
      method: 'POST', signal, body: offer.sdp,
      headers: { Authorization: `Bearer ${result.value}`, 'Content-Type': 'application/sdp' },
    });
    if (!answer.ok) {
      const error = await answer.json().catch(() => ({}));
      throw new Error(error.error?.message || `Caption connection failed (${answer.status}).`);
    }
    await pc.setRemoteDescription({ type: 'answer', sdp: await answer.text() });
  }
  void connect().catch(error => fail(error.message));
  return close;
}
