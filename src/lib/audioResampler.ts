/**
 * Pure PCM 16-bit little-endian audio utilities for dual Gemini Live API bridging:
 * - 24kHz Gemini Live output -> 16kHz Gemini Live input downsampling with light low-pass filtering
 * - Base64 <-> Int16Array cross-environment conversion (Node & Browser)
 * - Silence frame generation and RMS / dB metering
 */

export function int16ToBase64(samples: Int16Array): string {
  const bytes = new Uint8Array(samples.buffer, samples.byteOffset, samples.byteLength);
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('base64');
  }
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, Math.min(i + chunkSize, bytes.length));
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

export function base64ToInt16(base64: string): Int16Array {
  if (!base64) return new Int16Array(0);
  if (typeof Buffer !== 'undefined') {
    const buf = Buffer.from(base64, 'base64');
    const aligned = new Uint8Array(buf.byteLength);
    aligned.set(buf);
    return new Int16Array(aligned.buffer, 0, Math.floor(aligned.byteLength / 2));
  }
  const binary = atob(base64);
  const len = binary.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Int16Array(bytes.buffer, 0, Math.floor(bytes.byteLength / 2));
}

export function float32ToInt16(float32: Float32Array): Int16Array {
  const out = new Int16Array(float32.length);
  for (let i = 0; i < float32.length; i++) {
    const clamped = Math.max(-1, Math.min(1, float32[i]));
    out[i] = clamped < 0 ? Math.round(clamped * 0x8000) : Math.round(clamped * 0x7fff);
  }
  return out;
}

export function int16ToFloat32(int16: Int16Array): Float32Array<ArrayBuffer> {
  const out = new Float32Array(new ArrayBuffer(int16.length * 4));
  for (let i = 0; i < int16.length; i++) {
    out[i] = int16[i] / 32768;
  }
  return out;
}

/**
 * Resamples mono 16-bit PCM between arbitrary sample rates (primarily 24kHz -> 16kHz).
 * Applies a lightweight 3-tap anti-aliasing filter when downsampling to preserve speech clarity.
 */
export function resampleInt16Pcm(
  input: Int16Array,
  fromRate: number,
  toRate: number,
): Int16Array {
  if (input.length === 0) return new Int16Array(0);
  if (fromRate <= 0 || toRate <= 0) {
    throw new Error(`Invalid sample rates: fromRate=${fromRate}, toRate=${toRate}`);
  }
  if (fromRate === toRate) {
    return new Int16Array(input);
  }

  const ratio = fromRate / toRate;
  const outputLength = Math.max(1, Math.floor(input.length / ratio));
  const output = new Int16Array(outputLength);

  let source: Int16Array | Float32Array = input;
  if (toRate < fromRate && input.length >= 3) {
    // 3-tap [0.25, 0.5, 0.25] low-pass prefilter reduces aliasing above target Nyquist
    const filtered = new Float32Array(input.length);
    filtered[0] = input[0];
    filtered[input.length - 1] = input[input.length - 1];
    for (let i = 1; i < input.length - 1; i++) {
      filtered[i] = 0.25 * input[i - 1] + 0.5 * input[i] + 0.25 * input[i + 1];
    }
    source = filtered;
  }

  for (let i = 0; i < outputLength; i++) {
    const srcPos = i * ratio;
    const idx = Math.floor(srcPos);
    const frac = srcPos - idx;
    const s0 = source[idx] ?? 0;
    const s1 = source[Math.min(idx + 1, source.length - 1)] ?? s0;
    const sample = s0 + (s1 - s0) * frac;
    output[i] = Math.max(-32768, Math.min(32767, Math.round(sample)));
  }

  return output;
}

export function resampleBase64Pcm24To16(base64Pcm24k: string): {
  base64Pcm16k: string;
  inputSamples: number;
  outputSamples: number;
  durationMs: number;
} {
  const pcm24 = base64ToInt16(base64Pcm24k);
  const pcm16 = resampleInt16Pcm(pcm24, 24000, 16000);
  return {
    base64Pcm16k: int16ToBase64(pcm16),
    inputSamples: pcm24.length,
    outputSamples: pcm16.length,
    durationMs: calculatePcmDurationMs(pcm24.length, 24000),
  };
}

export function createSilencePcm16(durationMs: number, sampleRate = 16000): Int16Array {
  const sampleCount = Math.max(0, Math.round((durationMs / 1000) * sampleRate));
  return new Int16Array(sampleCount);
}

export function calculatePcmDurationMs(sampleCount: number, sampleRate: number): number {
  if (sampleCount <= 0 || sampleRate <= 0) return 0;
  return (sampleCount / sampleRate) * 1000;
}

export function computeRmsDb(samples: Float32Array): {
  rms: number;
  db: number;
  normalized: number;
} {
  if (samples.length === 0) {
    return { rms: 0, db: -60, normalized: 0 };
  }
  let sumSq = 0;
  for (let i = 0; i < samples.length; i++) {
    const s = samples[i];
    sumSq += s * s;
  }
  const rms = Math.sqrt(sumSq / samples.length);
  const db = rms > 1e-6 ? Math.max(-60, 20 * Math.log10(rms)) : -60;
  // Map -54dB..0dB to 0..1 for responsive studio VU meter
  const normalized = Math.max(0, Math.min(1, (db + 54) / 54));
  return { rms, db, normalized };
}
