import { Radio, SlidersHorizontal } from 'lucide-react';
import { BroadcastPhase } from '../types/podcast';
import { BROADCAST_DURATION_SEC, formatTimecode } from '../lib/director';

interface BroadcastHeaderProps {
  phase: BroadcastPhase;
  elapsedSec: number;
  remainingSec: number;
  onOpenSettings: () => void;
}

const PHASE_STEPS: { id: BroadcastPhase; label: string; range: string }[] = [
  { id: 'OPENING', label: 'OPENING', range: '0:00–0:15' },
  { id: 'TALK', label: 'TALK', range: '0:15–0:45' },
  { id: 'ENDING', label: 'ENDING', range: '0:45–1:00' },
];

export function BroadcastHeader({
  phase,
  elapsedSec,
  remainingSec,
  onOpenSettings,
}: BroadcastHeaderProps) {
  const isLive = phase === 'OPENING' || phase === 'TALK' || phase === 'ENDING';
  const isConnecting = phase === 'CONNECTING';
  const isFinalCountdown = isLive && remainingSec <= 15;
  const isCritical = isLive && remainingSec <= 5;

  const progressRatio = Math.max(0, Math.min(1, elapsedSec / BROADCAST_DURATION_SEC));
  const ringRadius = 18;
  const ringCircumference = 2 * Math.PI * ringRadius;
  const ringOffset = ringCircumference * (1 - (isLive ? remainingSec / BROADCAST_DURATION_SEC : 1));

  const ringStroke = isCritical
    ? '#FF2457'
    : isFinalCountdown
      ? '#FFE600'
      : isLive
        ? '#A3FF12'
        : '#353B5C';

  const barGradient = isCritical
    ? 'bg-[#FF2457]'
    : isFinalCountdown
      ? 'bg-gradient-to-r from-[#FFE600] to-[#FF2457]'
      : 'bg-gradient-to-r from-[#00F0FF] via-[#A3FF12] to-[#FFE600]';

  const phaseDisplayLabel =
    phase === 'OFF_AIR'
      ? 'OFF AIR'
      : phase === 'CONNECTING'
        ? 'CONNECTING'
        : phase === 'ENDED'
          ? 'COMPLETE'
          : phase;

  return (
    <header className="shrink-0 border-b border-white/10 bg-[#0A0B14]">
      <div className="mx-auto flex h-14 sm:h-[60px] max-w-[1600px] items-center justify-between gap-3 px-4 sm:gap-6 sm:px-5">
        {/* Zone 1: Station Wordmark & Glowing ON AIR Neon Sign */}
        <div className="flex items-center gap-3 shrink-0">
          <div className="flex items-center gap-2">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg border border-white/10 bg-[#16192C] text-[#FF2E93]">
              <Radio className="h-4 w-4" aria-hidden="true" />
            </span>
            <span className="font-display text-base font-extrabold tracking-tight text-white whitespace-nowrap">
              NEON WAVE FM
            </span>
          </div>

          <div
            role="status"
            aria-live="polite"
            data-testid="on-air-sign"
            data-live={isLive ? 'true' : 'false'}
            className={`flex items-center rounded-md border px-2.5 py-1 font-mono-tabular text-[11px] font-bold tracking-[0.18em] transition-all duration-200 whitespace-nowrap shrink-0 ${
              isLive
                ? 'border-[#FF2457] bg-[#FF2457]/20 text-[#FFD6E0] glow-on-air'
                : isConnecting
                  ? 'border-[#FFE600]/70 bg-[#FFE600]/15 text-[#FFE600]'
                  : 'border-white/10 bg-[#141728] text-slate-400'
            }`}
          >
            {isLive ? 'ON AIR' : isConnecting ? 'LINKING' : 'OFF AIR'}
          </div>
        </div>

        {/* Zone 2: Compact Phase Strip & 60s Progress Bar */}
        <div className="hidden min-w-0 flex-1 max-w-xl md:block">
          <div className="mb-1 flex items-center justify-between gap-2 text-[11px]">
            <div className="flex items-center gap-2.5 overflow-hidden">
              {PHASE_STEPS.map((step, index) => {
                const isActiveStep = phase === step.id;
                const activeColor =
                  step.id === 'ENDING'
                    ? 'text-[#FFE600] font-bold'
                    : step.id === 'TALK'
                      ? 'text-[#00F0FF] font-bold'
                      : 'text-[#FF2E93] font-bold';
                return (
                  <div key={step.id} className="flex items-center gap-1.5 whitespace-nowrap shrink-0">
                    {index > 0 && <span className="text-slate-600" aria-hidden="true">/</span>}
                    <span className={isActiveStep ? activeColor : 'text-slate-400'}>
                      {step.label}
                    </span>
                    <span className="font-mono-tabular text-[10px] text-slate-500 hidden xl:inline">
                      {step.range}
                    </span>
                  </div>
                );
              })}
            </div>

            <span
              className={`font-mono-tabular text-[11px] whitespace-nowrap shrink-0 ${
                isCritical
                  ? 'text-[#FF2457] font-bold'
                  : isFinalCountdown
                    ? 'text-[#FFE600] font-bold'
                    : 'text-slate-400'
              }`}
            >
              {isFinalCountdown ? '残り15秒 · まとめ' : phaseDisplayLabel}
            </span>
          </div>

          <div
            className="relative h-2 w-full overflow-hidden rounded-full border border-white/10 bg-[#171A2E]"
            role="progressbar"
            aria-label="60秒放送プログレス"
            aria-valuemin={0}
            aria-valuemax={BROADCAST_DURATION_SEC}
            aria-valuenow={Math.round(elapsedSec)}
          >
            <div
              className="pointer-events-none absolute top-0 bottom-0 left-[25%] w-px bg-white/15"
              aria-hidden="true"
            />
            <div
              className="pointer-events-none absolute top-0 bottom-0 left-[75%] w-px bg-[#FFE600]/45"
              aria-hidden="true"
            />
            <div
              className={`h-full transition-[width] duration-200 ease-linear ${barGradient}`}
              style={{ width: `${Math.round(progressRatio * 100)}%` }}
            />
          </div>
        </div>

        {/* Zone 3: Compact 60s Countdown Ring + Settings Trigger */}
        <div className="flex items-center gap-3 shrink-0">
          <div className="flex items-center gap-2.5">
            <div className="hidden text-right lg:block">
              <div className="text-[10px] leading-tight text-slate-400">残り時間</div>
              <div
                className={`font-mono-tabular text-[11px] font-bold leading-tight ${
                  isCritical
                    ? 'text-[#FF2457]'
                    : isFinalCountdown
                      ? 'text-[#FFE600]'
                      : isLive
                        ? 'text-[#A3FF12]'
                        : 'text-slate-300'
                }`}
              >
                {isFinalCountdown
                  ? 'エンディング'
                  : isLive
                    ? '生放送中'
                    : phase === 'ENDED'
                      ? '収録完了'
                      : 'スタンバイ'}
              </div>
            </div>

            <div
              className="relative flex h-11 w-11 items-center justify-center shrink-0"
              data-testid="countdown-ring"
              aria-label={`残り時間 ${formatTimecode(isLive ? Math.ceil(remainingSec) : phase === 'ENDED' ? 0 : BROADCAST_DURATION_SEC)}`}
            >
              <svg className="h-11 w-11 -rotate-90" viewBox="0 0 44 44" aria-hidden="true">
                <circle
                  cx="22"
                  cy="22"
                  r={ringRadius}
                  fill="none"
                  stroke="#1E223A"
                  strokeWidth="3.5"
                />
                <circle
                  cx="22"
                  cy="22"
                  r={ringRadius}
                  fill="none"
                  stroke={ringStroke}
                  strokeWidth="3.5"
                  strokeLinecap="round"
                  strokeDasharray={ringCircumference}
                  strokeDashoffset={ringOffset}
                  className="transition-[stroke-dashoffset,stroke] duration-200"
                />
              </svg>
              <span
                className={`absolute font-mono-tabular text-[11px] font-bold ${
                  isCritical
                    ? 'text-[#FF2457]'
                    : isFinalCountdown
                      ? 'text-[#FFE600]'
                      : 'text-white'
                }`}
              >
                {formatTimecode(
                  isLive
                    ? Math.ceil(remainingSec)
                    : phase === 'ENDED'
                      ? 0
                      : BROADCAST_DURATION_SEC,
                )}
              </span>
            </div>
          </div>

          <button
            type="button"
            onClick={onOpenSettings}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-white/15 bg-[#16192C] px-3 text-xs font-semibold text-slate-100 transition-colors hover:border-[#FFE600] hover:text-[#FFE600] focus-visible:outline-2 focus-visible:outline-[#FFE600] whitespace-nowrap shrink-0 cursor-pointer"
          >
            <SlidersHorizontal className="h-3.5 w-3.5 text-[#FFE600]" aria-hidden="true" />
            番組設定
          </button>
        </div>
      </div>
    </header>
  );
}
