import React from 'react';
import { EXPERIMENT_CONDITIONS, HEURISTICS, RESEARCH_PAPER_TITLE } from '../../shared/types.ts';
import { PageHeader } from '../components/UIPrimitives.tsx';

export const MethodologyPage: React.FC = () => (
  <div className="space-y-8 max-w-4xl">
    <PageHeader
      kicker="About & Methodology"
      title={RESEARCH_PAPER_TITLE}
      subtitle="Research architecture, experimental design, heuristic scoring protocol, safety boundaries, and reproducibility guarantees behind Synthetic User Lab."
    />

    <section className="bg-[#fffdf9] border border-[#e2d5c4] rounded-xl p-6 md:p-8 space-y-3">
      <h2 className="font-display text-2xl font-semibold text-[#261a13]">Why AI Personas for Usability Testing</h2>
      <p className="text-sm text-[#4a3528] leading-relaxed">
        Traditional human usability sessions provide indispensable qualitative insight, yet early iteration cycles
        frequently lack budget or turnaround time to test every interface revision across diverse cohorts. Synthetic
        User Lab uses Large Language Model agents conditioned on structured human profiles — age, technical literacy,
        patience, working memory, visual ability, and language fluency — to surface recurring navigation friction,
        jargon barriers, and form validation gaps prior to live human recruitment.
      </p>
    </section>

    <section className="bg-[#fffdf9] border border-[#e2d5c4] rounded-xl p-6 md:p-8 space-y-3">
      <h2 className="font-display text-2xl font-semibold text-[#261a13]">How Autonomous Browser Agents Operate</h2>
      <ol className="list-decimal pl-5 space-y-2 text-sm text-[#4a3528] leading-relaxed">
        <li>Target URLs undergo strict SSRF validation blocking localhost, private IP ranges, and cloud metadata hosts.</li>
        <li>Playwright launches an isolated headless Chromium browser context for every single run.</li>
        <li>Visible text, headings, interactive controls, and error alerts are extracted directly from the live DOM.</li>
        <li>Gemini receives the task, persona profile, condition rules, and extracted page snapshot and returns a structured JSON action.</li>
        <li>Actions execute in the real browser, loop detection stops repetitive stalls, and viewport screenshots preserve visual evidence.</li>
        <li>Safety barriers halt execution immediately if authentication, CAPTCHA, or payment forms are encountered.</li>
      </ol>
    </section>

    <section className="bg-[#fffdf9] border border-[#e2d5c4] rounded-xl p-6 md:p-8 space-y-4">
      <h2 className="font-display text-2xl font-semibold text-[#261a13]">Experimental Conditions (E1, E2, E3)</h2>
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {(['E1', 'E2', 'E3'] as const).map((code) => {
          const cond = EXPERIMENT_CONDITIONS[code];
          return (
            <div key={code} className="bg-[#faf6f0] border border-[#e6dacb] rounded-lg p-4">
              <p className="font-mono text-xs text-[#8c6a43] font-medium">{cond.code}</p>
              <h3 className="mt-1 text-sm font-semibold text-[#261a13]">{cond.name}</h3>
              <p className="mt-1.5 text-xs text-[#5a4335] leading-relaxed">{cond.summary}</p>
            </div>
          );
        })}
      </div>
    </section>

    <section className="bg-[#fffdf9] border border-[#e2d5c4] rounded-xl p-6 md:p-8 space-y-4">
      <h2 className="font-display text-2xl font-semibold text-[#261a13]">Heuristic Evaluation Framework</h2>
      <p className="text-sm text-[#4a3528] leading-relaxed">
        Post-execution analysis maps recorded action failures, page errors, and persona observations onto Nielsen’s
        ten established usability heuristics using severity ratings from 0 (No usability issue) to 4 (Critical
        usability problem). Every reported defect must cite actual browser log evidence.
      </p>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs text-[#4a3528]">
        {HEURISTICS.map((h) => (
          <div key={h.id} className="p-3 bg-[#faf6f0] border border-[#ebe0d2] rounded-lg">
            <strong className="text-[#261a13]">
              {h.id}. {h.name}
            </strong>
            <p className="mt-1 text-[#6f5646]">{h.description}</p>
          </div>
        ))}
      </div>
    </section>

    <section className="bg-[#f4ece2] border border-[#e2d5c4] rounded-xl p-6 md:p-8 space-y-3">
      <h2 className="font-display text-2xl font-semibold text-[#261a13]">Limitations &amp; Measurement Ethics</h2>
      <ul className="list-disc pl-5 space-y-1.5 text-sm text-[#4a3528] leading-relaxed">
        <li>Synthetic personas complement — and never substitute for — empirical studies with real human participants.</li>
        <li>Anonymous browser identity protects visitor privacy locally but does not guarantee permanent storage across cleared cookies or separate devices.</li>
        <li>If Gemini API quota is unavailable, deterministic fallback mode is explicitly labelled and separated from real AI metrics.</li>
        <li>Blocked tasks (CAPTCHAs, logins, payment walls) are never counted as completed successes.</li>
      </ul>
    </section>
  </div>
);
