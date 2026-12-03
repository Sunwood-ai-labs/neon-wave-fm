import { ArrayBufferTarget, Muxer } from 'mp4-muxer';
import { StudioAudioEngine } from './studioAudioEngine';
import {
  BroadcastRenderSnapshot,
  BroadcastVideoCompositor,
  VIDEO_HEIGHT,
  VIDEO_WIDTH,
} from './videoCompositor';
import {
  VideoRecordingMode,
  VideoRecordingStrategy,
  formatVideoFilename,
  selectVideoRecordingStrategy,
} from './videoExport';

export interface RecordedBroadcastVideo {
  blob: Blob;
  url: string;
  mimeType: string;
  extension: 'mp4' | 'webm';
  formatLabel: 'MP4' | 'WEBM';
  mode: VideoRecordingMode;
  filename: string;
  durationSec: number;
  sizeBytes: number;
}

const TARGET_FPS = 30;
const FRAME_INTERVAL_MS = 1000 / TARGET_FPS;

export function detectBrowserVideoStrategy(): VideoRecordingStrategy {
  const isMediaRecorderTypeSupported = (mime: string): boolean => {
    if (typeof MediaRecorder === 'undefined' || typeof MediaRecorder.isTypeSupported !== 'function') {
      return false;
    }
    try {
      return MediaRecorder.isTypeSupported(mime);
    } catch {
      return false;
    }
  };

  const hasWebCodecs =
    typeof VideoEncoder !== 'undefined' &&
    typeof AudioEncoder !== 'undefined' &&
    typeof VideoFrame !== 'undefined' &&
    typeof AudioData !== 'undefined';

  return selectVideoRecordingStrategy({
    isMediaRecorderTypeSupported,
    hasWebCodecs,
  });
}

/**
 * Records the 1280x720 30fps studio broadcast canvas + mixed Web Audio (Host A + Host B + Listener mic)
 * without getDisplayMedia().
 *
 * Output priority (never fakes file extensions):
 * 1. Native MediaRecorder MP4 (avc1.42E01E,mp4a.40.2 -> avc1,mp4a.40.2 -> video/mp4)
 * 2. WebCodecs (VideoEncoder H.264 + AudioEncoder AAC) + mp4-muxer -> genuine .mp4
 * 3. Honest .webm fallback only when neither MP4 path is supported
 */
export class StudioVideoRecorder {
  private readonly audioEngine: StudioAudioEngine;
  private readonly compositor: BroadcastVideoCompositor;

  private isRecording = false;
  private activeStrategy: VideoRecordingStrategy | null = null;
  private startedAt = 0;

  // Render loop timer
  private frameTimer: ReturnType<typeof setInterval> | null = null;
  private getSnapshot: (() => BroadcastRenderSnapshot) | null = null;

  // Path A / C (MediaRecorder)
  private mediaRecorder: MediaRecorder | null = null;
  private recordedChunks: Blob[] = [];
  private canvasStream: MediaStream | null = null;

  // Path B (WebCodecs + mp4-muxer)
  private muxer: Muxer<ArrayBufferTarget> | null = null;
  private videoEncoder: VideoEncoder | null = null;
  private audioEncoder: AudioEncoder | null = null;
  private audioTapNode: ScriptProcessorNode | null = null;
  private audioTapSilentGain: GainNode | null = null;
  private frameIndex = 0;
  private audioFramesEncoded = 0;
  private webCodecsErrored = false;

  constructor(audioEngine: StudioAudioEngine) {
    this.audioEngine = audioEngine;
    this.compositor = new BroadcastVideoCompositor(audioEngine);
  }

  getIsRecording(): boolean {
    return this.isRecording;
  }

  getElapsedRecordingSec(): number {
    if (!this.isRecording || !this.startedAt) return 0;
    return Math.max(0, (Date.now() - this.startedAt) / 1000);
  }

  async start(getSnapshot: () => BroadcastRenderSnapshot): Promise<VideoRecordingStrategy> {
    if (this.isRecording) {
      await this.stop();
    }

    await this.audioEngine.ensureInitialized();
    const initial = getSnapshot();
    this.compositor.preloadMicImages(initial.hostAMicSrc, initial.hostBMicSrc);
    this.compositor.renderFrame(initial);

    this.getSnapshot = getSnapshot;
    const preferred = detectBrowserVideoStrategy();

    if (preferred.mode === 'native-mp4') {
      try {
        this.startMediaRecorderPath(preferred);
        return preferred;
      } catch {
        // Fall through to WebCodecs MP4 or WebM
      }
    }

    if (
      typeof VideoEncoder !== 'undefined' &&
      typeof AudioEncoder !== 'undefined' &&
      typeof VideoFrame !== 'undefined' &&
      typeof AudioData !== 'undefined'
    ) {
      try {
        const wcStrategy: VideoRecordingStrategy = {
          mode: 'webcodecs-mp4',
          mimeType: 'video/mp4',
          extension: 'mp4',
          formatLabel: 'MP4',
        };
        await this.startWebCodecsMp4Path(wcStrategy);
        return wcStrategy;
      } catch {
        // Fall through to honest WebM
      }
    }

    const webmFallback = selectVideoRecordingStrategy({
      isMediaRecorderTypeSupported: (m) =>
        m.startsWith('video/webm') &&
        typeof MediaRecorder !== 'undefined' &&
        MediaRecorder.isTypeSupported(m),
      hasWebCodecs: false,
    });
    this.startMediaRecorderPath(webmFallback);
    return webmFallback;
  }

  private startMediaRecorderPath(strategy: VideoRecordingStrategy): void {
    const canvas = this.compositor.getCanvas();
    const canvasStream = canvas.captureStream(TARGET_FPS);
    const mixedAudio = this.audioEngine.getMixedAudioStream();

    const combinedTracks: MediaStreamTrack[] = [...canvasStream.getVideoTracks()];
    if (mixedAudio) {
      combinedTracks.push(...mixedAudio.getAudioTracks());
    }
    const combinedStream = new MediaStream(combinedTracks);

    const options: MediaRecorderOptions = {
      videoBitsPerSecond: 3_500_000,
      audioBitsPerSecond: 128_000,
    };
    if (strategy.mimeType && MediaRecorder.isTypeSupported(strategy.mimeType)) {
      options.mimeType = strategy.mimeType;
    }

    const recorder = new MediaRecorder(combinedStream, options);
    this.recordedChunks = [];
    recorder.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) {
        this.recordedChunks.push(ev.data);
      }
    };

    recorder.start(250);

    this.mediaRecorder = recorder;
    this.canvasStream = canvasStream;
    this.activeStrategy = strategy;
    this.isRecording = true;
    this.startedAt = Date.now();

    this.frameTimer = setInterval(() => {
      if (!this.isRecording || !this.getSnapshot) return;
      this.compositor.renderFrame(this.getSnapshot());
    }, FRAME_INTERVAL_MS);
  }

  private async startWebCodecsMp4Path(strategy: VideoRecordingStrategy): Promise<void> {
    const ctx = this.audioEngine.getAudioContext();
    const recordBus = this.audioEngine.getRecordBusNode();
    if (!ctx || !recordBus) {
      throw new Error('AudioContext が利用できません');
    }

    const sampleRate = ctx.sampleRate;
    const videoConfigs: VideoEncoderConfig[] = [
      {
        codec: 'avc1.42001f',
        width: VIDEO_WIDTH,
        height: VIDEO_HEIGHT,
        bitrate: 3_200_000,
        framerate: TARGET_FPS,
      },
      {
        codec: 'avc1.42E01E',
        width: VIDEO_WIDTH,
        height: VIDEO_HEIGHT,
        bitrate: 3_200_000,
        framerate: TARGET_FPS,
      },
    ];

    let supportedVideoConfig: VideoEncoderConfig | null = null;
    for (const cfg of videoConfigs) {
      const check = await VideoEncoder.isConfigSupported(cfg);
      if (check.supported) {
        supportedVideoConfig = cfg;
        break;
      }
    }
    if (!supportedVideoConfig) {
      throw new Error('H.264 VideoEncoder が非対応です');
    }

    const audioConfig: AudioEncoderConfig = {
      codec: 'mp4a.40.2',
      numberOfChannels: 2,
      sampleRate,
      bitrate: 128_000,
    };
    const audioSupport = await AudioEncoder.isConfigSupported(audioConfig);
    if (!audioSupport.supported) {
      throw new Error('AAC AudioEncoder が非対応です');
    }

    const target = new ArrayBufferTarget();
    const muxer = new Muxer({
      target,
      video: {
        codec: 'avc',
        width: VIDEO_WIDTH,
        height: VIDEO_HEIGHT,
      },
      audio: {
        codec: 'aac',
        numberOfChannels: 2,
        sampleRate,
      },
      fastStart: 'in-memory',
      firstTimestampBehavior: 'offset',
    });

    this.webCodecsErrored = false;

    const videoEncoder = new VideoEncoder({
      output: (chunk, meta) => {
        muxer.addVideoChunk(chunk, meta);
      },
      error: () => {
        this.webCodecsErrored = true;
      },
    });
    videoEncoder.configure(supportedVideoConfig);

    const audioEncoder = new AudioEncoder({
      output: (chunk, meta) => {
        muxer.addAudioChunk(chunk, meta);
      },
      error: () => {
        this.webCodecsErrored = true;
      },
    });
    audioEncoder.configure(audioConfig);

    // Tap mixed recordBus stereo PCM into AAC AudioEncoder
    const tapNode = ctx.createScriptProcessor(2048, 2, 2);
    const silentGain = ctx.createGain();
    silentGain.gain.value = 0;

    this.audioFramesEncoded = 0;
    tapNode.onaudioprocess = (event) => {
      if (!this.isRecording || this.webCodecsErrored || audioEncoder.state !== 'configured') {
        return;
      }
      const ch0 = event.inputBuffer.getChannelData(0);
      const ch1 =
        event.inputBuffer.numberOfChannels > 1 ? event.inputBuffer.getChannelData(1) : ch0;
      const frames = ch0.length;
      const planar = new Float32Array(new ArrayBuffer(frames * 2 * Float32Array.BYTES_PER_ELEMENT));
      planar.set(ch0, 0);
      planar.set(ch1, frames);

      const timestampUs = Math.round((this.audioFramesEncoded / sampleRate) * 1_000_000);
      this.audioFramesEncoded += frames;

      try {
        const audioData = new AudioData({
          format: 'f32-planar',
          sampleRate,
          numberOfFrames: frames,
          numberOfChannels: 2,
          timestamp: timestampUs,
          data: planar,
        });
        audioEncoder.encode(audioData);
        audioData.close();
      } catch {
        // Ignore transient drop during teardown
      }
    };

    recordBus.connect(tapNode);
    tapNode.connect(silentGain);
    silentGain.connect(ctx.destination);

    this.muxer = muxer;
    this.videoEncoder = videoEncoder;
    this.audioEncoder = audioEncoder;
    this.audioTapNode = tapNode;
    this.audioTapSilentGain = silentGain;
    this.activeStrategy = strategy;
    this.frameIndex = 0;
    this.isRecording = true;
    this.startedAt = Date.now();

    const canvas = this.compositor.getCanvas();
    this.frameTimer = setInterval(() => {
      if (!this.isRecording || !this.getSnapshot || this.webCodecsErrored) return;
      if (videoEncoder.state !== 'configured') return;
      // Avoid saturating software encoder queue
      if (videoEncoder.encodeQueueSize > 8) return;

      this.compositor.renderFrame(this.getSnapshot());
      const timestampUs = Math.round(this.frameIndex * (1_000_000 / TARGET_FPS));
      const durationUs = Math.round(1_000_000 / TARGET_FPS);
      const keyFrame = this.frameIndex % (TARGET_FPS * 2) === 0;
      this.frameIndex += 1;

      try {
        const frame = new VideoFrame(canvas, {
          timestamp: timestampUs,
          duration: durationUs,
        });
        videoEncoder.encode(frame, { keyFrame });
        frame.close();
      } catch {
        // Ignore frame error during close
      }
    }, FRAME_INTERVAL_MS);
  }

  async stop(): Promise<RecordedBroadcastVideo | null> {
    if (!this.isRecording) return null;
    this.isRecording = false;

    if (this.frameTimer) {
      clearInterval(this.frameTimer);
      this.frameTimer = null;
    }

    const strategy = this.activeStrategy;
    const durationSec = Math.max(1, Math.round((Date.now() - this.startedAt) / 1000));
    this.activeStrategy = null;

    if (strategy?.mode === 'webcodecs-mp4') {
      return this.finalizeWebCodecsMp4(strategy, durationSec);
    }
    if (strategy) {
      return this.finalizeMediaRecorder(strategy, durationSec);
    }
    return null;
  }

  private async finalizeMediaRecorder(
    strategy: VideoRecordingStrategy,
    durationSec: number,
  ): Promise<RecordedBroadcastVideo | null> {
    const recorder = this.mediaRecorder;
    this.mediaRecorder = null;

    const cleanupStream = () => {
      if (this.canvasStream) {
        this.canvasStream.getTracks().forEach((t) => t.stop());
        this.canvasStream = null;
      }
    };

    if (!recorder || recorder.state === 'inactive') {
      cleanupStream();
      return null;
    }

    return new Promise((resolve) => {
      recorder.onstop = () => {
        const chunks = this.recordedChunks;
        this.recordedChunks = [];
        cleanupStream();

        if (chunks.length === 0) {
          resolve(null);
          return;
        }

        const actualMime = recorder.mimeType || strategy.mimeType;
        const isActualMp4 = actualMime.toLowerCase().includes('mp4');
        const extension: 'mp4' | 'webm' = isActualMp4 ? 'mp4' : 'webm';
        const formatLabel: 'MP4' | 'WEBM' = isActualMp4 ? 'MP4' : 'WEBM';
        const blob = new Blob(chunks, { type: actualMime || (isActualMp4 ? 'video/mp4' : 'video/webm') });

        if (blob.size === 0) {
          resolve(null);
          return;
        }

        const url = URL.createObjectURL(blob);
        resolve({
          blob,
          url,
          mimeType: blob.type,
          extension,
          formatLabel,
          mode: isActualMp4 ? 'native-mp4' : 'webm',
          filename: formatVideoFilename(new Date(), extension),
          durationSec,
          sizeBytes: blob.size,
        });
      };

      try {
        recorder.stop();
      } catch {
        cleanupStream();
        resolve(null);
      }
    });
  }

  private async finalizeWebCodecsMp4(
    strategy: VideoRecordingStrategy,
    durationSec: number,
  ): Promise<RecordedBroadcastVideo | null> {
    if (this.audioTapNode) {
      this.audioTapNode.onaudioprocess = null;
      try {
        this.audioTapNode.disconnect();
      } catch {
        // ignore
      }
      this.audioTapNode = null;
    }
    if (this.audioTapSilentGain) {
      try {
        this.audioTapSilentGain.disconnect();
      } catch {
        // ignore
      }
      this.audioTapSilentGain = null;
    }

    const videoEncoder = this.videoEncoder;
    const audioEncoder = this.audioEncoder;
    const muxer = this.muxer;
    this.videoEncoder = null;
    this.audioEncoder = null;
    this.muxer = null;

    try {
      if (videoEncoder && videoEncoder.state === 'configured') {
        await videoEncoder.flush();
      }
      if (audioEncoder && audioEncoder.state === 'configured') {
        await audioEncoder.flush();
      }
    } catch {
      // Ignore flush error
    }

    try {
      videoEncoder?.close();
    } catch {
      // ignore
    }
    try {
      audioEncoder?.close();
    } catch {
      // ignore
    }

    if (!muxer || this.webCodecsErrored) {
      return null;
    }

    try {
      muxer.finalize();
      const buffer = muxer.target.buffer;
      if (!buffer || buffer.byteLength === 0) return null;
      const blob = new Blob([buffer], { type: 'video/mp4' });
      const url = URL.createObjectURL(blob);
      return {
        blob,
        url,
        mimeType: 'video/mp4',
        extension: 'mp4',
        formatLabel: 'MP4',
        mode: strategy.mode,
        filename: formatVideoFilename(new Date(), 'mp4'),
        durationSec,
        sizeBytes: blob.size,
      };
    } catch {
      return null;
    }
  }

  dispose(): void {
    void this.stop();
  }
}
