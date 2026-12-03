import 'dotenv/config';
import express from 'express';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import { WebSocketServer, WebSocket } from 'ws';
import { GoogleGenAI, LiveServerMessage, Modality, type Session } from '@google/genai';
import {
  ClientToServerMessage,
  HostId,
  PodcastConfig,
  ServerToClientMessage,
} from './src/types/podcast';
import {
  createSilencePcm16,
  int16ToBase64,
  resampleBase64Pcm24To16,
} from './src/lib/audioResampler';
import {
  BROADCAST_DURATION_SEC,
  FloorStateMachine,
  buildEndingDirectorCue,
  buildHostSystemInstruction,
  buildListenerHandbackCue,
  buildOpeningKickoffPrompt,
  computeBroadcastPhase,
  getOtherHost,
  shouldTriggerEndingCue,
} from './src/lib/director';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const LIVE_MODEL = 'gemini-3.8-live';
const PORT = Number(process.env.PORT ?? 3000);
const HARD_CUTOFF_SEC = BROADCAST_DURATION_SEC + 6;
const SILENCE_NUDGE_TIMEOUT_MS = 3200;

function createGeminiClient(): GoogleGenAI {
  return new GoogleGenAI({
    apiKey: process.env.GEMINI_API_KEY,
    apiVersion: 'v1beta',
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function sendJson(ws: WebSocket, payload: ServerToClientMessage): void {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(payload));
  }
}

class DualLiveBroadcastController {
  private readonly ws: WebSocket;
  private config: PodcastConfig | null = null;
  private sessions: Partial<Record<HostId, Session>> = {};
  private readonly fsm = new FloorStateMachine();

  private isRunning = false;
  private isEnding = false;
  private endingCueSent = false;
  private broadcastStartedAt = 0;

  private tickInterval: ReturnType<typeof setInterval> | null = null;
  private playbackWatchdog: ReturnType<typeof setTimeout> | null = null;
  private responseWatchdog: ReturnType<typeof setTimeout> | null = null;

  private transcriptBuffers: Record<HostId, string> = { A: '', B: '' };
  private lastBridgePingAt = 0;
  private turnAudioStartedAt = 0;
  private turnEndedEarlyByClient = false;

  constructor(ws: WebSocket) {
    this.ws = ws;
  }

  private getElapsedSec(): number {
    if (!this.broadcastStartedAt) return 0;
    return Math.max(0, (Date.now() - this.broadcastStartedAt) / 1000);
  }

  private getHostName(host: HostId): string {
    if (!this.config) return host === 'A' ? 'Host A' : 'Host B';
    return host === 'A' ? this.config.hostA.name : this.config.hostB.name;
  }

  private clearWatchdogs(): void {
    if (this.playbackWatchdog) {
      clearTimeout(this.playbackWatchdog);
      this.playbackWatchdog = null;
    }
    if (this.responseWatchdog) {
      clearTimeout(this.responseWatchdog);
      this.responseWatchdog = null;
    }
  }

  async handleClientMessage(msg: ClientToServerMessage): Promise<void> {
    switch (msg.type) {
      case 'start':
        await this.startBroadcast(msg.config);
        break;
      case 'stop':
        this.stopBroadcast('stopped');
        break;
      case 'playback_complete':
        this.handlePlaybackComplete(msg.host, msg.turnId);
        break;
      case 'listener_start':
        this.handleListenerStart();
        break;
      case 'listener_audio':
        this.handleListenerAudio(msg.data);
        break;
      case 'listener_end':
        this.handleListenerEnd();
        break;
    }
  }

  private async startBroadcast(config: PodcastConfig): Promise<void> {
    this.cleanupResources();

    const trimmedTopic = config.topic?.trim();
    if (!trimmedTopic) {
      sendJson(this.ws, {
        type: 'error',
        code: 'INVALID_TOPIC',
        message: 'お題を入力してから ON AIR を開始してください。',
      });
      return;
    }

    if (!process.env.GEMINI_API_KEY) {
      sendJson(this.ws, {
        type: 'error',
        code: 'MISSING_API_KEY',
        message:
          'Gemini APIキーが未設定です。AI Studio の Settings > Secrets パネルで API キーを確認してください。',
      });
      return;
    }

    this.config = {
      ...config,
      topic: trimmedTopic,
      hostA: {
        ...config.hostA,
        name: config.hostA.name.trim() || 'ホストA',
        persona: config.hostA.persona.trim() || '明るくテンポよく進行するメインMC',
      },
      hostB: {
        ...config.hostB,
        name: config.hostB.name.trim() || 'ホストB',
        persona: config.hostB.persona.trim() || '鋭いツッコミと視点で広げる相方',
      },
    };

    this.isRunning = true;
    this.isEnding = false;
    this.endingCueSent = false;
    this.transcriptBuffers = { A: '', B: '' };
    this.turnEndedEarlyByClient = false;

    sendJson(this.ws, {
      type: 'status',
      phase: 'CONNECTING',
      message: 'Host A / Host B の2セッションを同時接続中...',
    });

    try {
      const ai = createGeminiClient();
      const [sessionA, sessionB] = await Promise.all([
        this.connectHostSession(ai, 'A', this.config),
        this.connectHostSession(ai, 'B', this.config),
      ]);

      if (!this.isRunning) {
        sessionA.close();
        sessionB.close();
        return;
      }

      this.sessions = { A: sessionA, B: sessionB };
      this.broadcastStartedAt = Date.now();
      const start = this.fsm.startBroadcast('A');

      sendJson(this.ws, { type: 'status', phase: 'OPENING', message: 'ON AIR 開始！' });
      sendJson(this.ws, {
        type: 'timer',
        elapsedSec: 0,
        remainingSec: BROADCAST_DURATION_SEC,
        phase: 'OPENING',
      });
      sendJson(this.ws, { type: 'floor_change', speaker: start.speaker, turnId: start.turnId });

      this.startDirectorClock();

      // Kick off Host A with the opening cue
      sessionA.sendClientContent({
        turns: [{ role: 'user', parts: [{ text: buildOpeningKickoffPrompt(this.config) }] }],
        turnComplete: true,
      });
      this.armResponseWatchdog('A', start.turnId);
    } catch (err: unknown) {
      const rawMessage = err instanceof Error ? err.message : String(err);
      let friendly = `Gemini Live セッションの接続に失敗しました: ${rawMessage}`;
      if (rawMessage.includes('403') || rawMessage.includes('PERMISSION_DENIED') || rawMessage.includes('API_KEY_INVALID')) {
        friendly =
          'APIキーの認証エラーが発生しました。AI Studio の Settings > Secrets パネルで API キーを確認してください。';
      } else if (rawMessage.includes('429') || rawMessage.includes('RESOURCE_EXHAUSTED')) {
        friendly =
          'APIクォータ上限に達しました。しばらく待ってから再試行するか、Settings > Secrets で課金有効なAPIキーを選択してください。';
      }
      sendJson(this.ws, { type: 'error', message: friendly });
      this.stopBroadcast('error');
    }
  }

  private async connectHostSession(
    ai: GoogleGenAI,
    host: HostId,
    config: PodcastConfig,
  ): Promise<Session> {
    const self = host === 'A' ? config.hostA : config.hostB;
    const partner = host === 'A' ? config.hostB : config.hostA;

    return ai.live.connect({
      model: LIVE_MODEL,
      config: {
        responseModalities: [Modality.AUDIO],
        speechConfig: {
          voiceConfig: {
            prebuiltVoiceConfig: {
              voiceName: self.voice,
            },
          },
        },
        systemInstruction: buildHostSystemInstruction(self, partner, config),
        outputAudioTranscription: {},
        inputAudioTranscription: {},
      },
      callbacks: {
        onmessage: (message: LiveServerMessage) => {
          this.handleLiveMessage(host, message);
        },
        onerror: (event: unknown) => {
          if (!this.isRunning) return;
          const detail =
            event && typeof event === 'object' && 'message' in event
              ? String((event as { message?: unknown }).message)
              : 'Live API ストリームエラー';
          console.error(`[NEON WAVE FM] Host ${host} error:`, detail);
          sendJson(this.ws, {
            type: 'error',
            message: `${self.name} の音声セッションでエラーが発生しました: ${detail}`,
          });
        },
        onclose: (event: unknown) => {
          const code =
            event && typeof event === 'object' && 'code' in event
              ? (event as { code?: number }).code
              : undefined;
          const reason =
            event && typeof event === 'object' && 'reason' in event
              ? String((event as { reason?: string }).reason ?? '')
              : '';
          console.warn(`[NEON WAVE FM] Host ${host} closed:`, { code, reason, isRunning: this.isRunning, isEnding: this.isEnding });

          // Only report mid-broadcast disconnect once both sessions finished connecting
          if (this.isRunning && !this.isEnding && this.sessions[host]) {
            const detailSuffix = reason
              ? `（${code ?? ''} ${reason}）`
              : code && code !== 1000
                ? `（コード: ${code}）`
                : '';
            sendJson(this.ws, {
              type: 'error',
              message: `${self.name} の接続が途中で終了しました${detailSuffix}`,
            });
            this.stopBroadcast('error');
          }
        },
      },
    });
  }

  private handleLiveMessage(host: HostId, message: LiveServerMessage): void {
    if (!this.isRunning) return;
    const content = message.serverContent;
    if (!content) return;

    // Gate audio and transcripts strictly to the floor owner to prevent overlapping chatter / echo loops
    const hasFloor = this.fsm.canForwardAudioFrom(host);
    const turnId = this.fsm.getTurnId();

    if (hasFloor && content.modelTurn?.parts) {
      for (const part of content.modelTurn.parts) {
        const inlineData = part.inlineData;
        if (inlineData?.data && (!inlineData.mimeType || inlineData.mimeType.startsWith('audio/'))) {
          // Clear response watchdog as soon as audio begins arriving
          if (this.responseWatchdog) {
            clearTimeout(this.responseWatchdog);
            this.responseWatchdog = null;
          }

          if (this.fsm.getTurnStats().audioChunksInTurn === 0) {
            this.turnAudioStartedAt = Date.now();
          }

          // 1. Send native 24kHz PCM to browser for speaker playback & recording
          sendJson(this.ws, {
            type: 'audio',
            host,
            data: inlineData.data,
            turnId,
          });

          // 2. Simultaneously resample 24kHz -> 16kHz PCM and bridge to partner's Live audio input
          const partnerHost = getOtherHost(host);
          const partnerSession = this.sessions[partnerHost];
          const { base64Pcm16k, durationMs, outputSamples } = resampleBase64Pcm24To16(
            inlineData.data,
          );
          this.fsm.recordAudioChunk(host, durationMs);

          if (partnerSession && outputSamples > 0) {
            try {
              partnerSession.sendRealtimeInput({
                audio: {
                  data: base64Pcm16k,
                  mimeType: 'audio/pcm;rate=16000',
                },
              });
            } catch {
              // Session may be closing during wrap-up
            }

            const now = Date.now();
            if (now - this.lastBridgePingAt >= 150) {
              this.lastBridgePingAt = now;
              sendJson(this.ws, {
                type: 'bridge_activity',
                from: host,
                to: partnerHost,
                bytes: outputSamples * 2,
              });
            }
          }
        }
      }
    }

    if (hasFloor && content.outputTranscription?.text) {
      this.transcriptBuffers[host] += content.outputTranscription.text;
      sendJson(this.ws, {
        type: 'transcript',
        speaker: host,
        speakerName: this.getHostName(host),
        text: this.transcriptBuffers[host],
        isFinal: false,
        elapsedSec: this.getElapsedSec(),
        turnId,
      });
    }

    if (content.turnComplete && hasFloor) {
      this.fsm.onModelTurnComplete(host);

      const finalText = this.transcriptBuffers[host].trim();
      if (finalText.length > 0) {
        sendJson(this.ws, {
          type: 'transcript',
          speaker: host,
          speakerName: this.getHostName(host),
          text: finalText,
          isFinal: true,
          elapsedSec: this.getElapsedSec(),
          turnId,
        });
      }
      this.transcriptBuffers[host] = '';

      sendJson(this.ws, {
        type: 'turn_model_complete',
        host,
        turnId,
      });

      // Calculate remaining playback time on speakers for a reliable server-side safety watchdog
      const stats = this.fsm.getTurnStats();
      const elapsedSinceFirstAudio = this.turnAudioStartedAt
        ? Date.now() - this.turnAudioStartedAt
        : 0;
      const estimatedRemainingMs = Math.max(0, stats.totalAudioMsInTurn - elapsedSinceFirstAudio);
      const watchdogDelayMs = Math.min(18000, Math.max(1200, estimatedRemainingMs + 1400));

      if (this.playbackWatchdog) clearTimeout(this.playbackWatchdog);
      this.playbackWatchdog = setTimeout(() => {
        this.handlePlaybackComplete(host, turnId);
      }, watchdogDelayMs);
    }
  }

  private handlePlaybackComplete(host: HostId, turnId: number): void {
    if (!this.isRunning) return;
    if (this.playbackWatchdog) {
      clearTimeout(this.playbackWatchdog);
      this.playbackWatchdog = null;
    }

    const result = this.fsm.completePlaybackAndAdvance(host, turnId);
    if (!result.advanced) return;

    if (result.shouldWrapBroadcast || this.getElapsedSec() >= BROADCAST_DURATION_SEC) {
      this.stopBroadcast('completed');
      return;
    }

    if (result.nextSpeaker) {
      this.handoffFloorToHost(result.nextSpeaker, result.turnId);
    }
  }

  private handoffFloorToHost(nextHost: HostId, turnId: number): void {
    if (!this.isRunning) return;
    this.transcriptBuffers[nextHost] = '';
    this.turnAudioStartedAt = 0;

    sendJson(this.ws, {
      type: 'floor_change',
      speaker: nextHost,
      turnId,
    });

    const nextSession = this.sessions[nextHost];
    if (!nextSession) return;

    // Feed ~800ms of 16kHz trailing silence + audioStreamEnd so Gemini Live's native audio VAD
    // naturally detects the partner finished speaking and responds directly to the bridged audio!
    try {
      const silenceBase64 = int16ToBase64(createSilencePcm16(400, 16000));
      nextSession.sendRealtimeInput({
        audio: { data: silenceBase64, mimeType: 'audio/pcm;rate=16000' },
      });
      nextSession.sendRealtimeInput({
        audio: { data: silenceBase64, mimeType: 'audio/pcm;rate=16000' },
      });
      nextSession.sendRealtimeInput({ audioStreamEnd: true });
    } catch {
      // Ignore if session closed concurrently
    }

    this.armResponseWatchdog(nextHost, turnId);
  }

  private armResponseWatchdog(host: HostId, turnId: number, customCue?: string): void {
    if (this.responseWatchdog) {
      clearTimeout(this.responseWatchdog);
      this.responseWatchdog = null;
    }

    this.responseWatchdog = setTimeout(() => {
      if (!this.isRunning) return;
      if (this.fsm.getActiveSpeaker() !== host || this.fsm.getTurnId() !== turnId) return;
      if (this.fsm.getTurnStats().audioChunksInTurn > 0) return;

      const session = this.sessions[host];
      if (!session) return;

      const remaining = Math.max(1, Math.round(BROADCAST_DURATION_SEC - this.getElapsedSec()));
      const fallbackCue =
        customCue ??
        (this.fsm.isEndingPhase()
          ? `【ディレクター合図】残り${remaining}秒です！今あなたの番なので、話をまとめて笑顔で番組を締めてください。`
          : `【ディレクター合図】今あなたの番です！相方の今の音声に自然にリアクションして、2〜3文でテンポよく返してください。`);

      try {
        session.sendClientContent({
          turns: [{ role: 'user', parts: [{ text: fallbackCue }] }],
          turnComplete: true,
        });
      } catch {
        // Ignore if session closed
      }

      // Secondary failsafe in case the session still stays silent
      this.responseWatchdog = setTimeout(() => {
        if (!this.isRunning) return;
        if (this.fsm.getActiveSpeaker() !== host || this.fsm.getTurnId() !== turnId) return;
        if (this.fsm.getTurnStats().audioChunksInTurn > 0) return;
        const forced = this.fsm.forceAdvanceFloor();
        this.handoffFloorToHost(forced.nextSpeaker, forced.turnId);
      }, 6500);
    }, SILENCE_NUDGE_TIMEOUT_MS);
  }

  private handleListenerStart(): void {
    if (!this.isRunning) return;
    this.clearWatchdogs();
    const { turnId } = this.fsm.beginListenerCutIn();
    sendJson(this.ws, {
      type: 'floor_change',
      speaker: 'listener',
      turnId,
    });
    sendJson(this.ws, {
      type: 'director_cue',
      text: 'リスナー乱入マイク ON — スタジオへ生音声を送信中',
      elapsedSec: this.getElapsedSec(),
    });
  }

  private handleListenerAudio(base64Pcm16k: string): void {
    if (!this.isRunning || this.fsm.getActiveSpeaker() !== 'listener') return;
    const payload = {
      audio: { data: base64Pcm16k, mimeType: 'audio/pcm;rate=16000' },
    };
    try {
      this.sessions.A?.sendRealtimeInput(payload);
      this.sessions.B?.sendRealtimeInput(payload);
    } catch {
      // Ignore transient write errors on close
    }
  }

  private handleListenerEnd(): void {
    if (!this.isRunning || this.fsm.getActiveSpeaker() !== 'listener') return;
    const { nextSpeaker, turnId } = this.fsm.endListenerCutIn();
    const nextName = this.getHostName(nextSpeaker);

    sendJson(this.ws, {
      type: 'transcript',
      speaker: 'listener',
      speakerName: 'リスナー乱入',
      text: '（生音声でスタジオに参加しました）',
      isFinal: true,
      elapsedSec: this.getElapsedSec(),
      turnId,
    });

    this.handoffFloorToHost(nextSpeaker, turnId);
    // Replace watchdog cue with listener-aware reaction cue if VAD needs a nudge
    this.armResponseWatchdog(nextSpeaker, turnId, buildListenerHandbackCue(nextName));
  }

  private startDirectorClock(): void {
    if (this.tickInterval) clearInterval(this.tickInterval);
    this.tickInterval = setInterval(() => {
      if (!this.isRunning) return;
      const elapsedSec = this.getElapsedSec();
      const remainingSec = Math.max(0, BROADCAST_DURATION_SEC - elapsedSec);
      const phase = computeBroadcastPhase(elapsedSec, true, false);

      sendJson(this.ws, {
        type: 'timer',
        elapsedSec,
        remainingSec,
        phase: elapsedSec >= BROADCAST_DURATION_SEC ? 'ENDING' : phase,
      });

      // Inject 15-second ending cue to BOTH Live sessions at 0:45
      if (shouldTriggerEndingCue(elapsedSec, this.endingCueSent)) {
        this.endingCueSent = true;
        this.fsm.markEndingPhase();
        const cueText = buildEndingDirectorCue(15);

        sendJson(this.ws, {
          type: 'director_cue',
          text: '残り15秒です。次のターンで自然にまとめて番組を締めてください。',
          elapsedSec,
        });

        try {
          this.sessions.A?.sendClientContent({
            turns: [{ role: 'user', parts: [{ text: cueText }] }],
            turnComplete: false,
          });
          this.sessions.B?.sendClientContent({
            turns: [{ role: 'user', parts: [{ text: cueText }] }],
            turnComplete: false,
          });
        } catch {
          // Ignore if closing
        }
      }

      // Hard cutoff after 60s + short closing grace window
      if (elapsedSec >= HARD_CUTOFF_SEC) {
        this.stopBroadcast('completed');
      }
    }, 250);
  }

  stopBroadcast(reason: 'completed' | 'stopped' | 'error'): void {
    if (!this.isRunning && this.turnEndedEarlyByClient) return;
    const elapsedSec = Math.min(BROADCAST_DURATION_SEC, this.getElapsedSec());
    this.isEnding = true;
    this.isRunning = false;
    this.turnEndedEarlyByClient = true;

    this.cleanupResources();

    sendJson(this.ws, {
      type: 'broadcast_ended',
      reason,
      elapsedSec,
    });
  }

  cleanupResources(): void {
    if (this.tickInterval) {
      clearInterval(this.tickInterval);
      this.tickInterval = null;
    }
    this.clearWatchdogs();

    for (const host of ['A', 'B'] as const) {
      try {
        this.sessions[host]?.close();
      } catch {
        // Ignore close errors
      }
    }
    this.sessions = {};
    this.fsm.reset();
  }
}

async function startServer(): Promise<void> {
  const app = express();
  app.use(express.json());

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      hasApiKey: Boolean(process.env.GEMINI_API_KEY),
      model: LIVE_MODEL,
    });
  });

  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('/{*path}', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const httpServer = http.createServer(app);
  const wss = new WebSocketServer({ noServer: true });

  httpServer.on('upgrade', (req, socket, head) => {
    const urlPath = (req.url ?? '').split('?')[0];
    if (urlPath === '/ws/podcast') {
      wss.handleUpgrade(req, socket, head, (ws) => {
        wss.emit('connection', ws, req);
      });
    } else {
      socket.destroy();
    }
  });

  wss.on('connection', (ws) => {
    const controller = new DualLiveBroadcastController(ws);

    ws.on('message', async (raw) => {
      try {
        const parsed = JSON.parse(raw.toString()) as ClientToServerMessage;
        await controller.handleClientMessage(parsed);
      } catch (err) {
        const msg = err instanceof Error ? err.message : '不正なメッセージ形式です';
        sendJson(ws, { type: 'error', message: msg });
      }
    });

    ws.on('close', () => {
      controller.cleanupResources();
    });

    ws.on('error', () => {
      controller.cleanupResources();
    });
  });

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`[NEON WAVE FM] Broadcast studio server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
