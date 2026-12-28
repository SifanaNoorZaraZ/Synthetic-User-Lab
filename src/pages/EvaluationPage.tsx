import React from 'react';
import {
  HEURISTICS,
  SEVERITY_LABELS,
  type ExperimentRecord,
} from '../../shared/types.ts';
import { deriveCanonicalExecutionMetadata } from '../../shared/executionMetadata.ts';
import {
  EmptyState,
  PageHeader,
  formatStatusLabel,
  getEligibilityTextClass,
} from '../components/UIPrimitives.tsx';

interface EvaluationPageProps {
  experiments: ExperimentRecord[];
  selectedExperiment: ExperimentRecord | null;
  onSelectExperimentId: (id: string) => void;
  onOpenReport: (id: string) => void;
  onNewExperiment: () => void;
}

export const EvaluationPage: React.FC<EvaluationPageProps> = ({
  experiments,
  selectedExperiment,
  onSelectExperimentId,
  onOpenReport,
  onNewExperiment,
}) => {
  const finished = experiments.filter((e) => e.status !== 'running' && e.status !== 'queued');

  if (finished.length === 0) {
    return (
      <div className="space-y-6">
        <PageHeader
          kicker="Usability Evaluation"
          title="Nielsen’s 10 Heuristics Audit"
          subtitle="Every completed or stopped experiment is audited strictly against recorded browser actions, error messages, and visible DOM observations."
        />
        <EmptyState
          title="No evaluated experiments yet"
          description="Run an autonomous usability test to generate evidence-based heuristic scores and a categorized usability issue log."
          actionLabel="Launch Experiment"
          onAction={onNewExperiment}
        />
      </div>
    );
  }

  const active = selectedExperiment || finished[0];
  const meta = active.canonical || deriveCanonicalExecutionMetadata(active);
  const mismatch = active.taskMismatch?.detected ? active.taskMismatch : null;
  const restriction = active.accessRestriction || null;
  const genuineIssues = active.issues.filter((i) => i.classification !== 'task_website_mismatch');
  const excludedCount = active.metrics.excludedMismatchCount ?? (mismatch ? 1 : 0);
  const hasAllUnscoredNotes =
    active.heuristicScores.length > 0 &&
    active.heuristicScores.every((s) => s.score === 0 && /not scored|insufficient/i.test(s.notes));
  const isUnscoredBlocked =
    (Boolean(restriction) && genuineIssues.length === 0) ||
    meta.evaluationSource === 'not_scored' ||
    hasAllUnscoredNotes;

  return (
    <div className="space-y-6">
      <PageHeader
        kicker="Usability Evaluation"
        title="Evidence-Based Heuristic Audit"
        subtitle="Scores and website usability defects are derived strictly from recorded browser evidence. Task-domain mismatches are preserved separately and excluded from defect counts and severity averages."
        action={
          <div className="flex items-center gap-2">
            <select
              aria-label="Select experiment"
              value={active.id}
              onChange={(e) => onSelectExperimentId(e.target.value)}
              className="px-3 py-2 text-xs bg-[#fffdf9] border border-[#d8c7b0] rounded-lg max-w-[260px]"
            >
              {finished.map((exp) => (
                <option key={exp.id} value={exp.id}>
                  {exp.condition} · {exp.personaSnapshot.code} · {exp.websiteUrl.slice(0, 32)}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={() => onOpenReport(active.id)}
              className="px-4 py-2 text-xs font-medium bg-[#3b281e] text-[#faf6f0] rounded-lg hover:bg-[#52392b] whitespace-nowrap"
            >
              Open Report
            </button>
          </div>
        }
      />

      {/* Experiment Context */}
      <div className="bg-[#f4ece2] border border-[#e2d5c4] rounded-xl px-5 py-3.5 flex flex-wrap items-center gap-x-5 gap-y-1 text-xs text-[#4a3528]">
        <span>
          <strong className="text-[#261a13]">{active.websiteUrl}</strong>
        </span>
        <span aria-hidden="true">·</span>
        <span>{active.condition}</span>
        <span aria-hidden="true">·</span>
        <span>
          {active.personaSnapshot.code} ({active.personaSnapshot.name})
        </span>
        <span aria-hidden="true">·</span>
        <span>Execution Mode: {meta.executionModeLabel}</span>
        <span aria-hidden="true">·</span>
        <span>Task Status: {formatStatusLabel(active.status)}</span>
        <span aria-hidden="true">·</span>
        <span>Evaluation Source: {meta.evaluationSourceLabel}</span>
        <span aria-hidden="true">·</span>
        <span className={getEligibilityTextClass(meta.researchEligibility)}>
          Research Eligibility: {meta.researchEligibilityLabel}
        </span>
        {mismatch && (
          <>
            <span aria-hidden="true">·</span>
            <span className="font-medium text-[#6c5980]">Task-Website Mismatch</span>
          </>
        )}
        <span aria-hidden="true">·</span>
        <span className="font-mono tabular-nums font-semibold text-[#261a13]">
          Usability Score: {isUnscoredBlocked ? 'Not scored' : `${active.metrics.usabilityScore}/100`}
        </span>
        <span aria-hidden="true">·</span>
        <span className="font-mono tabular-nums text-[#4a3528]">
          Avg Severity (Defects): {active.metrics.averageSeverity}/4
        </span>
      </div>

      {/* Explicit Evaluation Provenance & Fallback / Hybrid Notice */}
      {(meta.executionMode !== 'gemini' || meta.evaluationSource !== 'gemini') && (
        <div className="bg-[#f4ece2] border border-[#d8c7b0] rounded-xl px-5 py-3 text-xs text-[#4a3528] space-y-1">
          <p>
            <strong className="text-[#261a13]">Execution Mode: {meta.executionModeLabel}</strong>
            {' · '}
            <strong className="text-[#261a13]">Task Status: {formatStatusLabel(active.status)}</strong>
            {' · '}
            <strong className="text-[#261a13]">Evaluation Source: {meta.evaluationSourceLabel}</strong>
            {' · '}
            <strong className={getEligibilityTextClass(meta.researchEligibility)}>
              Research Eligibility: {meta.researchEligibilityLabel}
            </strong>
          </p>
          <p>{meta.researchEligibilityReason}</p>
          {meta.fallbackReason && (
            <p className="text-[#5a4335]">
              <strong>Upstream ({meta.fallbackCategoryLabel}):</strong> {meta.fallbackReason}
              {active.status !== 'completed' && active.stopReason ? ` · Stop reason: ${active.stopReason}` : ''}
            </p>
          )}
        </div>
      )}

      {/* Canonical Execution & Persona Trace */}
      <div className="bg-[#f9f4ec] border border-[#e2d5c4] rounded-xl px-5 py-3 text-xs text-[#4a3528] flex flex-wrap gap-x-5 gap-y-1">
        <span>
          <strong className="text-[#261a13]">Gemini / Fallback Actions:</strong> {meta.geminiActions} / {meta.fallbackActions}
        </span>
        <span>
          <strong className="text-[#261a13]">API Calls (ok/fail/total):</strong> {meta.apiCallsSucceeded}/{meta.apiCallsFailed}/{meta.apiCallsAttempted} ({meta.lastApiStatus}
          {meta.retryWindow ? `, retry: ${meta.retryWindow}` : ''})
        </span>
        <span>
          <strong className="text-[#261a13]">Persona Instructions Sent:</strong> {meta.personaInstructionsSentLabel}
        </span>
        <span>
          <strong className="text-[#261a13]">Persona Behavior Verified:</strong> {meta.personaBehaviorVerifiedLabel}
        </span>
        <span>
          <strong className="text-[#261a13]">Information Extraction:</strong> {meta.informationExtractionStatusLabel}
        </span>
        <span>
          <strong className="text-[#261a13]">Evidence Verification:</strong> {meta.evidenceVerificationStatusLabel}
        </span>
        <span>
          <strong className="text-[#261a13]">E3 Constraints:</strong> {meta.e3ConstraintsLabel}
        </span>
        {meta.taskIntent && (
          <span>
            <strong className="text-[#261a13]">Intent:</strong> {meta.taskIntent.replace(/_/g, ' ')}
          </span>
        )}
        {meta.observedProductsCount > 0 && (
          <span>
            <strong className="text-[#261a13]">Products Inspected:</strong> {meta.observedProductsCount}
          </span>
        )}
        <span>
          <strong className="text-[#261a13]">CAPTCHA Detected By:</strong> {meta.captchaDetectedBy || 'none'}
        </span>
        {meta.avgGeminiLatencyMs != null && (
          <span>
            <strong className="text-[#261a13]">Avg Latency:</strong> {meta.avgGeminiLatencyMs}ms
          </span>
        )}
      </div>

      {/* Distinct Access Restriction Observation */}
      {restriction && (
        <section className="bg-[#f5e6e4] border border-[#dfc0bb] rounded-xl p-6 space-y-2.5">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <div>
              <p className="text-[11px] font-medium uppercase tracking-[0.06em] text-[#8c4a42]">
                Experiment Observation · Excluded from Website Defect Scoring
              </p>
              <h2 className="font-display text-2xl font-semibold text-[#261a13] mt-0.5">
                {restriction.label}
              </h2>
            </div>
            <span className="text-xs font-mono text-[#8c4a42]">
              HTTP {restriction.httpStatus ?? 'unknown'} · Not a Nielsen violation
            </span>
          </div>
          <p className="text-sm text-[#4a2621] leading-relaxed">{restriction.reason}</p>
          <p className="text-xs text-[#5d2e28]">
            <strong className="text-[#261a13]">Evidence:</strong> {restriction.evidence}
          </p>
        </section>
      )}

      {/* Distinct Task-Website Mismatch Observation */}
      {mismatch && (
        <section className="bg-[#f2edf7] border border-[#d6cde0] rounded-xl p-6 space-y-3">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <div>
              <p className="text-[11px] font-medium uppercase tracking-[0.06em] text-[#6c5980]">
                Experiment Observation · Excluded from Website Defect Scoring
              </p>
              <h2 className="font-display text-2xl font-semibold text-[#261a13] mt-0.5">
                {mismatch.classification}
              </h2>
            </div>
            <span className="text-xs font-mono text-[#6c5980]">
              Not a Nielsen heuristic violation
            </span>
          </div>
          <p className="text-sm text-[#3b281e] leading-relaxed">{mismatch.reason}</p>
          {(mismatch.websiteDomainType || mismatch.requestedTaskDomain) && (
            <dl className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs bg-[#faf7fc] border border-[#e3dceb] rounded-lg p-4">
              <div>
                <dt className="text-[#6c5980]">Target Website Domain</dt>
                <dd className="font-medium text-[#261a13] mt-0.5">
                  {mismatch.websiteDomainType || 'Observed website domain'}
                </dd>
              </div>
              <div>
                <dt className="text-[#6c5980]">Requested Task Domain</dt>
                <dd className="font-medium text-[#261a13] mt-0.5">
                  {mismatch.requestedTaskDomain || 'Assigned task workflow'}
                </dd>
              </div>
            </dl>
          )}
          <div className="text-xs text-[#5a4335] space-y-1">
            <p>
              <strong className="text-[#261a13]">Evidence:</strong> {mismatch.evidence}
            </p>
            <p className="text-[#6c5980]">
              Target website usability defect counts, average severity, and heuristic penalties exclude this mismatch so {active.websiteUrl} is not penalized for unrelated task requirements.
            </p>
          </div>
        </section>
      )}

      {/* Severity Legend */}
      <div className="flex flex-wrap gap-x-5 gap-y-1 text-xs text-[#6f5646]">
        {([0, 1, 2, 3, 4] as const).map((lvl) => (
          <span key={lvl}>
            <strong className="font-mono text-[#261a13]">{lvl}</strong> — {SEVERITY_LABELS[lvl]}
          </span>
        ))}
      </div>

      {/* 10 Heuristics Score Grid */}
      <section className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {HEURISTICS.map((h) => {
          const scoreRow = active.heuristicScores.find((s) => s.heuristicId === h.id);
          const score = scoreRow ? scoreRow.score : 0;
          return (
            <div key={h.id} className="bg-[#fffdf9] border border-[#e2d5c4] rounded-xl p-5">
              <div className="flex items-baseline justify-between gap-3">
                <h3 className="text-sm font-semibold text-[#261a13]">
                  {h.id}. {h.name}
                </h3>
                <span className="font-mono tabular-nums text-sm font-semibold text-[#4a3528]">
                  {isUnscoredBlocked ? 'Not scored' : scoreRow ? `${score}/100` : '—'}
                </span>
              </div>
              <div className="mt-2.5 h-1.5 bg-[#efe5d8] rounded-full overflow-hidden">
                <div
                  className="h-full rounded-full transition-all"
                  style={{
                    width: `${isUnscoredBlocked ? 0 : score}%`,
                    backgroundColor: score >= 75 ? '#4a3528' : score >= 55 ? '#b08749' : '#8c4a42',
                  }}
                />
              </div>
              <p className="mt-2 text-xs text-[#6f5646] leading-relaxed">
                {scoreRow ? scoreRow.notes : h.description}
              </p>
            </div>
          );
        })}
      </section>

      {/* Genuine Website Usability Defects Table */}
      <section className="bg-[#fffdf9] border border-[#e2d5c4] rounded-xl p-6 overflow-x-auto">
        <div className="flex flex-wrap items-baseline justify-between gap-2 mb-4">
          <h2 className="font-display text-2xl font-semibold text-[#261a13]">
            Website Usability Defects ({genuineIssues.length})
          </h2>
          {excludedCount > 0 && (
            <span className="text-xs text-[#6c5980]">
              {excludedCount} Task-Website Mismatch observation(s) excluded from defect count and severity
            </span>
          )}
        </div>
        {genuineIssues.length === 0 ? (
          <p className="text-sm text-[#6f5646] py-6">
            {mismatch
              ? 'No genuine website usability defects were observed during this session. The incomplete task was caused by a Task-Website Mismatch recorded above.'
              : 'No usability problems with supporting browser evidence were recorded for this session.'}
          </p>
        ) : (
          <table className="w-full text-left text-xs min-w-[820px]">
            <thead>
              <tr className="border-b border-[#e2d5c4] text-[#6f5646]">
                <th className="py-2.5 pr-3 font-medium">ID</th>
                <th className="py-2.5 pr-3 font-medium">Heuristic</th>
                <th className="py-2.5 pr-3 font-medium">Severity</th>
                <th className="py-2.5 pr-3 font-medium">Problem &amp; Evidence</th>
                <th className="py-2.5 pr-3 font-medium">Affected</th>
                <th className="py-2.5 font-medium">Suggested Fix</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#efe5d8] align-top">
              {genuineIssues.map((issue, idx) => (
                <tr key={`${issue.issueCode}-${idx}`}>
                  <td className="py-3.5 pr-3 font-mono text-[#4a3528] whitespace-nowrap">{issue.issueCode}</td>
                  <td className="py-3.5 pr-3 font-medium text-[#261a13] max-w-[140px]">{issue.heuristicCategory}</td>
                  <td className="py-3.5 pr-3 whitespace-nowrap font-mono">
                    <span className={issue.severity >= 3 ? 'text-[#8c4a42] font-semibold' : 'text-[#5a4335]'}>
                      {issue.severity} ({SEVERITY_LABELS[issue.severity].split(' ')[0]})
                    </span>
                  </td>
                  <td className="py-3.5 pr-3 max-w-[290px]">
                    <p className="text-[#261a13] font-medium">{issue.description}</p>
                    <p className="text-[#6f5646] mt-1">Evidence: {issue.evidence}</p>
                    <p className="text-[#7d6554] mt-0.5">Impact: {issue.userImpact}</p>
                    {issue.screenshotRef && (
                      <img
                        src={issue.screenshotRef}
                        alt={`Screenshot evidence for ${issue.issueCode}`}
                        className="mt-2 w-36 h-20 object-cover rounded-md border border-[#e2d5c4]"
                      />
                    )}
                  </td>
                  <td className="py-3.5 pr-3 text-[#4a3528] max-w-[120px]">{issue.affectedElement}</td>
                  <td className="py-3.5 text-[#4a3528] max-w-[220px]">{issue.suggestedImprovement}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </div>
  );
};
