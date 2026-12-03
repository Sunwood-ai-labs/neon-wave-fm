import { useEffect, useRef, useState } from 'react';
import { Mic, Volume2 } from 'lucide-react';
import { HostConfig, VOICE_OPTIONS } from '../types/podcast';
import { StudioAudioEngine } from '../lib/studioAudioEngine';

interface HostBoothCardProps {
  host: HostConfig;
  isSpeaking: boolean;
  isBroadcastActive: boolean;
  isReceivingBridge: boolean;
  audioEngine: StudioAudioEngine;
  micImageSrc: string;
}

const VU_SEGMENTS = 20;

export function HostBoothCard({
  host,
  isSpeaking,
  isBroadcastActive,
  isReceivingBridge,
  audioEngine,
  micImageSrc,
}: HostBoothCardProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const vuSegmentsRef = useRef<HTMLDivElement | null>(null);
  const dbReadoutRef = useRef<HTMLSpanElement | null>(null);
  const [imgError, setImgError] = useState(false);

  const isHostA = host.id === 'A';
  const accentHex = isHostA ? '#FF2E93' : '#00F0FF';
  const accentSoftRgba = isHostA ? 'rgba(255, 46, 147, 0.25)' : 'rgba(0, 240, 255, 0.25)';
  const voiceMeta = VOICE_OPTIONS.find((v) => v.value === host.voice);

  const speakingRef = useRef(isSpeaking);
  const activeRef = useRef(isBroadcastActive);
  speakingRef.current = isSpeaking;
  activeRef.current = isBroadcastActive;

  useEffect(() => {
    let rafId = 0;
    let peakLevel = 0;
    let peakHoldFrames = 0;
    let phaseAngle = isHostA ? 0 : Math.PI * 0.7;

    const renderFrame = () => {
      const canvas = canvasRef.current;
      const metrics = audioEngine.getHostAudioMetrics(host.id);

      let vuLevel = metrics?.normalized ?? 0;
      const displayDb = metrics?.db ?? -60;

      if (speakingRef.current && vuLevel < 0.08) {
        vuLevel = 0.08 + Math.abs(Math.sin(phaseAngle * 2.2)) * 0.06;
      }

      if (vuLevel >= peakLevel) {
        peakLevel = vuLevel;
        peakHoldFrames = 26;
      } else if (peakHoldFrames > 0) {
        peakHoldFrames -= 1;
      } else {
        peakLevel = Math.max(0, peakLevel - 0.018);
      }

      const vuContainer = vuSegmentsRef.current;
      if (vuContainer) {
        const litCount = Math.round(vuLevel * VU_SEGMENTS);
        const peakIdx = Math.min(VU_SEGMENTS - 1, Math.round(peakLevel * VU_SEGMENTS) - 1);
        const children = vuContainer.children;
        for (let i = 0; i < children.length; i++) {
          const el = children[i] as HTMLElement;
          const isLit = i < litCount;
          const isPeak = peakLevel > 0.06 && i === peakIdx;
          if (isLit || isPeak) {
            if (i >= 16) {
              el.style.backgroundColor = '#FF2457';
              el.style.boxShadow = '0 0 8px rgba(255, 36, 87, 0.8)';
            } else if (i >= 12) {
              el.style.backgroundColor = '#FFE600';
              el.style.boxShadow = '0 0 7px rgba(255, 230, 0, 0.75)';
            } else {
              el.style.backgroundColor = isHostA ? '#FF2E93' : '#00F0FF';
              el.style.boxShadow = `0 0 7px ${accentSoftRgba}`;
            }
            el.style.opacity = '1';
          } else {
            el.style.backgroundColor = '#1E223A';
            el.style.boxShadow = 'none';
            el.style.opacity = '0.75';
          }
        }
      }

      if (dbReadoutRef.current) {
        dbReadoutRef.current.textContent =
          displayDb <= -58 && !speakingRef.current ? '-∞ dB' : `${displayDb.toFixed(0)} dB`;
      }

      if (canvas) {
        const ctx = canvas.getContext('2d');
        if (ctx) {
          const dpr = Math.min(window.devicePixelRatio || 1, 2);
          const width = canvas.clientWidth;
          const height = canvas.clientHeight;
          if (width > 0 && height > 0) {
            if (
              canvas.width !== Math.round(width * dpr) ||
              canvas.height !== Math.round(height * dpr)
            ) {
              canvas.width = Math.round(width * dpr);
              canvas.height = Math.round(height * dpr);
            }
            ctx.save();
            ctx.scale(dpr, dpr);
            ctx.clearRect(0, 0, width, height);

            // Subtle studio grid lines
            ctx.strokeStyle = 'rgba(255, 255, 255, 0.05)';
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.moveTo(0, height * 0.5);
            ctx.lineTo(width, height * 0.5);
            ctx.stroke();

            const barCount = 36;
            const gap = 3;
            const barWidth = Math.max(2, (width - gap * (barCount - 1)) / barCount);

            if (metrics && activeRef.current && (metrics.normalized > 0.015 || speakingRef.current)) {
              const freq = metrics.frequency;
              const usableBins = Math.min(freq.length, 140);
              for (let i = 0; i < barCount; i++) {
                const binIdx = Math.floor((i / barCount) * usableBins);
                const val = (freq[binIdx] ?? 0) / 255;
                const boosted = Math.min(1, val * 1.35 + (speakingRef.current ? 0.05 : 0));
                const barH = Math.max(4, boosted * (height - 16));
                const x = i * (barWidth + gap);
                const y = (height - barH) * 0.5;

                ctx.fillStyle = boosted > 0.78 ? '#FFE600' : accentHex;
                ctx.globalAlpha = 0.25 + boosted * 0.75;
                ctx.beginPath();
                ctx.roundRect(x, y, barWidth, barH, 3);
                ctx.fill();
              }

              const td = metrics.timeDomain;
              ctx.globalAlpha = 0.95;
              ctx.strokeStyle = '#FFFFFF';
              ctx.lineWidth = 1.6;
              ctx.shadowColor = accentHex;
              ctx.shadowBlur = 10;
              ctx.beginPath();
              const step = Math.max(1, Math.floor(td.length / width));
              for (let x = 0; x < width; x++) {
                const sample = td[Math.min(td.length - 1, x * step)] ?? 0;
                const y = height * 0.5 + sample * (height * 0.42);
                if (x === 0) ctx.moveTo(x, y);
                else ctx.lineTo(x, y);
              }
              ctx.stroke();
              ctx.shadowBlur = 0;
            } else {
              ctx.globalAlpha = 0.48;
              ctx.strokeStyle = accentHex;
              ctx.lineWidth = 1.5;
              ctx.beginPath();
              for (let x = 0; x <= width; x += 4) {
                const env = Math.sin((x / width) * Math.PI);
                const y = height * 0.5 + Math.sin(x * 0.045 + phaseAngle) * 4.5 * env;
                if (x === 0) ctx.moveTo(x, y);
                else ctx.lineTo(x, y);
              }
              ctx.stroke();
            }
            ctx.restore();
          }
        }
      }

      phaseAngle += activeRef.current || speakingRef.current ? 0.045 : 0.11;
    };

    rafId = requestAnimationFrame(renderFrame);
    return () => cancelAnimationFrame(rafId);
  }, [audioEngine, host.id, isHostA, accentHex, accentSoftRgba]);

  const statusText = isSpeaking
    ? 'SPEAKING'
    : isReceivingBridge
      ? 'LISTENING (16kHz)'
      : isBroadcastActive
        ? 'LISTENING'
        : 'STANDBY';

  return (
    <section
      aria-label={`${host.name} スタジオブース`}
      data-testid={`host-booth-${host.id}`}
      data-speaking={isSpeaking ? 'true' : 'false'}
      className={`relative flex h-full min-h-0 flex-col overflow-hidden rounded-2xl border bg-[#121424] p-4 xl:p-5 transition-all duration-200 ${
        isSpeaking
          ? isHostA
            ? 'border-[#FF2E93] glow-host-a'
            : 'border-[#00F0FF] glow-host-b'
          : 'border-white/10 hover:border-white/15'
      }`}
    >
      {/* Top Booth Identity Row */}
      <div className="flex shrink-0 items-start gap-3.5">
        <div
          className={`relative h-13 w-13 xl:h-16 xl:w-16 shrink-0 overflow-hidden rounded-xl border bg-[#0C0E1A] ${
            isSpeaking
              ? isHostA
                ? 'border-[#FF2E93]'
                : 'border-[#00F0FF]'
              : 'border-white/10'
          }`}
        >
          {!imgError ? (
            <img
              src={micImageSrc}
              alt={`${host.name} スタジオマイク`}
              referrerPolicy="no-referrer"
              onError={() => setImgError(true)}
              className="h-full w-full object-cover"
            />
          ) : (
            <div
              className="flex h-full w-full items-center justify-center"
              style={{
                background: isHostA
                  ? 'radial-gradient(circle, rgba(255,46,147,0.3), #0C0E1A)'
                  : 'radial-gradient(circle, rgba(0,240,255,0.3), #0C0E1A)',
              }}
            >
              <Mic className="h-6 w-6 text-white" aria-hidden="true" />
            </div>
          )}
        </div>

        <div className="min-w-0 flex-1">
          <div className="flex items-center justify-between gap-2">
            <span
              className={`font-mono-tabular text-[11px] font-bold tracking-wider ${
                isHostA ? 'text-[#FF2E93]' : 'text-[#00F0FF]'
              }`}
            >
              BOOTH {host.id}
            </span>
            <span
              className={`inline-flex items-center gap-1.5 font-mono-tabular text-[11px] font-bold tracking-wider whitespace-nowrap ${
                isSpeaking
                  ? isHostA
                    ? 'text-[#FF2E93]'
                    : 'text-[#00F0FF]'
                  : isReceivingBridge
                    ? 'text-[#A3FF12]'
                    : 'text-slate-400'
              }`}
            >
              {isSpeaking && <Volume2 className="h-3.5 w-3.5" aria-hidden="true" />}
              {statusText}
            </span>
          </div>

          <h2 className="mt-0.5 truncate font-display text-lg xl:text-2xl font-bold text-white leading-tight">
            {host.name || `ホスト${host.id}`}
          </h2>

          <div className="mt-0.5 flex items-center gap-1.5 text-xs text-slate-300">
            <span className="font-mono-tabular font-semibold text-white">{host.voice}</span>
            <span className="text-slate-500" aria-hidden="true">·</span>
            <span className="truncate text-slate-400">{voiceMeta?.timbre ?? 'スタジオボイス'}</span>
          </div>
        </div>
      </div>

      {/* Persona summary line */}
      <p className="mt-2.5 shrink-0 line-clamp-2 text-xs leading-relaxed text-slate-300/90">
        {host.persona}
      </p>

      {/* Flexible Real-time Audio Waveform Visualizer (scales smoothly with viewport height) */}
      <div className="mt-3 flex flex-1 min-h-[84px] overflow-hidden rounded-xl border border-white/10 bg-[#0A0C16] p-2">
        <div className="relative h-full w-full flex-1">
          <canvas
            ref={canvasRef}
            data-testid={`waveform-canvas-${host.id}`}
            className="absolute inset-0 block h-full w-full"
            aria-label={`${host.name} リアルタイム音声波形`}
          />
        </div>
      </div>

      {/* Hardware LED Segmented VU Meter */}
      <div className="mt-3 shrink-0">
        <div className="mb-1 flex items-center justify-between text-[11px]">
          <span className="font-mono-tabular font-semibold tracking-wider text-slate-400">
            VU LEVEL
          </span>
          <span ref={dbReadoutRef} className="font-mono-tabular font-semibold text-slate-300">
            -∞ dB
          </span>
        </div>
        <div
          ref={vuSegmentsRef}
          className="grid grid-cols-20 gap-1 rounded-lg border border-white/10 bg-[#0A0C16] p-1.5"
          aria-hidden="true"
        >
          {Array.from({ length: VU_SEGMENTS }).map((_, idx) => (
            <div
              key={idx}
              className="h-2.5 xl:h-3 rounded-[2px] bg-[#1E223A] transition-opacity duration-75"
            />
          ))}
        </div>
      </div>
    </section>
  );
}
