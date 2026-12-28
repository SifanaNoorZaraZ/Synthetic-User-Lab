import React from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { ComparisonResponse, ExperimentRecord } from '../../shared/types.ts';
import { deriveCanonicalExecutionMetadata } from '../../shared/executionMetadata.ts';
import {
  EmptyState,
  ErrorBanner,
  PageHeader,
  SkeletonBlock,
  formatDuration,
  formatStatusLabel,
  getEligibilityTextClass,
} from '../components/UIPrimitives.tsx';

interface ComparisonPageProps {
  comparison: ComparisonResponse | null;
  allExperiments: ExperimentRecord[];
  selectedIds: string[];
  includeSupplementary: boolean;
  loading: boolean;
  error: string | null;
  onToggleId: (id: string) => void;
  onToggleSupplementary: () => void;
  onClearSelection: () => void;
  onRetry: () => void;
  onNewExperiment: () => void;
}

export const ComparisonPage: React.FC<ComparisonPageProps> = ({
  comparison,
  allExperiments,
  selectedIds,
  includeSupplementary,
  loading,
  error,
  onToggleId,
  onToggleSupplementary,
  onClearSelection,
  onRetry,
  onNewExperiment,
}) => {
  const eligibleList = allExperiments.filter(
    (e) => !e.isLegacyExcluded && e.status !== 'queued' && e.status !== 'running',
  );

  return (
    <div className="space-y-6">
      <PageHeader
        kicker="Experiment Comparison"
        title="Cross-Condition Analysis (E1 vs E2 vs E3)"
        subtitle="Compare task completion, action success rate, execution time, detected usability issues, severity distributions, and persona impact across at least two eligible stored experiments."
        action={
          selectedIds.length > 0 ? (
            <button
              type="button"
              onClick={onClearSelection}
              className="px-4 py-2 text-xs font-medium bg-[#f3ebe0] border border-[#d8c7b0] text-[#3b281e] rounded-lg hover:bg-[#e9dccb]"
            >
              Compare All ({eligibleList.length})
            </button>
          ) : undefined
        }
      />

      {error && <ErrorBanner message={error} onRetry={onRetry} />}

      {eligibleList.length > 0 && (
        <div className="bg-[#fffdf9] border border-[#e2d5c4] rounded-xl p-5">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
            <div>
              <h2 className="text-sm font-semibold text-[#261a13]">Filter Compared Records (Optional)</h2>
              <label className="mt-1 inline-flex items-center gap-2 text-xs text-[#6f5646] cursor-pointer">
                <input
                  type="checkbox"
                  checked={includeSupplementary}
                  onChange={onToggleSupplementary}
                  className="accent-[#3b281e]"
                />
                Include Needs Review &amp; Ineligible runs as supplementary evidence
              </label>
            </div>
            <span className="text-xs text-[#7d6554]">
              {selectedIds.length === 0
                ? includeSupplementary
                  ? `Showing all ${eligibleList.length} finished record(s) (primary + supplementary)`
                  : `Primary comparison excludes Needs Review / Ineligible runs by default`
                : `${selectedIds.length} record(s) selected`}
            </span>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2">
            {eligibleList.slice(0, 12).map((exp) => {
              const checked = selectedIds.includes(exp.id);
              const meta = exp.canonical || deriveCanonicalExecutionMetadata(exp);
              return (
                <label
                  key={exp.id}
                  className={`flex items-start gap-2.5 p-3 rounded-lg border text-xs cursor-pointer transition-colors ${
                    checked ? 'bg-[#f4ebe0] border-[#3b281e]' : 'bg-[#faf6f0] border-[#e6dacb] hover:border-[#cbb9a3]'
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() => onToggleId(exp.id)}
                    className="mt-0.5 accent-[#3b281e]"
                  />
                  <span className="min-w-0">
                    <span className="block font-medium text-[#261a13] truncate">{exp.websiteUrl}</span>
                    <span className="block text-[#6f5646] mt-0.5">
                      {exp.condition} · {exp.personaSnapshot.code} · {formatStatusLabel(exp.status)} ·{' '}
                      {meta.executionModeLabel}
                    </span>
                    <span className="block text-[11px] text-[#7d6554] mt-0.5">
                      Eval: {meta.evaluationSourceLabel}
                      {meta.informationExtractionStatus !== 'not_applicable'
                        ? ` · Extraction: ${meta.informationExtractionStatusLabel}`
                        : ''}
                    </span>
                    <span className={`block mt-0.5 text-[11px] ${getEligibilityTextClass(meta.researchEligibility)}`}>
                      Eligibility: {meta.researchEligibilityLabel}
                    </span>
                  </span>
                </label>
              );
            })}
          </div>
        </div>
      )}

      {loading && !comparison ? (
        <SkeletonBlock className="h-64 w-full" />
      ) : !comparison || !comparison.eligible ? (
        <EmptyState
          title="At least two eligible experiments required"
          description={
            comparison?.message ||
            'Run at least two experiments (for example, E1 Baseline and E2 Persona Only or E3 Constraints) to unlock cross-condition comparison charts and behavioural findings.'
          }
          actionLabel="Run Another Experiment"
          onAction={onNewExperiment}
        />
      ) : (
        <div className="space-y-6">
          {/* Behavioural Synthesis */}
          {comparison.behaviouralDifferences.length > 0 && (
            <section className="bg-[#f6efe5] border border-[#e2d5c4] rounded-xl p-6">
              <h2 className="font-display text-2xl font-semibold text-[#261a13] mb-3">
                Observed Behavioural Differences
              </h2>
              <ul className="space-y-2 text-sm text-[#3b281e] leading-relaxed list-disc pl-5">
                {comparison.behaviouralDifferences.map((line, i) => (
                  <li key={i}>{line}</li>
                ))}
              </ul>
            </section>
          )}

          {/* Charts */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <section className="bg-[#fffdf9] border border-[#e2d5c4] rounded-xl p-6">
              <h2 className="font-display text-2xl font-semibold text-[#261a13]">Condition Performance</h2>
              <p className="text-xs text-[#6f5646] mt-1 mb-4">
                Completion %, action success %, and usability score across conditions.
              </p>
              <div className="h-[260px] w-full min-w-0">
                <ResponsiveContainer width="100%" height="100%" minWidth={0} debounce={50}>
                  <BarChart data={comparison.byCondition} barGap={6}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#eadfd1" vertical={false} />
                    <XAxis dataKey="condition" stroke="#6f5646" fontSize={12} tickLine={false} />
                    <YAxis domain={[0, 100]} stroke="#6f5646" fontSize={12} tickLine={false} />
                    <Tooltip
                      contentStyle={{ backgroundColor: '#fffdf9', border: '1px solid #d8c7b0', borderRadius: 8, fontSize: 12 }}
                    />
                    <Legend wrapperStyle={{ fontSize: 12 }} />
                    <Bar dataKey="completionRate" name="Completion %" fill="#4a3528" radius={[4, 4, 0, 0]} />
                    <Bar dataKey="avgActionSuccessRate" name="Action Success %" fill="#b08749" radius={[4, 4, 0, 0]} />
                    <Bar dataKey="avgUsabilityScore" name="Usability Score" fill="#827196" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </section>

            <section className="bg-[#fffdf9] border border-[#e2d5c4] rounded-xl p-6">
              <h2 className="font-display text-2xl font-semibold text-[#261a13]">Severity Distribution</h2>
              <p className="text-xs text-[#6f5646] mt-1 mb-4">
                Genuine website usability defects by severity per condition (Task-Website Mismatches excluded).
              </p>
              <div className="h-[260px] w-full min-w-0">
                <ResponsiveContainer width="100%" height="100%" minWidth={0} debounce={50}>
                  <BarChart data={comparison.severityBreakdown}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#eadfd1" vertical={false} />
                    <XAxis dataKey="condition" stroke="#6f5646" fontSize={12} tickLine={false} />
                    <YAxis allowDecimals={false} stroke="#6f5646" fontSize={12} tickLine={false} />
                    <Tooltip
                      contentStyle={{ backgroundColor: '#fffdf9', border: '1px solid #d8c7b0', borderRadius: 8, fontSize: 12 }}
                    />
                    <Legend wrapperStyle={{ fontSize: 12 }} />
                    <Bar dataKey="cosmetic" name="Cosmetic (1)" stackId="a" fill="#d8c7b0" />
                    <Bar dataKey="minor" name="Minor (2)" stackId="a" fill="#b08749" />
                    <Bar dataKey="major" name="Major (3)" stackId="a" fill="#827196" />
                    <Bar dataKey="critical" name="Critical (4)" stackId="a" fill="#8c4a42" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </section>
          </div>

          {/* Condition Table */}
          <section className="bg-[#fffdf9] border border-[#e2d5c4] rounded-xl p-6 overflow-x-auto">
            <h2 className="font-display text-2xl font-semibold text-[#261a13]">Summary Metrics by Condition</h2>
            <p className="text-xs text-[#6f5646] mt-1 mb-4">
              {includeSupplementary
                ? 'Showing primary eligible runs plus Needs Review / Ineligible runs as supplementary evidence.'
                : 'Primary comparison includes Eligible pure-Gemini runs only. Needs Review and Ineligible runs are excluded by default.'}
            </p>
            <table className="w-full text-left text-xs min-w-[700px]">
              <thead>
                <tr className="border-b border-[#e2d5c4] text-[#6f5646]">
                  <th className="py-2.5 font-medium">Condition</th>
                  <th className="py-2.5 font-medium text-right">Runs</th>
                  <th className="py-2.5 font-medium text-right">Mismatches</th>
                  <th className="py-2.5 font-medium text-right">Completion %</th>
                  <th className="py-2.5 font-medium text-right">Action Success %</th>
                  <th className="py-2.5 font-medium text-right">Avg Time</th>
                  <th className="py-2.5 font-medium text-right">Avg Defects</th>
                  <th className="py-2.5 font-medium text-right">Avg Severity</th>
                  <th className="py-2.5 font-medium text-right">Usability Score</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#efe5d8]">
                {comparison.byCondition.map((row) => (
                  <tr key={row.condition}>
                    <td className="py-3 font-medium text-[#261a13]">
                      {row.condition} — {row.label}
                    </td>
                    <td className="py-3 text-right font-mono tabular-nums">{row.runs}</td>
                    <td className="py-3 text-right font-mono tabular-nums text-[#6c5980]">{row.mismatchRuns}</td>
                    <td className="py-3 text-right font-mono tabular-nums">{row.completionRate}%</td>
                    <td className="py-3 text-right font-mono tabular-nums">{row.avgActionSuccessRate}%</td>
                    <td className="py-3 text-right font-mono tabular-nums">{row.avgExecutionTimeSec}s</td>
                    <td className="py-3 text-right font-mono tabular-nums">{row.avgIssues}</td>
                    <td className="py-3 text-right font-mono tabular-nums">{row.avgSeverity}</td>
                    <td className="py-3 text-right font-mono tabular-nums font-semibold">{row.avgUsabilityScore}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>

          {/* Persona Impact Table */}
          <section className="bg-[#fffdf9] border border-[#e2d5c4] rounded-xl p-6 overflow-x-auto">
            <h2 className="font-display text-2xl font-semibold text-[#261a13]">Persona Impact</h2>
            <p className="text-xs text-[#6f5646] mt-1 mb-4">
              {comparison.excludedFromPersonaComparisonCount
                ? `Excluded ${comparison.excludedFromPersonaComparisonCount} experiment(s) from primary persona comparison (hybrid, fallback-only, unverified persona/E3 injection, mismatch, or access-restricted runs).`
                : 'Only pure Gemini AI runs with verified persona and condition injection are included in Persona Impact comparisons.'}
            </p>
            <table className="w-full text-left text-xs min-w-[540px]">
              <thead>
                <tr className="border-b border-[#e2d5c4] text-[#6f5646]">
                  <th className="py-2.5 font-medium">Persona</th>
                  <th className="py-2.5 font-medium text-right">Runs</th>
                  <th className="py-2.5 font-medium text-right">Completion %</th>
                  <th className="py-2.5 font-medium text-right">Action Success %</th>
                  <th className="py-2.5 font-medium text-right">Avg Issues</th>
                  <th className="py-2.5 font-medium text-right">Avg Duration</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#efe5d8]">
                {comparison.personaImpact.map((p) => (
                  <tr key={p.personaId}>
                    <td className="py-3 font-medium text-[#261a13]">{p.personaName}</td>
                    <td className="py-3 text-right font-mono tabular-nums">{p.runs}</td>
                    <td className="py-3 text-right font-mono tabular-nums">{p.completionRate}%</td>
                    <td className="py-3 text-right font-mono tabular-nums">{p.avgActionSuccessRate}%</td>
                    <td className="py-3 text-right font-mono tabular-nums">{p.avgIssues}</td>
                    <td className="py-3 text-right font-mono tabular-nums">{formatDuration(p.avgDurationSec * 1000)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        </div>
      )}
    </div>
  );
};
