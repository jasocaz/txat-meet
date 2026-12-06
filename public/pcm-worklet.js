const TARGET_SAMPLE_RATE = 16000;
const CHUNK_SAMPLES = 1600; // 100ms at 16kHz

class Pcm16WorkletProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this._buffer = new Int16Array(CHUNK_SAMPLES);
    this._offset = 0;
    this._ratio = sampleRate / TARGET_SAMPLE_RATE;
    this._phase = 0;
  }

  process(inputs) {
    const input = inputs[0]?.[0];
    if (!input || input.length === 0) return true;

    let pos = this._phase;
    while (pos < input.length) {
      const idx = Math.floor(pos);
      const frac = pos - idx;
      const s0 = input[idx];
      const s1 = idx + 1 < input.length ? input[idx + 1] : s0;
      const sample = s0 + (s1 - s0) * frac;
      const clamped = Math.max(-1, Math.min(1, sample));
      this._buffer[this._offset++] = clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff;

      if (this._offset >= CHUNK_SAMPLES) {
        const out = this._buffer;
        this._buffer = new Int16Array(CHUNK_SAMPLES);
        this._offset = 0;
        this.port.postMessage(out.buffer, [out.buffer]);
      }

      pos += this._ratio;
    }

    this._phase = pos - input.length;
    return true;
  }
}

registerProcessor('pcm16-worklet-processor', Pcm16WorkletProcessor);
