import React from 'react';
import type { ExperimentStatus, ExecutionMode, ResearchEligibilityStatus } from '../../shared/types.ts';
import { formatEligibilityLabel, formatExecutionModeLabel } from '../../shared/executionMetadata.ts';

export { formatEligibilityLabel };

export function formatStatusLabel(status: ExperimentStatus): string {
  switch (status) {
    case 'completed':
      return 'Completed';
    case 'unverified':
      return 'Unverified';
    case 'incomplete':
      return 'Incomplete';
    case 'blocked':
      return 'Blocked';
    case 'failed':
      return 'Failed';
    case 'timed_out':
      return 'Timed out';
    case 'stopped':
      return 'Stopped';
    case 'running':
      return 'Running';
    case 'queued':
      return 'Queued';
    default:
      return status;
  }
}

export function getStatusTextClass(status: ExperimentStatus): string {
  switch (status) {
    case 'completed':
      return 'text-[#4a3528] font-semibold';
    case 'running':
    case 'queued':
      return 'text-[#6c5684] font-semibold';
    case 'unverified':
      return 'text-[#8c6a43] font-semibold';
    case 'blocked':
    case 'failed':
    case 'timed_out':
      return 'text-[#8c4a42] font-semibold';
    default:
      return 'text-[#6f5646] font-medium';
  }
}

export function getEligibilityTextClass(status: ResearchEligibilityStatus): string {
  switch (status) {
    case 'eligible':
      return 'text-[#4a3528] font-semibold';
    case 'needs_review':
      return 'text-[#8c6a43] font-semibold';
    case 'ineligible':
      return 'text-[#8c4a42] font-semibold';
  }
}

export function formatModeLabel(mode: ExecutionMode): string {
  return formatExecutionModeLabel(mode);
}

export function formatDuration(ms: number): string {
  if (!ms || ms <= 0) return '0.0s';
  if (ms < 1000) return `${ms}ms`;
  return `${(ms / 1000).toFixed(1)}s`;
}

export function formatDateShort(iso: string): string {
  try {
    return new Date(iso).toLocaleString(undefined, {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return iso;
  }
}

export const PageHeader: React.FC<{
  kicker?: string;
  title: string;
  subtitle: string;
  action?: React.ReactNode;
}> = ({ kicker, title, subtitle, action }) => (
  <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 pb-6 border-b border-[#e2d5c4]">
    <div className="max-w-2xl">
      {kicker && <p className="text-xs font-medium tracking-[0.08em] text-[#8c6a43] mb-1.5">{kicker}</p>}
      <h1 className="font-display text-3xl md:text-4xl font-semibold tracking-tight text-[#261a13] leading-tight">
        {title}
      </h1>
      <p className="mt-2 text-sm md:text-[15px] text-[#5a4335] leading-relaxed">{subtitle}</p>
    </div>
    {action && <div className="shrink-0 flex items-center gap-3">{action}</div>}
  </div>
);

export const EmptyState: React.FC<{
  title: string;
  description: string;
  actionLabel?: string;
  onAction?: () => void;
}> = ({ title, description, actionLabel, onAction }) => (
  <div className="bg-[#fffdf9] border border-[#e2d5c4] rounded-xl p-10 text-center">
    <h3 className="font-display text-2xl font-semibold text-[#261a13]">{title}</h3>
    <p className="mt-2 text-sm text-[#6f5646] max-w-md mx-auto leading-relaxed">{description}</p>
    {actionLabel && onAction && (
      <button
        type="button"
        onClick={onAction}
        className="mt-5 px-5 py-2.5 text-sm font-medium bg-[#3b281e] text-[#faf6f0] rounded-lg hover:bg-[#52392b] transition-colors whitespace-nowrap"
      >
        {actionLabel}
      </button>
    )}
  </div>
);

export const ErrorBanner: React.FC<{ message: string; onRetry?: () => void }> = ({ message, onRetry }) => (
  <div
    role="alert"
    className="bg-[#f5e6e4] border border-[#dfc0bb] rounded-xl px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-sm text-[#6e3029]"
  >
    <span>{message}</span>
    {onRetry && (
      <button
        type="button"
        onClick={onRetry}
        className="px-4 py-1.5 text-xs font-medium bg-[#fffdf9] border border-[#cfa8a1] rounded-lg text-[#6e3029] hover:bg-[#faf0ee] transition-colors whitespace-nowrap shrink-0"
      >
        Retry
      </button>
    )}
  </div>
);

export const MetricRowItem: React.FC<{
  label: string;
  value: string | number;
  detail?: string;
}> = ({ label, value, detail }) => (
  <div className="bg-[#fffdf9] border border-[#e4d7c6] rounded-xl px-5 py-4">
    <p className="text-xs font-medium text-[#6f5646]">{label}</p>
    <p className="mt-1.5 text-2xl font-semibold text-[#261a13] tabular-nums tracking-tight">{value}</p>
    {detail && <p className="mt-1 text-xs text-[#7d6554]">{detail}</p>}
  </div>
);

export const SkeletonBlock: React.FC<{ className?: string }> = ({ className = 'h-24 w-full' }) => (
  <div className={`bg-[#eee3d5] rounded-xl animate-pulse ${className}`} aria-hidden="true" />
);
