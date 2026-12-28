import React, { useMemo, useState } from 'react';
import { Search, Trash2, FileText, Eye } from 'lucide-react';
import type { ExperimentRecord, Persona } from '../../shared/types.ts';
import { deriveCanonicalExecutionMetadata } from '../../shared/executionMetadata.ts';
import {
  EmptyState,
  PageHeader,
  formatDateShort,
  formatDuration,
  formatStatusLabel,
  getEligibilityTextClass,
  getStatusTextClass,
} from '../components/UIPrimitives.tsx';

interface HistoryPageProps {
  experiments: ExperimentRecord[];
  personas: Persona[];
  onViewExperiment: (id: string) => void;
  onOpenReport: (id: string) => void;
  onDeleteExperiment: (id: string) => void;
  onNewExperiment: () => void;
}

export const HistoryPage: React.FC<HistoryPageProps> = ({
  experiments,
  personas,
  onViewExperiment,
  onOpenReport,
  onDeleteExperiment,
  onNewExperiment,
}) => {
  const [search, setSearch] = useState('');
  const [condition, setCondition] = useState('all');
  const [personaId, setPersonaId] = useState('all');
  const [status, setStatus] = useState('all');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');

  const filtered = useMemo(() => {
    return experiments.filter((exp) => {
      if (condition !== 'all' && exp.condition !== condition) return false;
      if (personaId !== 'all' && exp.personaId.toLowerCase() !== personaId.toLowerCase()) return false;
      if (status !== 'all' && exp.status !== status) return false;
      if (dateFrom && exp.startedAt.slice(0, 10) < dateFrom) return false;
      if (dateTo && exp.startedAt.slice(0, 10) > dateTo) return false;
      if (search.trim()) {
        const q = search.trim().toLowerCase();
        const hay = `${exp.id} ${exp.websiteUrl} ${exp.taskDescription} ${exp.notes}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [experiments, search, condition, personaId, status, dateFrom, dateTo]);

  return (
    <div className="space-y-6">
      <PageHeader
        kicker="Experiment History"
        title="Private Browser Experiment Archive"
        subtitle="History is scoped strictly to your anonymous browser identity token. No visitor can inspect another visitor’s records. Clearing browser storage or switching devices resets local identity and does not guarantee permanent cross-device access."
      />

      {/* Filter Bar */}
      <div className="bg-[#fffdf9] border border-[#e2d5c4] rounded-xl p-4 grid grid-cols-1 md:grid-cols-6 gap-3">
        <div className="md:col-span-2 relative">
          <Search className="w-4 h-4 text-[#7d6554] absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search URL, task, or ID..."
            className="w-full pl-9 pr-3 py-2 text-xs bg-[#faf6f0] border border-[#d8c7b0] rounded-lg"
          />
        </div>
        <select
          aria-label="Filter by condition"
          value={condition}
          onChange={(e) => setCondition(e.target.value)}
          className="px-3 py-2 text-xs bg-[#faf6f0] border border-[#d8c7b0] rounded-lg"
        >
          <option value="all">All Conditions</option>
          <option value="E1">E1 — Baseline</option>
          <option value="E2">E2 — Persona Only</option>
          <option value="E3">E3 — Constraints</option>
        </select>
        <select
          aria-label="Filter by persona"
          value={personaId}
          onChange={(e) => setPersonaId(e.target.value)}
          className="px-3 py-2 text-xs bg-[#faf6f0] border border-[#d8c7b0] rounded-lg"
        >
          <option value="all">All Personas</option>
          {personas.map((p) => (
            <option key={p.id} value={p.id}>
              {p.code} — {p.name}
            </option>
          ))}
        </select>
        <select
          aria-label="Filter by status"
          value={status}
          onChange={(e) => setStatus(e.target.value)}
          className="px-3 py-2 text-xs bg-[#faf6f0] border border-[#d8c7b0] rounded-lg"
        >
          <option value="all">All Statuses</option>
          <option value="completed">Completed</option>
          <option value="unverified">Unverified</option>
          <option value="incomplete">Incomplete</option>
          <option value="blocked">Blocked</option>
          <option value="failed">Failed</option>
          <option value="timed_out">Timed Out</option>
          <option value="stopped">Stopped</option>
        </select>
        <div className="flex gap-2">
          <input
            type="date"
            aria-label="Date from"
            value={dateFrom}
            onChange={(e) => setDateFrom(e.target.value)}
            className="w-1/2 px-2 py-2 text-xs bg-[#faf6f0] border border-[#d8c7b0] rounded-lg"
          />
          <input
            type="date"
            aria-label="Date to"
            value={dateTo}
            onChange={(e) => setDateTo(e.target.value)}
            className="w-1/2 px-2 py-2 text-xs bg-[#faf6f0] border border-[#d8c7b0] rounded-lg"
          />
        </div>
      </div>

      {experiments.length === 0 ? (
        <EmptyState
          title="No experiments saved yet"
          description="Launch an autonomous usability run to record full browser logs, heuristic evaluations, and downloadable PDF/CSV research reports."
          actionLabel="Launch Experiment"
          onAction={onNewExperiment}
        />
      ) : filtered.length === 0 ? (
        <EmptyState
          title="No matching records"
          description="Try clearing or broadening your search, condition, persona, status, or date filters."
          actionLabel="Reset Filters"
          onAction={() => {
            setSearch('');
            setCondition('all');
            setPersonaId('all');
            setStatus('all');
            setDateFrom('');
            setDateTo('');
          }}
        />
      ) : (
        <div className="bg-[#fffdf9] border border-[#e2d5c4] rounded-xl overflow-x-auto">
          <table className="w-full text-left text-xs min-w-[820px]">
            <thead>
              <tr className="border-b border-[#e2d5c4] bg-[#f7f0e6] text-[#5a4335]">
                <th className="px-4 py-3 font-medium">Experiment</th>
                <th className="px-4 py-3 font-medium">Condition</th>
                <th className="px-4 py-3 font-medium">Persona</th>
                <th className="px-4 py-3 font-medium">Mode</th>
                <th className="px-4 py-3 font-medium">Task Status</th>
                <th className="px-4 py-3 font-medium">Evaluation Source</th>
                <th className="px-4 py-3 font-medium">Eligibility</th>
                <th className="px-4 py-3 font-medium text-right">Actions</th>
                <th className="px-4 py-3 font-medium text-right">Defects</th>
                <th className="px-4 py-3 font-medium text-right">Duration</th>
                <th className="px-4 py-3 font-medium text-right">Manage</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#efe5d8]">
              {filtered.map((exp) => {
                const meta = exp.canonical || deriveCanonicalExecutionMetadata(exp);
                return (
                <tr key={exp.id} className="hover:bg-[#faf5ee] transition-colors">
                  <td className="px-4 py-3.5 max-w-[260px]">
                    <p className="font-medium text-[#261a13] truncate">{exp.websiteUrl}</p>
                    <p className="text-[#7d6554] truncate mt-0.5">{exp.taskDescription}</p>
                    <p className="text-[11px] font-mono text-[#8c7a6b] mt-0.5">
                      {exp.id} · {formatDateShort(exp.startedAt)}
                    </p>
                  </td>
                  <td className="px-4 py-3.5 font-mono text-[#261a13]">{exp.condition}</td>
                  <td className="px-4 py-3.5 text-[#4a3528]">
                    {exp.personaSnapshot.code} · {exp.personaSnapshot.name}
                  </td>
                  <td className="px-4 py-3.5 text-[#5a4335]">
                    <span className="block">{meta.executionModeLabel}</span>
                    {meta.hasTraceMetadata && (
                      <span className="block text-[11px] font-mono text-[#7d6554]">
                        {meta.geminiActions}G / {meta.fallbackActions}F
                      </span>
                    )}
                  </td>
                  <td className="px-4 py-3.5">
                    <span className={getStatusTextClass(exp.status)}>{formatStatusLabel(exp.status)}</span>
                    {exp.taskMismatch?.detected && (
                      <span className="block text-[11px] text-[#6c5980] mt-0.5">Task-Website Mismatch</span>
                    )}
                    {exp.accessRestriction && (
                      <span className="block text-[11px] text-[#8c4a42] mt-0.5">{exp.accessRestriction.label}</span>
                    )}
                  </td>
                  <td className="px-4 py-3.5 text-[#5a4335]">
                    {meta.evaluationSourceLabel}
                  </td>
                  <td className="px-4 py-3.5">
                    <span className={getEligibilityTextClass(meta.researchEligibility)}>
                      {meta.researchEligibilityLabel}
                    </span>
                    {meta.informationExtractionStatus !== 'not_applicable' && (
                      <span className="block text-[11px] text-[#7d6554] mt-0.5">
                        Extraction: {meta.informationExtractionStatusLabel}
                      </span>
                    )}
                  </td>
                  <td className="px-4 py-3.5 text-right font-mono tabular-nums text-[#261a13]">
                    {exp.metrics.totalActions}
                  </td>
                  <td className="px-4 py-3.5 text-right font-mono tabular-nums text-[#261a13]">
                    {exp.metrics.usabilityIssueCount}
                  </td>
                  <td className="px-4 py-3.5 text-right font-mono tabular-nums text-[#5a4335]">
                    {formatDuration(exp.metrics.executionTimeMs)}
                  </td>
                  <td className="px-4 py-3.5 text-right">
                    <div className="inline-flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => onViewExperiment(exp.id)}
                        title="Open experiment details"
                        className="p-1.5 rounded-lg hover:bg-[#efe5d8] text-[#3b281e]"
                      >
                        <Eye className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => onOpenReport(exp.id)}
                        title="Open research report"
                        className="p-1.5 rounded-lg hover:bg-[#efe5d8] text-[#3b281e]"
                      >
                        <FileText className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => onDeleteExperiment(exp.id)}
                        title="Delete experiment"
                        className="p-1.5 rounded-lg hover:bg-[#f5e6e4] text-[#8c4a42]"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </td>
                </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
};
