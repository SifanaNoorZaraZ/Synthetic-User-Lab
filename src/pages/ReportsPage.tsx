import React, { useEffect, useState } from 'react';
import { Download, FileSpreadsheet } from 'lucide-react';
import type { ExperimentRecord, ResearchReport } from '../../shared/types.ts';
import { api } from '../lib/api.ts';
import {
  EmptyState,
  ErrorBanner,
  PageHeader,
  SkeletonBlock,
  formatModeLabel,
  getEligibilityTextClass,
} from '../components/UIPrimitives.tsx';

interface ReportsPageProps {
  experiments: ExperimentRecord[];
  selectedExperimentId: string | null;
  onSelectExperimentId: (id: string) => void;
  onNewExperiment: () => void;
}

export const ReportsPage: React.FC<ReportsPageProps> = ({
  experiments,
  selectedExperimentId,
  onSelectExperimentId,
  onNewExperiment,
}) => {
  const finished = experiments.filter((e) => e.status !== 'running' && e.status !== 'queued');
  const activeId =
    selectedExperimentId && finished.some((e) => e.id === selectedExperimentId)
      ? selectedExperimentId
      : finished[0]?.id || null;

  const [report, setReport] = useState<ResearchReport | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!activeId) {
      setReport(null);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError(null);
    api
      .getReport(activeId)
      .then((res) => {
        if (!cancelled) setReport(res.report);
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : 'Failed to load research report.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [activeId]);

  const handleDownload = async (format: 'pdf' | 'csv') => {
    if (!activeId) return;
    try {
      const url = await api.getDownloadUrl(activeId, format);
      const a = document.createElement('a');
      a.href = url;
      a.download = `synthetic-user-lab-${activeId}.${format}`;
      document.body.appendChild(a);
      a.click();
      a.remove();
    } catch (err) {
      setError(err instanceof Error ? err.message : `Failed to download ${format.toUpperCase()} report.`);
    }
  };

  if (finished.length === 0) {
    return (
      <div className="space-y-6">
        <PageHeader
          kicker="Research Reports"
          title="15-Section Academic Report Generator"
          subtitle="Generate structured PDF research reports and formula-safe CSV exports directly from stored experiment records."
        />
        <EmptyState
          title="No reports ready yet"
          description="Complete at least one usability experiment to generate and download its full 15-section research report."
          actionLabel="Launch Experiment"
          onAction={onNewExperiment}
        />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader
        kicker="Research Reports"
        title="Generated Experiment Reports"
        subtitle="Structured 15-section academic documents assembled directly from recorded browser interactions, heuristic findings, and verified evidence."
        action={
          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Choose report experiment"
              value={activeId || ''}
              onChange={(e) => onSelectExperimentId(e.target.value)}
              className="px-3 py-2 text-xs bg-[#fffdf9] border border-[#d8c7b0] rounded-lg max-w-[230px]"
            >
              {finished.map((exp) => (
                <option key={exp.id} value={exp.id}>
                  {exp.condition} · {exp.personaSnapshot.code} · {exp.websiteUrl.slice(0, 28)}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={() => handleDownload('pdf')}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium bg-[#3b281e] text-[#faf6f0] rounded-lg hover:bg-[#52392b] whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              Download PDF
            </button>
            <button
              type="button"
              onClick={() => handleDownload('csv')}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium bg-[#f3ebe0] border border-[#d8c7b0] text-[#3b281e] rounded-lg hover:bg-[#e9dccb] whitespace-nowrap"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              Export CSV
            </button>
          </div>
        }
      />

      {error && <ErrorBanner message={error} />}

      {loading ? (
        <SkeletonBlock className="h-[460px] w-full" />
      ) : report ? (
        <article className="bg-[#fffdf9] border border-[#e2d5c4] rounded-2xl p-8 md:p-10 space-y-8 max-w-4xl">
          <header className="pb-6 border-b border-[#e2d5c4]">
            <p className="text-xs tracking-[0.08em] text-[#8c6a43] uppercase font-medium">
              Synthetic User Lab · Research Artifact
            </p>
            <h2 className="mt-2 font-display text-3xl font-semibold text-[#261a13] leading-tight">
              {report.paperTitle}
            </h2>
            {(() => {
              const meta = report.canonicalMetadata;
              const matchedExp = finished.find((e) => e.id === report.experimentId);
              const statusText = matchedExp ? matchedExp.status : meta?.taskCompleted ? 'completed' : 'incomplete';
              return (
                <>
                  <p className="mt-3 text-xs text-[#6f5646]">
                    Experiment: <span className="font-mono text-[#261a13]">{report.experimentId}</span>
                    <span aria-hidden="true"> · </span>
                    Generated: {new Date(report.generatedAt).toLocaleString()}
                  </p>
                  <div className="mt-4 bg-[#f9f4ec] border border-[#e2d5c4] rounded-lg px-4 py-3 text-xs text-[#4a3528] grid grid-cols-2 md:grid-cols-4 gap-x-4 gap-y-2.5">
                    <div>
                      <span className="block text-[#7d6554]">Execution Mode</span>
                      <strong className="text-[#261a13]">
                        {meta?.executionModeLabel || formatModeLabel(report.executionMode)}
                      </strong>
                    </div>
                    <div>
                      <span className="block text-[#7d6554]">Task Status</span>
                      <strong className="text-[#261a13] capitalize">{statusText.replace(/_/g, ' ')}</strong>
                    </div>
                    <div>
                      <span className="block text-[#7d6554]">Evaluation Source</span>
                      <strong className="text-[#261a13]">{meta?.evaluationSourceLabel || 'Evaluation Unavailable'}</strong>
                    </div>
                    <div>
                      <span className="block text-[#7d6554]">Research Eligibility</span>
                      {meta ? (
                        <strong className={getEligibilityTextClass(meta.researchEligibility)}>
                          {meta.researchEligibilityLabel}
                        </strong>
                      ) : (
                        <strong className="text-[#8c6a43]">Needs Review</strong>
                      )}
                    </div>
                    {meta && (
                      <>
                        <div>
                          <span className="block text-[#7d6554]">Gemini / Fallback Actions</span>
                          <strong className="font-mono text-[#261a13]">
                            {meta.geminiActions} / {meta.fallbackActions}
                          </strong>
                        </div>
                        <div>
                          <span className="block text-[#7d6554]">API Calls (ok / fail / total)</span>
                          <strong className="font-mono text-[#261a13]">
                            {meta.apiCallsSucceeded} / {meta.apiCallsFailed} / {meta.apiCallsAttempted}
                          </strong>
                        </div>
                        <div>
                          <span className="block text-[#7d6554]">Last API Status</span>
                          <strong className="font-mono text-[#261a13]">
                            {meta.lastApiStatus}
                            {meta.retryWindow ? ` (${meta.retryWindow})` : ''}
                          </strong>
                        </div>
                        <div>
                          <span className="block text-[#7d6554]">Persona Instructions</span>
                          <strong className="text-[#261a13]">{meta.personaInstructionsSentLabel}</strong>
                        </div>
                        <div>
                          <span className="block text-[#7d6554]">Persona Behavior Verification</span>
                          <strong className="text-[#261a13]">{meta.personaBehaviorVerifiedLabel}</strong>
                        </div>
                        <div>
                          <span className="block text-[#7d6554]">Information Extraction Status</span>
                          <strong className="text-[#261a13]">{meta.informationExtractionStatusLabel}</strong>
                        </div>
                        <div>
                          <span className="block text-[#7d6554]">Evidence Verification</span>
                          <strong className="text-[#261a13]">{meta.evidenceVerificationStatusLabel}</strong>
                        </div>
                        <div>
                          <span className="block text-[#7d6554]">E3 Human Constraints</span>
                          <strong className="text-[#261a13]">{meta.e3ConstraintsLabel}</strong>
                        </div>
                        <div className="col-span-2 md:col-span-3">
                          <span className="block text-[#7d6554]">Eligibility Note</span>
                          <span className="text-[#3b281e]">{meta.researchEligibilityReason}</span>
                        </div>
                        {(meta.fallbackCategory !== 'none' || meta.fallbackReason) && (
                          <div className="col-span-2 md:col-span-4 pt-1.5 border-t border-[#e8dccb] text-[#5a4335]">
                            <strong>Upstream ({meta.fallbackCategoryLabel}):</strong>{' '}
                            {meta.fallbackReason || 'Gemini unavailable during execution or evaluation.'}
                          </div>
                        )}
                      </>
                    )}
                  </div>
                </>
              );
            })()}
          </header>

          <div className="space-y-6">
            {report.sections.map((section) => (
              <section key={section.number} className="space-y-1.5">
                <h3 className="font-display text-xl font-semibold text-[#261a13]">
                  {section.number}. {section.title}
                </h3>
                <pre className="whitespace-pre-wrap font-sans text-sm text-[#4a3528] leading-relaxed bg-[#faf6f0]/70 border border-[#efe5d8] rounded-lg p-4">
                  {section.content}
                </pre>
              </section>
            ))}
          </div>
        </article>
      ) : null}
    </div>
  );
};
