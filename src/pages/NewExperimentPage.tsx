import React, { useEffect, useState } from 'react';
import {
  CAMPUSCONNECT_PRESET,
  EXPERIMENT_CONDITIONS,
  type ExperimentCondition,
  type Persona,
} from '../../shared/types.ts';
import { ErrorBanner, PageHeader } from '../components/UIPrimitives.tsx';

interface NewExperimentPageProps {
  personas: Persona[];
  initialPersonaId?: string | null;
  submitting: boolean;
  aiConfigured: boolean;
  aiModel: string;
  onStartExperiment: (payload: {
    websiteUrl: string;
    taskDescription: string;
    condition: ExperimentCondition;
    personaId: string;
    maxSteps: number;
    notes: string;
  }) => Promise<string | null>;
}

export const NewExperimentPage: React.FC<NewExperimentPageProps> = ({
  personas,
  initialPersonaId,
  submitting,
  aiConfigured,
  aiModel,
  onStartExperiment,
}) => {
  const [websiteUrl, setWebsiteUrl] = useState('');
  const [taskDescription, setTaskDescription] = useState('');
  const [condition, setCondition] = useState<ExperimentCondition>('E2');
  const [personaId, setPersonaId] = useState<string>(initialPersonaId || personas[0]?.id || 'p1');
  const [maxSteps, setMaxSteps] = useState(10);
  const [notes, setNotes] = useState('');
  const [formError, setFormError] = useState<string | null>(null);

  useEffect(() => {
    if (initialPersonaId && personas.some((p) => p.id === initialPersonaId)) {
      setPersonaId(initialPersonaId);
    }
  }, [initialPersonaId, personas]);

  const selectedPersona = personas.find((p) => p.id === personaId) || personas[0];

  const applyCampusConnect = () => {
    setWebsiteUrl(CAMPUSCONNECT_PRESET.url);
    setTaskDescription(CAMPUSCONNECT_PRESET.task);
    setFormError(null);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setFormError(null);

    const urlTrim = websiteUrl.trim();
    const taskTrim = taskDescription.trim();
    if (!urlTrim) {
      setFormError('Please enter a publicly accessible website URL or choose the ShopSmart / CampusConnect sandbox preset.');
      return;
    }
    const lowerUrl = urlTrim.toLowerCase();
    const isCampusDemo =
      lowerUrl === CAMPUSCONNECT_PRESET.url ||
      lowerUrl.startsWith(`${CAMPUSCONNECT_PRESET.url}/`) ||
      lowerUrl === '/demo/campusconnect' ||
      lowerUrl.startsWith('/demo/campusconnect/');
    const isShopSmartDemo =
      lowerUrl === 'demo://shopsmart' ||
      lowerUrl.startsWith('demo://shopsmart/') ||
      lowerUrl === '/demo/shopsmart' ||
      lowerUrl.startsWith('/demo/shopsmart/') ||
      lowerUrl.startsWith('/demo/shopsmart?');
    const isAllowedDemo = isCampusDemo || isShopSmartDemo;
    if (!lowerUrl.startsWith('http://') && !lowerUrl.startsWith('https://') && !isAllowedDemo) {
      setFormError('Please include https:// or http:// in the website URL (or use demo://shopsmart / demo://campusconnect).');
      return;
    }
    const normalizedSubmitUrl = isShopSmartDemo
      ? 'demo://shopsmart'
      : isCampusDemo
        ? CAMPUSCONNECT_PRESET.url
        : urlTrim;
    if (taskTrim.length < 8) {
      setFormError('Please describe the usability task in at least 8 characters.');
      return;
    }

    const err = await onStartExperiment({
      websiteUrl: normalizedSubmitUrl,
      taskDescription: taskTrim,
      condition,
      personaId,
      maxSteps,
      notes: notes.trim(),
    });
    if (err) setFormError(err);
  };

  return (
    <div className="space-y-8">
      <PageHeader
        kicker="Experiment Laboratory"
        title="Configure Autonomous Usability Run"
        subtitle="Enter any publicly accessible website URL, specify the user task, choose an experimental condition (E1–E3), and assign a persona. Every run launches an isolated Playwright Chromium session."
        action={
          <button
            type="button"
            onClick={applyCampusConnect}
            className="px-4 py-2 text-xs font-medium bg-[#f3ebe0] border border-[#d8c7b0] text-[#3b281e] rounded-lg hover:bg-[#e9dccb] transition-colors whitespace-nowrap"
          >
            Load CampusConnect Preset
          </button>
        }
      />

      {formError && <ErrorBanner message={formError} />}

      <form onSubmit={handleSubmit} className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        <div className="lg:col-span-8 space-y-6 bg-[#fffdf9] border border-[#e2d5c4] rounded-xl p-6 md:p-8">
          <div className="space-y-2">
            <label htmlFor="website-url" className="block text-sm font-medium text-[#261a13]">
              Website URL
            </label>
            <input
              id="website-url"
              type="text"
              value={websiteUrl}
              onChange={(e) => setWebsiteUrl(e.target.value)}
              placeholder="https://example.org"
              className="w-full px-4 py-2.5 text-sm bg-[#faf6f0] border border-[#d4c2ac] rounded-lg text-[#261a13] focus:outline-none focus:ring-2 focus:ring-[#b08749]/40"
            />
            <div className="flex flex-wrap gap-2 pt-1">
              <button
                type="button"
                onClick={applyCampusConnect}
                className="px-2.5 py-1 text-[11px] bg-[#f4ece2] border border-[#d8c7b0] rounded-md text-[#3b281e] hover:bg-[#e9dccb] transition-colors"
              >
                CampusConnect (Form Demo)
              </button>
              <button
                type="button"
                onClick={() => {
                  setWebsiteUrl('demo://shopsmart');
                  setTaskDescription('Find me a nude lipstick under ₹500 and compare the visible prices, shades, and ratings without adding to cart.');
                  setFormError(null);
                }}
                className="px-2.5 py-1 text-[11px] bg-[#efe2d0] border border-[#c8ab84] rounded-md text-[#261a13] font-medium hover:bg-[#e4d2b9] transition-colors"
              >
                ShopSmart (Shopping Sandbox)
              </button>
              <button
                type="button"
                onClick={() => {
                  setWebsiteUrl('demo://shopsmart');
                  setTaskDescription('Explore the laptop listings, compare at least two laptops by name, price, specifications, and customer reviews, and choose one suitable laptop without adding to cart.');
                  setFormError(null);
                }}
                className="px-2.5 py-1 text-[11px] bg-[#efe2d0] border border-[#c8ab84] rounded-md text-[#261a13] font-medium hover:bg-[#e4d2b9] transition-colors"
              >
                ShopSmart (Laptop Compare)
              </button>
              <button
                type="button"
                onClick={() => {
                  setWebsiteUrl('https://www.flipkart.com/');
                  setTaskDescription('Find me some nude lipsticks under ₹500 and compare the visible prices and ratings.');
                  setFormError(null);
                }}
                className="px-2.5 py-1 text-[11px] bg-[#f4ece2] border border-[#d8c7b0] rounded-md text-[#3b281e] hover:bg-[#e9dccb] transition-colors"
              >
                Flipkart (Live Retail)
              </button>
              <button
                type="button"
                onClick={() => {
                  setWebsiteUrl('https://books.toscrape.com/');
                  setTaskDescription('Find an affordable book under £30 and compare the visible prices and ratings.');
                  setFormError(null);
                }}
                className="px-2.5 py-1 text-[11px] bg-[#f4ece2] border border-[#d8c7b0] rounded-md text-[#3b281e] hover:bg-[#e9dccb] transition-colors"
              >
                Books to Scrape (E-Commerce)
              </button>
              <button
                type="button"
                onClick={() => {
                  setWebsiteUrl('https://webscraper.io/test-sites/e-commerce/allinone/computers/laptops');
                  setTaskDescription('Explore the laptop listings, compare at least two laptops by name, price, specs, and customer reviews, and choose one suitable laptop without adding to cart.');
                  setFormError(null);
                }}
                className="px-2.5 py-1 text-[11px] bg-[#f4ece2] border border-[#d8c7b0] rounded-md text-[#3b281e] hover:bg-[#e9dccb] transition-colors"
              >
                WebScraper (Laptops)
              </button>
              <button
                type="button"
                onClick={() => {
                  setWebsiteUrl('https://en.wikipedia.org/wiki/Usability');
                  setTaskDescription('Find and summarize the definition of usability and list its key components on the page.');
                  setFormError(null);
                }}
                className="px-2.5 py-1 text-[11px] bg-[#f4ece2] border border-[#d8c7b0] rounded-md text-[#3b281e] hover:bg-[#e9dccb] transition-colors"
              >
                Wikipedia (Info / Docs)
              </button>
            </div>
            <p className="text-xs text-[#7d6554]">
              Accepts any public http:// or https:// website. Bot-protected retail sites (such as Amazon or Myntra) serve CAPTCHAs or maintenance pages to cloud/automated browsers; Synthetic User Lab stops safely without bypassing them.{' '}
              <a
                href="/demo/shopsmart"
                target="_blank"
                rel="noreferrer"
                className="underline text-[#6f4e37] hover:text-[#261a13]"
              >
                Preview ShopSmart sandbox
              </a>
              {' · '}
              <a
                href="/demo/campusconnect"
                target="_blank"
                rel="noreferrer"
                className="underline text-[#6f4e37] hover:text-[#261a13]"
              >
                Preview CampusConnect sandbox
              </a>
            </p>
          </div>

          <div className="space-y-2">
            <label htmlFor="task-description" className="block text-sm font-medium text-[#261a13]">
              Task Description
            </label>
            <textarea
              id="task-description"
              rows={3}
              value={taskDescription}
              onChange={(e) => setTaskDescription(e.target.value)}
              placeholder="Example: Find the AI Innovation Summit event details and complete the student registration form using dummy test details."
              className="w-full px-4 py-2.5 text-sm bg-[#faf6f0] border border-[#d4c2ac] rounded-lg text-[#261a13] focus:outline-none focus:ring-2 focus:ring-[#b08749]/40"
            />
          </div>

          {/* Condition Selector */}
          <fieldset className="space-y-3">
            <legend className="text-sm font-medium text-[#261a13]">Experiment Condition</legend>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              {(['E1', 'E2', 'E3'] as ExperimentCondition[]).map((code) => {
                const cond = EXPERIMENT_CONDITIONS[code];
                const active = condition === code;
                return (
                  <button
                    key={code}
                    type="button"
                    onClick={() => setCondition(code)}
                    className={`text-left p-4 rounded-xl border transition-colors ${
                      active
                        ? 'bg-[#f4ebe0] border-[#3b281e] text-[#261a13]'
                        : 'bg-[#faf6f0] border-[#e2d5c4] text-[#5a4335] hover:border-[#c8b39a]'
                    }`}
                  >
                    <p className="font-mono text-xs font-medium text-[#8c6a43]">{cond.code}</p>
                    <p className="mt-1 text-sm font-semibold text-[#261a13]">{cond.name}</p>
                    <p className="mt-1.5 text-xs leading-relaxed text-[#6f5646]">{cond.summary}</p>
                  </button>
                );
              })}
            </div>
          </fieldset>

          {/* Persona Selector */}
          <fieldset className="space-y-3">
            <legend className="text-sm font-medium text-[#261a13]">
              Persona Selection{' '}
              {condition === 'E1' && (
                <span className="font-normal text-xs text-[#7d6554]">
                  (Recorded for reference; E1 baseline suppresses persona constraints)
                </span>
              )}
            </legend>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {personas.map((p) => {
                const active = personaId === p.id;
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => setPersonaId(p.id)}
                    className={`text-left p-4 rounded-xl border transition-colors ${
                      active
                        ? 'bg-[#eee8f4] border-[#827196] text-[#261a13]'
                        : 'bg-[#faf6f0] border-[#e2d5c4] text-[#5a4335] hover:border-[#c8b39a]'
                    }`}
                  >
                    <div className="flex items-center justify-between text-xs text-[#6f5646]">
                      <span className="font-mono font-medium text-[#5a4870]">{p.code}</span>
                      <span>
                        Age {p.age} · {p.experience}
                      </span>
                    </div>
                    <p className="mt-1 text-sm font-semibold text-[#261a13]">{p.name}</p>
                    <p className="mt-1 text-xs text-[#6f5646]">{p.behaviour}</p>
                  </button>
                );
              })}
            </div>
          </fieldset>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-5 pt-1">
            <div>
              <label htmlFor="max-steps" className="flex items-center justify-between text-sm font-medium text-[#261a13]">
                <span>Maximum Action Steps</span>
                <span className="font-mono tabular-nums text-[#8c6a43]">{maxSteps}</span>
              </label>
              <input
                id="max-steps"
                type="range"
                min={3}
                max={20}
                value={maxSteps}
                onChange={(e) => setMaxSteps(Number(e.target.value))}
                className="w-full mt-3 accent-[#3b281e]"
              />
              <p className="text-xs text-[#7d6554] mt-1">Caps autonomous browser interactions per session (3–20).</p>
            </div>
            <div>
              <label htmlFor="exp-notes" className="block text-sm font-medium text-[#261a13]">
                Optional Experiment Notes
              </label>
              <input
                id="exp-notes"
                type="text"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="e.g., Cohort B trial — mobile nav check"
                className="w-full mt-2 px-3.5 py-2 text-sm bg-[#faf6f0] border border-[#d4c2ac] rounded-lg text-[#261a13] focus:outline-none focus:ring-2 focus:ring-[#b08749]/40"
              />
            </div>
          </div>

          <div className="pt-4 border-t border-[#e8dccd] flex flex-wrap items-center justify-between gap-4">
            <p className="text-xs text-[#6f5646]">
              Execution mode: <strong className="text-[#261a13]">{aiConfigured ? `Gemini AI (${aiModel})` : 'Deterministic Fallback'}</strong>
            </p>
            <button
              type="submit"
              disabled={submitting}
              className="px-6 py-2.5 text-sm font-medium bg-[#3b281e] text-[#faf6f0] rounded-lg hover:bg-[#52392b] disabled:opacity-60 transition-colors whitespace-nowrap"
            >
              {submitting ? 'Launching Browser...' : 'Run Autonomous Experiment'}
            </button>
          </div>
        </div>

        {/* Side Summary Panel */}
        <aside className="lg:col-span-4 space-y-5">
          {selectedPersona && (
            <div className="bg-[#fffdf9] border border-[#e2d5c4] rounded-xl p-6">
              <p className="text-xs font-medium text-[#8c6a43] mb-1">Active Persona Profile</p>
              <h2 className="font-display text-2xl font-semibold text-[#261a13]">
                {selectedPersona.code} — {selectedPersona.name}
              </h2>
              <p className="mt-2 text-xs text-[#5a4335] leading-relaxed">{selectedPersona.profile}</p>

              <dl className="mt-4 pt-4 border-t border-[#ebe0d2] grid grid-cols-3 gap-3 text-center">
                <div>
                  <dt className="text-[11px] text-[#7d6554]">Patience</dt>
                  <dd className="text-lg font-semibold tabular-nums text-[#261a13]">{selectedPersona.patience}/10</dd>
                </div>
                <div>
                  <dt className="text-[11px] text-[#7d6554]">Memory</dt>
                  <dd className="text-lg font-semibold tabular-nums text-[#261a13]">{selectedPersona.memory}/10</dd>
                </div>
                <div>
                  <dt className="text-[11px] text-[#7d6554]">Visual</dt>
                  <dd className="text-lg font-semibold tabular-nums text-[#261a13]">{selectedPersona.visualAbility}/10</dd>
                </div>
              </dl>

              <div className="mt-4 pt-4 border-t border-[#ebe0d2]">
                <p className="text-xs font-medium text-[#261a13] mb-1.5">Decision Strategy</p>
                <p className="text-xs text-[#6f5646] leading-relaxed">{selectedPersona.decisionStrategy}</p>
              </div>
            </div>
          )}

          <div className="bg-[#f4ece2] border border-[#e2d5c4] rounded-xl p-5 space-y-2">
            <h3 className="text-sm font-semibold text-[#261a13]">Safety &amp; Research Integrity</h3>
            <ul className="text-xs text-[#5a4335] space-y-1.5 leading-relaxed list-disc pl-4">
              <li>Uses dummy test entries only; real personal data is never submitted.</li>
              <li>Stops safely before logins, payment forms, CAPTCHAs, or blocked pages.</li>
              <li>Never claims completion without verified rendered page evidence.</li>
              <li>Fallback mode is always labelled explicitly and never disguised as Gemini AI.</li>
            </ul>
          </div>
        </aside>
      </form>
    </div>
  );
};
