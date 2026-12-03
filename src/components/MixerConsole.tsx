import {
  Check,
  Circle,
  Copy,
  Download,
  Film,
  Loader2,
  Mic,
  MicOff,
  Radio,
  SlidersHorizontal,
  Square,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { BroadcastPhase, SHOW_STYLES, ShowStyle, TOPIC_PRESETS } from '../types/podcast';
import { RecordedPodcastAudio } from '../lib/studioAudioEngine';
import { RecordedBroadcastVideo } from '../lib/studioVideoRecorder';
import { formatTimecode } from '../lib/director';

interface MixerConsoleProps {
  phase: BroadcastPhase;
  topic: string;
  style: ShowStyle;
  masterVolume: number;
  isMuted: boolean;
  isListenerMicActive: boolean;
  recording: RecordedPodcastAudio | null;
  autoRecordVideo: boolean;
  isVideoRecording: boolean;
  isVideoFinalizing: boolean;
  videoRecElapsedSec: number;
  detectedVideoFormatLabel: 'MP4' | 'WEBM';
  recordedVideo: RecordedBroadcastVideo | null;
  hasTranscript: boolean;
  copiedTranscript: boolean;
  onStartBroadcast: () => void;
  onStopBroadcast: () => void;
  onQuickSelectTopic: (topic: string) => void;
  onOpenSettings: () => void;
  onMasterVolumeChange: (val: number) => void;
  onToggleMute: () => void;
  onToggleListenerMic: () => void;
  onToggleAutoRecordVideo: () => void;
  onToggleManualVideoRecord: () => void;
  onOpenVideoPreview: () => void;
  onDownloadVideo: () => void;
  onDownloadRecording: () => void;
  onCopyTranscript: () => void;
}

export function MixerConsole({
  phase,
  topic,
  style,
  masterVolume,
  isMuted,
  isListenerMicActive,
  recording,
  autoRecordVideo,
  isVideoRecording,
  isVideoFinalizing,
  videoRecElapsedSec,
  detectedVideoFormatLabel,
  recordedVideo,
  hasTranscript,
  copiedTranscript,
  onStartBroadcast,
  onStopBroadcast,
  onQuickSelectTopic,
  onOpenSettings,
  onMasterVolumeChange,
  onToggleMute,
  onToggleListenerMic,
  onToggleAutoRecordVideo,
  onToggleManualVideoRecord,
  onOpenVideoPreview,
  onDownloadVideo,
  onDownloadRecording,
  onCopyTranscript,
}: MixerConsoleProps) {
  const isConnecting = phase === 'CONNECTING';
  const isLive = phase === 'OPENING' || phase === 'TALK' || phase === 'ENDING';
  const isLocked = isConnecting || isLive;
  const styleLabel = SHOW_STYLES.find((s) => s.value === style)?.label ?? 'ゆる雑談';
  const isCustomTopic = Boolean(topic.trim()) && !TOPIC_PRESETS.includes(topic);

  return (
    <footer
      aria-label="放送卓ミキサー操作パネル"
      className="shrink-0 border-t border-white/10 bg-[#0E101E]"
    >
      <div className="mx-auto flex max-w-[1600px] items-center justify-between gap-2 px-3 py-2 sm:px-4">
        {/* Left: Primary ON AIR Transport + Optional Listener Cut-in */}
        <div className="flex items-center gap-1.5 shrink-0">
          {!isLive && !isConnecting ? (
            <button
              type="button"
              onClick={onStartBroadcast}
              className="inline-flex h-10 items-center justify-center gap-1.5 rounded-xl bg-gradient-to-r from-[#FF2E93] to-[#FF2457] px-4 text-xs font-bold text-white shadow-[0_0_18px_rgba(255,46,147,0.4)] transition-all duration-150 hover:brightness-110 active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#FFE600] whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Radio className="h-4 w-4" aria-hidden="true" />
              ON AIR 開始
            </button>
          ) : (
            <button
              type="button"
              onClick={onStopBroadcast}
              disabled={isConnecting}
              className="inline-flex h-10 items-center justify-center gap-1.5 rounded-xl border border-[#FF2457] bg-[#FF2457]/20 px-4 text-xs font-bold text-white transition-all duration-150 hover:bg-[#FF2457]/30 active:scale-[0.98] disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#FFE600] whitespace-nowrap shrink-0 cursor-pointer"
            >
              {isConnecting ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  接続中...
                </>
              ) : (
                <>
                  <Square className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
                  放送停止
                </>
              )}
            </button>
          )}

          <button
            type="button"
            onClick={onToggleListenerMic}
            disabled={!isLive}
            aria-pressed={isListenerMicActive}
            aria-label={isListenerMicActive ? 'リスナー乱入を終了' : 'リスナー乱入'}
            title="放送中のみ有効：マイクで生音声を割り込ませます（開始時のマイク権限は不要です）"
            className={`inline-flex h-10 items-center justify-center gap-1.5 rounded-xl border px-2.5 text-xs font-bold transition-all duration-150 whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#A3FF12] ${
              isListenerMicActive
                ? 'border-[#A3FF12] bg-[#A3FF12]/20 text-[#A3FF12] shadow-[0_0_16px_rgba(163,255,18,0.3)] cursor-pointer'
                : isLive
                  ? 'border-white/15 bg-[#191D33] text-slate-200 hover:border-[#A3FF12]/60 hover:text-[#A3FF12] cursor-pointer'
                  : 'border-white/10 bg-[#141729] text-slate-500 cursor-not-allowed'
            }`}
          >
            {isListenerMicActive ? (
              <>
                <MicOff className="h-3.5 w-3.5" aria-hidden="true" />
                <span className="hidden xl:inline">乱入終了</span>
              </>
            ) : (
              <>
                <Mic className="h-3.5 w-3.5" aria-hidden="true" />
                <span className="hidden xl:inline">乱入</span>
              </>
            )}
          </button>
        </div>

        {/* Center: Quick Topic Switcher OR Compact Mixed Audio Player */}
        <div className="hidden min-w-0 flex-1 items-center justify-center gap-2 md:flex">
          {recording && !isLive && !recordedVideo ? (
            <div className="flex min-w-0 flex-1 max-w-md items-center gap-2 rounded-xl border border-[#A3FF12]/35 bg-[#0A0C16] px-2.5 py-1">
              <div className="shrink-0">
                <div className="text-[10px] font-bold leading-tight text-[#A3FF12]">音声録音済</div>
                <div className="font-mono-tabular text-[10px] leading-tight text-slate-400">
                  {formatTimecode(recording.durationSec)}
                </div>
              </div>
              <audio
                controls
                src={recording.url}
                className="h-7 min-w-0 flex-1 accent-[#FF2E93]"
                aria-label="録音済み1分間ポッドキャスト再生プレーヤー"
              />
            </div>
          ) : (
            <div className="flex min-w-0 flex-1 max-w-md items-center gap-1.5 rounded-xl border border-white/10 bg-[#0A0C16] px-2.5 py-1.5">
              <label
                htmlFor="quick-topic-select"
                className="shrink-0 text-[11px] font-semibold text-[#FFE600] whitespace-nowrap"
              >
                お題
              </label>
              <select
                id="quick-topic-select"
                value={topic}
                disabled={isLocked}
                onChange={(e) => onQuickSelectTopic(e.target.value)}
                aria-label="お題クイック切替"
                className="min-w-0 flex-1 truncate bg-transparent text-xs font-medium text-white focus:outline-none disabled:opacity-60 cursor-pointer"
              >
                {isCustomTopic && (
                  <option value={topic} className="bg-[#141729] text-white">
                    {topic}
                  </option>
                )}
                {!topic.trim() && (
                  <option value="" className="bg-[#141729] text-slate-400">
                    お題未設定（設定から入力）
                  </option>
                )}
                {TOPIC_PRESETS.map((preset) => (
                  <option key={preset} value={preset} className="bg-[#141729] text-white">
                    {preset}
                  </option>
                ))}
              </select>
              <span className="hidden text-slate-600 2xl:inline" aria-hidden="true">·</span>
              <span className="hidden shrink-0 text-[11px] text-slate-400 whitespace-nowrap 2xl:inline">
                {styleLabel}
              </span>
              <button
                type="button"
                onClick={onOpenSettings}
                aria-label="お題とキャストの詳細設定を開く"
                className="inline-flex h-7 items-center gap-1 rounded-md border border-white/10 bg-[#171A2E] px-2 text-[11px] font-medium text-slate-300 transition-colors hover:border-[#FFE600] hover:text-[#FFE600] whitespace-nowrap shrink-0 cursor-pointer"
              >
                <SlidersHorizontal className="h-3 w-3" aria-hidden="true" />
                詳細
              </button>
            </div>
          )}
        </div>

        {/* Video Recording Deck: Auto-Record Toggle + Manual REC + Preview + Download */}
        <div
          aria-label="動画録画コントロール"
          className="flex items-center gap-1.5 rounded-xl border border-white/10 bg-[#0A0C16] px-2 py-1 shrink-0"
        >
          <button
            type="button"
            role="switch"
            aria-checked={autoRecordVideo}
            onClick={onToggleAutoRecordVideo}
            title="ON AIR開始と同時に1280×720画面＋ミックス音声を自動録画し、放送終了時に動画ファイルを生成します"
            className={`inline-flex h-8 items-center gap-1.5 rounded-lg border px-2 text-[11px] font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              autoRecordVideo
                ? 'border-[#FF2E93]/60 bg-[#FF2E93]/15 text-white'
                : 'border-white/10 bg-[#141729] text-slate-400 hover:text-slate-200'
            }`}
          >
            <span
              className={`h-2 w-2 rounded-full transition-colors ${
                autoRecordVideo ? 'bg-[#A3FF12] shadow-[0_0_8px_#A3FF12]' : 'bg-slate-600'
              }`}
              aria-hidden="true"
            />
            <span>自動録画({detectedVideoFormatLabel})</span>
          </button>

          {isVideoRecording ? (
            <button
              type="button"
              onClick={onToggleManualVideoRecord}
              aria-label="録画を停止して動画を生成"
              title="録画中：クリックで手動停止して動画ファイルを生成します"
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#FF2457] bg-[#FF2457]/25 px-2.5 text-[11px] font-bold text-white shadow-[0_0_14px_rgba(255,36,87,0.35)] transition-colors hover:bg-[#FF2457]/35 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <span
                className="h-2.5 w-2.5 rounded-full bg-[#FF2457] animate-pulse"
                aria-hidden="true"
              />
              <span className="tracking-wider">REC</span>
              <span className="font-mono-tabular text-[11px] text-[#FFD6E0]">
                {formatTimecode(videoRecElapsedSec)}
              </span>
            </button>
          ) : isVideoFinalizing ? (
            <div
              aria-live="polite"
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#00F0FF]/40 bg-[#00F0FF]/10 px-2.5 text-[11px] font-semibold text-[#00F0FF] whitespace-nowrap shrink-0"
            >
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              <span>生成中</span>
            </div>
          ) : (
            <button
              type="button"
              onClick={onToggleManualVideoRecord}
              aria-label="手動録画を開始"
              title="手動で1280×720動画の録画を開始します"
              className="inline-flex h-8 items-center gap-1 rounded-lg border border-white/15 bg-[#191D33] px-2.5 text-[11px] font-semibold text-slate-200 transition-colors hover:border-[#FF2457] hover:text-white whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Circle className="h-2.5 w-2.5 fill-[#FF2457] text-[#FF2457]" aria-hidden="true" />
              <span>録画</span>
            </button>
          )}

          {recordedVideo && !isVideoRecording && !isVideoFinalizing && (
            <>
              <button
                type="button"
                onClick={onOpenVideoPreview}
                aria-label="録画した動画をモーダルでプレビュー再生"
                className="inline-flex h-8 items-center gap-1 rounded-lg border border-white/15 bg-[#191D33] px-2.5 text-[11px] font-semibold text-white transition-colors hover:border-[#FFE600] hover:text-[#FFE600] whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Film className="h-3.5 w-3.5 text-[#FFE600]" aria-hidden="true" />
                <span>動画プレビュー</span>
              </button>

              <button
                type="button"
                onClick={onDownloadVideo}
                title={recordedVideo.filename}
                aria-label={`${recordedVideo.formatLabel}ファイルをダウンロード (${recordedVideo.filename})`}
                className="inline-flex h-8 items-center gap-1 rounded-lg bg-[#00F0FF] px-2.5 text-[11px] font-bold text-[#070914] shadow-[0_0_14px_rgba(0,240,255,0.3)] transition-all hover:brightness-110 active:scale-[0.98] whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Download className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{recordedVideo.formatLabel}ダウンロード</span>
              </button>
            </>
          )}
        </div>

        {/* Right: Master Volume Fader + Audio Export / Transcript Copy */}
        <div className="flex items-center gap-1.5 shrink-0">
          <div className="flex items-center gap-1.5 rounded-xl border border-white/10 bg-[#0A0C16] px-2 py-1">
            <button
              type="button"
              onClick={onToggleMute}
              aria-label={isMuted ? 'ミュート解除' : 'マスター音量をミュート'}
              aria-pressed={isMuted}
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[#191D33] text-slate-200 transition-colors hover:bg-[#232846] hover:text-[#FFE600] focus-visible:outline-2 focus-visible:outline-[#FFE600] cursor-pointer"
            >
              {isMuted || masterVolume === 0 ? (
                <VolumeX className="h-4 w-4 text-[#FF2457]" aria-hidden="true" />
              ) : (
                <Volume2 className="h-4 w-4 text-[#FFE600]" aria-hidden="true" />
              )}
            </button>

            <div className="hidden w-16 lg:flex 2xl:w-24 flex-col justify-center gap-1.5">
              <div className="flex items-center justify-between text-[10px] leading-none">
                <label htmlFor="master-volume-fader" className="text-slate-400">
                  音量
                </label>
                <span className="font-mono-tabular font-bold text-[#FFE600]">
                  {isMuted ? 'MUTE' : `${Math.round(masterVolume * 100)}%`}
                </span>
              </div>
              <input
                id="master-volume-fader"
                type="range"
                min={0}
                max={100}
                value={isMuted ? 0 : Math.round(masterVolume * 100)}
                onChange={(e) => onMasterVolumeChange(Number(e.target.value) / 100)}
                className="studio-fader w-full"
              />
            </div>
          </div>

          <button
            type="button"
            onClick={onDownloadRecording}
            disabled={!recording}
            title="ミックス録音音声をダウンロード"
            aria-label="録音音声をダウンロード"
            className="inline-flex h-10 items-center gap-1.5 rounded-xl border border-white/15 bg-[#191D33] px-2.5 text-xs font-semibold text-white transition-colors hover:border-[#00F0FF] hover:text-[#00F0FF] disabled:opacity-40 disabled:cursor-not-allowed whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Download className="h-4 w-4" aria-hidden="true" />
            <span className="hidden 2xl:inline">音声保存</span>
          </button>

          <button
            type="button"
            onClick={onCopyTranscript}
            disabled={!hasTranscript}
            title="掛け合い台本をコピー"
            aria-label="台本をコピー"
            className="inline-flex h-10 items-center gap-1.5 rounded-xl border border-white/15 bg-[#191D33] px-2.5 text-xs font-semibold text-white transition-colors hover:border-[#FFE600] hover:text-[#FFE600] disabled:opacity-40 disabled:cursor-not-allowed whitespace-nowrap shrink-0 cursor-pointer"
          >
            {copiedTranscript ? (
              <>
                <Check className="h-4 w-4 text-[#A3FF12]" aria-hidden="true" />
                <span className="hidden 2xl:inline">コピー済</span>
              </>
            ) : (
              <>
                <Copy className="h-4 w-4" aria-hidden="true" />
                <span className="hidden 2xl:inline">台本コピー</span>
              </>
            )}
          </button>
        </div>
      </div>
    </footer>
  );
}

