import React from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { RESEARCH_PAPER_TITLE, type AnalyticsSummary, type ExperimentRecord } from '../../shared/types.ts';
import { deriveCanonicalExecutionMetadata } from '../../shared/executionMetadata.ts';
import { LabRobot } from '../components/LabRobot.tsx';
import {
  EmptyState,
  ErrorBanner,
  MetricRowItem,
  SkeletonBlock,
  formatDateShort,
  formatDuration,
  formatStatusLabel,
  getEligibilityTextClass,
  getStatusTextClass,
} from '../components/UIPrimitives.tsx';

interface DashboardPageProps {
  analytics: AnalyticsSummary | null;
  loading: boolean;
  error: string | null;
  aiConfigured: boolean;
  aiModel: string;
  onRetry: () => void;
  onNavigate: (page: string) => void;
  onSelectExperiment: (exp: ExperimentRecord) => void;
}

const OUTCOME_COLORS: Record<string, string> = {
  completed: '#4a3528',
  unverified: '#c9a66b',
  task_mismatch: '#827196',
  incomplete: '#b08749',
  blocked: '#8c4a42',
  failed: '#6e3029',
  timed_out: '#a391b5',
  stopped: '#9e8c7a',
};

export const DashboardPage: React.FC<DashboardPageProps> = ({
  analytics,
  loading,
  error,
  aiConfigured,
  aiModel,
  onRetry,
  onNavigate,
  onSelectExperiment,
}) => {
  if (loading && !analytics) {
    return (
      <div className="space-y-6">
        <SkeletonBlock className="h-56 w-full" />
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          <SkeletonBlock />
          <SkeletonBlock />
          <SkeletonBlock />
          <SkeletonBlock />
        </div>
        <SkeletonBlock className="h-72 w-full" />
      </div>
    );
  }

  return (
    <div className="space-y-8">
      {/* Editorial Hero Split with 3D Laboratory Assistant */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch bg-[#fffdf9] border border-[#e2d5c4] rounded-2xl p-6 md:p-8">
        <div className="lg:col-span-8 flex flex-col justify-between">
          <div>
            <p className="text-xs font-medium tracking-[0.06em] text-[#8c6a43] mb-2">
              AI &amp; ML Engineering Research Platform
            </p>
            <h1 className="font-display text-3xl md:text-5xl font-semibold text-[#261a13] leading-[1.1] tracking-tight">
              {RESEARCH_PAPER_TITLE}
            </h1>
            <p className="mt-4 text-sm md:text-[15px] text-[#5a4335] leading-relaxed max-w-2xl">
              Autonomous usability testing powered by real Playwright Chromium browser sessions,
              persona-conditioned LLM reasoning, and evidence-grounded Nielsen heuristic evaluation.
              Every metric below is calculated directly from stored experiment records in your
              private browser session.
            </p>
          </div>
          <div className="mt-6 flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={() => onNavigate('new')}
              className="px-5 py-2.5 text-sm font-medium bg-[#3b281e] text-[#faf6f0] rounded-lg hover:bg-[#52392b] transition-colors whitespace-nowrap"
            >
              Launch Experiment
            </button>
            <button
              type="button"
              onClick={() => onNavigate('personas')}
              className="px-5 py-2.5 text-sm font-medium bg-transparent border border-[#cbb9a3] text-[#3b281e] rounded-lg hover:bg-[#f3ebe0] transition-colors whitespace-nowrap"
            >
              Explore Personas
            </button>
            <span className="text-xs text-[#7d6554] ml-1">
              Default engine: {aiConfigured ? `Gemini (${aiModel})` : 'Deterministic Fallback (API key unset)'}
            </span>
          </div>
        </div>
        <div className="lg:col-span-4 flex flex-col items-center justify-center bg-[#f6efe5] rounded-xl p-4">
          <LabRobot
            mood={analytics && analytics.totalRuns > 0 ? 'complete' : 'idle'}
            size="showcase"
            caption="Autonomous usability observer"
          />
        </div>
      </section>

      {error && <ErrorBanner message={error} onRetry={onRetry} />}

      {/* Primary Quantitative Metrics */}
      {analytics && (
        <>
          <section className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <MetricRowItem
              label="Total Experiment Runs"
              value={analytics.totalRuns}
              detail={`${analytics.realAiRuns} Gemini · ${analytics.hybridRuns ?? 0} Hybrid · ${analytics.fallbackRuns} Fallback`}
            />
            <MetricRowItem
              label="Completed / Mismatch / Task Failure"
              value={`${analytics.completedRuns} / ${analytics.taskMismatchRuns} / ${analytics.taskFailureRuns}`}
              detail={`${analytics.failedRuns} failed · ${analytics.blockedRuns} blocked · ${analytics.timedOutRuns} timed out`}
            />
            <MetricRowItem
              label="Avg Action Success Rate"
              value={analytics.totalRuns > 0 ? `${analytics.averageActionSuccessRate}%` : '—'}
              detail="Across finished browser runs"
            />
            <MetricRowItem
              label="Avg Usability Score"
              value={analytics.averageUsabilityScore > 0 ? `${analytics.averageUsabilityScore} / 100` : '—'}
              detail={`${analytics.totalDetectedIssues} genuine defect(s) · ${analytics.activePersonasCount} active personas`}
            />
          </section>

          {/* Honest Execution Mode & Research Eligibility Separation */}
          <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-[#6f5646] border-y border-[#e6dacb] py-3">
            <span>
              Gemini AI: <strong className="text-[#261a13] tabular-nums">{analytics.realAiRuns}</strong>
            </span>
            <span aria-hidden="true">·</span>
            <span>
              Hybrid: <strong className="text-[#6c5980] tabular-nums">{analytics.hybridRuns ?? 0}</strong>
            </span>
            <span aria-hidden="true">·</span>
            <span>
              Fallback: <strong className="text-[#261a13] tabular-nums">{analytics.fallbackRuns}</strong>
            </span>
            <span aria-hidden="true">·</span>
            <span>
              Eligible: <strong className="text-[#4a3528] tabular-nums">{analytics.eligibleRuns ?? 0}</strong>
            </span>
            <span aria-hidden="true">·</span>
            <span>
              Needs Review: <strong className="text-[#8c6a43] tabular-nums">{analytics.needsReviewRuns ?? 0}</strong>
            </span>
            <span aria-hidden="true">·</span>
            <span>
              Ineligible: <strong className="text-[#8c4a42] tabular-nums">{analytics.ineligibleRuns ?? 0}</strong>
            </span>
            <span aria-hidden="true">·</span>
            <span>
              Mismatches: <strong className="text-[#6c5980] tabular-nums">{analytics.taskMismatchRuns}</strong>
            </span>
            <span aria-hidden="true">·</span>
            <span>
              Access restrictions:{' '}
              <strong className="text-[#8c4a42] tabular-nums">{analytics.accessRestrictedRuns ?? 0}</strong>
            </span>
            <span aria-hidden="true">·</span>
            <span>
              Legacy excluded: <strong className="text-[#261a13] tabular-nums">{analytics.legacyExcludedRuns}</strong>
            </span>
          </div>

          {analytics.totalRuns === 0 ? (
            <EmptyState
              title="No stored experiments yet"
              description="Run your first autonomous usability test against any public website URL or the optional CampusConnect sandbox to populate live charts, heuristic evaluations, and comparison metrics."
              actionLabel="Create First Experiment"
              onAction={() => onNavigate('new')}
            />
          ) : (
            <>
              {/* Charts Row */}
              <section className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                <div className="lg:col-span-7 bg-[#fffdf9] border border-[#e2d5c4] rounded-xl p-6">
                  <h2 className="font-display text-2xl font-semibold text-[#261a13]">
                    Condition Comparison (E1 vs E2 vs E3)
                  </h2>
                  <p className="text-xs text-[#6f5646] mt-1 mb-5">
                    Action success rate and average usability score grouped by experimental condition.
                  </p>
                  <div className="h-[260px] w-full min-w-0">
                    <ResponsiveContainer width="100%" height="100%" minWidth={0} debounce={50}>
                      <BarChart data={analytics.conditionComparison} barGap={6}>
                        <CartesianGrid strokeDasharray="3 3" stroke="#eadfd1" vertical={false} />
                        <XAxis dataKey="condition" stroke="#6f5646" fontSize={12} tickLine={false} />
                        <YAxis domain={[0, 100]} stroke="#6f5646" fontSize={12} tickLine={false} />
                        <Tooltip
                          contentStyle={{
                            backgroundColor: '#fffdf9',
                            border: '1px solid #d8c7b0',
                            borderRadius: 8,
                            fontSize: 12,
                          }}
                        />
                        <Bar dataKey="avgActionSuccessRate" name="Action Success %" fill="#4a3528" radius={[4, 4, 0, 0]} />
                        <Bar dataKey="avgUsabilityScore" name="Usability Score" fill="#b08749" radius={[4, 4, 0, 0]} />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                </div>

                <div className="lg:col-span-5 bg-[#fffdf9] border border-[#e2d5c4] rounded-xl p-6">
                  <h2 className="font-display text-2xl font-semibold text-[#261a13]">
                    Experiment Outcome Distribution
                  </h2>
                  <p className="text-xs text-[#6f5646] mt-1 mb-5">
                    Verified final outcomes strictly from stored records.
                  </p>
                  <div className="h-[210px] w-full min-w-0">
                    <ResponsiveContainer width="100%" height="100%" minWidth={0} debounce={50}>
                      <PieChart>
                        <Pie
                          data={analytics.outcomeDistribution}
                          dataKey="value"
                          nameKey="name"
                          cx="50%"
                          cy="50%"
                          innerRadius={52}
                          outerRadius={82}
                          paddingAngle={2}
                        >
                          {analytics.outcomeDistribution.map((entry) => (
                            <Cell key={entry.key} fill={OUTCOME_COLORS[entry.key] || '#8c7a6b'} />
                          ))}
                        </Pie>
                        <Tooltip
                          contentStyle={{
                            backgroundColor: '#fffdf9',
                            border: '1px solid #d8c7b0',
                            borderRadius: 8,
                            fontSize: 12,
                          }}
                        />
                      </PieChart>
                    </ResponsiveContainer>
                  </div>
                  <div className="flex flex-wrap justify-center gap-x-4 gap-y-1 text-xs text-[#5a4335]">
                    {analytics.outcomeDistribution.map((d) => (
                      <span key={d.key} className="inline-flex items-center gap-1.5">
                        <span
                          className="w-2.5 h-2.5 rounded-sm"
                          style={{ backgroundColor: OUTCOME_COLORS[d.key] || '#8c7a6b' }}
                        />
                        {d.name}: <strong className="tabular-nums">{d.value}</strong>
                      </span>
                    ))}
                  </div>
                </div>
              </section>

              {/* Recent Experiments & Most Frequent Usability Issues */}
              <section className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                <div className="lg:col-span-7 bg-[#fffdf9] border border-[#e2d5c4] rounded-xl p-6 overflow-x-auto">
                  <div className="flex items-center justify-between mb-4">
                    <h2 className="font-display text-2xl font-semibold text-[#261a13]">Recent Experiments</h2>
                    <button
                      type="button"
                      onClick={() => onNavigate('history')}
                      className="text-xs font-medium text-[#6f4e37] hover:underline whitespace-nowrap"
                    >
                      View full history
                    </button>
                  </div>
                  <table className="w-full text-left text-xs min-w-[540px]">
                    <thead>
                      <tr className="border-b border-[#e5d9c9] text-[#6f5646]">
                        <th className="py-2.5 font-medium">Website &amp; Task</th>
                        <th className="py-2.5 font-medium">Cond.</th>
                        <th className="py-2.5 font-medium">Persona</th>
                        <th className="py-2.5 font-medium">Status</th>
                        <th className="py-2.5 font-medium text-right">Time</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#efe5d8]">
                      {analytics.recentExperiments.map((exp) => {
                        const meta = exp.canonical || deriveCanonicalExecutionMetadata(exp);
                        return (
                          <tr
                            key={exp.id}
                            onClick={() => onSelectExperiment(exp)}
                            className="hover:bg-[#f7f0e6] cursor-pointer transition-colors"
                          >
                            <td className="py-3 pr-3 max-w-[240px]">
                              <p className="font-medium text-[#261a13] truncate">{exp.websiteUrl}</p>
                              <p className="text-[#7d6554] truncate mt-0.5">
                                {meta.executionModeLabel} · {formatDateShort(exp.startedAt)}
                              </p>
                            </td>
                            <td className="py-3 font-mono text-[#4a3528]">{exp.condition}</td>
                            <td className="py-3 text-[#4a3528]">{exp.personaSnapshot.code}</td>
                            <td className="py-3">
                              <span className={getStatusTextClass(exp.status)}>{formatStatusLabel(exp.status)}</span>
                              <span className={`block text-[11px] mt-0.5 ${getEligibilityTextClass(meta.researchEligibility)}`}>
                                {meta.researchEligibilityLabel}
                              </span>
                              {exp.taskMismatch?.detected && (
                                <span className="block text-[11px] text-[#6c5980] mt-0.5">Mismatch</span>
                              )}
                            </td>
                            <td className="py-3 text-right font-mono tabular-nums text-[#5a4335]">
                              {formatDuration(exp.metrics.executionTimeMs)}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                <div className="lg:col-span-5 bg-[#fffdf9] border border-[#e2d5c4] rounded-xl p-6">
                  <h2 className="font-display text-2xl font-semibold text-[#261a13] mb-1">
                    Frequently Detected Issues
                  </h2>
                  <p className="text-xs text-[#6f5646] mb-4">
                    Aggregated strictly from evidence-backed heuristic evaluations.
                  </p>
                  {analytics.topIssues.length === 0 ? (
                    <p className="text-sm text-[#7d6554] py-8 text-center">
                      No usability issues have been logged across stored runs yet.
                    </p>
                  ) : (
                    <ul className="divide-y divide-[#efe5d8]">
                      {analytics.topIssues.slice(0, 5).map((issue, idx) => (
                        <li key={idx} className="py-3">
                          <div className="flex items-center justify-between gap-2 text-xs text-[#7d6554]">
                            <span>{issue.heuristicCategory}</span>
                            <span className="font-mono tabular-nums">
                              Sev {issue.severity} · {issue.count}x
                            </span>
                          </div>
                          <p className="mt-1 text-sm text-[#261a13] leading-snug">{issue.description}</p>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </section>
            </>
          )}
        </>
      )}
    </div>
  );
};
