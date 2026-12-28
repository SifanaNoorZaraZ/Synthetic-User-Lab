import React, { useState } from 'react';
import { motion } from 'framer-motion';

const EASE = [0.16, 1, 0.3, 1] as const;

/** Chapter 1: Minimal architectural browser wireframe with autonomous observation rings */
export const PlatformSchematicVisual: React.FC = () => (
  <motion.div
    initial={{ opacity: 0, y: 18 }}
    whileInView={{ opacity: 1, y: 0 }}
    viewport={{ once: true, amount: 0.4 }}
    transition={{ duration: 0.85, ease: EASE }}
    className="mt-8 w-full max-w-[460px] rounded-xl border border-[#d9cab5] bg-[#fffdf9]/85 p-5 shadow-[0_14px_40px_-24px_rgba(38,26,19,0.22)]"
  >
    <div className="flex items-center gap-1.5 pb-3 border-b border-[#eadec8]">
      <span className="w-2 h-2 rounded-full bg-[#cbb9a3]" />
      <span className="w-2 h-2 rounded-full bg-[#b08749]/65" />
      <span className="w-2 h-2 rounded-full bg-[#6e3029]/60" />
      <span className="ml-3 h-2 w-28 rounded-full bg-[#efe4d4]" />
    </div>
    <div className="relative mt-4 grid grid-cols-3 gap-3">
      <div className="col-span-2 space-y-2.5">
        <div className="h-3 w-3/4 rounded bg-[#3b281e]/15" />
        <div className="h-2 w-full rounded bg-[#b08749]/20" />
        <div className="h-2 w-5/6 rounded bg-[#b08749]/15" />
        <div className="pt-2 flex gap-2">
          <div className="h-7 w-20 rounded bg-[#261a13]/88" />
          <div className="h-7 w-16 rounded border border-[#cbb9a3]" />
        </div>
      </div>
      <div className="rounded-lg bg-[#f3ebe0] border border-[#e3d5c2] flex items-center justify-center p-2">
        <svg viewBox="0 0 64 64" className="w-12 h-12" aria-hidden="true">
          <circle cx="32" cy="32" r="22" fill="none" stroke="#b08749" strokeWidth="1.2" strokeDasharray="4 4" />
          <circle cx="32" cy="32" r="11" fill="none" stroke="#6e3029" strokeWidth="1.4" />
          <circle cx="32" cy="32" r="3.5" fill="#261a13" />
        </svg>
      </div>
      <motion.div
        aria-hidden="true"
        animate={{ x: [0, 120, 48, 0], y: [0, 18, 42, 0] }}
        transition={{ duration: 7.5, repeat: Infinity, ease: 'easeInOut' }}
        className="pointer-events-none absolute top-2 left-4 w-5 h-5 rounded-full border border-[#b08749] bg-[#e6c88a]/25"
      />
    </div>
  </motion.div>
);

const PERSONA_LIST = [
  {
    code: 'P1',
    name: 'First-Time User',
    detail: 'Navigates without prior habits, exposing unclear labels and missing guidance.',
    mood: 'idle' as const,
  },
  {
    code: 'P2',
    name: 'Elderly User',
    detail: 'Prioritizes readability, generous targets, and calm, predictable steps.',
    mood: 'thinking' as const,
  },
  {
    code: 'P3',
    name: 'Impatient User',
    detail: 'Scans quickly, abandons slow paths, and surfaces friction immediately.',
    mood: 'acting' as const,
  },
  {
    code: 'P4',
    name: 'Non-Native English Speaker',
    detail: 'Relies on plain phrasing, clear visual hierarchy, and unambiguous calls to action.',
    mood: 'warning' as const,
  },
];

/** Chapter 2: Interactive typographic roster for P1–P4 (hover shifts robot mood subtly) */
export const PersonasEditorialVisual: React.FC<{
  onHoverPersona?: (mood: 'idle' | 'thinking' | 'acting' | 'warning') => void;
}> = ({ onHoverPersona }) => {
  const [activeCode, setActiveCode] = useState<string>('P1');

  return (
    <div className="mt-8 border-t border-[#d8c7b0]/90">
      {PERSONA_LIST.map((item, idx) => {
        const isActive = activeCode === item.code;
        return (
          <motion.button
            key={item.code}
            type="button"
            initial={{ opacity: 0, x: 16 }}
            whileInView={{ opacity: 1, x: 0 }}
            viewport={{ once: true, amount: 0.3 }}
            transition={{ duration: 0.6, delay: idx * 0.08, ease: EASE }}
            onMouseEnter={() => {
              setActiveCode(item.code);
              onHoverPersona?.(item.mood);
            }}
            onFocus={() => {
              setActiveCode(item.code);
              onHoverPersona?.(item.mood);
            }}
            className="w-full text-left py-4 border-b border-[#d8c7b0]/80 flex items-baseline gap-4 transition-colors duration-200 hover:bg-[#efe4d4]/45 px-2 -mx-2 rounded-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-[#b08749]/70"
          >
            <span
              className={`font-mono text-xs tabular-nums tracking-wider shrink-0 transition-colors ${
                isActive ? 'text-[#6e3029] font-medium' : 'text-[#8c7058]'
              }`}
            >
              {item.code}
            </span>
            <span className="min-w-0 flex-1">
              <span
                className={`block font-display text-2xl sm:text-[1.65rem] leading-tight transition-colors ${
                  isActive ? 'text-[#261a13]' : 'text-[#4a3528]'
                }`}
              >
                {item.name}
              </span>
              <span className="block mt-1 text-sm text-[#6f5646] leading-relaxed">
                {item.detail}
              </span>
            </span>
          </motion.button>
        );
      })}
    </div>
  );
};

const CONDITIONS = [
  {
    code: 'E1',
    name: 'Baseline',
    summary: 'Unconstrained autonomous execution as the clean experimental control.',
    width: '38%',
    tone: 'bg-[#d8c7b0]',
  },
  {
    code: 'E2',
    name: 'Persona Only',
    summary: 'Injected persona perspective shaping choices, tone, and browsing behavior.',
    width: '68%',
    tone: 'bg-[#b08749]',
  },
  {
    code: 'E3',
    name: 'Persona + Human Constraints',
    summary: 'Layered realism with hesitation, readability sensitivity, and bounded attention.',
    width: '96%',
    tone: 'bg-[#6e3029]',
  },
];

/** Chapter 3: Progressive experimental condition bars E1 / E2 / E3 */
export const ConditionsVisual: React.FC = () => (
  <div className="mt-8 space-y-6 max-w-[490px]">
    {CONDITIONS.map((cond, idx) => (
      <motion.div
        key={cond.code}
        initial={{ opacity: 0, y: 14 }}
        whileInView={{ opacity: 1, y: 0 }}
        viewport={{ once: true, amount: 0.35 }}
        transition={{ duration: 0.65, delay: idx * 0.1, ease: EASE }}
      >
        <div className="flex items-baseline gap-3">
          <span className="font-mono text-xs tabular-nums text-[#6e3029] font-medium">
            {cond.code}
          </span>
          <span className="font-display text-2xl text-[#261a13] leading-none">{cond.name}</span>
        </div>
        <p className="mt-1.5 text-sm text-[#6f5646] leading-relaxed">{cond.summary}</p>
        <div className="mt-3 h-[2px] w-full bg-[#e4d6c2] overflow-hidden">
          <motion.div
            initial={{ scaleX: 0 }}
            whileInView={{ scaleX: 1 }}
            viewport={{ once: true, amount: 0.35 }}
            transition={{ duration: 0.9, delay: 0.15 + idx * 0.12, ease: EASE }}
            style={{ transformOrigin: 'left center', width: cond.width }}
            className={`h-full ${cond.tone}`}
          />
        </div>
      </motion.div>
    ))}
  </div>
);

/** Chapter 4: Minimal animated autonomous browser execution choreography */
export const WatchExploreVisual: React.FC = () => (
  <motion.div
    initial={{ opacity: 0, y: 18 }}
    whileInView={{ opacity: 1, y: 0 }}
    viewport={{ once: true, amount: 0.35 }}
    transition={{ duration: 0.85, ease: EASE }}
    className="mt-8 w-full max-w-[490px] rounded-xl border border-[#d8c7b0] bg-[#fffdf9] overflow-hidden shadow-[0_18px_46px_-28px_rgba(38,26,19,0.28)]"
  >
    {/* Address bar */}
    <div className="flex items-center justify-between px-4 py-2.5 bg-[#f3ebe0] border-b border-[#e2d5c4]">
      <div className="flex items-center gap-1.5">
        <span className="w-2 h-2 rounded-full bg-[#c9b49b]" />
        <span className="w-2 h-2 rounded-full bg-[#b08749]/70" />
        <span className="w-2 h-2 rounded-full bg-[#6e3029]/65" />
      </div>
      <div className="text-[11px] font-mono text-[#6f5646] whitespace-nowrap">
        real browser viewport
      </div>
      <span className="text-[11px] text-[#8c7058] font-mono tabular-nums">04 / 10</span>
    </div>

    {/* Viewport stage */}
    <div className="relative p-5 h-[196px]">
      <div className="flex items-center justify-between pb-3 border-b border-[#efe4d4]">
        <div className="h-2.5 w-24 rounded bg-[#261a13]/20" />
        <div className="flex gap-3">
          <div className="h-2 w-10 rounded bg-[#cbb9a3]/60" />
          <div className="h-2 w-10 rounded bg-[#cbb9a3]/60" />
        </div>
      </div>

      <div className="mt-4 grid grid-cols-3 gap-3">
        <div className="h-20 rounded-lg border border-[#e6d8c5] bg-[#faf6f0] p-2.5 flex flex-col justify-end">
          <div className="h-2 w-12 rounded bg-[#b08749]/35 mb-1.5" />
          <div className="h-2 w-8 rounded bg-[#3b281e]/15" />
        </div>
        <div className="h-20 rounded-lg border border-[#b08749] bg-[#f6ece0] p-2.5 flex flex-col justify-end relative">
          <div className="h-2 w-14 rounded bg-[#6e3029]/45 mb-1.5" />
          <div className="h-2 w-10 rounded bg-[#261a13]/25" />
          {/* Click ripple highlight */}
          <motion.span
            aria-hidden="true"
            animate={{ scale: [0.6, 1.5], opacity: [0.65, 0] }}
            transition={{ duration: 2.2, repeat: Infinity, ease: 'easeOut' }}
            className="absolute top-6 right-5 w-6 h-6 rounded-full border border-[#b08749]"
          />
        </div>
        <div className="h-20 rounded-lg border border-[#e6d8c5] bg-[#faf6f0] p-2.5 flex flex-col justify-end">
          <div className="h-2 w-11 rounded bg-[#cbb9a3]/50 mb-1.5" />
          <div className="h-2 w-9 rounded bg-[#3b281e]/15" />
        </div>
      </div>

      {/* Moving cursor arrow */}
      <motion.svg
        viewBox="0 0 24 24"
        className="w-5 h-5 absolute top-0 left-0 text-[#261a13] drop-shadow-sm pointer-events-none"
        animate={{ x: [56, 212, 212, 336, 56], y: [36, 110, 110, 126, 36] }}
        transition={{ duration: 7.2, repeat: Infinity, ease: 'easeInOut' }}
        aria-hidden="true"
      >
        <path
          d="M4 3 L19 11.5 L12.2 13.4 L9.8 20 Z"
          fill="#261a13"
          stroke="#fffdf9"
          strokeWidth="1.4"
          strokeLinejoin="round"
        />
      </motion.svg>

      {/* Subtle snapshot shutter frame flash */}
      <motion.div
        aria-hidden="true"
        animate={{ opacity: [0, 0, 0.28, 0, 0] }}
        transition={{ duration: 7.2, times: [0, 0.34, 0.37, 0.44, 1], repeat: Infinity }}
        className="pointer-events-none absolute inset-0 bg-[#fffdf9]"
      />

      <div className="mt-4 flex items-center gap-4 text-[11px] text-[#6f5646]">
        <span>Navigate</span>
        <span aria-hidden="true">·</span>
        <span>Click</span>
        <span aria-hidden="true">·</span>
        <span>Screenshot</span>
        <span aria-hidden="true">·</span>
        <span>Verify</span>
      </div>
    </div>
  </motion.div>
);

const HEURISTICS = [
  { label: 'Visibility of System Status', note: 'Clear state feedback after interaction', score: '9 / 10', pct: '90%' },
  { label: 'Match With Real World', note: 'Familiar terms aligned with user mental model', score: '8 / 10', pct: '80%' },
  { label: 'Error Prevention', note: 'Guarding irreversible choices early', score: '7 / 10', pct: '70%' },
  { label: 'Consistency & Standards', note: 'Predictable navigation across every flow', score: '8 / 10', pct: '80%' },
];

/** Chapter 5: Calm editorial Nielsen heuristic defect & evaluation overview */
export const HeuristicsVisual: React.FC = () => (
  <div className="mt-8 w-full max-w-[490px] border-t border-[#d8c7b0]/90">
    {HEURISTICS.map((h, idx) => (
      <motion.div
        key={h.label}
        initial={{ opacity: 0, y: 12 }}
        whileInView={{ opacity: 1, y: 0 }}
        viewport={{ once: true, amount: 0.35 }}
        transition={{ duration: 0.58, delay: idx * 0.08, ease: EASE }}
        className="py-3.5 border-b border-[#d8c7b0]/75"
      >
        <div className="flex items-baseline justify-between gap-4">
          <span className="text-[15px] font-medium text-[#261a13]">{h.label}</span>
          <span className="font-mono text-xs tabular-nums text-[#6e3029] shrink-0">
            {h.score}
          </span>
        </div>
        <p className="mt-0.5 text-xs text-[#6f5646]">{h.note}</p>
        <div className="mt-2 h-[2px] w-full bg-[#e6d8c5] overflow-hidden">
          <motion.div
            initial={{ scaleX: 0 }}
            whileInView={{ scaleX: 1 }}
            viewport={{ once: true, amount: 0.35 }}
            transition={{ duration: 0.85, delay: 0.14 + idx * 0.08, ease: EASE }}
            style={{ transformOrigin: 'left center', width: h.pct }}
            className="h-full bg-[#b08749]"
          />
        </div>
      </motion.div>
    ))}
  </div>
);

/** Chapter 6: Layered archival research report sheets fanning gently on scroll */
export const ResultsSheetsVisual: React.FC = () => {
  const sheets = [
    { title: 'Analytics', meta: 'Trends & score distributions', offsetY: 28, rotate: 4, bg: 'bg-[#efe4d4]' },
    { title: 'Comparisons', meta: 'E1 vs E2 vs E3 side-by-side', offsetY: 14, rotate: 1.5, bg: 'bg-[#f6eee2]' },
    { title: 'Experiment Reports', meta: 'History, evidence & PDF/CSV exports', offsetY: 0, rotate: -1, bg: 'bg-[#fffdf9]' },
  ];

  return (
    <div className="relative mt-10 h-[210px] w-full max-w-[440px]">
      {sheets.map((sheet, idx) => (
        <motion.div
          key={sheet.title}
          initial={{ opacity: 0, y: sheet.offsetY + 26, rotate: 0 }}
          whileInView={{ opacity: 1, y: sheet.offsetY, rotate: sheet.rotate }}
          viewport={{ once: true, amount: 0.35 }}
          transition={{ duration: 0.8, delay: idx * 0.1, ease: EASE }}
          className={`absolute inset-x-0 top-0 h-[156px] rounded-xl border border-[#d8c7b0] ${sheet.bg} p-5 shadow-[0_14px_32px_-22px_rgba(38,26,19,0.28)]`}
        >
          <div className="flex items-baseline justify-between gap-4 border-b border-[#e4d6c2] pb-2.5">
            <span className="font-display text-2xl text-[#261a13] leading-none">
              {sheet.title}
            </span>
            <span className="font-mono text-[11px] tabular-nums text-[#8c7058]">
              0{idx + 1}
            </span>
          </div>
          <p className="mt-3 text-sm text-[#6f5646]">{sheet.meta}</p>
          <div className="mt-5 flex items-end gap-2 h-8">
            {[0.42, 0.72, 0.56, 0.9, 0.68, 0.82].map((h, i) => (
              <span
                key={i}
                style={{ height: `${Math.round(h * 100)}%` }}
                className={`flex-1 rounded-t-sm ${
                  i === 3 ? 'bg-[#6e3029]/75' : 'bg-[#b08749]/45'
                }`}
              />
            ))}
          </div>
        </motion.div>
      ))}
    </div>
  );
};
