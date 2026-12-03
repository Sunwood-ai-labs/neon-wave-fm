import { useEffect } from 'react';
import { SlidersHorizontal, X } from 'lucide-react';
import {
  HostId,
  PodcastConfig,
  SHOW_STYLES,
  ShowStyle,
  TOPIC_PRESETS,
  VOICE_OPTIONS,
  VoiceName,
} from '../types/podcast';

interface ShowCustomizerProps {
  isOpen: boolean;
  config: PodcastConfig;
  disabled: boolean;
  topicError: string | null;
  onClose: () => void;
  onChangeTopic: (topic: string) => void;
  onChangeStyle: (style: ShowStyle) => void;
  onChangeHost: (hostId: HostId, patch: Partial<PodcastConfig['hostA']>) => void;
}

export function ShowCustomizer({
  isOpen,
  config,
  disabled,
  topicError,
  onClose,
  onChangeTopic,
  onChangeStyle,
  onChangeHost,
}: ShowCustomizerProps) {
  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-black/65 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="customizer-drawer-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="flex h-full w-full max-w-xl flex-col border-l border-white/15 bg-[#0F1120] shadow-2xl">
        {/* Drawer Header */}
        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-white/10 px-5 py-4">
          <div className="flex items-center gap-2.5">
            <SlidersHorizontal className="h-4 w-4 text-[#FFE600]" aria-hidden="true" />
            <h2 id="customizer-drawer-title" className="font-display text-base font-bold text-white">
              番組カスタマイズ設定
            </h2>
            {disabled && (
              <span className="text-xs font-medium text-[#FFE600]">· 放送中はロック中</span>
            )}
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="番組設定パネルを閉じる"
            className="flex h-9 w-9 items-center justify-center rounded-lg border border-white/10 bg-[#171A2E] text-slate-300 transition-colors hover:border-white/25 hover:text-white cursor-pointer"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {/* Scrollable Drawer Body */}
        <div className="studio-scroll flex-1 min-h-0 space-y-5 overflow-y-auto p-5">
          {/* Topic Input + One-Click Presets */}
          <div>
            <label
              htmlFor="podcast-topic-input"
              className="block text-xs font-semibold text-slate-300"
            >
              トークお題
            </label>
            <input
              id="podcast-topic-input"
              type="text"
              value={config.topic}
              disabled={disabled}
              onChange={(e) => onChangeTopic(e.target.value)}
              placeholder="例：AIは人間の仕事を奪う？"
              aria-invalid={Boolean(topicError)}
              aria-describedby={topicError ? 'topic-error-msg' : undefined}
              className={`mt-1.5 w-full rounded-xl border bg-[#0A0C16] px-4 py-2.5 text-sm text-white placeholder:text-slate-500 transition-colors focus:outline-none disabled:opacity-60 ${
                topicError
                  ? 'border-[#FF2457] focus:border-[#FF2457]'
                  : 'border-white/15 focus:border-[#00F0FF]'
              }`}
            />
            {topicError && (
              <p
                id="topic-error-msg"
                role="alert"
                className="mt-1.5 text-xs font-medium text-[#FF5E84]"
              >
                {topicError}
              </p>
            )}

            <div
              className="mt-2.5 flex flex-wrap gap-2"
              role="group"
              aria-label="ワンクリックお題プリセット"
            >
              {TOPIC_PRESETS.map((preset) => {
                const isSelected = config.topic === preset;
                return (
                  <button
                    key={preset}
                    type="button"
                    disabled={disabled}
                    onClick={() => onChangeTopic(preset)}
                    className={`min-h-[36px] rounded-lg border px-3 py-1.5 text-xs font-medium transition-all duration-150 whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${
                      isSelected
                        ? 'border-[#FFE600] bg-[#FFE600]/15 text-[#FFE600]'
                        : 'border-white/10 bg-[#171A2E] text-slate-300 hover:border-white/25 hover:text-white'
                    }`}
                  >
                    {preset}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Show Style Selector */}
          <div>
            <div className="mb-2 text-xs font-semibold text-slate-300">番組テイスト</div>
            <div
              className="grid grid-cols-2 gap-2"
              role="radiogroup"
              aria-label="番組テイスト選択"
            >
              {SHOW_STYLES.map((styleOpt) => {
                const isActive = config.style === styleOpt.value;
                return (
                  <button
                    key={styleOpt.value}
                    type="button"
                    role="radio"
                    aria-checked={isActive}
                    disabled={disabled}
                    onClick={() => onChangeStyle(styleOpt.value)}
                    className={`flex flex-col items-start rounded-xl border px-3.5 py-2.5 text-left transition-all duration-150 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${
                      isActive
                        ? 'border-[#00F0FF] bg-[#00F0FF]/12 text-white'
                        : 'border-white/10 bg-[#171A2E] text-slate-300 hover:border-white/25 hover:text-white'
                    }`}
                  >
                    <span className="text-xs font-bold whitespace-nowrap">{styleOpt.label}</span>
                    <span className="mt-0.5 line-clamp-1 text-[11px] text-slate-400">
                      {styleOpt.subtitle}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Host A / Host B Cast Configuration */}
          <div className="space-y-4 border-t border-white/10 pt-5">
            {(['A', 'B'] as const).map((hostId) => {
              const host = hostId === 'A' ? config.hostA : config.hostB;
              const isA = hostId === 'A';
              return (
                <div
                  key={hostId}
                  className="flex flex-col gap-3 rounded-xl border border-white/10 bg-[#0A0C16] p-4"
                >
                  <div className="flex items-center justify-between">
                    <span
                      className={`font-mono-tabular text-xs font-bold tracking-wider ${
                        isA ? 'text-[#FF2E93]' : 'text-[#00F0FF]'
                      }`}
                    >
                      HOST {hostId} キャスト設定
                    </span>
                    <span className="text-[11px] text-slate-400">
                      {isA ? 'メインMC' : '相方・コメンテーター'}
                    </span>
                  </div>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div>
                      <label
                        htmlFor={`host-${hostId}-name`}
                        className="block text-[11px] font-medium text-slate-400"
                      >
                        名前
                      </label>
                      <input
                        id={`host-${hostId}-name`}
                        type="text"
                        value={host.name}
                        disabled={disabled}
                        onChange={(e) => onChangeHost(hostId, { name: e.target.value })}
                        className="mt-1 w-full rounded-lg border border-white/12 bg-[#141729] px-3 py-2 text-xs text-white focus:border-white/40 focus:outline-none disabled:opacity-60"
                      />
                    </div>

                    <div>
                      <label
                        htmlFor={`host-${hostId}-voice`}
                        className="block text-[11px] font-medium text-slate-400"
                      >
                        ボイス
                      </label>
                      <select
                        id={`host-${hostId}-voice`}
                        value={host.voice}
                        disabled={disabled}
                        onChange={(e) =>
                          onChangeHost(hostId, { voice: e.target.value as VoiceName })
                        }
                        className="mt-1 w-full rounded-lg border border-white/12 bg-[#141729] px-3 py-2 text-xs text-white focus:border-white/40 focus:outline-none disabled:opacity-60"
                      >
                        {VOICE_OPTIONS.map((v) => (
                          <option
                            key={v.value}
                            value={v.value}
                            className="bg-[#141729] text-white"
                          >
                            {v.label}（{v.timbre}）
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <div>
                    <label
                      htmlFor={`host-${hostId}-persona`}
                      className="block text-[11px] font-medium text-slate-400"
                    >
                      キャラクター設定
                    </label>
                    <input
                      id={`host-${hostId}-persona`}
                      type="text"
                      value={host.persona}
                      disabled={disabled}
                      onChange={(e) => onChangeHost(hostId, { persona: e.target.value })}
                      className="mt-1 w-full rounded-lg border border-white/12 bg-[#141729] px-3 py-2 text-xs text-white focus:border-white/40 focus:outline-none disabled:opacity-60"
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Drawer Footer */}
        <div className="flex shrink-0 items-center justify-between gap-3 border-t border-white/10 bg-[#0A0C16] px-5 py-3">
          <span className="text-[11px] text-slate-400">
            変更内容はリアルタイムでスタジオブースに反映されます
          </span>
          <button
            type="button"
            onClick={onClose}
            className="inline-flex h-9 items-center justify-center rounded-lg bg-[#FFE600] px-4 text-xs font-bold text-[#0A0B14] transition-opacity hover:opacity-90 whitespace-nowrap shrink-0 cursor-pointer"
          >
            完了
          </button>
        </div>
      </div>
    </div>
  );
}
