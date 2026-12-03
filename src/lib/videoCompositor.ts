import {
  BroadcastPhase,
  HostConfig,
  HostId,
  PodcastConfig,
  SHOW_STYLES,
  SpeakerRole,
  TranscriptEntry,
  VOICE_OPTIONS,
} from '../types/podcast';
import { BROADCAST_DURATION_SEC, formatTimecode } from './director';
import { HostAudioMetrics, StudioAudioEngine } from './studioAudioEngine';
import { selectRecentSubtitles, wrapJapaneseTextLines } from './videoExport';

export const VIDEO_WIDTH = 1280;
export const VIDEO_HEIGHT = 720;

export interface BroadcastRenderSnapshot {
  config: PodcastConfig;
  phase: BroadcastPhase;
  elapsedSec: number;
  remainingSec: number;
  activeSpeaker: SpeakerRole | null;
  bridgeDirection: { from: HostId; to: HostId } | null;
  transcript: TranscriptEntry[];
  hostAMicSrc: string;
  hostBMicSrc: string;
}

const VU_SEGMENTS = 20;

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function truncateText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string {
  if (ctx.measureText(text).width <= maxWidth) return text;
  const chars = Array.from(text);
  let out = '';
  for (const ch of chars) {
    if (ctx.measureText(`${out}${ch}…`).width > maxWidth) break;
    out += ch;
  }
  return `${out}…`;
}

/**
 * Renders the 1280x720 (16:9) vivid neon radio studio broadcast frame onto a 2D Canvas.
 * Uses zero screen-capture permissions; draws live waveforms, VU meters, ON AIR HUD, and captions.
 */
export class BroadcastVideoCompositor {
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly audioEngine: StudioAudioEngine;

  private micImages: Partial<Record<HostId, HTMLImageElement>> = {};
  private micLoaded: Record<HostId, boolean> = { A: false, B: false };
  private peakLevels: Record<HostId, number> = { A: 0, B: 0 };
  private peakHoldFrames: Record<HostId, number> = { A: 0, B: 0 };
  private frameCounter = 0;

  constructor(audioEngine: StudioAudioEngine) {
    this.audioEngine = audioEngine;
    this.canvas = document.createElement('canvas');
    this.canvas.width = VIDEO_WIDTH;
    this.canvas.height = VIDEO_HEIGHT;
    const context = this.canvas.getContext('2d', { alpha: false });
    if (!context) {
      throw new Error('2D Canvas コンテキストの初期化に失敗しました。');
    }
    this.ctx = context;
  }

  getCanvas(): HTMLCanvasElement {
    return this.canvas;
  }

  preloadMicImages(hostASrc: string, hostBSrc: string): void {
    const loadOne = (host: HostId, src: string) => {
      if (this.micImages[host]?.src.endsWith(src)) return;
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => {
        this.micLoaded[host] = true;
      };
      img.onerror = () => {
        this.micLoaded[host] = false;
      };
      img.src = src;
      this.micImages[host] = img;
    };
    loadOne('A', hostASrc);
    loadOne('B', hostBSrc);
  }

  renderFrame(state: BroadcastRenderSnapshot): void {
    const ctx = this.ctx;
    this.frameCounter += 1;

    // 1. Dark Radio Studio Background + Radial Neon Rim Lights + Acoustic Dot Grid
    ctx.fillStyle = '#0A0B14';
    ctx.fillRect(0, 0, VIDEO_WIDTH, VIDEO_HEIGHT);

    const gradA = ctx.createRadialGradient(220, 120, 20, 220, 120, 420);
    gradA.addColorStop(0, 'rgba(255, 46, 147, 0.16)');
    gradA.addColorStop(1, 'rgba(255, 46, 147, 0)');
    ctx.fillStyle = gradA;
    ctx.fillRect(0, 0, VIDEO_WIDTH, VIDEO_HEIGHT);

    const gradB = ctx.createRadialGradient(1060, 120, 20, 1060, 120, 420);
    gradB.addColorStop(0, 'rgba(0, 240, 255, 0.14)');
    gradB.addColorStop(1, 'rgba(0, 240, 255, 0)');
    ctx.fillStyle = gradB;
    ctx.fillRect(0, 0, VIDEO_WIDTH, VIDEO_HEIGHT);

    ctx.fillStyle = 'rgba(255, 255, 255, 0.045)';
    for (let gx = 16; gx < VIDEO_WIDTH; gx += 28) {
      for (let gy = 88; gy < VIDEO_HEIGHT; gy += 28) {
        ctx.fillRect(gx, gy, 1.5, 1.5);
      }
    }

    // 2. Top Broadcast Header Bar (y: 0..76)
    this.drawTopBar(state);

    // 3. Central Dual Studio Booth Cards (y: 94..468)
    const isLive =
      state.phase === 'OPENING' || state.phase === 'TALK' || state.phase === 'ENDING';
    this.drawBoothCard(
      'A',
      state.config.hostA,
      state.activeSpeaker === 'A',
      isLive,
      state.bridgeDirection?.to === 'A',
      32,
      94,
      598,
      368,
    );
    this.drawBoothCard(
      'B',
      state.config.hostB,
      state.activeSpeaker === 'B',
      isLive,
      state.bridgeDirection?.to === 'B',
      650,
      94,
      598,
      368,
    );

    // 4. Audio Bridge Status Line (y: 472..502)
    this.drawBridgeRibbon(state, 32, 474, 1216, 30);

    // 5. Lower-Third Live Subtitles Panel (y: 516..694)
    this.drawSubtitlesPanel(state, 32, 516, 1216, 178);
  }

  private drawTopBar(state: BroadcastRenderSnapshot): void {
    const ctx = this.ctx;
    const isLive =
      state.phase === 'OPENING' || state.phase === 'TALK' || state.phase === 'ENDING';
    const isFinal = isLive && state.remainingSec <= 15;
    const isCritical = isLive && state.remainingSec <= 5;

    ctx.fillStyle = '#0D0F1C';
    ctx.fillRect(0, 0, VIDEO_WIDTH, 76);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.1)';
    ctx.fillRect(0, 75, VIDEO_WIDTH, 1);

    // Station Icon Box
    drawRoundedRect(ctx, 32, 20, 36, 36, 8);
    ctx.fillStyle = '#171A2E';
    ctx.fill();
    ctx.strokeStyle = 'rgba(255, 46, 147, 0.45)';
    ctx.lineWidth = 1.2;
    ctx.stroke();

    // Stylized radio waves dot
    ctx.fillStyle = '#FF2E93';
    ctx.beginPath();
    ctx.arc(50, 38, 4.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#FF2E93';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.arc(50, 38, 9, -0.7, 0.7);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(50, 38, 9, Math.PI - 0.7, Math.PI + 0.7);
    ctx.stroke();

    // Station Title
    ctx.font = '800 20px "Bricolage Grotesque", "Noto Sans JP", sans-serif';
    ctx.fillStyle = '#FFFFFF';
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    ctx.fillText('NEON WAVE FM', 80, 38);

    // ON AIR Neon Lamp
    const signX = 248;
    const signY = 22;
    const signW = 94;
    const signH = 32;
    ctx.save();
    if (isLive) {
      ctx.shadowColor = 'rgba(255, 36, 87, 0.85)';
      ctx.shadowBlur = 18;
    }
    drawRoundedRect(ctx, signX, signY, signW, signH, 7);
    ctx.fillStyle = isLive ? 'rgba(255, 36, 87, 0.25)' : '#141728';
    ctx.fill();
    ctx.strokeStyle = isLive ? '#FF2457' : 'rgba(255, 255, 255, 0.14)';
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.restore();

    ctx.font = '700 13px "JetBrains Mono", monospace';
    ctx.fillStyle = isLive ? '#FFD6E0' : '#94A3B8';
    ctx.textAlign = 'center';
    ctx.fillText(isLive ? 'ON AIR' : state.phase === 'CONNECTING' ? 'LINKING' : 'OFF AIR', signX + signW / 2, 39);

    // Topic & Phase + 60s Progress Bar (Center)
    const centerX = 368;
    const centerW = 736;
    const styleLabel =
      SHOW_STYLES.find((s) => s.value === state.config.style)?.label ?? 'ゆる雑談';

    ctx.textAlign = 'left';
    ctx.font = '700 13px "Noto Sans JP", sans-serif';
    ctx.fillStyle = '#FFE600';
    ctx.fillText('お題', centerX, 24);

    ctx.font = '700 14px "Noto Sans JP", sans-serif';
    ctx.fillStyle = '#FFFFFF';
    const topicDisplay = truncateText(
      ctx,
      `${state.config.topic || 'フリーテーマ'}  ·  ${styleLabel}`,
      500,
    );
    ctx.fillText(topicDisplay, centerX + 38, 24);

    // Phase label on right of center bar
    ctx.textAlign = 'right';
    ctx.font = '700 12px "JetBrains Mono", monospace';
    const phaseColor = isCritical
      ? '#FF2457'
      : isFinal
        ? '#FFE600'
        : state.phase === 'TALK'
          ? '#00F0FF'
          : state.phase === 'OPENING'
            ? '#FF2E93'
            : '#94A3B8';
    ctx.fillStyle = phaseColor;
    ctx.fillText(
      isFinal ? 'ENDING · 残り15秒' : state.phase.replace('_', ' '),
      centerX + centerW,
      24,
    );

    // Progress Track
    const barY = 44;
    const barH = 10;
    drawRoundedRect(ctx, centerX, barY, centerW, barH, 5);
    ctx.fillStyle = '#171A2E';
    ctx.fill();
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.1)';
    ctx.lineWidth = 1;
    ctx.stroke();

    const progress = Math.max(0, Math.min(1, state.elapsedSec / BROADCAST_DURATION_SEC));
    if (progress > 0.005) {
      const fillW = Math.max(10, centerW * progress);
      drawRoundedRect(ctx, centerX, barY, fillW, barH, 5);
      const barGrad = ctx.createLinearGradient(centerX, 0, centerX + centerW, 0);
      if (isCritical) {
        barGrad.addColorStop(0, '#FF2457');
        barGrad.addColorStop(1, '#FF2E93');
      } else if (isFinal) {
        barGrad.addColorStop(0, '#FFE600');
        barGrad.addColorStop(1, '#FF2457');
      } else {
        barGrad.addColorStop(0, '#00F0FF');
        barGrad.addColorStop(0.55, '#A3FF12');
        barGrad.addColorStop(1, '#FFE600');
      }
      ctx.fillStyle = barGrad;
      ctx.fill();
    }

    // 15s & 45s phase ticks
    ctx.fillStyle = 'rgba(255, 255, 255, 0.25)';
    ctx.fillRect(centerX + centerW * 0.25, barY, 1.5, barH);
    ctx.fillStyle = 'rgba(255, 230, 0, 0.55)';
    ctx.fillRect(centerX + centerW * 0.75, barY, 1.5, barH);

    // 60s Countdown Ring (Right)
    const ringCx = 1216;
    const ringCy = 38;
    const ringR = 23;
    ctx.strokeStyle = '#1E223A';
    ctx.lineWidth = 4.5;
    ctx.beginPath();
    ctx.arc(ringCx, ringCy, ringR, 0, Math.PI * 2);
    ctx.stroke();

    const remainingRatio = isLive
      ? Math.max(0, Math.min(1, state.remainingSec / BROADCAST_DURATION_SEC))
      : state.phase === 'ENDED'
        ? 0
        : 1;
    ctx.strokeStyle = isCritical
      ? '#FF2457'
      : isFinal
        ? '#FFE600'
        : isLive
          ? '#A3FF12'
          : '#3E466E';
    ctx.lineWidth = 4.5;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.arc(
      ringCx,
      ringCy,
      ringR,
      -Math.PI / 2,
      -Math.PI / 2 + Math.PI * 2 * remainingRatio,
    );
    ctx.stroke();

    const timerText = formatTimecode(
      isLive
        ? Math.ceil(state.remainingSec)
        : state.phase === 'ENDED'
          ? 0
          : BROADCAST_DURATION_SEC,
    );
    ctx.font = '700 13px "JetBrains Mono", monospace';
    ctx.fillStyle = isCritical ? '#FF2457' : isFinal ? '#FFE600' : '#FFFFFF';
    ctx.textAlign = 'center';
    ctx.fillText(timerText, ringCx, ringCy + 1);

    // REC pill left of ring
    const blinkOn = Math.floor(this.frameCounter / 15) % 2 === 0;
    ctx.fillStyle = blinkOn ? '#FF2457' : 'rgba(255, 36, 87, 0.35)';
    ctx.beginPath();
    ctx.arc(1134, 38, 4.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.font = '700 12px "JetBrains Mono", monospace';
    ctx.fillStyle = '#FFD6E0';
    ctx.textAlign = 'left';
    ctx.fillText('REC', 1144, 39);
  }

  private drawBoothCard(
    hostId: HostId,
    host: HostConfig,
    isSpeaking: boolean,
    isLive: boolean,
    isReceivingBridge: boolean,
    x: number,
    y: number,
    w: number,
    h: number,
  ): void {
    const ctx = this.ctx;
    const isA = hostId === 'A';
    const accent = isA ? '#FF2E93' : '#00F0FF';
    const accentGlow = isA ? 'rgba(255, 46, 147, 0.42)' : 'rgba(0, 240, 255, 0.38)';
    const voiceMeta = VOICE_OPTIONS.find((v) => v.value === host.voice);

    // Card Background & Active Speaking Neon Glow
    ctx.save();
    if (isSpeaking) {
      ctx.shadowColor = accentGlow;
      ctx.shadowBlur = 28;
    }
    drawRoundedRect(ctx, x, y, w, h, 18);
    ctx.fillStyle = '#121424';
    ctx.fill();
    ctx.strokeStyle = isSpeaking ? accent : 'rgba(255, 255, 255, 0.11)';
    ctx.lineWidth = isSpeaking ? 2.2 : 1;
    ctx.stroke();
    ctx.restore();

    // Mic Artwork Thumbnail (64x64)
    const imgX = x + 20;
    const imgY = y + 18;
    const imgSize = 62;
    ctx.save();
    drawRoundedRect(ctx, imgX, imgY, imgSize, imgSize, 12);
    ctx.clip();
    const img = this.micImages[hostId];
    if (img && this.micLoaded[hostId]) {
      ctx.drawImage(img, imgX, imgY, imgSize, imgSize);
    } else {
      ctx.fillStyle = '#0B0D18';
      ctx.fillRect(imgX, imgY, imgSize, imgSize);
      ctx.fillStyle = accent;
      ctx.beginPath();
      ctx.arc(imgX + imgSize / 2, imgY + imgSize / 2, 14, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();

    drawRoundedRect(ctx, imgX, imgY, imgSize, imgSize, 12);
    ctx.strokeStyle = isSpeaking ? accent : 'rgba(255, 255, 255, 0.14)';
    ctx.lineWidth = 1.4;
    ctx.stroke();

    // Host Header Text
    const textX = imgX + imgSize + 16;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.font = '700 12px "JetBrains Mono", monospace';
    ctx.fillStyle = accent;
    ctx.fillText(`BOOTH ${hostId}`, textX, imgY + 11);

    // Speaking / Listening Status on Right
    const statusText = isSpeaking
      ? '● SPEAKING'
      : isReceivingBridge
        ? 'LISTENING (16kHz)'
        : isLive
          ? 'LISTENING'
          : 'STANDBY';
    ctx.textAlign = 'right';
    ctx.font = '700 12px "JetBrains Mono", monospace';
    ctx.fillStyle = isSpeaking ? accent : isReceivingBridge ? '#A3FF12' : '#94A3B8';
    ctx.fillText(statusText, x + w - 20, imgY + 11);

    // Host Name
    ctx.textAlign = 'left';
    ctx.font = '800 24px "Bricolage Grotesque", "Noto Sans JP", sans-serif';
    ctx.fillStyle = '#FFFFFF';
    ctx.fillText(truncateText(ctx, host.name || `ホスト${hostId}`, 320), textX, imgY + 35);

    // Voice & Timbre
    ctx.font = '600 12px "JetBrains Mono", "Noto Sans JP", sans-serif';
    ctx.fillStyle = '#CBD5E1';
    ctx.fillText(
      `${host.voice}  ·  ${voiceMeta?.timbre ?? 'スタジオボイス'}`,
      textX,
      imgY + 56,
    );

    // Persona line
    ctx.font = '400 12px "Noto Sans JP", sans-serif';
    ctx.fillStyle = 'rgba(203, 213, 225, 0.85)';
    ctx.fillText(truncateText(ctx, host.persona, w - 40), x + 20, y + 98);

    // Live Waveform Box
    const waveX = x + 20;
    const waveY = y + 116;
    const waveW = w - 40;
    const waveH = 178;
    drawRoundedRect(ctx, waveX, waveY, waveW, waveH, 12);
    ctx.fillStyle = '#0A0C16';
    ctx.fill();
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.1)';
    ctx.lineWidth = 1;
    ctx.stroke();

    const metrics: HostAudioMetrics | null = this.audioEngine.getHostAudioMetrics(hostId);
    this.drawWaveform(ctx, metrics, isSpeaking, isLive, accent, waveX + 10, waveY + 10, waveW - 20, waveH - 20, hostId);

    // LED VU Meter
    let vuLevel = metrics?.normalized ?? 0;
    const db = metrics?.db ?? -60;
    if (isSpeaking && vuLevel < 0.08) {
      vuLevel = 0.08 + Math.abs(Math.sin(this.frameCounter * 0.25)) * 0.06;
    }

    if (vuLevel >= this.peakLevels[hostId]) {
      this.peakLevels[hostId] = vuLevel;
      this.peakHoldFrames[hostId] = 18;
    } else if (this.peakHoldFrames[hostId] > 0) {
      this.peakHoldFrames[hostId] -= 1;
    } else {
      this.peakLevels[hostId] = Math.max(0, this.peakLevels[hostId] - 0.025);
    }

    const vuLabelY = y + 312;
    ctx.textAlign = 'left';
    ctx.font = '700 11px "JetBrains Mono", monospace';
    ctx.fillStyle = '#94A3B8';
    ctx.fillText('VU LEVEL', x + 20, vuLabelY);

    ctx.textAlign = 'right';
    ctx.fillStyle = '#CBD5E1';
    ctx.fillText(db <= -58 && !isSpeaking ? '-∞ dB' : `${db.toFixed(0)} dB`, x + w - 20, vuLabelY);

    const vuBoxX = x + 20;
    const vuBoxY = y + 324;
    const vuBoxW = w - 40;
    const vuBoxH = 26;
    drawRoundedRect(ctx, vuBoxX, vuBoxY, vuBoxW, vuBoxH, 8);
    ctx.fillStyle = '#0A0C16';
    ctx.fill();
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.1)';
    ctx.lineWidth = 1;
    ctx.stroke();

    const litCount = Math.round(vuLevel * VU_SEGMENTS);
    const peakIdx =
      this.peakLevels[hostId] > 0.06
        ? Math.min(VU_SEGMENTS - 1, Math.round(this.peakLevels[hostId] * VU_SEGMENTS) - 1)
        : -1;
    const segGap = 4;
    const innerPad = 6;
    const segW = (vuBoxW - innerPad * 2 - segGap * (VU_SEGMENTS - 1)) / VU_SEGMENTS;
    const segH = vuBoxH - 10;

    for (let i = 0; i < VU_SEGMENTS; i++) {
      const sx = vuBoxX + innerPad + i * (segW + segGap);
      const sy = vuBoxY + 5;
      const lit = i < litCount || i === peakIdx;
      if (lit) {
        ctx.fillStyle = i >= 16 ? '#FF2457' : i >= 12 ? '#FFE600' : accent;
      } else {
        ctx.fillStyle = '#1E223A';
      }
      drawRoundedRect(ctx, sx, sy, segW, segH, 2.5);
      ctx.fill();
    }
  }

  private drawWaveform(
    ctx: CanvasRenderingContext2D,
    metrics: HostAudioMetrics | null,
    isSpeaking: boolean,
    isLive: boolean,
    accent: string,
    x: number,
    y: number,
    w: number,
    h: number,
    hostId: HostId,
  ): void {
    const midY = y + h / 2;
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.06)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(x, midY);
    ctx.lineTo(x + w, midY);
    ctx.stroke();

    const barCount = 40;
    const gap = 4;
    const barW = Math.max(3, (w - gap * (barCount - 1)) / barCount);

    if (metrics && isLive && (metrics.normalized > 0.015 || isSpeaking)) {
      const freq = metrics.frequency;
      const usableBins = Math.min(freq.length, 140);
      for (let i = 0; i < barCount; i++) {
        const binIdx = Math.floor((i / barCount) * usableBins);
        const val = (freq[binIdx] ?? 0) / 255;
        const boosted = Math.min(1, val * 1.35 + (isSpeaking ? 0.05 : 0));
        const barH = Math.max(5, boosted * (h - 14));
        const bx = x + i * (barW + gap);
        const by = midY - barH / 2;

        ctx.fillStyle = boosted > 0.78 ? '#FFE600' : accent;
        ctx.globalAlpha = 0.25 + boosted * 0.75;
        drawRoundedRect(ctx, bx, by, barW, barH, 3);
        ctx.fill();
      }
      ctx.globalAlpha = 1;

      const td = metrics.timeDomain;
      ctx.save();
      ctx.strokeStyle = '#FFFFFF';
      ctx.lineWidth = 1.8;
      ctx.shadowColor = accent;
      ctx.shadowBlur = 10;
      ctx.beginPath();
      const step = Math.max(1, Math.floor(td.length / w));
      for (let px = 0; px < w; px += 2) {
        const sample = td[Math.min(td.length - 1, px * step)] ?? 0;
        const py = midY + sample * (h * 0.42);
        if (px === 0) ctx.moveTo(x + px, py);
        else ctx.lineTo(x + px, py);
      }
      ctx.stroke();
      ctx.restore();
    } else {
      const phaseOffset = hostId === 'A' ? 0 : Math.PI * 0.7;
      ctx.save();
      ctx.globalAlpha = 0.5;
      ctx.strokeStyle = accent;
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      for (let px = 0; px <= w; px += 4) {
        const env = Math.sin((px / w) * Math.PI);
        const py = midY + Math.sin(px * 0.035 + this.frameCounter * 0.1 + phaseOffset) * 5 * env;
        if (px === 0) ctx.moveTo(x + px, py);
        else ctx.lineTo(x + px, py);
      }
      ctx.stroke();
      ctx.restore();
    }
  }

  private drawBridgeRibbon(
    state: BroadcastRenderSnapshot,
    x: number,
    y: number,
    w: number,
    h: number,
  ): void {
    const ctx = this.ctx;
    drawRoundedRect(ctx, x, y, w, h, 8);
    ctx.fillStyle = '#121424';
    ctx.fill();
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.09)';
    ctx.lineWidth = 1;
    ctx.stroke();

    const midY = y + h / 2;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.font = '700 11px "JetBrains Mono", "Noto Sans JP", sans-serif';
    ctx.fillStyle = state.bridgeDirection
      ? state.bridgeDirection.from === 'A'
        ? '#FF2E93'
        : '#00F0FF'
      : '#94A3B8';

    const bridgeText =
      state.activeSpeaker === 'listener'
        ? 'LISTENER 16kHz PCM → HOST A & HOST B'
        : state.bridgeDirection
          ? `DUAL AUDIO BRIDGE  ·  HOST ${state.bridgeDirection.from} (24kHz) → 16kHz PCM → HOST ${state.bridgeDirection.to}`
          : 'DUAL AUDIO BRIDGE  ·  24kHz OUTPUT / 16kHz REALTIME STREAM';
    ctx.fillText(bridgeText, x + 16, midY);

    ctx.textAlign = 'right';
    ctx.fillStyle = '#64748B';
    ctx.fillText('NEON WAVE FM STUDIO · 1280×720 30FPS', x + w - 16, midY);
  }

  private drawSubtitlesPanel(
    state: BroadcastRenderSnapshot,
    x: number,
    y: number,
    w: number,
    h: number,
  ): void {
    const ctx = this.ctx;
    drawRoundedRect(ctx, x, y, w, h, 16);
    ctx.fillStyle = '#101222';
    ctx.fill();
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.1)';
    ctx.lineWidth = 1;
    ctx.stroke();

    // Header inside subtitle box
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.font = '700 11px "JetBrains Mono", "Noto Sans JP", sans-serif';
    ctx.fillStyle = '#00F0FF';
    ctx.fillText('LIVE TRANSCRIPT  ·  リアルタイム掛け合い字幕', x + 20, y + 20);

    const recent = selectRecentSubtitles(state.transcript, 3);
    if (recent.length === 0) {
      ctx.font = '500 14px "Noto Sans JP", sans-serif';
      ctx.fillStyle = '#64748B';
      ctx.fillText(
        '放送が開始されると、Host A と Host B のリアルタイム掛け合い字幕がここに表示されます。',
        x + 20,
        y + 92,
      );
      return;
    }

    const rowTop = y + 36;
    const rowHeight = 44;
    recent.forEach((entry, idx) => {
      const ry = rowTop + idx * (rowHeight + 4);
      const isA = entry.speaker === 'A';
      const isDirector = entry.speaker === 'director';
      const isListener = entry.speaker === 'listener';
      const badgeColor = isDirector
        ? '#FFE600'
        : isListener
          ? '#A3FF12'
          : isA
            ? '#FF2E93'
            : '#00F0FF';

      drawRoundedRect(ctx, x + 16, ry, w - 32, rowHeight, 9);
      ctx.fillStyle = isDirector
        ? 'rgba(255, 230, 0, 0.1)'
        : isA
          ? 'rgba(255, 46, 147, 0.09)'
          : isListener
            ? 'rgba(163, 255, 18, 0.09)'
            : 'rgba(0, 240, 255, 0.09)';
      ctx.fill();

      // Timecode
      ctx.font = '600 11px "JetBrains Mono", monospace';
      ctx.fillStyle = '#94A3B8';
      ctx.textAlign = 'left';
      ctx.fillText(formatTimecode(entry.elapsedSec), x + 28, ry + rowHeight / 2);

      // Speaker Name
      ctx.font = '700 13px "Noto Sans JP", sans-serif';
      ctx.fillStyle = badgeColor;
      ctx.fillText(truncateText(ctx, entry.speakerName, 110), x + 78, ry + rowHeight / 2);

      // Wrapped caption text (1 or 2 crisp lines)
      const lines = wrapJapaneseTextLines(entry.text, 56, 2);
      ctx.font = '500 13.5px "Noto Sans JP", sans-serif';
      ctx.fillStyle = isDirector ? '#FFF7CC' : '#F4F6FF';
      if (lines.length === 1) {
        ctx.fillText(lines[0], x + 200, ry + rowHeight / 2);
      } else if (lines.length >= 2) {
        ctx.fillText(lines[0], x + 200, ry + 14);
        ctx.fillText(lines[1], x + 200, ry + 31);
      }
    });
  }
}
