import React from 'react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { AnalyticsSummary } from '../../shared/types.ts';
import { EmptyState, ErrorBanner, PageHeader, SkeletonBlock } from '../components/UIPrimitives.tsx';

interface AnalyticsPageProps {
  analytics: AnalyticsSummary | null;
  loading: boolean;
  error: string | null;
  onRetry: () => void;
  onNewExperiment: () => void;
}

const MODE_COLORS: Record<string, string> = {
  gemini: '#4a3528',
  hybrid: '#827196',
  fallback: '#b08749',
};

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

export const AnalyticsPage: React.FC<AnalyticsPageProps> = ({
  analytics,
  loading,
  error,
  onRetry,
  onNewExperiment,
}) => {
  if (loading && !analytics) {
    return (
      <div className="space-y-6">
        <SkeletonBlock className="h-24" />
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <SkeletonBlock className="h-72" />
          <SkeletonBlock className="h-72" />
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader
        kicker="Research Analytics"
        title="Quantitative Performance Telemetry"
        subtitle="All charts aggregate live SQLite records from your private browser session. Excluded legacy scripted runs never enter performance calculations."
        action={
          <button
            type="button"
            onClick={onRetry}
            className="px-4 py-2 text-xs font-medium bg-[#f3ebe0] border border-[#d8c7b0] text-[#3b281e] rounded-lg hover:bg-[#e9dccb] whitespace-nowrap"
          >
            Refresh Data
          </button>
        }
      />

      {error && <ErrorBanner message={error} onRetry={onRetry} />}

      {!analytics || analytics.totalRuns === 0 ? (
        <EmptyState
          title="Insufficient dataset for charts"
          description="Execute one or more usability experiments to visualize runs over time, persona effectiveness, heuristic issue frequency, severity distributions, and AI versus fallback usage."
          actionLabel="Launch Experiment"
          onAction={onNewExperiment}
        />
      ) : (
        <div className="space-y-6">
          {/* Task Failure vs Usability Defect Separation */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-[#f2edf7] border border-[#d6cde0] rounded-xl p-4">
              <p className="text-xs text-[#6c5980]">Task-Website Mismatches</p>
              <p className="text-2xl font-semibold tabular-nums text-[#261a13] mt-1">
                {analytics.taskMismatchRuns}
              </p>
              <p className="text-[11px] text-[#6c5980] mt-0.5">Not counted as usability defects</p>
            </div>
            <div className="bg-[#fffdf9] border border-[#e2d5c4] rounded-xl p-4">
              <p className="text-xs text-[#6f5646]">Task Failures (Non-Mismatch)</p>
              <p className="text-2xl font-semibold tabular-nums text-[#261a13] mt-1">
                {analytics.taskFailureRuns}
              </p>
              <p className="text-[11px] text-[#7d6554] mt-0.5">Incomplete, blocked, failed, stopped</p>
            </div>
            <div className="bg-[#fffdf9] border border-[#e2d5c4] rounded-xl p-4">
              <p className="text-xs text-[#6f5646]">Genuine Usability Defects</p>
              <p className="text-2xl font-semibold tabular-nums text-[#261a13] mt-1">
                {analytics.totalDetectedIssues}
              </p>
              <p className="text-[11px] text-[#7d6554] mt-0.5">Evidence-backed heuristic findings</p>
            </div>
            <div className="bg-[#fffdf9] border border-[#e2d5c4] rounded-xl p-4">
              <p className="text-xs text-[#6f5646]">Access Restrictions</p>
              <p className="text-2xl font-semibold tabular-nums text-[#8c4a42] mt-1">
                {analytics.accessRestrictedRuns ?? 0}
              </p>
              <p className="text-[11px] text-[#7d6554] mt-0.5">CAPTCHA, maintenance, HTTP, empty</p>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {/* 1. Runs over time */}
          <section className="bg-[#fffdf9] border border-[#e2d5c4] rounded-xl p-6">
            <h2 className="font-display text-2xl font-semibold text-[#261a13]">Experiment Runs Over Time</h2>
            <p className="text-xs text-[#6f5646] mt-1 mb-4">Daily total experiments and verified completions.</p>
            <div className="h-[240px] w-full min-w-0">
              <ResponsiveContainer width="100%" height="100%" minWidth={0} debounce={50}>
                <AreaChart data={analytics.runsOverTime}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#eadfd1" vertical={false} />
                  <XAxis dataKey="date" stroke="#6f5646" fontSize={11} tickLine={false} />
                  <YAxis allowDecimals={false} stroke="#6f5646" fontSize={11} tickLine={false} />
                  <Tooltip contentStyle={{ backgroundColor: '#fffdf9', border: '1px solid #d8c7b0', borderRadius: 8, fontSize: 12 }} />
                  <Area type="monotone" dataKey="runs" name="Total Runs" stroke="#4a3528" fill="#e9dccb" strokeWidth={2} />
                  <Area type="monotone" dataKey="completed" name="Completed" stroke="#827196" fill="#eee8f4" strokeWidth={2} />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          </section>

          {/* 2. E1 vs E2 vs E3 */}
          <section className="bg-[#fffdf9] border border-[#e2d5c4] rounded-xl p-6">
            <h2 className="font-display text-2xl font-semibold text-[#261a13]">E1 vs E2 vs E3 Performance</h2>
            <p className="text-xs text-[#6f5646] mt-1 mb-4">Completion rate and action success rate by condition.</p>
            <div className="h-[240px] w-full min-w-0">
              <ResponsiveContainer width="100%" height="100%" minWidth={0} debounce={50}>
                <BarChart data={analytics.conditionComparison}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#eadfd1" vertical={false} />
                  <XAxis dataKey="condition" stroke="#6f5646" fontSize={12} tickLine={false} />
                  <YAxis domain={[0, 100]} stroke="#6f5646" fontSize={11} tickLine={false} />
                  <Tooltip contentStyle={{ backgroundColor: '#fffdf9', border: '1px solid #d8c7b0', borderRadius: 8, fontSize: 12 }} />
                  <Legend wrapperStyle={{ fontSize: 12 }} />
                  <Bar dataKey="completionRate" name="Completion %" fill="#4a3528" radius={[4, 4, 0, 0]} />
                  <Bar dataKey="avgActionSuccessRate" name="Action Success %" fill="#b08749" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </section>

          {/* 3. Persona performance */}
          <section className="bg-[#fffdf9] border border-[#e2d5c4] rounded-xl p-6">
            <h2 className="font-display text-2xl font-semibold text-[#261a13]">Persona Performance</h2>
            <p className="text-xs text-[#6f5646] mt-1 mb-4">Pure Gemini eligible runs only — hybrid, fallback-only, and unverified runs are excluded.</p>
            <div className="h-[240px] w-full min-w-0">
              <ResponsiveContainer width="100%" height="100%" minWidth={0} debounce={50}>
                <BarChart data={analytics.personaPerformance}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#eadfd1" vertical={false} />
                  <XAxis dataKey="personaName" stroke="#6f5646" fontSize={11} tickLine={false} />
                  <YAxis domain={[0, 100]} stroke="#6f5646" fontSize={11} tickLine={false} />
                  <Tooltip contentStyle={{ backgroundColor: '#fffdf9', border: '1px solid #d8c7b0', borderRadius: 8, fontSize: 12 }} />
                  <Legend wrapperStyle={{ fontSize: 12 }} />
                  <Bar dataKey="avgActionSuccessRate" name="Action Success %" fill="#827196" radius={[4, 4, 0, 0]} />
                  <Bar dataKey="avgUsabilityScore" name="Usability Score" fill="#b08749" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </section>

          {/* 4. Heuristic issue frequency */}
          <section className="bg-[#fffdf9] border border-[#e2d5c4] rounded-xl p-6">
            <h2 className="font-display text-2xl font-semibold text-[#261a13]">Heuristic Issue Frequency</h2>
            <p className="text-xs text-[#6f5646] mt-1 mb-4">Count of evidence-backed issues across Nielsen’s 10 heuristics.</p>
            <div className="h-[240px] w-full min-w-0">
              <ResponsiveContainer width="100%" height="100%" minWidth={0} debounce={50}>
                <BarChart data={analytics.heuristicFrequency} layout="vertical" margin={{ left: 20 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#eadfd1" horizontal={false} />
                  <XAxis type="number" allowDecimals={false} stroke="#6f5646" fontSize={11} tickLine={false} />
                  <YAxis dataKey="shortName" type="category" width={95} stroke="#6f5646" fontSize={11} tickLine={false} />
                  <Tooltip contentStyle={{ backgroundColor: '#fffdf9', border: '1px solid #d8c7b0', borderRadius: 8, fontSize: 12 }} />
                  <Bar dataKey="count" name="Issues" fill="#4a3528" radius={[0, 4, 4, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </section>

          {/* 5. Task completion distribution */}
          <section className="bg-[#fffdf9] border border-[#e2d5c4] rounded-xl p-6">
            <h2 className="font-display text-2xl font-semibold text-[#261a13]">Outcome Distribution</h2>
            <p className="text-xs text-[#6f5646] mt-1 mb-4">Completed vs Task-Website Mismatch, incomplete, blocked, failed, timed out, and stopped.</p>
            <div className="h-[220px] w-full min-w-0">
              <ResponsiveContainer width="100%" height="100%" minWidth={0} debounce={50}>
                <PieChart>
                  <Pie
                    data={analytics.outcomeDistribution}
                    dataKey="value"
                    nameKey="name"
                    cx="50%"
                    cy="50%"
                    innerRadius={48}
                    outerRadius={80}
                    paddingAngle={2}
                  >
                    {analytics.outcomeDistribution.map((entry) => (
                      <Cell key={entry.key} fill={OUTCOME_COLORS[entry.key] || '#8c7a6b'} />
                    ))}
                  </Pie>
                  <Tooltip contentStyle={{ backgroundColor: '#fffdf9', border: '1px solid #d8c7b0', borderRadius: 8, fontSize: 12 }} />
                  <Legend wrapperStyle={{ fontSize: 12 }} />
                </PieChart>
              </ResponsiveContainer>
            </div>
          </section>

          {/* 6. Severity distribution */}
          <section className="bg-[#fffdf9] border border-[#e2d5c4] rounded-xl p-6">
            <h2 className="font-display text-2xl font-semibold text-[#261a13]">Severity Distribution (0–4)</h2>
            <p className="text-xs text-[#6f5646] mt-1 mb-4">Genuine website usability defects only — Task-Website Mismatches are excluded.</p>
            <div className="h-[220px] w-full min-w-0">
              <ResponsiveContainer width="100%" height="100%" minWidth={0} debounce={50}>
                <BarChart data={analytics.severityDistribution}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#eadfd1" vertical={false} />
                  <XAxis dataKey="label" stroke="#6f5646" fontSize={11} tickLine={false} />
                  <YAxis allowDecimals={false} stroke="#6f5646" fontSize={11} tickLine={false} />
                  <Tooltip contentStyle={{ backgroundColor: '#fffdf9', border: '1px solid #d8c7b0', borderRadius: 8, fontSize: 12 }} />
                  <Bar dataKey="count" name="Defects" fill="#8c4a42" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </section>

          {/* 7. Execution Mode & Research Eligibility */}
          <section className="bg-[#fffdf9] border border-[#e2d5c4] rounded-xl p-6 lg:col-span-2 grid grid-cols-1 md:grid-cols-2 gap-6 items-center">
            <div>
              <h2 className="font-display text-2xl font-semibold text-[#261a13]">Execution Modes &amp; Research Eligibility</h2>
              <p className="text-xs text-[#6f5646] mt-1 leading-relaxed">
                Synthetic User Lab strictly separates pure Gemini AI, Hybrid Gemini + Fallback, and Deterministic Fallback runs.
                Only completed pure Gemini runs with verified Gemini AI evaluation and condition-specific verification qualify as Eligible.
              </p>
              <dl className="mt-5 grid grid-cols-3 gap-3 text-xs">
                <div className="bg-[#faf6f0] border border-[#e6dacb] rounded-lg p-3">
                  <dt className="text-[#6f5646]">Gemini AI</dt>
                  <dd className="text-xl font-semibold tabular-nums text-[#261a13] mt-1">{analytics.realAiRuns}</dd>
                </div>
                <div className="bg-[#f2edf7] border border-[#d6cde0] rounded-lg p-3">
                  <dt className="text-[#6c5980]">Hybrid</dt>
                  <dd className="text-xl font-semibold tabular-nums text-[#261a13] mt-1">{analytics.hybridRuns ?? 0}</dd>
                </div>
                <div className="bg-[#faf6f0] border border-[#e6dacb] rounded-lg p-3">
                  <dt className="text-[#6f5646]">Fallback</dt>
                  <dd className="text-xl font-semibold tabular-nums text-[#261a13] mt-1">{analytics.fallbackRuns}</dd>
                </div>
                <div className="bg-[#faf6f0] border border-[#e6dacb] rounded-lg p-3">
                  <dt className="text-[#4a3528]">Eligible</dt>
                  <dd className="text-xl font-semibold tabular-nums text-[#4a3528] mt-1">{analytics.eligibleRuns ?? 0}</dd>
                </div>
                <div className="bg-[#faf6f0] border border-[#e6dacb] rounded-lg p-3">
                  <dt className="text-[#8c6a43]">Needs Review</dt>
                  <dd className="text-xl font-semibold tabular-nums text-[#8c6a43] mt-1">{analytics.needsReviewRuns ?? 0}</dd>
                </div>
                <div className="bg-[#f5e6e4] border border-[#dfc0bb] rounded-lg p-3">
                  <dt className="text-[#8c4a42]">Ineligible</dt>
                  <dd className="text-xl font-semibold tabular-nums text-[#8c4a42] mt-1">{analytics.ineligibleRuns ?? 0}</dd>
                </div>
                <div className="bg-[#faf6f0] border border-[#e6dacb] rounded-lg p-3">
                  <dt className="text-[#4a3528]">Gemini Eval</dt>
                  <dd className="text-xl font-semibold tabular-nums text-[#4a3528] mt-1">{analytics.geminiEvalRuns ?? 0}</dd>
                </div>
                <div className="bg-[#faf6f0] border border-[#e6dacb] rounded-lg p-3">
                  <dt className="text-[#8c6a43]">Fallback Eval</dt>
                  <dd className="text-xl font-semibold tabular-nums text-[#8c6a43] mt-1">{analytics.fallbackEvalRuns ?? 0}</dd>
                </div>
                <div className="bg-[#faf6f0] border border-[#e6dacb] rounded-lg p-3">
                  <dt className="text-[#6f5646]">Eval Unavailable</dt>
                  <dd className="text-xl font-semibold tabular-nums text-[#6f5646] mt-1">{analytics.unavailableEvalRuns ?? 0}</dd>
                </div>
              </dl>
            </div>
            <div className="h-[200px] w-full min-w-0">
              <ResponsiveContainer width="100%" height="100%" minWidth={0} debounce={50}>
                <PieChart>
                  <Pie
                    data={analytics.executionModeDistribution}
                    dataKey="value"
                    nameKey="name"
                    cx="50%"
                    cy="50%"
                    innerRadius={45}
                    outerRadius={75}
                    paddingAngle={3}
                  >
                    {analytics.executionModeDistribution.map((entry) => (
                      <Cell key={entry.key} fill={MODE_COLORS[entry.key] || '#8c7a6b'} />
                    ))}
                  </Pie>
                  <Tooltip contentStyle={{ backgroundColor: '#fffdf9', border: '1px solid #d8c7b0', borderRadius: 8, fontSize: 12 }} />
                  <Legend wrapperStyle={{ fontSize: 12 }} />
                </PieChart>
              </ResponsiveContainer>
            </div>
          </section>
          </div>
        </div>
      )}
    </div>
  );
};
