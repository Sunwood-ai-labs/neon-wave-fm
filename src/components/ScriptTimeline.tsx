import { useEffect, useRef } from 'react';
import { Check, Copy, FileText, Sparkles } from 'lucide-react';
import { BroadcastPhase, TranscriptEntry } from '../types/podcast';
import { formatTimecode } from '../lib/director';

interface ScriptTimelineProps {
  entries: TranscriptEntry[];
  phase: BroadcastPhase;
  copied: boolean;
  onCopyTranscript: () => void;
}

export function ScriptTimeline({
  entries,
  phase,
  copied,
  onCopyTranscript,
}: ScriptTimelineProps) {
  const scrollRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [entries]);

  const isLive = phase === 'OPENING' || phase === 'TALK' || phase === 'ENDING';

  return (
    <aside
      aria-label="リアルタイム掛け合い台本"
      className="flex h-full min-h-0 flex-col overflow-hidden rounded-2xl border border-white/10 bg-[#121424]"
    >
      {/* Fixed Panel Header */}
      <div className="flex shrink-0 items-center justify-between gap-3 border-b border-white/10 px-4 py-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <FileText className="h-4 w-4 shrink-0 text-[#00F0FF]" aria-hidden="true" />
          <div className="min-w-0">
            <h2 className="truncate font-display text-sm xl:text-base font-bold text-white">
              ラジオ台本タイムライン
            </h2>
            <p className="truncate text-[11px] text-slate-400">
              {entries.length > 0
                ? `${entries.length} 件の発言ログ`
                : 'ON AIR でリアルタイム文字起こし'}
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={onCopyTranscript}
          disabled={entries.length === 0}
          className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-white/15 bg-[#191D33] px-2.5 text-xs font-semibold text-white transition-colors hover:border-[#FFE600] hover:text-[#FFE600] disabled:opacity-40 disabled:cursor-not-allowed whitespace-nowrap shrink-0 cursor-pointer"
        >
          {copied ? (
            <>
              <Check className="h-3.5 w-3.5 text-[#A3FF12]" aria-hidden="true" />
              コピー済
            </>
          ) : (
            <>
              <Copy className="h-3.5 w-3.5" aria-hidden="true" />
              コピー
            </>
          )}
        </button>
      </div>

      {/* Internal Scrollable Script Feed */}
      <div
        ref={scrollRef}
        data-testid="script-timeline-list"
        className="studio-scroll flex-1 min-h-0 space-y-2.5 overflow-y-auto p-4"
      >
        {entries.length === 0 ? (
          <div className="flex h-full flex-col justify-between gap-3">
            <div>
              <p className="text-xs font-bold text-white">60秒タイムテーブル</p>
              <p className="mt-1 text-[11px] leading-relaxed text-slate-400">
                放送を開始すると、Host A と Host B のリアルタイム音声掛け合いが話者カラー別にここへ書き起こされます。
              </p>

              <ol className="mt-3 space-y-2 text-xs">
                <li className="rounded-xl border border-white/10 bg-[#0D0F1C] p-3">
                  <div className="flex items-center justify-between">
                    <span className="font-mono-tabular font-bold text-[#FF2E93]">00:00 – 00:15</span>
                    <span className="font-mono-tabular text-[10px] text-slate-400">OPENING</span>
                  </div>
                  <p className="mt-1 text-[11px] leading-relaxed text-slate-300">
                    番組スタート＆お題の導入。Host A からテンポよく相方へパス。
                  </p>
                </li>
                <li className="rounded-xl border border-white/10 bg-[#0D0F1C] p-3">
                  <div className="flex items-center justify-between">
                    <span className="font-mono-tabular font-bold text-[#00F0FF]">00:15 – 00:45</span>
                    <span className="font-mono-tabular text-[10px] text-slate-400">TALK</span>
                  </div>
                  <p className="mt-1 text-[11px] leading-relaxed text-slate-300">
                    24kHz → 16kHz リアルタイム音声ブリッジによる本題の掛け合いバトル。
                  </p>
                </li>
                <li className="rounded-xl border border-[#FFE600]/30 bg-[#FFE600]/5 p-3">
                  <div className="flex items-center justify-between">
                    <span className="font-mono-tabular font-bold text-[#FFE600]">00:45 – 01:00</span>
                    <span className="font-mono-tabular text-[10px] text-[#FFE600]">ENDING CUE</span>
                  </div>
                  <p className="mt-1 text-[11px] leading-relaxed text-slate-200">
                    残り15秒でディレクターから両セッションへまとめ指示を自動注入し、キレイに締め。
                  </p>
                </li>
              </ol>
            </div>

            {isLive && (
              <div className="flex shrink-0 items-center gap-2 rounded-xl border border-[#00F0FF]/30 bg-[#00F0FF]/10 px-3 py-2 text-xs text-[#00F0FF]">
                <Sparkles className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                最初の発言を受信しています...
              </div>
            )}
          </div>
        ) : (
          entries.map((entry) => {
            if (entry.speaker === 'director') {
              return (
                <div
                  key={entry.id}
                  className="rounded-xl border border-[#FFE600]/45 bg-[#FFE600]/10 px-3 py-2"
                >
                  <div className="flex items-center justify-between gap-2 text-[11px]">
                    <span className="font-mono-tabular font-bold text-[#FFE600]">
                      DIRECTOR CUE
                    </span>
                    <span className="font-mono-tabular text-[#FFE600]/80">
                      {formatTimecode(entry.elapsedSec)}
                    </span>
                  </div>
                  <p className="mt-1 text-xs font-medium leading-relaxed text-[#FFF7CC]">
                    {entry.text}
                  </p>
                </div>
              );
            }

            const isA = entry.speaker === 'A';
            const isListener = entry.speaker === 'listener';
            const speakerColor = isListener
              ? 'text-[#A3FF12]'
              : isA
                ? 'text-[#FF2E93]'
                : 'text-[#00F0FF]';
            const cardBorder = isListener
              ? 'border-[#A3FF12]/35 bg-[#A3FF12]/8'
              : isA
                ? 'border-[#FF2E93]/30 bg-[#FF2E93]/7'
                : 'border-[#00F0FF]/30 bg-[#00F0FF]/7';

            return (
              <article
                key={entry.id}
                className={`rounded-xl border px-3 py-2.5 transition-colors ${cardBorder}`}
              >
                <div className="flex items-center justify-between gap-2 text-[11px]">
                  <div className="flex items-center gap-1.5">
                    <span className={`font-bold ${speakerColor}`}>{entry.speakerName}</span>
                    <span className="text-slate-500" aria-hidden="true">·</span>
                    <span className="font-mono-tabular text-slate-400">
                      {isListener ? 'LISTENER' : `BOOTH ${entry.speaker}`}
                    </span>
                  </div>
                  <span className="font-mono-tabular text-slate-400">
                    {formatTimecode(entry.elapsedSec)}
                  </span>
                </div>
                <p className="mt-1 text-xs xl:text-sm leading-relaxed text-slate-100">
                  {entry.text}
                  {!entry.isFinal && (
                    <span
                      className="ml-1 inline-block h-3 w-1.5 align-middle bg-white/70 animate-pulse"
                      aria-hidden="true"
                    />
                  )}
                </p>
              </article>
            );
          })
        )}
      </div>
    </aside>
  );
}
