import test from 'node:test';
import assert from 'node:assert/strict';
import {
  NATIVE_MP4_MIME_CANDIDATES,
  formatFileSize,
  formatVideoFilename,
  selectRecentSubtitles,
  selectVideoRecordingStrategy,
  wrapJapaneseTextLines,
} from './videoExport';
import { TranscriptEntry } from '../types/podcast';

test('selectVideoRecordingStrategy prioritizes native MP4 candidates in strict order', () => {
  const s1 = selectVideoRecordingStrategy({
    isMediaRecorderTypeSupported: (m) => m === NATIVE_MP4_MIME_CANDIDATES[0],
    hasWebCodecs: true,
  });
  assert.equal(s1.mode, 'native-mp4');
  assert.equal(s1.mimeType, 'video/mp4;codecs=avc1.42E01E,mp4a.40.2');
  assert.equal(s1.extension, 'mp4');

  const s2 = selectVideoRecordingStrategy({
    isMediaRecorderTypeSupported: (m) => m === NATIVE_MP4_MIME_CANDIDATES[1],
    hasWebCodecs: true,
  });
  assert.equal(s2.mode, 'native-mp4');
  assert.equal(s2.mimeType, 'video/mp4;codecs=avc1,mp4a.40.2');
  assert.equal(s2.extension, 'mp4');

  const s3 = selectVideoRecordingStrategy({
    isMediaRecorderTypeSupported: (m) => m === 'video/mp4',
    hasWebCodecs: false,
  });
  assert.equal(s3.mode, 'native-mp4');
  assert.equal(s3.mimeType, 'video/mp4');
  assert.equal(s3.extension, 'mp4');
});

test('selectVideoRecordingStrategy falls back to WebCodecs MP4 when native MP4 is unsupported', () => {
  const s = selectVideoRecordingStrategy({
    isMediaRecorderTypeSupported: (m) => m.startsWith('video/webm'),
    hasWebCodecs: true,
  });
  assert.equal(s.mode, 'webcodecs-mp4');
  assert.equal(s.mimeType, 'video/mp4');
  assert.equal(s.extension, 'mp4');
  assert.equal(s.formatLabel, 'MP4');
});

test('selectVideoRecordingStrategy falls back honestly to WEBM only when both MP4 paths fail', () => {
  const s = selectVideoRecordingStrategy({
    isMediaRecorderTypeSupported: (m) => m === 'video/webm;codecs=vp8,opus',
    hasWebCodecs: false,
  });
  assert.equal(s.mode, 'webm');
  assert.equal(s.mimeType, 'video/webm;codecs=vp8,opus');
  assert.equal(s.extension, 'webm');
  assert.equal(s.formatLabel, 'WEBM');
});

test('formatVideoFilename outputs neon-wave-fm-YYYYMMDD-HHMMSS with genuine extension', () => {
  const date = new Date(2026, 11, 2, 9, 5, 7); // 2026-12-02 09:05:07 local
  assert.equal(formatVideoFilename(date, 'mp4'), 'neon-wave-fm-20261202-090507.mp4');
  assert.equal(formatVideoFilename(date, 'webm'), 'neon-wave-fm-20261202-090507.webm');
  assert.equal(formatFileSize(512 * 1024), '512 KB');
  assert.equal(formatFileSize(2.5 * 1024 * 1024), '2.5 MB');
});

test('selectRecentSubtitles and wrapJapaneseTextLines keep captions concise and readable', () => {
  const mk = (id: string, text: string): TranscriptEntry => ({
    id,
    speaker: 'A',
    speakerName: 'ミナ',
    text,
    elapsedSec: 5,
    isFinal: true,
    timestamp: 1000,
  });

  const recent = selectRecentSubtitles([mk('1', 'a'), mk('2', 'b'), mk('3', 'c'), mk('4', 'd')], 3);
  assert.deepEqual(
    recent.map((r) => r.id),
    ['2', '3', '4'],
  );

  const wrapped = wrapJapaneseTextLines('あいうえおかきくけこさしすせそ', 6, 2);
  assert.equal(wrapped.length, 2);
  assert.equal(wrapped[0], 'あいうえおか');
  assert.equal(wrapped[1], 'きくけこさ…');
});
