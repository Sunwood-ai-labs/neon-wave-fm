import { TranscriptEntry } from '../types/podcast';

export const NATIVE_MP4_MIME_CANDIDATES = [
  'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
  'video/mp4;codecs=avc1,mp4a.40.2',
  'video/mp4',
] as const;

export const WEBM_FALLBACK_MIME_CANDIDATES = [
  'video/webm;codecs=vp9,opus',
  'video/webm;codecs=vp8,opus',
  'video/webm',
] as const;

export type VideoRecordingMode = 'native-mp4' | 'webcodecs-mp4' | 'webm';

export interface VideoRecordingStrategy {
  mode: VideoRecordingMode;
  mimeType: string;
  extension: 'mp4' | 'webm';
  formatLabel: 'MP4' | 'WEBM';
}

export interface VideoCapabilities {
  isMediaRecorderTypeSupported: (mimeType: string) => boolean;
  hasWebCodecs: boolean;
}

/**
 * Selects genuine container recording strategy without ever faking file extensions:
 * 1. Native MediaRecorder MP4 (avc1.42E01E,mp4a.40.2 -> avc1,mp4a.40.2 -> video/mp4)
 * 2. WebCodecs (VideoEncoder H.264 + AudioEncoder AAC) + mp4-muxer -> real .mp4
 * 3. Honest .webm fallback only when both MP4 paths are unsupported
 */
export function selectVideoRecordingStrategy(
  capabilities: VideoCapabilities,
): VideoRecordingStrategy {
  for (const mime of NATIVE_MP4_MIME_CANDIDATES) {
    if (capabilities.isMediaRecorderTypeSupported(mime)) {
      return {
        mode: 'native-mp4',
        mimeType: mime,
        extension: 'mp4',
        formatLabel: 'MP4',
      };
    }
  }

  if (capabilities.hasWebCodecs) {
    return {
      mode: 'webcodecs-mp4',
      mimeType: 'video/mp4',
      extension: 'mp4',
      formatLabel: 'MP4',
    };
  }

  for (const mime of WEBM_FALLBACK_MIME_CANDIDATES) {
    if (capabilities.isMediaRecorderTypeSupported(mime)) {
      return {
        mode: 'webm',
        mimeType: mime,
        extension: 'webm',
        formatLabel: 'WEBM',
      };
    }
  }

  return {
    mode: 'webm',
    mimeType: 'video/webm',
    extension: 'webm',
    formatLabel: 'WEBM',
  };
}

/**
 * Formats filename strictly as neon-wave-fm-YYYYMMDD-HHMMSS.<ext>
 */
export function formatVideoFilename(date: Date, extension: 'mp4' | 'webm'): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  const y = date.getFullYear();
  const mo = pad(date.getMonth() + 1);
  const d = pad(date.getDate());
  const h = pad(date.getHours());
  const mi = pad(date.getMinutes());
  const s = pad(date.getSeconds());
  return `neon-wave-fm-${y}${mo}${d}-${h}${mi}${s}.${extension}`;
}

export function formatFileSize(bytes: number): string {
  if (bytes <= 0) return '0 KB';
  if (bytes < 1024 * 1024) {
    return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/**
 * Picks the latest 2-3 transcript entries for the 1280x720 broadcast video caption strip.
 */
export function selectRecentSubtitles(
  entries: TranscriptEntry[],
  maxItems = 3,
): TranscriptEntry[] {
  const nonEmpty = entries.filter((e) => e.text.trim().length > 0);
  if (nonEmpty.length <= maxItems) return nonEmpty;
  return nonEmpty.slice(nonEmpty.length - maxItems);
}

/**
 * Clean character-count line wrapper for Japanese/mixed broadcast captions on Canvas.
 */
export function wrapJapaneseTextLines(
  text: string,
  maxCharsPerLine: number,
  maxLines: number,
): string[] {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (!clean) return [];
  const chars = Array.from(clean);
  const lines: string[] = [];
  let cursor = 0;

  while (cursor < chars.length && lines.length < maxLines) {
    const remaining = chars.length - cursor;
    if (lines.length === maxLines - 1 && remaining > maxCharsPerLine) {
      lines.push(`${chars.slice(cursor, cursor + Math.max(1, maxCharsPerLine - 1)).join('')}…`);
      break;
    }
    lines.push(chars.slice(cursor, cursor + maxCharsPerLine).join(''));
    cursor += maxCharsPerLine;
  }

  return lines;
}
