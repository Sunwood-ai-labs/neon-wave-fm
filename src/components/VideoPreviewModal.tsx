import { useEffect } from 'react';
import { Download, Film, X } from 'lucide-react';
import { RecordedBroadcastVideo } from '../lib/studioVideoRecorder';
import { formatFileSize } from '../lib/videoExport';
import { formatTimecode } from '../lib/director';

interface VideoPreviewModalProps {
  isOpen: boolean;
  video: RecordedBroadcastVideo | null;
  onClose: () => void;
  onDownload: () => void;
}

function getEncodingCaption(video: RecordedBroadcastVideo): string {
  switch (video.mode) {
    case 'native-mp4': {
      const lower = video.mimeType.toLowerCase();
      if (lower.includes('avc1') || lower.includes('h264')) {
        return 'MP4 (H.264 / AAC · ネイティブ録画)';
      }
      return 'MP4 (ネイティブ録画)';
    }
    case 'webcodecs-mp4':
      return 'MP4 (H.264 / AAC · WebCodecs + mp4-muxer)';
    case 'webm':
      return 'WEBM (フォールバック録画)';
  }
}

export function VideoPreviewModal({
  isOpen,
  video,
  onClose,
  onDownload,
}: VideoPreviewModalProps) {
  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen || !video) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm"
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="video-preview-modal-title"
        className="flex max-h-[92dvh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-white/15 bg-[#121426] shadow-[0_24px_80px_rgba(0,0,0,0.75)]"
      >
        {/* Modal Header */}
        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-white/10 bg-[#0E101E] px-5 py-3.5">
          <div className="flex min-w-0 items-center gap-2.5">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[#00F0FF]/15 text-[#00F0FF]">
              <Film className="h-4 w-4" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <h2
                id="video-preview-modal-title"
                className="text-sm font-bold text-white sm:text-base"
              >
                動画プレビュー
              </h2>
              <p className="truncate font-mono-tabular text-[11px] text-slate-400">
                {video.filename}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="動画プレビューを閉じる"
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-white/10 bg-[#181C32] text-slate-300 transition-colors hover:border-white/30 hover:text-white cursor-pointer"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {/* Video Player Body */}
        <div className="flex min-h-0 flex-1 items-center justify-center bg-[#080912] p-4">
          <video
            key={video.url}
            src={video.url}
            controls
            playsInline
            preload="metadata"
            aria-label="録画された放送動画プレーヤー"
            className="max-h-[58dvh] w-full rounded-xl border border-white/10 bg-black object-contain shadow-lg"
          />
        </div>

        {/* Modal Footer */}
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-t border-white/10 bg-[#0E101E] px-5 py-3">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-300">
            <span className="font-mono-tabular font-semibold text-[#00F0FF]">
              1280×720 · 30fps
            </span>
            <span className="text-slate-600" aria-hidden="true">·</span>
            <span className="font-mono-tabular">{formatTimecode(video.durationSec)}</span>
            <span className="text-slate-600" aria-hidden="true">·</span>
            <span className="font-mono-tabular">{formatFileSize(video.sizeBytes)}</span>
            <span className="hidden text-slate-600 sm:inline" aria-hidden="true">·</span>
            <span className="hidden text-slate-400 sm:inline">{getEncodingCaption(video)}</span>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="inline-flex h-10 items-center justify-center rounded-xl border border-white/15 bg-[#181C32] px-4 text-xs font-semibold text-slate-200 transition-colors hover:border-white/30 hover:text-white cursor-pointer"
            >
              閉じる
            </button>
            <button
              type="button"
              onClick={onDownload}
              className="inline-flex h-10 items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#00F0FF] to-[#3B82F6] px-4 text-xs font-bold text-[#070914] shadow-[0_0_20px_rgba(0,240,255,0.35)] transition-all hover:brightness-110 active:scale-[0.98] cursor-pointer"
            >
              <Download className="h-4 w-4" aria-hidden="true" />
              {video.formatLabel}ダウンロード
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
