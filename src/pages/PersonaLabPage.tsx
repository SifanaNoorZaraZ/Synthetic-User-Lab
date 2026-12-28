import React, { useState } from 'react';
import { Trash2, Plus } from 'lucide-react';
import type { Persona } from '../../shared/types.ts';
import { ErrorBanner, PageHeader } from '../components/UIPrimitives.tsx';

interface PersonaLabPageProps {
  personas: Persona[];
  onCreatePersona: (payload: Omit<Persona, 'id' | 'code' | 'isCustom' | 'createdAt'>) => Promise<void>;
  onDeletePersona: (id: string) => Promise<void>;
  onUsePersona: (id: string) => void;
}

export const PersonaLabPage: React.FC<PersonaLabPageProps> = ({
  personas,
  onCreatePersona,
  onDeletePersona,
  onUsePersona,
}) => {
  const [showCreator, setShowCreator] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const [name, setName] = useState('');
  const [age, setAge] = useState(34);
  const [experience, setExperience] = useState('Intermediate');
  const [patience, setPatience] = useState(5);
  const [memory, setMemory] = useState(5);
  const [visualAbility, setVisualAbility] = useState(6);
  const [languageFluency, setLanguageFluency] = useState('Fluent English');
  const [behaviour, setBehaviour] = useState('');
  const [profile, setProfile] = useState('');
  const [rules, setRules] = useState('');
  const [decisionStrategy, setDecisionStrategy] = useState('');

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!name.trim() || !behaviour.trim() || !profile.trim()) {
      setError('Please complete persona name, behaviour summary, and profile description.');
      return;
    }
    setSaving(true);
    try {
      await onCreatePersona({
        name: name.trim(),
        age,
        experience: experience.trim() || 'Average',
        patience,
        memory,
        visualAbility,
        languageFluency: languageFluency.trim() || 'Fluent English',
        behaviour: behaviour.trim(),
        profile: profile.trim(),
        cognitiveCharacteristics: [
          `Working memory rating: ${memory}/10`,
          `Visual acuity rating: ${visualAbility}/10`,
          behaviour.trim(),
        ],
        interactionPreferences: ['Clear visible navigation controls', 'Consistent feedback cues'],
        behaviouralRules: rules
          .split('\n')
          .map((s) => s.trim())
          .filter(Boolean)
          .slice(0, 5).length
          ? rules
              .split('\n')
              .map((s) => s.trim())
              .filter(Boolean)
              .slice(0, 5)
          : ['Prioritize clear labeled controls matching task vocabulary.'],
        decisionStrategy: decisionStrategy.trim() || behaviour.trim(),
        taskExecutionStrategy: 'Inspect visible headings and interactive controls before acting.',
      });
      setName('');
      setBehaviour('');
      setProfile('');
      setRules('');
      setDecisionStrategy('');
      setShowCreator(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save custom persona.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-8">
      <PageHeader
        kicker="AI Persona Laboratory"
        title="Synthetic Participant Profiles"
        subtitle="Each persona injects concrete cognitive traits, decision rules, and task strategies directly into Gemini’s autonomous reasoning prompt during E2 and E3 experiments."
        action={
          <button
            type="button"
            onClick={() => setShowCreator((v) => !v)}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium bg-[#3b281e] text-[#faf6f0] rounded-lg hover:bg-[#52392b] transition-colors whitespace-nowrap"
          >
            <Plus className="w-4 h-4" />
            {showCreator ? 'Close Builder' : 'Add Custom Persona'}
          </button>
        }
      />

      {error && <ErrorBanner message={error} />}

      {showCreator && (
        <form onSubmit={handleSave} className="bg-[#fffdf9] border border-[#d8c7b0] rounded-xl p-6 space-y-5">
          <h2 className="font-display text-2xl font-semibold text-[#261a13]">Create Custom Research Persona</h2>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-medium text-[#4a3528] mb-1">Persona Name</label>
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g., Screen-Reader Student"
                className="w-full px-3 py-2 text-sm bg-[#faf6f0] border border-[#d4c2ac] rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#4a3528] mb-1">Age</label>
              <input
                type="number"
                min={13}
                max={100}
                value={age}
                onChange={(e) => setAge(Number(e.target.value))}
                className="w-full px-3 py-2 text-sm bg-[#faf6f0] border border-[#d4c2ac] rounded-lg tabular-nums"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#4a3528] mb-1">Experience Level</label>
              <input
                value={experience}
                onChange={(e) => setExperience(e.target.value)}
                className="w-full px-3 py-2 text-sm bg-[#faf6f0] border border-[#d4c2ac] rounded-lg"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
            <div>
              <label className="block text-xs font-medium text-[#4a3528] mb-1">Patience ({patience}/10)</label>
              <input type="range" min={1} max={10} value={patience} onChange={(e) => setPatience(Number(e.target.value))} className="w-full accent-[#3b281e]" />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#4a3528] mb-1">Memory ({memory}/10)</label>
              <input type="range" min={1} max={10} value={memory} onChange={(e) => setMemory(Number(e.target.value))} className="w-full accent-[#3b281e]" />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#4a3528] mb-1">Visual Ability ({visualAbility}/10)</label>
              <input type="range" min={1} max={10} value={visualAbility} onChange={(e) => setVisualAbility(Number(e.target.value))} className="w-full accent-[#3b281e]" />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#4a3528] mb-1">Language Fluency</label>
              <input
                value={languageFluency}
                onChange={(e) => setLanguageFluency(e.target.value)}
                className="w-full px-3 py-2 text-sm bg-[#faf6f0] border border-[#d4c2ac] rounded-lg"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-[#4a3528] mb-1">Behaviour Summary</label>
              <input
                value={behaviour}
                onChange={(e) => setBehaviour(e.target.value)}
                placeholder="Short summary of interaction friction and expectations."
                className="w-full px-3 py-2 text-sm bg-[#faf6f0] border border-[#d4c2ac] rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#4a3528] mb-1">Decision Strategy</label>
              <input
                value={decisionStrategy}
                onChange={(e) => setDecisionStrategy(e.target.value)}
                placeholder="How this participant picks links and reacts to errors."
                className="w-full px-3 py-2 text-sm bg-[#faf6f0] border border-[#d4c2ac] rounded-lg"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-[#4a3528] mb-1">Detailed Profile</label>
            <textarea
              rows={2}
              value={profile}
              onChange={(e) => setProfile(e.target.value)}
              placeholder="Background context applied to LLM system instructions..."
              className="w-full px-3 py-2 text-sm bg-[#faf6f0] border border-[#d4c2ac] rounded-lg"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-[#4a3528] mb-1">Behavioural Rules (one per line)</label>
            <textarea
              rows={2}
              value={rules}
              onChange={(e) => setRules(e.target.value)}
              placeholder="Flag vague button text.&#10;Prefer simple step-by-step confirmation."
              className="w-full px-3 py-2 text-sm bg-[#faf6f0] border border-[#d4c2ac] rounded-lg"
            />
          </div>

          <div className="flex justify-end gap-3">
            <button
              type="button"
              onClick={() => setShowCreator(false)}
              className="px-4 py-2 text-sm border border-[#cbb9a3] rounded-lg text-[#4a3528] hover:bg-[#f3ebe0]"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-5 py-2 text-sm font-medium bg-[#3b281e] text-[#faf6f0] rounded-lg hover:bg-[#52392b] disabled:opacity-60"
            >
              {saving ? 'Saving...' : 'Save Persona'}
            </button>
          </div>
        </form>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {personas.map((persona) => (
          <article key={persona.id} className="bg-[#fffdf9] border border-[#e2d5c4] rounded-xl p-6 flex flex-col">
            <div className="flex items-start justify-between gap-4">
              <div>
                <p className="text-xs text-[#7d6554]">
                  <span className="font-mono font-medium text-[#8c6a43]">{persona.code}</span>
                  <span aria-hidden="true"> · </span>
                  <span>Age {persona.age}</span>
                  <span aria-hidden="true"> · </span>
                  <span>{persona.experience}</span>
                  <span aria-hidden="true"> · </span>
                  <span>{persona.isCustom ? 'Custom' : 'Predefined'}</span>
                </p>
                <h2 className="mt-1 font-display text-2xl font-semibold text-[#261a13]">{persona.name}</h2>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => onUsePersona(persona.id)}
                  className="px-3.5 py-1.5 text-xs font-medium bg-[#f3ebe0] border border-[#d8c7b0] text-[#3b281e] rounded-lg hover:bg-[#e9dccb] transition-colors whitespace-nowrap"
                >
                  Test Persona
                </button>
                {persona.isCustom && (
                  <button
                    type="button"
                    onClick={() => onDeletePersona(persona.id)}
                    aria-label={`Delete ${persona.name}`}
                    className="p-1.5 text-[#8c4a42] hover:bg-[#f5e6e4] rounded-lg transition-colors"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                )}
              </div>
            </div>

            <p className="mt-3 text-sm text-[#4a3528] leading-relaxed">{persona.profile}</p>

            {/* Trait bars */}
            <div className="mt-5 grid grid-cols-3 gap-4 py-3 border-y border-[#efe5d8]">
              {[
                { label: 'Patience', value: persona.patience, color: '#4a3528' },
                { label: 'Memory', value: persona.memory, color: '#b08749' },
                { label: 'Visual', value: persona.visualAbility, color: '#827196' },
              ].map((t) => (
                <div key={t.label}>
                  <div className="flex justify-between text-xs text-[#6f5646] mb-1">
                    <span>{t.label}</span>
                    <span className="font-mono tabular-nums text-[#261a13]">{t.value}/10</span>
                  </div>
                  <div className="h-1.5 bg-[#efe5d8] rounded-full overflow-hidden">
                    <div className="h-full rounded-full" style={{ width: `${t.value * 10}%`, backgroundColor: t.color }} />
                  </div>
                </div>
              ))}
            </div>

            <div className="mt-4 space-y-3 text-xs text-[#5a4335] leading-relaxed">
              <div>
                <p className="font-semibold text-[#261a13] mb-1">Cognitive Characteristics</p>
                <ul className="list-disc pl-4 space-y-0.5">
                  {persona.cognitiveCharacteristics.map((c, i) => (
                    <li key={i}>{c}</li>
                  ))}
                </ul>
              </div>
              <div>
                <p className="font-semibold text-[#261a13] mb-1">Behavioural Rules</p>
                <ul className="list-disc pl-4 space-y-0.5">
                  {persona.behaviouralRules.map((r, i) => (
                    <li key={i}>{r}</li>
                  ))}
                </ul>
              </div>
              <div>
                <p className="font-semibold text-[#261a13] mb-0.5">Task Execution Strategy</p>
                <p>{persona.taskExecutionStrategy}</p>
              </div>
            </div>
          </article>
        ))}
      </div>
    </div>
  );
};
