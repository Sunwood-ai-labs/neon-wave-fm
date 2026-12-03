import {
  BroadcastPhase,
  HostConfig,
  HostId,
  PodcastConfig,
  SHOW_STYLES,
  TranscriptEntry,
} from '../types/podcast';

export const BROADCAST_DURATION_SEC = 60;
export const OPENING_END_SEC = 15;
export const ENDING_START_SEC = 45;

export function computeBroadcastPhase(
  elapsedSec: number,
  isActive: boolean,
  hasEnded: boolean,
): BroadcastPhase {
  if (hasEnded) return 'ENDED';
  if (!isActive) return 'OFF_AIR';
  if (elapsedSec >= BROADCAST_DURATION_SEC) return 'ENDED';
  if (elapsedSec >= ENDING_START_SEC) return 'ENDING';
  if (elapsedSec >= OPENING_END_SEC) return 'TALK';
  return 'OPENING';
}

export function shouldTriggerEndingCue(elapsedSec: number, endingCueSent: boolean): boolean {
  return !endingCueSent && elapsedSec >= ENDING_START_SEC;
}

export function getOtherHost(host: HostId): HostId {
  return host === 'A' ? 'B' : 'A';
}

export function formatTimecode(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function buildHostSystemInstruction(
  self: HostConfig,
  partner: HostConfig,
  config: PodcastConfig,
): string {
  const styleMeta = SHOW_STYLES.find((s) => s.value === config.style) ?? SHOW_STYLES[0];
  const roleHint = self.id === 'A' ? styleMeta.hostARole : styleMeta.hostBRole;

  return [
    `あなたは1分間ラジオ番組「NEON WAVE FM」のパーソナリティ「${self.name}」です。`,
    `相方のパーソナリティは「${partner.name}」（キャラ: ${partner.persona}）です。`,
    `あなたのキャラクター設定: ${self.persona}`,
    `今回の番組テイスト: 「${styleMeta.label}」（${styleMeta.subtitle}）。あなたの役割は「${roleHint}」です。`,
    `今回のお題: 「${config.topic}」`,
    '',
    '【放送ルール（厳守）】',
    '1. すべて自然な日本語の話し言葉で、ラジオ番組らしくテンポよく楽しく話してください。',
    '2. 1回の発言は必ず2〜3文（約5〜8秒）にギュッと凝縮し、話したらすぐ相方にパスを渡してください。長広舌は禁止です。',
    '3. 相方の音声を直接聞いています。相手の直前の発言に自然にリアクション・相槌・ツッコミ・展開を返してください。',
    '4. 番組全体はちょうど60秒です。0:00〜0:15はオープニングとお題導入、0:15〜0:45は本題の熱い掛け合い、0:45でディレクターから残り15秒の合図が入ります。',
    '5. ディレクターから「残り15秒」の合図が来たら、次の自分のターンで話をキレイにまとめて番組を締めてください（例：「あっという間の1分間でした！また次回！」）。',
    '6. 効果音やト書き（例: （笑）、*拍手*）は読み上げず、リアルな声のトーンや笑い声で表現してください。',
  ].join('\n');
}

export function buildOpeningKickoffPrompt(config: PodcastConfig): string {
  const styleMeta = SHOW_STYLES.find((s) => s.value === config.style) ?? SHOW_STYLES[0];
  return [
    `【ディレクター合図】本番スタート！ON AIRです（残り60秒）。`,
    `お題は「${config.topic}」、テイストは「${styleMeta.label}」です。`,
    `まずは${config.hostA.name}から明るくオープニングの挨拶をして、今日のお題を紹介し、${config.hostB.name}に話を振ってください（5〜7秒でテンポよく）。`,
  ].join('\n');
}

export function buildEndingDirectorCue(remainingSec: number): string {
  const sec = Math.max(1, Math.round(remainingSec));
  return `【ディレクター指示】残り${sec}秒です。次のターンで自然にまとめて番組を締めてください。`;
}

export function buildListenerHandbackCue(nextHostName: string): string {
  return `【ディレクター合図】今リスナーからの生音声メッセージが入りました！${nextHostName}さん、今のリスナーの発言に明るくリアクションして話を続けてください。`;
}

export function formatTranscriptForCopy(
  entries: TranscriptEntry[],
  config: PodcastConfig,
): string {
  const styleMeta = SHOW_STYLES.find((s) => s.value === config.style) ?? SHOW_STYLES[0];
  const header = [
    `=== NEON WAVE FM 1分間ポッドキャスト台本 ===`,
    `お題: ${config.topic}`,
    `テイスト: ${styleMeta.label}`,
    `キャスト: ${config.hostA.name} (${config.hostA.voice}) × ${config.hostB.name} (${config.hostB.voice})`,
    `--------------------------------------------`,
  ];

  const lines = entries.map(
    (entry) => `[${formatTimecode(entry.elapsedSec)}] ${entry.speakerName}: ${entry.text}`,
  );

  return [...header, ...lines].join('\n');
}

/**
 * Pure turn/floor state machine that prevents simultaneous speech and audio feedback loops
 * between Host A and Host B.
 */
export class FloorStateMachine {
  private activeSpeaker: HostId | 'listener' | null = null;
  private turnId = 0;
  private modelTurnComplete = false;
  private audioChunksInTurn = 0;
  private totalAudioMsInTurn = 0;
  private nextAfterListener: HostId = 'A';
  private endingPhase = false;
  private endingTurnsCompleted = 0;

  startBroadcast(openingHost: HostId = 'A'): { speaker: HostId; turnId: number } {
    this.activeSpeaker = openingHost;
    this.turnId = 1;
    this.modelTurnComplete = false;
    this.audioChunksInTurn = 0;
    this.totalAudioMsInTurn = 0;
    this.nextAfterListener = getOtherHost(openingHost);
    this.endingPhase = false;
    this.endingTurnsCompleted = 0;
    return { speaker: openingHost, turnId: this.turnId };
  }

  getActiveSpeaker(): HostId | 'listener' | null {
    return this.activeSpeaker;
  }

  getTurnId(): number {
    return this.turnId;
  }

  getTurnStats(): {
    modelTurnComplete: boolean;
    audioChunksInTurn: number;
    totalAudioMsInTurn: number;
  } {
    return {
      modelTurnComplete: this.modelTurnComplete,
      audioChunksInTurn: this.audioChunksInTurn,
      totalAudioMsInTurn: this.totalAudioMsInTurn,
    };
  }

  markEndingPhase(): void {
    this.endingPhase = true;
  }

  isEndingPhase(): boolean {
    return this.endingPhase;
  }

  getEndingTurnsCompleted(): number {
    return this.endingTurnsCompleted;
  }

  /**
   * Only the host currently holding the floor can stream audio to speakers and to the partner.
   */
  canForwardAudioFrom(host: HostId): boolean {
    return this.activeSpeaker === host;
  }

  recordAudioChunk(host: HostId, durationMs: number): boolean {
    if (!this.canForwardAudioFrom(host)) return false;
    this.audioChunksInTurn += 1;
    this.totalAudioMsInTurn += Math.max(0, durationMs);
    return true;
  }

  onModelTurnComplete(host: HostId): boolean {
    if (this.activeSpeaker !== host) return false;
    this.modelTurnComplete = true;
    return true;
  }

  /**
   * Advances floor once playback of the current host's turn finishes (or watchdog fires).
   */
  completePlaybackAndAdvance(
    host: HostId,
    turnId: number,
  ): {
    advanced: boolean;
    nextSpeaker: HostId | null;
    turnId: number;
    shouldWrapBroadcast: boolean;
  } {
    if (this.activeSpeaker !== host || turnId !== this.turnId) {
      return {
        advanced: false,
        nextSpeaker: null,
        turnId: this.turnId,
        shouldWrapBroadcast: false,
      };
    }

    if (this.endingPhase) {
      this.endingTurnsCompleted += 1;
      // Allow up to 2 short closing turns (Host A + Host B farewell) before wrapping cleanly
      if (this.endingTurnsCompleted >= 2) {
        this.activeSpeaker = null;
        return {
          advanced: true,
          nextSpeaker: null,
          turnId: this.turnId,
          shouldWrapBroadcast: true,
        };
      }
    }

    const next = getOtherHost(host);
    this.activeSpeaker = next;
    this.turnId += 1;
    this.modelTurnComplete = false;
    this.audioChunksInTurn = 0;
    this.totalAudioMsInTurn = 0;
    this.nextAfterListener = getOtherHost(next);

    return {
      advanced: true,
      nextSpeaker: next,
      turnId: this.turnId,
      shouldWrapBroadcast: false,
    };
  }

  forceAdvanceFloor(): { nextSpeaker: HostId; turnId: number } {
    const current: HostId =
      this.activeSpeaker === 'A' || this.activeSpeaker === 'B'
        ? this.activeSpeaker
        : this.nextAfterListener;
    const next = getOtherHost(current);
    this.activeSpeaker = next;
    this.turnId += 1;
    this.modelTurnComplete = false;
    this.audioChunksInTurn = 0;
    this.totalAudioMsInTurn = 0;
    this.nextAfterListener = getOtherHost(next);
    return { nextSpeaker: next, turnId: this.turnId };
  }

  beginListenerCutIn(): { turnId: number } {
    if (this.activeSpeaker === 'A' || this.activeSpeaker === 'B') {
      this.nextAfterListener = getOtherHost(this.activeSpeaker);
    }
    this.activeSpeaker = 'listener';
    this.turnId += 1;
    this.modelTurnComplete = false;
    this.audioChunksInTurn = 0;
    this.totalAudioMsInTurn = 0;
    return { turnId: this.turnId };
  }

  endListenerCutIn(): { nextSpeaker: HostId; turnId: number } {
    const next = this.nextAfterListener;
    this.activeSpeaker = next;
    this.turnId += 1;
    this.modelTurnComplete = false;
    this.audioChunksInTurn = 0;
    this.totalAudioMsInTurn = 0;
    this.nextAfterListener = getOtherHost(next);
    return { nextSpeaker: next, turnId: this.turnId };
  }

  reset(): void {
    this.activeSpeaker = null;
    this.turnId = 0;
    this.modelTurnComplete = false;
    this.audioChunksInTurn = 0;
    this.totalAudioMsInTurn = 0;
    this.endingPhase = false;
    this.endingTurnsCompleted = 0;
  }
}
