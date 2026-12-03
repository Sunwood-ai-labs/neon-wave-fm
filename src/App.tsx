import { useCallback, useEffect, useRef, useState } from 'react';
import { AlertTriangle, ArrowLeftRight, X } from 'lucide-react';
import {
  BroadcastPhase,
  ClientToServerMessage,
  DEFAULT_PODCAST_CONFIG,
  HostId,
  PodcastConfig,
  SHOW_STYLES,
  ServerToClientMessage,
  ShowStyle,
  SpeakerRole,
  TranscriptEntry,
} from './types/podcast';
import { BROADCAST_DURATION_SEC, formatTranscriptForCopy } from './lib/director';
import { RecordedPodcastAudio, StudioAudioEngine } from './lib/studioAudioEngine';
import {
  RecordedBroadcastVideo,
  StudioVideoRecorder,
  detectBrowserVideoStrategy,
} from './lib/studioVideoRecorder';
import { BroadcastRenderSnapshot } from './lib/videoCompositor';
import { BroadcastHeader } from './components/BroadcastHeader';
import { HostBoothCard } from './components/HostBoothCard';
import { MixerConsole } from './components/MixerConsole';
import { ShowCustomizer } from './components/ShowCustomizer';
import { ScriptTimeline } from './components/ScriptTimeline';
import { VideoPreviewModal } from './components/VideoPreviewModal';

const HOST_A_MIC_IMG = '/src/assets/images/host_a_studio_mic_1796277288858.jpg';
const HOST_B_MIC_IMG = '/src/assets/images/host_b_studio_mic_1796277292175.jpg';

export default function App() {
  const [config, setConfig] = useState<PodcastConfig>(DEFAULT_PODCAST_CONFIG);
  const [phase, setPhase] = useState<BroadcastPhase>('OFF_AIR');
  const [elapsedSec, setElapsedSec] = useState(0);
  const [remainingSec, setRemainingSec] = useState(BROADCAST_DURATION_SEC);
  const [activeSpeaker, setActiveSpeaker] = useState<SpeakerRole | null>(null);
  const [bridgeDirection, setBridgeDirection] = useState<{ from: HostId; to: HostId } | null>(null);

  const [transcript, setTranscript] = useState<TranscriptEntry[]>([]);
  const [recording, setRecording] = useState<RecordedPodcastAudio | null>(null);
  const [masterVolume, setMasterVolume] = useState(0.85);
  const [isMuted, setIsMuted] = useState(false);
  const [isListenerMicActive, setIsListenerMicActive] = useState(false);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [mobileTab, setMobileTab] = useState<'studio' | 'script'>('studio');

  const [autoRecordVideo, setAutoRecordVideo] = useState(true);
  const [isVideoRecording, setIsVideoRecording] = useState(false);
  const [isVideoFinalizing, setIsVideoFinalizing] = useState(false);
  const [videoRecElapsedSec, setVideoRecElapsedSec] = useState(0);
  const [detectedVideoFormatLabel, setDetectedVideoFormatLabel] = useState<'MP4' | 'WEBM'>(
    () => detectBrowserVideoStrategy().formatLabel,
  );
  const [recordedVideo, setRecordedVideo] = useState<RecordedBroadcastVideo | null>(null);
  const [isVideoPreviewOpen, setIsVideoPreviewOpen] = useState(false);

  const [topicError, setTopicError] = useState<string | null>(null);
  const [bannerError, setBannerError] = useState<string | null>(null);
  const [copiedTranscript, setCopiedTranscript] = useState(false);

  const audioEngineRef = useRef<StudioAudioEngine | null>(null);
  if (!audioEngineRef.current) {
    audioEngineRef.current = new StudioAudioEngine();
  }
  const videoRecorderRef = useRef<StudioVideoRecorder | null>(null);
  if (!videoRecorderRef.current) {
    videoRecorderRef.current = new StudioVideoRecorder(audioEngineRef.current);
  }
  const wsRef = useRef<WebSocket | null>(null);
  const bridgeDecayTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const recordingUrlRef = useRef<string | null>(null);
  const videoUrlRef = useRef<string | null>(null);
  const videoRecTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const autoRecordVideoRef = useRef(autoRecordVideo);
  autoRecordVideoRef.current = autoRecordVideo;

  const renderSnapshotRef = useRef<BroadcastRenderSnapshot>({
    config,
    phase,
    elapsedSec,
    remainingSec,
    activeSpeaker,
    bridgeDirection,
    transcript,
    hostAMicSrc: HOST_A_MIC_IMG,
    hostBMicSrc: HOST_B_MIC_IMG,
  });
  renderSnapshotRef.current = {
    config,
    phase,
    elapsedSec,
    remainingSec,
    activeSpeaker,
    bridgeDirection,
    transcript,
    hostAMicSrc: HOST_A_MIC_IMG,
    hostBMicSrc: HOST_B_MIC_IMG,
  };

  const isBroadcastLocked =
    phase === 'CONNECTING' || phase === 'OPENING' || phase === 'TALK' || phase === 'ENDING';
  const isLive = phase === 'OPENING' || phase === 'TALK' || phase === 'ENDING';
  const currentStyleLabel =
    SHOW_STYLES.find((s) => s.value === config.style)?.label ?? 'ゆる雑談';

  const sendWs = useCallback((msg: ClientToServerMessage) => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(msg));
    }
  }, []);

  useEffect(() => {
    const engine = audioEngineRef.current;
    if (!engine) return;
    engine.setPlaybackCompleteHandler((host, turnId) => {
      sendWs({ type: 'playback_complete', host, turnId });
    });
  }, [sendWs]);

  useEffect(() => {
    return () => {
      if (bridgeDecayTimerRef.current) clearTimeout(bridgeDecayTimerRef.current);
      if (videoRecTimerRef.current) clearInterval(videoRecTimerRef.current);
      if (wsRef.current) {
        wsRef.current.close();
        wsRef.current = null;
      }
      if (recordingUrlRef.current) {
        URL.revokeObjectURL(recordingUrlRef.current);
      }
      if (videoUrlRef.current) {
        URL.revokeObjectURL(videoUrlRef.current);
      }
      videoRecorderRef.current?.dispose();
      audioEngineRef.current?.dispose();
    };
  }, []);

  const startVideoRecording = useCallback(async () => {
    const recorder = videoRecorderRef.current;
    if (!recorder || recorder.getIsRecording()) return;

    try {
      await audioEngineRef.current?.ensureInitialized();
      audioEngineRef.current?.setMasterVolume(masterVolume);
      audioEngineRef.current?.setMuted(isMuted);

      setIsVideoPreviewOpen(false);
      if (videoUrlRef.current) {
        URL.revokeObjectURL(videoUrlRef.current);
        videoUrlRef.current = null;
      }
      setRecordedVideo(null);

      const usedStrategy = await recorder.start(() => renderSnapshotRef.current);
      setDetectedVideoFormatLabel(usedStrategy.formatLabel);
      setIsVideoRecording(true);
      setVideoRecElapsedSec(0);

      if (videoRecTimerRef.current) clearInterval(videoRecTimerRef.current);
      videoRecTimerRef.current = setInterval(() => {
        if (videoRecorderRef.current?.getIsRecording()) {
          setVideoRecElapsedSec(Math.floor(videoRecorderRef.current.getElapsedRecordingSec()));
        }
      }, 500);
    } catch (err) {
      setIsVideoRecording(false);
      setBannerError(
        `動画録画の開始に失敗しました: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }, [isMuted, masterVolume]);

  const stopVideoRecording = useCallback(async () => {
    const recorder = videoRecorderRef.current;
    if (!recorder || !recorder.getIsRecording()) return;

    if (videoRecTimerRef.current) {
      clearInterval(videoRecTimerRef.current);
      videoRecTimerRef.current = null;
    }

    setIsVideoRecording(false);
    setIsVideoFinalizing(true);
    try {
      const result = await recorder.stop();
      if (result) {
        if (videoUrlRef.current) {
          URL.revokeObjectURL(videoUrlRef.current);
        }
        videoUrlRef.current = result.url;
        setRecordedVideo(result);
        setDetectedVideoFormatLabel(result.formatLabel);
      }
    } catch (err) {
      setBannerError(
        `動画ファイルの生成に失敗しました: ${err instanceof Error ? err.message : String(err)}`,
      );
    } finally {
      setIsVideoFinalizing(false);
    }
  }, []);

  const handleToggleManualVideoRecord = useCallback(() => {
    if (videoRecorderRef.current?.getIsRecording()) {
      void stopVideoRecording();
    } else {
      void startVideoRecording();
    }
  }, [startVideoRecording, stopVideoRecording]);

  const finalizeRecording = useCallback(async () => {
    const engine = audioEngineRef.current;
    if (engine) {
      engine.stopListenerMic();
      setIsListenerMicActive(false);
    }

    const [audioResult] = await Promise.all([
      engine ? engine.stopRecording() : Promise.resolve(null),
      videoRecorderRef.current?.getIsRecording() ? stopVideoRecording() : Promise.resolve(),
    ]);

    if (audioResult) {
      if (recordingUrlRef.current) {
        URL.revokeObjectURL(recordingUrlRef.current);
      }
      recordingUrlRef.current = audioResult.url;
      setRecording(audioResult);
    }
  }, [stopVideoRecording]);

  const handleServerMessage = useCallback(
    (msg: ServerToClientMessage) => {
      const engine = audioEngineRef.current;
      switch (msg.type) {
        case 'status':
          setPhase(msg.phase);
          if (msg.phase === 'OPENING') {
            engine?.startRecording();
            if (autoRecordVideoRef.current && !videoRecorderRef.current?.getIsRecording()) {
              void startVideoRecording();
            }
          }
          break;

        case 'timer':
          setElapsedSec(msg.elapsedSec);
          setRemainingSec(msg.remainingSec);
          setPhase(msg.phase);
          break;

        case 'floor_change':
          setActiveSpeaker(msg.speaker);
          break;

        case 'audio':
          engine?.enqueuePcm24k(msg.host, msg.data, msg.turnId);
          break;

        case 'turn_model_complete':
          engine?.markModelTurnComplete(msg.host, msg.turnId);
          break;

        case 'bridge_activity':
          setBridgeDirection({ from: msg.from, to: msg.to });
          if (bridgeDecayTimerRef.current) clearTimeout(bridgeDecayTimerRef.current);
          bridgeDecayTimerRef.current = setTimeout(() => {
            setBridgeDirection(null);
          }, 900);
          break;

        case 'transcript':
          setTranscript((prev) => {
            const key = `${msg.speaker}-${msg.turnId}`;
            const idx = prev.findIndex((item) => item.id === key);
            const nextEntry: TranscriptEntry = {
              id: key,
              speaker: msg.speaker,
              speakerName: msg.speakerName,
              text: msg.text,
              elapsedSec: msg.elapsedSec,
              isFinal: msg.isFinal,
              timestamp: Date.now(),
            };
            if (idx >= 0) {
              const updated = [...prev];
              updated[idx] = nextEntry;
              return updated;
            }
            return [...prev, nextEntry];
          });
          break;

        case 'director_cue':
          setTranscript((prev) => [
            ...prev,
            {
              id: `director-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
              speaker: 'director',
              speakerName: 'ディレクター',
              text: msg.text,
              elapsedSec: msg.elapsedSec,
              isFinal: true,
              timestamp: Date.now(),
            },
          ]);
          break;

        case 'broadcast_ended':
          setActiveSpeaker(null);
          setBridgeDirection(null);
          setElapsedSec(msg.elapsedSec);
          setRemainingSec(Math.max(0, BROADCAST_DURATION_SEC - msg.elapsedSec));
          setPhase(msg.reason === 'error' ? 'OFF_AIR' : 'ENDED');
          engine?.stopAllPlayback();
          void finalizeRecording();
          if (wsRef.current) {
            wsRef.current.close();
            wsRef.current = null;
          }
          break;

        case 'error':
          setBannerError(msg.message);
          break;
      }
    },
    [finalizeRecording, startVideoRecording],
  );

  const handleStartBroadcast = useCallback(async () => {
    setBannerError(null);
    const trimmedTopic = config.topic.trim();
    if (!trimmedTopic) {
      setTopicError('お題を入力してください（プリセットから選ぶこともできます）');
      setIsSettingsOpen(true);
      return;
    }
    setTopicError(null);
    setIsSettingsOpen(false);

    try {
      await audioEngineRef.current?.ensureInitialized();
      audioEngineRef.current?.setMasterVolume(masterVolume);
      audioEngineRef.current?.setMuted(isMuted);
      audioEngineRef.current?.stopAllPlayback();
    } catch (err) {
      setBannerError(
        `オーディオ出力の初期化に失敗しました: ${err instanceof Error ? err.message : String(err)}`,
      );
      return;
    }

    if (wsRef.current) {
      wsRef.current.close();
      wsRef.current = null;
    }

    if (recordingUrlRef.current) {
      URL.revokeObjectURL(recordingUrlRef.current);
      recordingUrlRef.current = null;
    }
    setRecording(null);
    setTranscript([]);
    setElapsedSec(0);
    setRemainingSec(BROADCAST_DURATION_SEC);
    setActiveSpeaker(null);
    setBridgeDirection(null);
    setPhase('CONNECTING');

    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const ws = new WebSocket(`${protocol}//${window.location.host}/ws/podcast`);
    wsRef.current = ws;

    ws.onopen = () => {
      const payload: ClientToServerMessage = {
        type: 'start',
        config: {
          ...config,
          topic: trimmedTopic,
        },
      };
      ws.send(JSON.stringify(payload));
    };

    ws.onmessage = (event) => {
      try {
        const parsed = JSON.parse(event.data as string) as ServerToClientMessage;
        handleServerMessage(parsed);
      } catch {
        // Ignore malformed server frame
      }
    };

    ws.onerror = () => {
      setBannerError('スタジオサーバーとのリアルタイム接続に失敗しました。');
      setPhase('OFF_AIR');
    };

    ws.onclose = () => {
      if (wsRef.current === ws) {
        wsRef.current = null;
      }
    };
  }, [config, handleServerMessage, isMuted, masterVolume]);

  const handleStopBroadcast = useCallback(() => {
    sendWs({ type: 'stop' });
    audioEngineRef.current?.stopAllPlayback();
    void finalizeRecording();
    setActiveSpeaker(null);
    setBridgeDirection(null);
    setPhase((prev) => (prev === 'CONNECTING' ? 'OFF_AIR' : 'ENDED'));
    if (wsRef.current) {
      wsRef.current.close();
      wsRef.current = null;
    }
  }, [finalizeRecording, sendWs]);

  const handleToggleListenerMic = useCallback(async () => {
    if (!isLive) return;
    const engine = audioEngineRef.current;
    if (!engine) return;

    if (isListenerMicActive) {
      engine.stopListenerMic();
      setIsListenerMicActive(false);
      sendWs({ type: 'listener_end' });
    } else {
      try {
        setBannerError(null);
        engine.stopAllPlayback();
        sendWs({ type: 'listener_start' });
        await engine.startListenerMic((base64Pcm16k) => {
          sendWs({ type: 'listener_audio', data: base64Pcm16k });
        });
        setIsListenerMicActive(true);
      } catch (err) {
        sendWs({ type: 'listener_end' });
        setIsListenerMicActive(false);
        setBannerError(
          `マイク権限が取得できませんでした（通常のAI掛け合い放送はそのまま継続できます）: ${
            err instanceof Error ? err.message : String(err)
          }`,
        );
      }
    }
  }, [isListenerMicActive, isLive, sendWs]);

  const handleMasterVolumeChange = useCallback(
    (value: number) => {
      setMasterVolume(value);
      if (value > 0 && isMuted) {
        setIsMuted(false);
        audioEngineRef.current?.setMuted(false);
      }
      audioEngineRef.current?.setMasterVolume(value);
    },
    [isMuted],
  );

  const handleToggleMute = useCallback(() => {
    setIsMuted((prev) => {
      const next = !prev;
      audioEngineRef.current?.setMuted(next);
      return next;
    });
  }, []);

  const handleDownloadRecording = useCallback(() => {
    if (!recording) return;
    const safeTopic =
      config.topic.trim().replace(/[\\/:*?"<>|\s]+/g, '_').slice(0, 24) || 'podcast';
    const link = document.createElement('a');
    link.href = recording.url;
    link.download = `neon-wave-fm_${safeTopic}.${recording.extension}`;
    document.body.appendChild(link);
    link.click();
    link.remove();
  }, [config.topic, recording]);

  const handleDownloadVideo = useCallback(() => {
    if (!recordedVideo) return;
    const link = document.createElement('a');
    link.href = recordedVideo.url;
    link.download = recordedVideo.filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
  }, [recordedVideo]);

  const handleCopyTranscript = useCallback(async () => {
    if (transcript.length === 0) return;
    const formatted = formatTranscriptForCopy(transcript, config);
    try {
      await navigator.clipboard.writeText(formatted);
      setCopiedTranscript(true);
      setTimeout(() => setCopiedTranscript(false), 2000);
    } catch {
      setBannerError('クリップボードへのコピーに失敗しました。');
    }
  }, [config, transcript]);

  const handleChangeTopic = useCallback((topic: string) => {
    setConfig((prev) => ({ ...prev, topic }));
    if (topic.trim()) setTopicError(null);
  }, []);

  const handleChangeStyle = useCallback((style: ShowStyle) => {
    setConfig((prev) => ({ ...prev, style }));
  }, []);

  const handleChangeHost = useCallback(
    (hostId: HostId, patch: Partial<PodcastConfig['hostA']>) => {
      setConfig((prev) => ({
        ...prev,
        hostA: hostId === 'A' ? { ...prev.hostA, ...patch } : prev.hostA,
        hostB: hostId === 'B' ? { ...prev.hostB, ...patch } : prev.hostB,
      }));
    },
    [],
  );

  return (
    <div className="flex h-dvh w-screen flex-col overflow-hidden bg-[#0A0B14]">
      {/* Band 1: Fixed Compact Top Broadcast Header */}
      <BroadcastHeader
        phase={phase}
        elapsedSec={elapsedSec}
        remainingSec={remainingSec}
        onOpenSettings={() => setIsSettingsOpen(true)}
      />

      {/* Floating Error Toast (never shifts 3-band viewport fit) */}
      {bannerError && (
        <div
          role="alert"
          className="fixed top-[68px] left-1/2 z-40 flex w-[calc(100%-2rem)] max-w-2xl -translate-x-1/2 items-start justify-between gap-3 rounded-xl border border-[#FF2457]/70 bg-[#1B0D18]/95 px-4 py-3 text-sm text-[#FFD6E0] shadow-2xl backdrop-blur-md"
        >
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#FF2457]" aria-hidden="true" />
            <span>{bannerError}</span>
          </div>
          <button
            type="button"
            onClick={() => setBannerError(null)}
            aria-label="エラー通知を閉じる"
            className="rounded-md p-1 text-[#FFD6E0]/80 hover:bg-white/10 hover:text-white cursor-pointer"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      )}

      {/* Band 2: Flexible Middle Studio Floor (Dual Booths + Internal-Scroll Script Timeline) */}
      <main className="mx-auto flex w-full max-w-[1600px] flex-1 min-h-0 flex-col overflow-hidden px-4 py-3 sm:px-5 sm:py-3.5">
        {/* Compact mobile-only switcher (< 768px) */}
        <div
          className="mb-2.5 flex shrink-0 items-center gap-1 rounded-xl border border-white/10 bg-[#121424] p-1 md:hidden"
          role="tablist"
          aria-label="表示切替"
        >
          <button
            type="button"
            role="tab"
            aria-selected={mobileTab === 'studio'}
            onClick={() => setMobileTab('studio')}
            className={`flex-1 rounded-lg py-1.5 text-xs font-bold transition-colors cursor-pointer ${
              mobileTab === 'studio'
                ? 'bg-[#FF2E93]/20 text-white border border-[#FF2E93]/60'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            スタジオブース
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mobileTab === 'script'}
            onClick={() => setMobileTab('script')}
            className={`flex-1 rounded-lg py-1.5 text-xs font-bold transition-colors cursor-pointer ${
              mobileTab === 'script'
                ? 'bg-[#00F0FF]/20 text-white border border-[#00F0FF]/60'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            台本タイムライン{transcript.length > 0 ? ` (${transcript.length})` : ''}
          </button>
        </div>

        <div className="grid h-full min-h-0 flex-1 grid-cols-1 gap-3.5 md:grid-cols-12">
          {/* Left–Center Studio Stage: Dual Booths + PCM Bridge Ribbon */}
          <div
            className={`${
              mobileTab === 'studio' ? 'flex' : 'hidden'
            } h-full min-h-0 flex-col gap-3 md:col-span-7 md:flex lg:col-span-8`}
          >
            {/* Dual Studio Booth Cards (fill remaining height cleanly) */}
            <div className="grid flex-1 min-h-0 grid-cols-1 gap-3.5 sm:grid-cols-2">
              <HostBoothCard
                host={config.hostA}
                isSpeaking={activeSpeaker === 'A'}
                isBroadcastActive={isLive}
                isReceivingBridge={bridgeDirection?.to === 'A'}
                audioEngine={audioEngineRef.current}
                micImageSrc={HOST_A_MIC_IMG}
              />

              <HostBoothCard
                host={config.hostB}
                isSpeaking={activeSpeaker === 'B'}
                isBroadcastActive={isLive}
                isReceivingBridge={bridgeDirection?.to === 'B'}
                audioEngine={audioEngineRef.current}
                micImageSrc={HOST_B_MIC_IMG}
              />
            </div>

            {/* Compact Dual PCM Bridge & Current Show Summary Bar */}
            <div className="flex shrink-0 items-center justify-between gap-3 rounded-xl border border-white/10 bg-[#121424] px-4 py-2 text-xs">
              <div className="flex min-w-0 items-center gap-2">
                <ArrowLeftRight
                  className={`h-3.5 w-3.5 shrink-0 transition-colors ${
                    bridgeDirection
                      ? bridgeDirection.from === 'A'
                        ? 'text-[#FF2E93]'
                        : 'text-[#00F0FF]'
                      : 'text-slate-500'
                  }`}
                  aria-hidden="true"
                />
                <span className="shrink-0 font-medium text-slate-300 whitespace-nowrap">
                  音声ブリッジ
                </span>
                <span className="text-slate-600" aria-hidden="true">·</span>
                <span className="truncate font-mono-tabular text-slate-300">
                  {activeSpeaker === 'listener'
                    ? 'LISTENER 16kHz PCM → HOST A & B'
                    : bridgeDirection
                      ? `HOST ${bridgeDirection.from} (24kHz) → 16kHz → HOST ${bridgeDirection.to}`
                      : isLive
                        ? '2ch 音声ブリッジ稼働中（発話権ガード有効）'
                        : '24kHz 出力再生 ⇄ 16kHz リアルタイム送信（マイク権限不要）'}
                </span>
              </div>

              <div className="hidden shrink-0 items-center gap-2 text-[11px] text-slate-400 xl:flex">
                <span className="text-[#00F0FF] font-semibold whitespace-nowrap">
                  {currentStyleLabel}
                </span>
                <span className="text-slate-600" aria-hidden="true">·</span>
                <span className="max-w-[220px] truncate text-white font-medium">
                  {config.topic || 'お題未設定'}
                </span>
              </div>
            </div>
          </div>

          {/* Right Stage: Live Radio Script Timeline (internal scroll only) */}
          <div
            className={`${
              mobileTab === 'script' ? 'block' : 'hidden'
            } h-full min-h-0 md:col-span-5 md:block lg:col-span-4`}
          >
            <ScriptTimeline
              entries={transcript}
              phase={phase}
              copied={copiedTranscript}
              onCopyTranscript={handleCopyTranscript}
            />
          </div>
        </div>
      </main>

      {/* Band 3: Fixed Compact Broadcast Mixer Footer Bar */}
      <MixerConsole
        phase={phase}
        topic={config.topic}
        style={config.style}
        masterVolume={masterVolume}
        isMuted={isMuted}
        isListenerMicActive={isListenerMicActive}
        recording={recording}
        autoRecordVideo={autoRecordVideo}
        isVideoRecording={isVideoRecording}
        isVideoFinalizing={isVideoFinalizing}
        videoRecElapsedSec={videoRecElapsedSec}
        detectedVideoFormatLabel={detectedVideoFormatLabel}
        recordedVideo={recordedVideo}
        hasTranscript={transcript.length > 0}
        copiedTranscript={copiedTranscript}
        onStartBroadcast={handleStartBroadcast}
        onStopBroadcast={handleStopBroadcast}
        onQuickSelectTopic={handleChangeTopic}
        onOpenSettings={() => setIsSettingsOpen(true)}
        onMasterVolumeChange={handleMasterVolumeChange}
        onToggleMute={handleToggleMute}
        onToggleListenerMic={handleToggleListenerMic}
        onToggleAutoRecordVideo={() => setAutoRecordVideo((prev) => !prev)}
        onToggleManualVideoRecord={handleToggleManualVideoRecord}
        onOpenVideoPreview={() => setIsVideoPreviewOpen(true)}
        onDownloadVideo={handleDownloadVideo}
        onDownloadRecording={handleDownloadRecording}
        onCopyTranscript={handleCopyTranscript}
      />

      {/* Slide-Over Program Customization Drawer */}
      <ShowCustomizer
        isOpen={isSettingsOpen}
        config={config}
        disabled={isBroadcastLocked}
        topicError={topicError}
        onClose={() => setIsSettingsOpen(false)}
        onChangeTopic={handleChangeTopic}
        onChangeStyle={handleChangeStyle}
        onChangeHost={handleChangeHost}
      />

      {/* Recorded Broadcast Video Preview Modal */}
      <VideoPreviewModal
        isOpen={isVideoPreviewOpen}
        video={recordedVideo}
        onClose={() => setIsVideoPreviewOpen(false)}
        onDownload={handleDownloadVideo}
      />
    </div>
  );
}
