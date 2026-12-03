import { HostId } from '../types/podcast';
import {
  base64ToInt16,
  computeRmsDb,
  float32ToInt16,
  int16ToBase64,
  int16ToFloat32,
  resampleInt16Pcm,
} from './audioResampler';

export interface HostAudioMetrics {
  timeDomain: Float32Array;
  frequency: Uint8Array;
  rms: number;
  db: number;
  normalized: number;
}

export interface RecordedPodcastAudio {
  blob: Blob;
  url: string;
  mimeType: string;
  extension: string;
  durationSec: number;
}

interface HostPlaybackChannel {
  gain: GainNode;
  analyser: AnalyserNode;
  nextStartTime: number;
  activeSources: Set<AudioBufferSourceNode>;
  currentTurnId: number;
  modelCompleteTurnId: number | null;
  timeBuffer: Float32Array<ArrayBuffer>;
  freqBuffer: Uint8Array<ArrayBuffer>;
}

const OUTPUT_SAMPLE_RATE = 24000;

export class StudioAudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private recordBus: GainNode | null = null;
  private mediaStreamDest: MediaStreamAudioDestinationNode | null = null;
  private keepAliveOsc: OscillatorNode | null = null;
  private channels: Partial<Record<HostId, HostPlaybackChannel>> = {};

  private mediaRecorder: MediaRecorder | null = null;
  private recordedChunks: Blob[] = [];
  private recordingStartedAt = 0;
  private recordingMimeType = 'audio/webm';

  private masterVolume = 0.85;
  private muted = false;

  // Optional listener cut-in mic capture
  private micStream: MediaStream | null = null;
  private micSource: MediaStreamAudioSourceNode | null = null;
  private micProcessor: ScriptProcessorNode | null = null;
  private micSilentGain: GainNode | null = null;

  private onTurnPlaybackComplete: ((host: HostId, turnId: number) => void) | null = null;

  setPlaybackCompleteHandler(handler: (host: HostId, turnId: number) => void): void {
    this.onTurnPlaybackComplete = handler;
  }

  getAudioContext(): AudioContext | null {
    return this.ctx;
  }

  getRecordBusNode(): GainNode | null {
    return this.recordBus;
  }

  getMixedAudioStream(): MediaStream | null {
    return this.mediaStreamDest?.stream ?? null;
  }

  /**
   * Initializes & resumes Web Audio graph strictly inside a user gesture.
   * Requires NO microphone permission.
   */
  async ensureInitialized(): Promise<void> {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.ctx = new AudioCtx();

      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = this.muted ? 0 : this.masterVolume;
      this.masterGain.connect(this.ctx.destination);

      this.recordBus = this.ctx.createGain();
      this.recordBus.gain.value = 1.0;

      this.mediaStreamDest = this.ctx.createMediaStreamDestination();
      this.recordBus.connect(this.mediaStreamDest);

      // Zero-gain keepalive ensures MediaStreamAudioDestinationNode emits continuous
      // silent audio frames even between host turns so MP4 video/audio stay tightly synced.
      const keepAliveOsc = this.ctx.createOscillator();
      const keepAliveGain = this.ctx.createGain();
      keepAliveGain.gain.value = 0;
      keepAliveOsc.connect(keepAliveGain);
      keepAliveGain.connect(this.recordBus);
      keepAliveOsc.start();
      this.keepAliveOsc = keepAliveOsc;

      this.channels.A = this.createHostChannel(this.ctx);
      this.channels.B = this.createHostChannel(this.ctx);
    }

    if (this.ctx.state === 'suspended') {
      await this.ctx.resume();
    }
  }

  private createHostChannel(ctx: AudioContext): HostPlaybackChannel {
    const gain = ctx.createGain();
    gain.gain.value = 1.0;

    const analyser = ctx.createAnalyser();
    analyser.fftSize = 1024;
    analyser.smoothingTimeConstant = 0.72;

    gain.connect(analyser);
    if (this.masterGain) analyser.connect(this.masterGain);
    if (this.recordBus) analyser.connect(this.recordBus);

    return {
      gain,
      analyser,
      nextStartTime: 0,
      activeSources: new Set(),
      currentTurnId: 0,
      modelCompleteTurnId: null,
      timeBuffer: new Float32Array(analyser.fftSize),
      freqBuffer: new Uint8Array(analyser.frequencyBinCount),
    };
  }

  setMasterVolume(volume: number): void {
    this.masterVolume = Math.max(0, Math.min(1, volume));
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(
        this.muted ? 0 : this.masterVolume,
        this.ctx.currentTime,
        0.02,
      );
    }
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(
        this.muted ? 0 : this.masterVolume,
        this.ctx.currentTime,
        0.02,
      );
    }
  }

  /**
   * Schedules a 24kHz PCM base64 audio chunk gaplessly on the specified host's channel.
   */
  enqueuePcm24k(host: HostId, base64Pcm24k: string, turnId: number): void {
    if (!this.ctx) return;
    const ch = this.channels[host];
    if (!ch) return;

    const int16 = base64ToInt16(base64Pcm24k);
    if (int16.length === 0) return;

    const float32 = int16ToFloat32(int16);
    const audioBuffer = this.ctx.createBuffer(1, float32.length, OUTPUT_SAMPLE_RATE);
    audioBuffer.copyToChannel(float32, 0);

    const source = this.ctx.createBufferSource();
    source.buffer = audioBuffer;
    source.connect(ch.gain);

    const now = this.ctx.currentTime;
    const startTime = Math.max(now + 0.015, ch.nextStartTime);
    ch.nextStartTime = startTime + audioBuffer.duration;
    ch.currentTurnId = turnId;
    ch.activeSources.add(source);

    source.onended = () => {
      ch.activeSources.delete(source);
      if (ch.activeSources.size === 0 && ch.modelCompleteTurnId === turnId) {
        ch.modelCompleteTurnId = null;
        this.onTurnPlaybackComplete?.(host, turnId);
      }
    };

    source.start(startTime);
  }

  /**
   * Called when Gemini Live indicates modelTurnComplete for a host's turn.
   * Fires playbackComplete immediately if all buffers already finished playing.
   */
  markModelTurnComplete(host: HostId, turnId: number): void {
    const ch = this.channels[host];
    if (!ch) {
      this.onTurnPlaybackComplete?.(host, turnId);
      return;
    }

    if (ch.activeSources.size === 0) {
      ch.modelCompleteTurnId = null;
      this.onTurnPlaybackComplete?.(host, turnId);
    } else {
      ch.modelCompleteTurnId = turnId;
    }
  }

  stopAllPlayback(): void {
    for (const host of ['A', 'B'] as const) {
      const ch = this.channels[host];
      if (!ch) continue;
      for (const src of ch.activeSources) {
        try {
          src.onended = null;
          src.stop();
        } catch {
          // Ignore already stopped source
        }
      }
      ch.activeSources.clear();
      ch.nextStartTime = 0;
      ch.modelCompleteTurnId = null;
    }
  }

  startRecording(): void {
    if (!this.mediaStreamDest || typeof MediaRecorder === 'undefined') return;
    if (this.mediaRecorder && this.mediaRecorder.state !== 'inactive') {
      try {
        this.mediaRecorder.stop();
      } catch {
        // ignore
      }
    }

    const candidates = [
      'audio/webm;codecs=opus',
      'audio/webm',
      'audio/mp4',
      'audio/ogg;codecs=opus',
    ];
    const supported = candidates.find((type) => MediaRecorder.isTypeSupported(type)) ?? '';

    this.recordedChunks = [];
    this.recordingStartedAt = Date.now();
    this.recordingMimeType = supported || 'audio/webm';

    try {
      this.mediaRecorder = supported
        ? new MediaRecorder(this.mediaStreamDest.stream, { mimeType: supported })
        : new MediaRecorder(this.mediaStreamDest.stream);

      this.mediaRecorder.ondataavailable = (event) => {
        if (event.data && event.data.size > 0) {
          this.recordedChunks.push(event.data);
        }
      };

      this.mediaRecorder.start(250);
    } catch {
      this.mediaRecorder = null;
    }
  }

  async stopRecording(): Promise<RecordedPodcastAudio | null> {
    if (!this.mediaRecorder || this.mediaRecorder.state === 'inactive') {
      return null;
    }

    const recorder = this.mediaRecorder;
    return new Promise((resolve) => {
      recorder.onstop = () => {
        const chunks = this.recordedChunks;
        this.recordedChunks = [];
        this.mediaRecorder = null;

        if (chunks.length === 0) {
          resolve(null);
          return;
        }

        const mimeType = recorder.mimeType || this.recordingMimeType || 'audio/webm';
        const blob = new Blob(chunks, { type: mimeType });
        if (blob.size === 0) {
          resolve(null);
          return;
        }

        const extension = mimeType.includes('mp4')
          ? 'm4a'
          : mimeType.includes('ogg')
            ? 'ogg'
            : 'webm';
        const url = URL.createObjectURL(blob);
        const durationSec = Math.max(1, Math.round((Date.now() - this.recordingStartedAt) / 1000));
        resolve({ blob, url, mimeType, extension, durationSec });
      };

      try {
        recorder.stop();
      } catch {
        resolve(null);
      }
    });
  }

  /**
   * Optional on-demand listener microphone cut-in.
   */
  async startListenerMic(onPcm16kBase64: (base64: string) => void): Promise<void> {
    await this.ensureInitialized();
    if (!this.ctx) throw new Error('AudioContext が初期化されていません');

    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error('このブラウザではマイク入力がサポートされていません。');
    }

    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
    });

    this.micStream = stream;
    const source = this.ctx.createMediaStreamSource(stream);
    const processor = this.ctx.createScriptProcessor(4096, 1, 1);
    const silentGain = this.ctx.createGain();
    silentGain.gain.value = 0;

    // Also route listener mic into the mix recording bus so it's included in the podcast download
    if (this.recordBus) {
      source.connect(this.recordBus);
    }

    const sourceSampleRate = this.ctx.sampleRate;
    processor.onaudioprocess = (event) => {
      const inputFloat = event.inputBuffer.getChannelData(0);
      const inputInt16 = float32ToInt16(inputFloat);
      const resampled = resampleInt16Pcm(inputInt16, sourceSampleRate, 16000);
      if (resampled.length > 0) {
        onPcm16kBase64(int16ToBase64(resampled));
      }
    };

    source.connect(processor);
    processor.connect(silentGain);
    silentGain.connect(this.ctx.destination);

    this.micSource = source;
    this.micProcessor = processor;
    this.micSilentGain = silentGain;
  }

  stopListenerMic(): void {
    if (this.micProcessor) {
      this.micProcessor.onaudioprocess = null;
      this.micProcessor.disconnect();
      this.micProcessor = null;
    }
    if (this.micSource) {
      this.micSource.disconnect();
      this.micSource = null;
    }
    if (this.micSilentGain) {
      this.micSilentGain.disconnect();
      this.micSilentGain = null;
    }
    if (this.micStream) {
      this.micStream.getTracks().forEach((track) => track.stop());
      this.micStream = null;
    }
  }

  getHostAudioMetrics(host: HostId): HostAudioMetrics | null {
    const ch = this.channels[host];
    if (!ch) return null;
    ch.analyser.getFloatTimeDomainData(ch.timeBuffer);
    ch.analyser.getByteFrequencyData(ch.freqBuffer);
    const { rms, db, normalized } = computeRmsDb(ch.timeBuffer);
    return {
      timeDomain: ch.timeBuffer,
      frequency: ch.freqBuffer,
      rms,
      db,
      normalized,
    };
  }

  dispose(): void {
    this.stopListenerMic();
    this.stopAllPlayback();
    if (this.keepAliveOsc) {
      try {
        this.keepAliveOsc.stop();
        this.keepAliveOsc.disconnect();
      } catch {
        // ignore
      }
      this.keepAliveOsc = null;
    }
    if (this.mediaRecorder && this.mediaRecorder.state !== 'inactive') {
      try {
        this.mediaRecorder.stop();
      } catch {
        // ignore
      }
    }
    if (this.ctx) {
      this.ctx.close().catch(() => undefined);
      this.ctx = null;
    }
    this.channels = {};
  }
}
