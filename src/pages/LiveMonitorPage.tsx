import React, { useEffect, useState } from 'react';
import { Square, FileText } from 'lucide-react';
import type { ExecutionPhase, ExperimentRecord } from '../../shared/types.ts';
import { deriveCanonicalExecutionMetadata } from '../../shared/executionMetadata.ts';
import { LabRobot, type RobotMood } from '../components/LabRobot.tsx';
import {
  EmptyState,
  PageHeader,
  formatDateShort,
  formatDuration,
  formatStatusLabel,
  getEligibilityTextClass,
  getStatusTextClass,
} from '../components/UIPrimitives.tsx';

interface LiveMonitorPageProps {
  experiment: ExperimentRecord | null;
  streamStatus: 'live' | 'polling' | 'idle';
  onStop: (id: string) => void;
  onOpenReport: (id: string) => void;
  onOpenEvaluation: (id: string) => void;
  onNewExperiment: () => void;
}

function formatPhaseLabel(phase: ExecutionPhase): string {
  switch (phase) {
    case 'launching':
      return 'Launching browser';
    case 'navigating':
      return 'Navigating to target';
    case 'readiness_check':
      return 'Checking page readiness';
    case 'observing':
      return 'Observing page DOM';
    case 'awaiting_gemini':
      return 'Awaiting AI decision';
    case 'executing_action':
      return 'Executing action';
    case 'evaluating':
      return 'Evaluating heuristics';
    case 'completed':
      return 'Completed';
    case 'stopped':
      return 'Stopped';
    case 'failed':
      return 'Ended with error';
    default:
      return phase;
  }
}

export const LiveMonitorPage: React.FC<LiveMonitorPageProps> = ({
  experiment,
  streamStatus,
  onStop,
  onOpenReport,
  onOpenEvaluation,
  onNewExperiment,
}) => {
  const [nowMs, setNowMs] = useState(() => Date.now());
  const isExpRunning = experiment?.status === 'running' || experiment?.status === 'queued';

  useEffect(() => {
    if (!isExpRunning) return;
    const timer = window.setInterval(() => setNowMs(Date.now()), 500);
    return () => window.clearInterval(timer);
  }, [isExpRunning]);

  if (!experiment) {
    return (
      <div className="space-y-6">
        <PageHeader
          kicker="Live Experiment Monitor"
          title="No Active Browser Session"
          subtitle="Start an autonomous experiment or open a recorded run from Experiment History to inspect its browser timeline, screenshots, and heuristic observations."
        />
        <EmptyState
          title="Monitor waiting for an experiment"
          description="Every step executed by Playwright Chromium appears here in real time with its screenshot evidence, reasoning summary, and execution mode."
          actionLabel="Launch Experiment"
          onAction={onNewExperiment}
        />
      </div>
    );
  }

  const meta = experiment.canonical || deriveCanonicalExecutionMetadata(experiment);
  const isRunning = experiment.status === 'running' || experiment.status === 'queued';
  const liveProgress = experiment.executionTrace?.liveProgress || null;
  const startedAtMs = Date.parse(experiment.startedAt);
  const liveElapsedMs = isRunning && Number.isFinite(startedAtMs)
    ? Math.max(experiment.metrics.executionTimeMs, liveProgress?.totalElapsedMs ?? 0, nowMs - startedAtMs)
    : experiment.metrics.executionTimeMs;
  const phaseUpdatedAtMs = liveProgress?.lastUpdatedAt ? Date.parse(liveProgress.lastUpdatedAt) : NaN;
  const phaseIdleMs = isRunning && Number.isFinite(phaseUpdatedAtMs) ? Math.max(0, nowMs - phaseUpdatedAtMs) : 0;
  const isSlowPhase = isRunning && phaseIdleMs >= 8000 && phaseIdleMs < 25000;
  const isPossiblyStuck = isRunning && phaseIdleMs >= 25000;
  const latestAction = experiment.actions[experiment.actions.length - 1];
  const latestScreenshot =
    [...experiment.actions].reverse().find((a) => Boolean(a.screenshotRef))?.screenshotRef ||
    experiment.finalScreenshotRef ||
    null;

  const robotMood: RobotMood = isRunning
    ? latestAction?.status === 'failed'
      ? 'warning'
      : 'acting'
    : experiment.status === 'completed'
      ? 'complete'
      : experiment.status === 'blocked' || experiment.status === 'failed' || experiment.status === 'timed_out'
        ? 'warning'
        : 'idle';

  return (
    <div className="space-y-6">
      <PageHeader
        kicker={`Experiment ${experiment.id}`}
        title={isRunning ? 'Live Autonomous Execution' : `Session ${formatStatusLabel(experiment.status)}`}
        subtitle={experiment.taskDescription}
        action={
          <div className="flex items-center gap-2">
            {isRunning ? (
              <button
                type="button"
                onClick={() => onStop(experiment.id)}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium bg-[#8c4a42] text-[#faf6f0] rounded-lg hover:bg-[#733b35] transition-colors whitespace-nowrap"
              >
                <Square className="w-3.5 h-3.5" />
                Stop Run
              </button>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => onOpenEvaluation(experiment.id)}
                  className="px-4 py-2 text-xs font-medium bg-[#f3ebe0] border border-[#d8c7b0] text-[#3b281e] rounded-lg hover:bg-[#e9dccb] transition-colors whitespace-nowrap"
                >
                  Heuristic Evaluation
                </button>
                <button
                  type="button"
                  onClick={() => onOpenReport(experiment.id)}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium bg-[#3b281e] text-[#faf6f0] rounded-lg hover:bg-[#52392b] transition-colors whitespace-nowrap"
                >
                  <FileText className="w-3.5 h-3.5" />
                  Open Report
                </button>
              </>
            )}
          </div>
        }
      />

      {/* Context Metadata Strip — four independent status fields */}
      <div className="grid grid-cols-2 lg:grid-cols-6 gap-3 bg-[#fffdf9] border border-[#e2d5c4] rounded-xl p-4 text-xs">
        <div className="col-span-2 lg:col-span-1 min-w-0">
          <p className="text-[#7d6554]">Website</p>
          <p className="mt-0.5 font-medium text-[#261a13] truncate">{experiment.websiteUrl}</p>
        </div>
        <div>
          <p className="text-[#7d6554]">Condition / Persona</p>
          <p className="mt-0.5 font-medium text-[#261a13]">
            {experiment.condition} · {experiment.personaSnapshot.code}
          </p>
        </div>
        <div>
          <p className="text-[#7d6554]">Execution Mode</p>
          <p className="mt-0.5 font-medium text-[#261a13]">{meta.executionModeLabel}</p>
        </div>
        <div>
          <p className="text-[#7d6554]">Task Status</p>
          <p className={`mt-0.5 ${getStatusTextClass(experiment.status)}`}>
            {formatStatusLabel(experiment.status)}
            {isRunning ? ` (${streamStatus === 'live' ? 'SSE Live' : 'Polling'})` : ''}
          </p>
        </div>
        <div>
          <p className="text-[#7d6554]">Evaluation Source</p>
          <p className="mt-0.5 font-medium text-[#261a13]">{meta.evaluationSourceLabel}</p>
        </div>
        <div>
          <p className="text-[#7d6554]">Research Eligibility</p>
          <p className={`mt-0.5 ${getEligibilityTextClass(meta.researchEligibility)}`}>
            {meta.researchEligibilityLabel}
          </p>
        </div>
      </div>

      {/* Live Execution Phase & Timing Breakdown */}
      {(liveProgress || isRunning) && (
        <section
          aria-label="Execution Timing Breakdown"
          className="bg-[#fffdf9] border border-[#e2d5c4] rounded-xl px-5 py-3.5 text-xs space-y-2.5"
        >
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-1 min-w-0">
              <span className="font-semibold text-[#261a13]">
                {isRunning
                  ? `Step ${liveProgress?.currentStep || Math.max(1, experiment.actions.length)}: ${liveProgress ? formatPhaseLabel(liveProgress.currentPhase) : 'Starting session'}`
                  : 'Execution Timing Breakdown'}
              </span>
              {liveProgress?.currentAction && isRunning && (
                <span className="text-[#6f5646] truncate max-w-[380px]">
                  {liveProgress.currentAction}
                </span>
              )}
              {isSlowPhase && (
                <span className="text-[#8c6a43] font-medium">
                  Active — waiting {(phaseIdleMs / 1000).toFixed(0)}s on current phase
                </span>
              )}
              {isPossiblyStuck && (
                <span className="text-[#8c4a42] font-semibold">
                  No phase update for {(phaseIdleMs / 1000).toFixed(0)}s — check target response or stop run
                </span>
              )}
            </div>
            {liveProgress && (
              <span className="font-mono tabular-nums text-[#6f5646] whitespace-nowrap">
                Nav: {liveProgress.navigationSucceeded === true ? 'succeeded' : liveProgress.navigationSucceeded === false ? 'failed' : 'pending'}
                {liveProgress.navigationSucceeded !== null && (
                  <>
                    {' · '}
                    Ready: {liveProgress.pageReady === true ? 'yes' : liveProgress.readinessTimedOut ? 'timed out' : liveProgress.pageReady === false ? 'no' : 'checking'}
                  </>
                )}
                {liveProgress.readinessStrategy && liveProgress.readinessStrategy !== 'unknown' && (
                  <> · {liveProgress.readinessStrategy.replace('_', ' ')}</>
                )}
              </span>
            )}
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-3 pt-2 border-t border-[#efe5d8]">
            <div>
              <p className="text-[#7d6554]">Launch</p>
              <p className="mt-0.5 font-mono tabular-nums font-medium text-[#261a13]">
                {liveProgress?.browserLaunchDurationMs != null
                  ? `${formatDuration(liveProgress.browserLaunchDurationMs)}${liveProgress.browserReused ? ' (warm)' : ''}`
                  : '—'}
              </p>
            </div>
            <div>
              <p className="text-[#7d6554]">Navigation</p>
              <p className="mt-0.5 font-mono tabular-nums font-medium text-[#261a13]">
                {liveProgress?.navigationDurationMs != null ? formatDuration(liveProgress.navigationDurationMs) : '—'}
              </p>
            </div>
            <div>
              <p className="text-[#7d6554]">Readiness</p>
              <p className="mt-0.5 font-mono tabular-nums font-medium text-[#261a13]">
                {liveProgress?.readinessDurationMs != null ? formatDuration(liveProgress.readinessDurationMs) : '—'}
              </p>
            </div>
            <div>
              <p className="text-[#7d6554]">Observation</p>
              <p className="mt-0.5 font-mono tabular-nums font-medium text-[#261a13]">
                {liveProgress && liveProgress.cumulativeObservationMs > 0
                  ? formatDuration(liveProgress.cumulativeObservationMs)
                  : liveProgress?.observationDurationMs != null
                    ? formatDuration(liveProgress.observationDurationMs)
                    : '—'}
              </p>
            </div>
            <div>
              <p className="text-[#7d6554]">Gemini AI</p>
              <p className="mt-0.5 font-mono tabular-nums font-medium text-[#261a13]">
                {liveProgress && liveProgress.cumulativeGeminiMs > 0
                  ? formatDuration(liveProgress.cumulativeGeminiMs)
                  : liveProgress?.geminiDurationMs != null && liveProgress.geminiDurationMs > 0
                    ? formatDuration(liveProgress.geminiDurationMs)
                    : '—'}
              </p>
            </div>
            <div>
              <p className="text-[#7d6554]">Action Exec</p>
              <p className="mt-0.5 font-mono tabular-nums font-medium text-[#261a13]">
                {liveProgress && liveProgress.cumulativeActionExecutionMs > 0
                  ? formatDuration(liveProgress.cumulativeActionExecutionMs)
                  : liveProgress?.actionExecutionDurationMs != null
                    ? formatDuration(liveProgress.actionExecutionDurationMs)
                    : '—'}
              </p>
            </div>
            <div>
              <p className="text-[#7d6554]">Verification</p>
              <p className="mt-0.5 font-mono tabular-nums font-medium text-[#261a13]">
                {liveProgress && liveProgress.cumulativeVerificationMs > 0
                  ? formatDuration(liveProgress.cumulativeVerificationMs)
                  : liveProgress?.verificationDurationMs != null
                    ? formatDuration(liveProgress.verificationDurationMs)
                    : '—'}
              </p>
            </div>
            <div>
              <p className="text-[#7d6554]">Total Elapsed</p>
              <p className="mt-0.5 font-mono tabular-nums font-semibold text-[#261a13]">
                {formatDuration(liveElapsedMs)}
              </p>
            </div>
          </div>

          {(liveProgress && (
            (liveProgress.cumulativeGeminiPromptPrepMs ?? 0) > 0 ||
            (liveProgress.cumulativeGeminiNetworkMs ?? 0) > 0 ||
            (liveProgress.cumulativeLocatorDetectionMs ?? 0) > 0 ||
            (liveProgress.cumulativeBrowserInteractionMs ?? 0) > 0 ||
            (liveProgress.cumulativeScreenshotCaptureMs ?? 0) > 0 ||
            liveProgress.heuristicEvaluationDurationMs != null
          )) && (
            <p className="text-[11px] text-[#7d6554] font-mono tabular-nums flex flex-wrap gap-x-4 gap-y-0.5 pt-1.5 border-t border-[#f3eadf]">
              {(liveProgress.cumulativeGeminiNetworkMs ?? 0) > 0 && (
                <span>
                  Gemini: prep {liveProgress.cumulativeGeminiPromptPrepMs ?? 0}ms · net {formatDuration(liveProgress.cumulativeGeminiNetworkMs ?? 0)} · parse {liveProgress.cumulativeGeminiParseMs ?? 0}ms · validate {liveProgress.cumulativeActionValidationMs ?? 0}ms
                  {liveProgress.promptCharsLast ? ` (${liveProgress.promptCharsLast}ch)` : ''}
                </span>
              )}
              {((liveProgress.cumulativeLocatorDetectionMs ?? 0) > 0 || (liveProgress.cumulativeBrowserInteractionMs ?? 0) > 0) && (
                <span>
                  Action: locate {liveProgress.cumulativeLocatorDetectionMs ?? 0}ms · interact {formatDuration(liveProgress.cumulativeBrowserInteractionMs ?? 0)} · ready {formatDuration(liveProgress.cumulativePostActionReadinessMs ?? 0)}
                </span>
              )}
              {(liveProgress.cumulativeScreenshotCaptureMs ?? 0) > 0 && (
                <span>Shot: {formatDuration(liveProgress.cumulativeScreenshotCaptureMs ?? 0)}</span>
              )}
              {((liveProgress.cumulativeEvidenceVerificationMs ?? 0) > 0 || liveProgress.heuristicEvaluationDurationMs != null) && (
                <span>
                  Verify: evidence {liveProgress.cumulativeEvidenceVerificationMs ?? 0}ms · heuristic {formatDuration(liveProgress.heuristicEvaluationDurationMs ?? 0)}
                </span>
              )}
            </p>
          )}

          {(liveProgress?.lastPhaseMessage && isRunning) || (liveProgress && ((liveProgress.dnsCacheHits ?? 0) > 0 || (liveProgress.blockedSubresourcesCount ?? 0) > 0 || (liveProgress.jsErrorsCount ?? 0) > 0 || (liveProgress.staleElementRetries ?? 0) > 0)) ? (
            <p className="text-[11px] text-[#6f5646] flex flex-wrap gap-x-4 gap-y-0.5">
              {liveProgress?.lastPhaseMessage && isRunning && <span>{liveProgress.lastPhaseMessage}</span>}
              {liveProgress && (liveProgress.dnsCacheHits ?? 0) > 0 && (
                <span className="font-mono tabular-nums">
                  DNS: {liveProgress.dnsLookupsPerformed ?? 0} lookup(s), {liveProgress.dnsCacheHits} cached
                </span>
              )}
              {liveProgress && (liveProgress.blockedSubresourcesCount ?? 0) > 0 && (
                <span className="font-mono tabular-nums">
                  Telemetry skipped: {liveProgress.blockedSubresourcesCount}
                </span>
              )}
              {liveProgress && (liveProgress.staleElementRetries ?? 0) > 0 && (
                <span className="font-mono tabular-nums">
                  Stale retries: {liveProgress.staleElementRetries}
                </span>
              )}
              {liveProgress && (liveProgress.jsErrorsCount ?? 0) > 0 && (
                <span className="font-mono tabular-nums text-[#8c6a43]">
                  JS errors: {liveProgress.jsErrorsCount}
                </span>
              )}
            </p>
          ) : null}
        </section>
      )}

      {/* Prominent Action Outcome — direct plain-language answer & what the persona did */}
      {!isRunning && (
        <section
          aria-label="Action Outcome"
          className={`rounded-xl border px-5 py-4 space-y-2.5 ${
            experiment.status === 'completed'
              ? 'bg-[#fffdf9] border-[#c7d3c0]'
              : 'bg-[#fdf8f5] border-[#dfc0bb]'
          }`}
        >
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="font-display text-lg font-semibold text-[#261a13]">
              Action Outcome
            </h2>
            <span className="text-xs text-[#6f5646]">
              {experiment.personaSnapshot.name} ({experiment.personaSnapshot.code}) · {experiment.condition} ·{' '}
              <span className={getStatusTextClass(experiment.status)}>
                {formatStatusLabel(experiment.status)}
              </span>
            </span>
          </div>
          <p className="text-sm leading-relaxed text-[#261a13]">
            {experiment.completionEvidence ||
              experiment.summary ||
              experiment.stopReason ||
              'No outcome details were recorded for this session.'}
          </p>
          {meta.infoExtraction && (
            <div className="pt-2 border-t border-[#ece2d4] grid grid-cols-1 md:grid-cols-2 gap-2 text-xs text-[#3b281e]">
              <p>
                <strong>Extraction Status:</strong> {meta.informationExtractionStatusLabel} ·{' '}
                <strong>Evidence Verification:</strong> {meta.evidenceVerificationStatusLabel}
              </p>
              <p>
                <strong>Source:</strong> {meta.infoExtraction.sourceUrl || experiment.websiteUrl}
              </p>
              <p className="md:col-span-2">
                <strong>Extracted Definition:</strong>{' '}
                {meta.infoExtraction.extractedDefinition || 'Not verified'}
              </p>
              <p className="md:col-span-2">
                <strong>Key Components:</strong>{' '}
                {meta.infoExtraction.identifiedKeyComponents.length > 0
                  ? meta.infoExtraction.identifiedKeyComponents.join(', ')
                  : 'Not verified'}
              </p>
              {meta.infoExtraction.summary && (
                <p className="md:col-span-2">
                  <strong>Summary:</strong> {meta.infoExtraction.summary}
                </p>
              )}
              {meta.infoExtraction.missingRequirements.length > 0 && (
                <p className="md:col-span-2 text-[#6e3029]">
                  <strong>Missing Requirements:</strong> {meta.infoExtraction.missingRequirements.join('; ')}
                </p>
              )}
            </div>
          )}
          {experiment.summary && experiment.completionEvidence && experiment.summary !== experiment.completionEvidence && (
            <p className="text-xs leading-relaxed text-[#5a4335]">{experiment.summary}</p>
          )}
          {experiment.actions.length > 0 && (
            <div className="pt-2 border-t border-[#ece2d4] flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-[#6f5646]">
              {experiment.actions.map((act) => (
                <span key={act.actionNumber} className="truncate max-w-[280px]">
                  <strong className="font-mono text-[#3b281e]">#{act.actionNumber}</strong>{' '}
                  {act.actionType.replace(/_/g, ' ')}
                  {act.targetElement && act.actionType !== 'stop' ? `: ${act.targetElement.slice(0, 42)}` : ''}
                </span>
              ))}
            </div>
          )}
        </section>
      )}

      {/* Honest Fallback / Hybrid / Evaluation Provenance Notice */}
      {!isRunning && (meta.executionMode !== 'gemini' || meta.evaluationSource !== 'gemini') && !experiment.accessRestriction && (
        <div className="bg-[#f4ece2] border border-[#d8c7b0] rounded-xl px-5 py-3.5 text-xs text-[#4a3528] space-y-1">
          <p>
            <strong className="text-[#261a13]">Execution Mode: {meta.executionModeLabel}</strong>
            {' · '}
            <strong className="text-[#261a13]">Task Status: {formatStatusLabel(experiment.status)}</strong>
            {' · '}
            <strong className="text-[#261a13]">Evaluation Source: {meta.evaluationSourceLabel}</strong>
            {' · '}
            <strong className={getEligibilityTextClass(meta.researchEligibility)}>
              Research Eligibility: {meta.researchEligibilityLabel}
            </strong>
          </p>
          <p>{meta.researchEligibilityReason}</p>
          {(meta.executionMode !== 'gemini' || meta.fallbackReason) && (
            <p className="text-[#5a4335]">
              <strong>Upstream detail ({meta.fallbackCategoryLabel}):</strong>{' '}
              {meta.fallbackReason ||
                'Gemini AI reasoning was unavailable for part or all of this run. Browser interactions executed genuinely via Playwright DOM inspection.'}
            </p>
          )}
        </div>
      )}

      {/* Access Restriction Observation */}
      {experiment.accessRestriction && (
        <div className="bg-[#f5e6e4] border border-[#dfc0bb] rounded-xl px-5 py-4 space-y-1.5 text-xs text-[#4a2621]">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <strong className="text-sm text-[#6e3029]">{experiment.accessRestriction.label}</strong>
            <span className="font-mono text-[#8c4a42]">
              HTTP {experiment.accessRestriction.httpStatus ?? 'unknown'} · Excluded from usability defects
            </span>
          </div>
          <p className="leading-relaxed">{experiment.accessRestriction.reason}</p>
          <p className="text-[#5d2e28]">
            <strong>Evidence:</strong> {experiment.accessRestriction.evidence}
          </p>
          <p className="text-[#6e3f38]">
            {experiment.accessRestriction.kind === 'external_rate_limit'
              ? 'This HTTP 429 rate limit originates from the target website itself. The runner performs at most one respectful cooldown retry, never clicks repeated product links after confirmed rate limiting, and never fabricates unvisited product-detail inspections. Any visible search-result cards captured before the block are preserved separately as listing-level evidence.'
              : experiment.accessRestriction.kind === 'maintenance_downtime'
                ? 'This response indicates either genuine site maintenance or a CDN edge server (such as Akamai) serving a cached maintenance error page to cloud datacenter IPs. Access restrictions cannot be bypassed from a cloud browser without defeating edge controls. Test an accessible public site or built-in sandbox (such as CampusConnect, ShopSmart, WebScraper Laptops, Books to Scrape, or Wikipedia) to run full autonomous interaction and heuristic scoring.'
                : 'This block originates from the target website\u2019s own anti-bot edge server and cannot be bypassed from a cloud browser without defeating CAPTCHAs or access controls. Test an accessible public site or sandbox (such as CampusConnect, ShopSmart, WebScraper Laptops, Books to Scrape, or Wikipedia) to run full autonomous interaction and heuristic scoring.'}
          </p>
        </div>
      )}

      {/* Canonical Execution & Persona Verification Panel */}
      <div className="bg-[#f9f4ec] border border-[#e2d5c4] rounded-xl px-5 py-3.5 text-xs text-[#4a3528] grid grid-cols-2 md:grid-cols-6 gap-3">
        <div>
          <p className="text-[#7d6554]">Gemini / Fallback Actions</p>
          <p className="mt-0.5 font-mono font-semibold text-[#261a13]">
            {meta.geminiActions} / {meta.fallbackActions}
          </p>
        </div>
        <div>
          <p className="text-[#7d6554]">API Calls (ok / fail / total)</p>
          <p className="mt-0.5 font-mono font-medium text-[#261a13]">
            {meta.apiCallsSucceeded} / {meta.apiCallsFailed} / {meta.apiCallsAttempted}
          </p>
        </div>
        <div>
          <p className="text-[#7d6554]">Last API Status</p>
          <p className="mt-0.5 font-mono font-medium text-[#261a13]">
            {meta.lastApiStatus}
            {meta.retryWindow ? ` (retry: ${meta.retryWindow})` : ''}
          </p>
        </div>
        <div>
          <p className="text-[#7d6554]">Persona Instructions Sent</p>
          <p className="mt-0.5 font-medium text-[#261a13]">
            {isRunning && experiment.condition !== 'E1' && meta.geminiActions === 0
              ? 'Pending first Gemini call'
              : meta.personaInstructionsSentLabel}
          </p>
        </div>
        <div>
          <p className="text-[#7d6554]">Persona Behavior Verified</p>
          <p className="mt-0.5 font-medium text-[#261a13]">{meta.personaBehaviorVerifiedLabel}</p>
        </div>
        <div>
          <p className="text-[#7d6554]">E3 Constraints</p>
          <p className="mt-0.5 font-medium text-[#261a13]">{meta.e3ConstraintsLabel}</p>
        </div>
        <div className="col-span-2 md:col-span-6 pt-2 border-t border-[#e8dccb] flex flex-wrap gap-x-5 gap-y-1 text-[11px] text-[#6f5646]">
          <span>
            <strong className="text-[#261a13]">Evaluation Source:</strong> {meta.evaluationSourceLabel}
          </span>
          <span>
            <strong className="text-[#261a13]">Information Extraction:</strong> {meta.informationExtractionStatusLabel}
          </span>
          <span>
            <strong className="text-[#261a13]">Evidence Verification:</strong> {meta.evidenceVerificationStatusLabel}
          </span>
          {experiment.condition !== 'E1' && (
            <span>
              <strong className="text-[#261a13]">Persona Trace:</strong> included={meta.personaInstructionsIncludedCount}, reasoning={meta.personaReasoningObserved ? 'yes' : 'no'}, actions={meta.personaActionsObserved ? `yes (${meta.personaActionsObservedCount})` : 'no'}
            </span>
          )}
          <span>
            <strong className="text-[#261a13]">CAPTCHA Detector:</strong> {meta.captchaDetectedBy || 'none'}
          </span>
          <span>
            <strong className="text-[#261a13]">Validations Rejected:</strong> {meta.validationRejections}
          </span>
          {meta.taskIntent && (
            <span>
              <strong className="text-[#261a13]">Task Intent:</strong> {meta.taskIntent.replace(/_/g, ' ')}
            </span>
          )}
          {meta.detailPagesInspectedCount > 0 && (
            <span>
              <strong className="text-[#261a13]">Detail Pages Inspected:</strong> {meta.detailPagesInspectedCount}
            </span>
          )}
          {meta.listingLevelProductsCount > 0 && (
            <span>
              <strong className="text-[#261a13]">Listing-Level Cards:</strong> {meta.listingLevelProductsCount}
            </span>
          )}
          {!isRunning && (
            <span className={meta.researchEligibility === 'eligible' ? 'text-[#4a3528]' : 'text-[#6e3029]'}>
              <strong>Eligibility Reason:</strong> {meta.researchEligibilityReason}
            </span>
          )}
        </div>
      </div>

      {/* Honest Incomplete / Blocked Notice — never display non-completed runs as successful */}
      {!isRunning && experiment.status !== 'completed' && !experiment.taskMismatch?.detected && !experiment.accessRestriction && (
        <div className="bg-[#f7ebe8] border border-[#dfc0bb] rounded-xl px-5 py-3.5 text-xs text-[#5d2e28] space-y-1">
          <p className="font-semibold text-[#6e3029]">
            Task Not Completed — Status: {formatStatusLabel(experiment.status)} ({experiment.metrics.successfulActions} succeeded / {experiment.metrics.totalActions} recorded actions)
          </p>
          <p>
            {experiment.stopReason ||
              'The autonomous agent ended before observing verifiable task completion evidence.'}
          </p>
        </div>
      )}

      {/* Task-Website Mismatch Observation */}
      {experiment.taskMismatch?.detected && (
        <div className="bg-[#f2edf7] border border-[#d6cde0] rounded-xl px-5 py-4 space-y-1.5 text-xs text-[#3b281e]">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <strong className="text-sm text-[#261a13]">{experiment.taskMismatch.classification}</strong>
            <span className="font-mono text-[#6c5980]">Excluded from website usability defects</span>
          </div>
          <p className="leading-relaxed">{experiment.taskMismatch.reason}</p>
          <p className="text-[#5a4335]">
            <strong>Evidence:</strong> {experiment.taskMismatch.evidence}
          </p>
        </div>
      )}

      {/* Main Split: Live Screenshot + Robot Observer */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <div className="lg:col-span-8 bg-[#fffdf9] border border-[#e2d5c4] rounded-xl overflow-hidden">
          <div className="px-5 py-3 border-b border-[#ebe0d2] flex items-center justify-between text-xs text-[#6f5646]">
            <span>Real Chromium Viewport Evidence</span>
            <span className="font-mono tabular-nums">
              {isRunning
                ? `${experiment.metrics.totalActions} / ${experiment.maxSteps + 1} max steps`
                : `${experiment.metrics.totalActions} actions (max ${experiment.maxSteps + 1})`}{' '}
              · {formatDuration(liveElapsedMs)}
            </span>
          </div>
          {latestScreenshot ? (
            <img
              src={latestScreenshot}
              alt="Latest captured Playwright Chromium viewport"
              className="w-full h-auto block bg-[#f3ebe0]"
            />
          ) : (
            <div className="h-[320px] flex items-center justify-center bg-[#f6efe5] text-sm text-[#7d6554] p-6 text-center">
              {isRunning
                ? 'Launching isolated Chromium context and awaiting first captured frame...'
                : 'No screenshot evidence was captured for this session.'}
            </div>
          )}
        </div>

        <div className="lg:col-span-4 space-y-4">
          <div className="bg-[#fffdf9] border border-[#e2d5c4] rounded-xl p-5">
            <LabRobot
              mood={robotMood}
              size="compact"
              caption={
                isRunning
                  ? latestAction
                    ? `Step ${latestAction.actionNumber}: ${latestAction.actionType}`
                    : 'Initializing Chromium'
                  : experiment.taskMismatch?.detected
                    ? `Task-Website Mismatch · ${experiment.metrics.usabilityIssueCount} defect(s)`
                    : experiment.accessRestriction
                      ? `Blocked by access restriction · ${experiment.metrics.usabilityIssueCount} defect(s)`
                      : `Finished with ${experiment.metrics.usabilityIssueCount} defect(s)`
              }
            />
            <dl className="mt-4 pt-4 border-t border-[#efe5d8] grid grid-cols-2 gap-3 text-xs">
              <div>
                <dt className="text-[#7d6554]">Action Success</dt>
                <dd className="text-base font-semibold tabular-nums text-[#261a13]">
                  {experiment.accessRestriction && meta.geminiActions === 0 && meta.fallbackActions === 0
                    ? 'N/A'
                    : `${experiment.metrics.actionSuccessRate}%`}
                </dd>
              </div>
              <div>
                <dt className="text-[#7d6554]">Usability Defects</dt>
                <dd className="text-base font-semibold tabular-nums text-[#261a13]">
                  {experiment.metrics.usabilityIssueCount}
                </dd>
              </div>
              <div>
                <dt className="text-[#7d6554]">Usability Score</dt>
                <dd className="text-base font-semibold tabular-nums text-[#261a13]">
                  {experiment.metrics.usabilityScore > 0
                    ? `${experiment.metrics.usabilityScore}/100`
                    : !isRunning || experiment.accessRestriction
                      ? 'Not scored'
                      : 'Pending'}
                </dd>
              </div>
              <div>
                <dt className="text-[#7d6554]">Duration</dt>
                <dd className="text-base font-semibold tabular-nums text-[#261a13]">
                  {formatDuration(liveElapsedMs)}
                </dd>
              </div>
            </dl>
          </div>

          {!isRunning && (experiment.completionEvidence || experiment.stopReason || experiment.summary || experiment.taskMismatch?.detected) && (
            <div className="bg-[#fffdf9] border border-[#e2d5c4] rounded-xl p-5 space-y-2 text-xs leading-relaxed text-[#4a3528]">
              <h3 className="text-sm font-semibold text-[#261a13]">Session Outcome</h3>
              <p className="text-[#5a4335]">
                <strong>Execution Mode:</strong> {meta.executionModeLabel} ·{' '}
                <strong>Task Status:</strong>{' '}
                <span className={getStatusTextClass(experiment.status)}>{formatStatusLabel(experiment.status)}</span>
              </p>
              <p className="text-[#5a4335]">
                <strong>Evaluation Source:</strong> {meta.evaluationSourceLabel} ·{' '}
                <strong>Research Eligibility:</strong>{' '}
                <span className={getEligibilityTextClass(meta.researchEligibility)}>
                  {meta.researchEligibilityLabel}
                </span>
              </p>
              {experiment.taskMismatch?.detected && (
                <p className="text-[#6c5980]">
                  <strong>Classification:</strong> {experiment.taskMismatch.classification} (not a website usability defect)
                </p>
              )}
              {experiment.summary && <p>{experiment.summary}</p>}
              {experiment.completionEvidence && (
                <p className="text-[#3b281e]">
                  <strong>Verified Evidence:</strong> {experiment.completionEvidence}
                </p>
              )}
              {experiment.stopReason && (
                <p className="text-[#6f5646]">
                  <strong>Stop Reason:</strong> {experiment.stopReason}
                </p>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Live Action Timeline */}
      <section className="bg-[#fffdf9] border border-[#e2d5c4] rounded-xl p-6">
        <div className="flex items-center justify-between mb-4">
          <h2 className="font-display text-2xl font-semibold text-[#261a13]">Action Timeline</h2>
          <span className="text-xs font-mono tabular-nums text-[#7d6554]">
            {experiment.actions.length} action(s) logged
          </span>
        </div>

        {experiment.actions.length === 0 ? (
          <p className="text-sm text-[#7d6554] py-6">Waiting for the first browser action to be recorded...</p>
        ) : (
          <ol className="divide-y divide-[#efe5d8]">
            {experiment.actions.map((action) => (
              <li key={`${action.actionNumber}-${action.timestamp}`} className="py-4 flex flex-col md:flex-row gap-4">
                <div className="flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-2 text-xs text-[#6f5646]">
                    <span className="font-mono font-semibold text-[#261a13]">#{action.actionNumber}</span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono uppercase tracking-wider text-[#8c6a43]">{action.actionType}</span>
                    <span aria-hidden="true">·</span>
                    <span className={action.status === 'failed' || action.status === 'blocked' ? 'text-[#8c4a42] font-semibold' : 'text-[#4a3528] font-medium'}>
                      {action.status}
                    </span>
                    {action.decisionSource && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono text-[#6c5980]">
                          {action.decisionSource === 'gemini'
                            ? 'Gemini AI'
                            : action.decisionSource === 'fallback'
                              ? 'Fallback'
                              : 'Browser Layer'}
                        </span>
                      </>
                    )}
                    <span aria-hidden="true">·</span>
                    <span className="font-mono tabular-nums">{action.durationMs ?? 0}ms</span>
                    <span aria-hidden="true">·</span>
                    <span>{formatDateShort(action.timestamp)}</span>
                  </div>
                  <p className="text-sm font-medium text-[#261a13]">
                    Target: {action.targetElement}
                    {action.inputValue ? (
                      <span className="font-mono text-xs text-[#6f5646] ml-2">({action.inputValue})</span>
                    ) : null}
                  </p>
                  <p className="text-xs text-[#4a3528] leading-relaxed">{action.reasoningSummary}</p>
                  {action.observation && (
                    <p className="text-xs text-[#6f5646]">
                      <strong>Observation:</strong> {action.observation}
                    </p>
                  )}
                  {action.errorDetails && (
                    <p className="text-xs text-[#8c4a42]">
                      <strong>Error:</strong> {action.errorDetails}
                    </p>
                  )}
                </div>
                {action.screenshotRef && (
                  <img
                    src={action.screenshotRef}
                    alt={`Action ${action.actionNumber} screenshot`}
                    className="w-40 h-24 object-cover rounded-lg border border-[#e2d5c4] shrink-0"
                  />
                )}
              </li>
            ))}
          </ol>
        )}
      </section>
    </div>
  );
};
