import test from 'node:test';
import assert from 'node:assert/strict';
import {
  base64ToInt16,
  calculatePcmDurationMs,
  computeRmsDb,
  createSilencePcm16,
  float32ToInt16,
  int16ToBase64,
  int16ToFloat32,
  resampleBase64Pcm24To16,
  resampleInt16Pcm,
} from './audioResampler';

test('int16 <-> base64 round-trip preserves exact PCM samples', () => {
  const original = new Int16Array([-32768, -1024, 0, 1234, 32767]);
  const encoded = int16ToBase64(original);
  const decoded = base64ToInt16(encoded);
  assert.deepEqual(Array.from(decoded), Array.from(original));
});

test('resampleInt16Pcm converts 24kHz to 16kHz at exact 2:3 sample ratio', () => {
  const sampleCount24k = 2400; // 100ms at 24kHz
  const input = new Int16Array(sampleCount24k);
  const freq = 440;
  for (let i = 0; i < sampleCount24k; i++) {
    input[i] = Math.round(Math.sin((2 * Math.PI * freq * i) / 24000) * 16000);
  }

  const output = resampleInt16Pcm(input, 24000, 16000);
  assert.equal(output.length, 1600); // 100ms at 16kHz

  // Check zero crossings roughly match 440Hz over 0.1s (~88 crossings)
  let zeroCrossings = 0;
  for (let i = 1; i < output.length; i++) {
    if ((output[i - 1] < 0 && output[i] >= 0) || (output[i - 1] >= 0 && output[i] < 0)) {
      zeroCrossings++;
    }
  }
  assert.ok(zeroCrossings >= 84 && zeroCrossings <= 92, `Expected ~88 crossings, got ${zeroCrossings}`);
});

test('resampleBase64Pcm24To16 returns expected duration and output size', () => {
  const pcm24 = new Int16Array(4800); // 200ms
  pcm24.fill(5000);
  const b64 = int16ToBase64(pcm24);
  const res = resampleBase64Pcm24To16(b64);
  assert.equal(res.inputSamples, 4800);
  assert.equal(res.outputSamples, 3200);
  assert.equal(res.durationMs, 200);
  assert.equal(base64ToInt16(res.base64Pcm16k).length, 3200);
});

test('createSilencePcm16 generates exact zero samples for 16kHz silence', () => {
  const silence = createSilencePcm16(500, 16000);
  assert.equal(silence.length, 8000);
  assert.equal(silence.every((s) => s === 0), true);
  assert.equal(calculatePcmDurationMs(silence.length, 16000), 500);
});

test('float32 <-> int16 conversion clamps safely and computes VU dB accurately', () => {
  const f = new Float32Array([-1.5, -1, 0, 0.5, 1.5]);
  const i16 = float32ToInt16(f);
  assert.equal(i16[0], -32768);
  assert.equal(i16[2], 0);
  assert.equal(i16[4], 32767);

  const back = int16ToFloat32(new Int16Array([0, 16384]));
  assert.equal(back[0], 0);
  assert.ok(Math.abs(back[1] - 0.5) < 1e-4);

  const silentVu = computeRmsDb(new Float32Array(256));
  assert.equal(silentVu.normalized, 0);
  assert.equal(silentVu.db, -60);

  const loud = new Float32Array(256).fill(0.5);
  const loudVu = computeRmsDb(loud);
  assert.ok(loudVu.normalized > 0.8 && loudVu.normalized < 1);
});
