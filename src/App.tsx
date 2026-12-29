import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence, MotionConfig, motion } from 'framer-motion';
import {
  Activity,
  BarChart3,
  BookOpen,
  ClipboardCheck,
  FileText,
  FlaskConical,
  GitCompare,
  History,
  LayoutDashboard,
  Menu,
  Users,
  X,
} from 'lucide-react';
import type {
  AnalyticsSummary,
  ComparisonResponse,
  ExperimentCondition,
  ExperimentRecord,
  Persona,
} from '../shared/types.ts';
import { api, ensureBrowserToken, getApiBase, type HealthResponse } from './lib/api.ts';
import { IntroExperience } from './components/intro/IntroExperience.tsx';
import { DashboardPage } from './pages/DashboardPage.tsx';
import { NewExperimentPage } from './pages/NewExperimentPage.tsx';
import { PersonaLabPage } from './pages/PersonaLabPage.tsx';
import { LiveMonitorPage } from './pages/LiveMonitorPage.tsx';
import { HistoryPage } from './pages/HistoryPage.tsx';
import { ComparisonPage } from './pages/ComparisonPage.tsx';
import { AnalyticsPage } from './pages/AnalyticsPage.tsx';
import { EvaluationPage } from './pages/EvaluationPage.tsx';
import { ReportsPage } from './pages/ReportsPage.tsx';
import { MethodologyPage } from './pages/MethodologyPage.tsx';

type NavKey =
  | 'dashboard'
  | 'new'
  | 'personas'
  | 'monitor'
  | 'history'
  | 'compare'
  | 'analytics'
  | 'evaluation'
  | 'reports'
  | 'methodology';

const NAV_ITEMS: Array<{ key: NavKey; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { key: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { key: 'new', label: 'New Experiment', icon: FlaskConical },
  { key: 'personas', label: 'Persona Lab', icon: Users },
  { key: 'monitor', label: 'Live Monitor', icon: Activity },
  { key: 'history', label: 'History', icon: History },
  { key: 'compare', label: 'Comparison', icon: GitCompare },
  { key: 'analytics', label: 'Analytics', icon: BarChart3 },
  { key: 'evaluation', label: 'Evaluation', icon: ClipboardCheck },
  { key: 'reports', label: 'Reports', icon: FileText },
  { key: 'methodology', label: 'Methodology', icon: BookOpen },
];

export default function App() {
  const [showWelcome, setShowWelcome] = useState(true);
  const [page, setPage] = useState<NavKey>('dashboard');
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [personas, setPersonas] = useState<Persona[]>([]);
  const [analytics, setAnalytics] = useState<AnalyticsSummary | null>(null);
  const [history, setHistory] = useState<ExperimentRecord[]>([]);
  const [comparison, setComparison] = useState<ComparisonResponse | null>(null);
  const [compareIds, setCompareIds] = useState<string[]>([]);
  const [includeSupplementary, setIncludeSupplementary] = useState(false);

  const [activeExperiment, setActiveExperiment] = useState<ExperimentRecord | null>(null);
  const [selectedDetailId, setSelectedDetailId] = useState<string | null>(null);
  const [preselectedPersonaId, setPreselectedPersonaId] = useState<string | null>(null);
  const [streamStatus, setStreamStatus] = useState<'live' | 'polling' | 'idle'>('idle');

  const [loading, setLoading] = useState(true);
  const [compareLoading, setCompareLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [globalError, setGlobalError] = useState<string | null>(null);

  const eventSourceRef = useRef<EventSource | null>(null);
  const pollTimerRef = useRef<number | null>(null);
  const refreshTimerRef = useRef<number | null>(null);
  const streamGenRef = useRef(0);
  const fetchSeqRef = useRef(0);

  const cleanupStream = useCallback(() => {
    streamGenRef.current += 1;
    if (eventSourceRef.current) {
      eventSourceRef.current.close();
      eventSourceRef.current = null;
    }
    if (pollTimerRef.current !== null) {
      window.clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }
    if (refreshTimerRef.current !== null) {
      window.clearTimeout(refreshTimerRef.current);
      refreshTimerRef.current = null;
    }
    setStreamStatus('idle');
  }, []);

  const refreshCoreData = useCallback(async () => {
    setGlobalError(null);
    try {
      const [h, p, a, hist] = await Promise.all([
        api.health().catch(() => null),
        api.getPersonas(),
        api.getAnalytics(),
        api.getHistory(),
      ]);
      if (h) setHealth(h);
      setPersonas(p);
      setAnalytics(a);
      setHistory(hist);
    } catch (err) {
      setGlobalError(err instanceof Error ? err.message : 'Unable to connect to Synthetic User Lab backend.');
    } finally {
      setLoading(false);
    }
  }, []);

  const refreshComparison = useCallback(async (ids?: string[], withSupplementary = false) => {
    setCompareLoading(true);
    try {
      const res = await api.compareSaved(ids, withSupplementary);
      setComparison(res);
    } catch (err) {
      setGlobalError(err instanceof Error ? err.message : 'Failed to load experiment comparison.');
    } finally {
      setCompareLoading(false);
    }
  }, []);

  useEffect(() => {
    void refreshCoreData();
    return () => cleanupStream();
  }, [refreshCoreData, cleanupStream]);

  useEffect(() => {
    if (page === 'compare') {
      void refreshComparison(compareIds, includeSupplementary);
    }
  }, [page, compareIds, includeSupplementary, refreshComparison]);

  const watchExperiment = useCallback(
    async (experimentId: string) => {
      cleanupStream();
      const myGen = streamGenRef.current;
      let finalized = false;
      const session = await ensureBrowserToken(false);
      if (streamGenRef.current !== myGen) return;

      const finishRun = () => {
        if (finalized || streamGenRef.current !== myGen) return;
        finalized = true;
        cleanupStream();
        void api
          .getExperiment(experimentId)
          .then((exp) => setActiveExperiment(exp))
          .catch(() => {});
        void refreshCoreData();
      };

      const startPollingFallback = () => {
        if (finalized || streamGenRef.current !== myGen || pollTimerRef.current !== null) return;
        setStreamStatus('polling');
        pollTimerRef.current = window.setInterval(async () => {
          if (finalized || streamGenRef.current !== myGen) return;
          try {
            const latest = await api.getExperiment(experimentId);
            if (streamGenRef.current !== myGen) return;
            setActiveExperiment(latest);
            if (latest.status !== 'running' && latest.status !== 'queued') {
              finishRun();
            }
          } catch {
            // keep polling quietly during transient drop
          }
        }, 1500);
      };

      const mergeLiveProgressFromEvent = (ev: Event) => {
        if (streamGenRef.current !== myGen) return;
        try {
          const parsed = JSON.parse((ev as MessageEvent).data) as {
            payload?: { liveProgress?: ExperimentRecord['executionTrace'] extends infer T ? (T extends { liveProgress?: infer P } ? P : never) : never; executionMode?: ExperimentRecord['executionMode'] };
          };
          const incomingProgress = parsed?.payload?.liveProgress;
          if (!incomingProgress) return;
          setActiveExperiment((prev) => {
            if (!prev || prev.id !== experimentId) return prev;
            const prevTrace = prev.executionTrace || {
              geminiConfigured: false,
              geminiModel: prev.aiModel,
              geminiCallsAttempted: 0,
              geminiCallsSucceeded: 0,
              geminiActionDecisions: 0,
              geminiEvaluationUsed: false,
              fallbackActionDecisions: 0,
              browserLayerStops: 0,
              captchaDetectedBy: null,
              accessRestrictionKind: null,
              personaInjectedToGemini: false,
              personaCode: prev.personaSnapshot.code,
              conditionApplied: prev.condition,
              lastApiStatus: 'not_called' as const,
              lastApiError: null,
              avgGeminiLatencyMs: null,
              validationRejections: 0,
              searchExecutions: 0,
            };
            return {
              ...prev,
              executionMode: parsed.payload?.executionMode ?? prev.executionMode,
              metrics: {
                ...prev.metrics,
                executionTimeMs: Math.max(prev.metrics.executionTimeMs, incomingProgress.totalElapsedMs || 0),
              },
              executionTrace: {
                ...prevTrace,
                liveProgress: incomingProgress,
              },
            };
          });
        } catch {
          // ignore malformed frame
        }
      };

      let sseRetries = 0;
      const connectSse = () => {
        if (finalized || streamGenRef.current !== myGen) return;
        try {
          const sseUrl = `${getApiBase()}/experiments/${encodeURIComponent(experimentId)}/stream?browserToken=${encodeURIComponent(session.token)}`;
          const es = new EventSource(sseUrl, { withCredentials: true });
          eventSourceRef.current = es;
          setStreamStatus('live');

          es.addEventListener('snapshot', (ev) => {
            if (streamGenRef.current !== myGen) return;
            try {
              const data = JSON.parse((ev as MessageEvent).data) as { experiment?: ExperimentRecord };
              if (data.experiment) {
                setActiveExperiment(data.experiment);
                if (data.experiment.status !== 'running' && data.experiment.status !== 'queued') {
                  finishRun();
                }
              }
            } catch {
              // ignore malformed frame
            }
          });

          const scheduleExperimentSync = () => {
            if (streamGenRef.current !== myGen || finalized || refreshTimerRef.current !== null) return;
            refreshTimerRef.current = window.setTimeout(() => {
              refreshTimerRef.current = null;
              if (streamGenRef.current !== myGen || finalized) return;
              const seq = ++fetchSeqRef.current;
              void api
                .getExperiment(experimentId)
                .then((exp) => {
                  if (streamGenRef.current === myGen && seq === fetchSeqRef.current) {
                    setActiveExperiment(exp);
                  }
                })
                .catch(() => {});
            }, 180);
          };

          es.addEventListener('action', (ev) => {
            mergeLiveProgressFromEvent(ev);
            scheduleExperimentSync();
          });
          es.addEventListener('status', (ev) => {
            mergeLiveProgressFromEvent(ev);
            scheduleExperimentSync();
          });

          es.addEventListener('complete', () => finishRun());
          es.addEventListener('error', (ev) => {
            // Only finish on explicit server-sent error event; EventSource connection drops fire without data
            if ((ev as MessageEvent).data) {
              finishRun();
            }
          });

          es.onerror = () => {
            if (finalized || streamGenRef.current !== myGen) return;
            es.close();
            eventSourceRef.current = null;
            if (sseRetries < 1) {
              sseRetries += 1;
              window.setTimeout(connectSse, 1000);
            } else {
              startPollingFallback();
            }
          };
        } catch {
          startPollingFallback();
        }
      };

      connectSse();
    },
    [cleanupStream, refreshCoreData],
  );

  const handleStartExperiment = async (payload: {
    websiteUrl: string;
    taskDescription: string;
    condition: ExperimentCondition;
    personaId: string;
    maxSteps: number;
    notes: string;
  }): Promise<string | null> => {
    setSubmitting(true);
    try {
      const res = await api.runExperiment(payload);
      setActiveExperiment(res.experiment);
      setSelectedDetailId(res.experimentId);
      setPage('monitor');
      void watchExperiment(res.experimentId);
      return null;
    } catch (err) {
      return err instanceof Error ? err.message : 'Failed to start autonomous experiment.';
    } finally {
      setSubmitting(false);
    }
  };

  const handleOpenExperiment = async (id: string, targetPage: NavKey = 'monitor') => {
    try {
      const full = await api.getExperiment(id);
      setActiveExperiment(full);
      setSelectedDetailId(full.id);
      setPage(targetPage);
      if (full.status === 'running' || full.status === 'queued') {
        void watchExperiment(full.id);
      } else {
        cleanupStream();
      }
    } catch (err) {
      setGlobalError(err instanceof Error ? err.message : 'Failed to open experiment record.');
    }
  };

  const handleStopExperiment = async (id: string) => {
    try {
      const stopRes = await api.stopExperiment(id);
      const latest = await api.getExperiment(id);
      setActiveExperiment(latest);
      if (stopRes.status === 'stopped' || (latest.status !== 'running' && latest.status !== 'queued')) {
        cleanupStream();
        void refreshCoreData();
      }
    } catch (err) {
      setGlobalError(err instanceof Error ? err.message : 'Could not stop running experiment.');
    }
  };

  const handleDeleteExperiment = async (id: string) => {
    try {
      await api.deleteExperiment(id);
      if (activeExperiment?.id === id) {
        cleanupStream();
        setActiveExperiment(null);
      }
      if (selectedDetailId === id) setSelectedDetailId(null);
      setCompareIds((prev) => prev.filter((x) => x !== id));
      await refreshCoreData();
    } catch (err) {
      setGlobalError(err instanceof Error ? err.message : 'Failed to delete experiment.');
    }
  };

  const handleCreatePersona = async (payload: Omit<Persona, 'id' | 'code' | 'isCustom' | 'createdAt'>) => {
    await api.createPersona(payload);
    const latest = await api.getPersonas();
    setPersonas(latest);
  };

  const handleDeletePersona = async (id: string) => {
    await api.deletePersona(id);
    const latest = await api.getPersonas();
    setPersonas(latest);
  };

  const handleToggleCompareId = (id: string) => {
    setCompareIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const navigate = (target: string) => {
    setPage(target as NavKey);
    setMobileNavOpen(false);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const currentEvalExperiment =
    (activeExperiment && (!selectedDetailId || activeExperiment.id === selectedDetailId)
      ? activeExperiment
      : null) ||
    history.find((h) => h.id === selectedDetailId) ||
    null;

  return (
    <MotionConfig reducedMotion="user">
      <AnimatePresence mode="wait">
        {showWelcome ? (
          <motion.div
            key="intro-experience"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.42, ease: [0.16, 1, 0.3, 1] }}
          >
            <IntroExperience onEnter={() => setShowWelcome(false)} />
          </motion.div>
        ) : (
          <motion.div
            key="app-shell"
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.42, ease: [0.16, 1, 0.3, 1] }}
            className="min-h-screen bg-[#faf6f0] text-[#261a13] flex"
          >
          {/* Desktop Sidebar */}
          <aside className="hidden lg:flex flex-col w-[248px] shrink-0 bg-[#f4ece2] border-r border-[#e2d5c4] sticky top-0 h-screen px-4 py-6">
        <button
          type="button"
          onClick={() => navigate('dashboard')}
          className="text-left px-3 pb-6 border-b border-[#e2d5c4]"
        >
          <span className="font-display text-2xl font-semibold tracking-tight text-[#261a13] block leading-none">
            Synthetic User Lab
          </span>
          <span className="block mt-1.5 text-[11px] text-[#7d6554]">Usability Research Platform</span>
        </button>

        <nav className="mt-5 flex-1 space-y-1 overflow-y-auto" aria-label="Primary navigation">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = page === item.key;
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => navigate(item.key)}
                className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-[13px] transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-[#3b281e] text-[#faf6f0] font-medium'
                    : 'text-[#4a3528] hover:bg-[#e9dccb]/70 hover:text-[#261a13]'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="pt-4 mt-4 border-t border-[#e2d5c4] px-3 text-[11px] text-[#7d6554] space-y-1 leading-snug">
          <p className="font-medium text-[#4a3528]">Anonymous Session</p>
          <p>Records stay private to this browser profile.</p>
          {health && (
            <p className="pt-1 font-mono text-[10px]">
              AI: {health.ai.configured ? health.ai.model : 'Fallback mode'}
            </p>
          )}
        </div>
      </aside>

      {/* Main Column */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Mobile / Tablet Top Bar */}
        <header className="lg:hidden sticky top-0 z-30 bg-[#f4ece2] border-b border-[#e2d5c4] px-4 py-3 flex items-center justify-between gap-4">
          <button
            type="button"
            onClick={() => navigate('dashboard')}
            className="font-display text-xl font-semibold text-[#261a13] whitespace-nowrap shrink-0"
          >
            Synthetic User Lab
          </button>
          <button
            type="button"
            aria-label="Toggle navigation menu"
            onClick={() => setMobileNavOpen((v) => !v)}
            className="p-2 rounded-lg border border-[#d8c7b0] text-[#3b281e]"
          >
            {mobileNavOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
          </button>
        </header>

        {/* Mobile Drawer */}
        <AnimatePresence>
          {mobileNavOpen && (
            <motion.nav
              initial={{ opacity: 0, y: -8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -8 }}
              transition={{ duration: 0.16 }}
              className="lg:hidden bg-[#f4ece2] border-b border-[#e2d5c4] px-4 py-3 grid grid-cols-2 gap-1.5"
            >
              {NAV_ITEMS.map((item) => {
                const Icon = item.icon;
                const active = page === item.key;
                return (
                  <button
                    key={item.key}
                    type="button"
                    onClick={() => navigate(item.key)}
                    className={`flex items-center gap-2 px-3 py-2 rounded-lg text-xs whitespace-nowrap ${
                      active ? 'bg-[#3b281e] text-[#faf6f0] font-medium' : 'text-[#4a3528] bg-[#fffdf9]'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5 shrink-0" />
                    <span className="truncate">{item.label}</span>
                  </button>
                );
              })}
            </motion.nav>
          )}
        </AnimatePresence>

        {/* Main Viewport */}
        <main className="flex-1 w-full max-w-[1280px] mx-auto px-4 sm:px-6 lg:px-10 py-8">
          <AnimatePresence mode="wait">
            <motion.div
              key={page}
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4 }}
              transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
            >
              {page === 'dashboard' && (
                <DashboardPage
                  analytics={analytics}
                  loading={loading}
                  error={globalError}
                  aiConfigured={Boolean(health?.ai.configured)}
                  aiModel={health?.ai.model || 'gemini-3.5-flash-lite'}
                  onRetry={() => void refreshCoreData()}
                  onNavigate={navigate}
                  onSelectExperiment={(exp) => void handleOpenExperiment(exp.id, 'monitor')}
                />
              )}
              {page === 'new' && (
                <NewExperimentPage
                  personas={personas}
                  initialPersonaId={preselectedPersonaId}
                  submitting={submitting}
                  aiConfigured={Boolean(health?.ai.configured)}
                  aiModel={health?.ai.model || 'gemini-3.5-flash-lite'}
                  onStartExperiment={handleStartExperiment}
                />
              )}
              {page === 'personas' && (
                <PersonaLabPage
                  personas={personas}
                  onCreatePersona={handleCreatePersona}
                  onDeletePersona={handleDeletePersona}
                  onUsePersona={(id) => {
                    setPreselectedPersonaId(id);
                    navigate('new');
                  }}
                />
              )}
              {page === 'monitor' && (
                <LiveMonitorPage
                  experiment={activeExperiment}
                  streamStatus={streamStatus}
                  onStop={(id) => void handleStopExperiment(id)}
                  onOpenReport={(id) => void handleOpenExperiment(id, 'reports')}
                  onOpenEvaluation={(id) => void handleOpenExperiment(id, 'evaluation')}
                  onNewExperiment={() => navigate('new')}
                />
              )}
              {page === 'history' && (
                <HistoryPage
                  experiments={history}
                  personas={personas}
                  onViewExperiment={(id) => void handleOpenExperiment(id, 'monitor')}
                  onOpenReport={(id) => void handleOpenExperiment(id, 'reports')}
                  onDeleteExperiment={(id) => void handleDeleteExperiment(id)}
                  onNewExperiment={() => navigate('new')}
                />
              )}
              {page === 'compare' && (
                <ComparisonPage
                  comparison={comparison}
                  allExperiments={history}
                  selectedIds={compareIds}
                  includeSupplementary={includeSupplementary}
                  loading={compareLoading}
                  error={globalError}
                  onToggleId={handleToggleCompareId}
                  onToggleSupplementary={() => setIncludeSupplementary((v) => !v)}
                  onClearSelection={() => setCompareIds([])}
                  onRetry={() => void refreshComparison(compareIds, includeSupplementary)}
                  onNewExperiment={() => navigate('new')}
                />
              )}
              {page === 'analytics' && (
                <AnalyticsPage
                  analytics={analytics}
                  loading={loading}
                  error={globalError}
                  onRetry={() => void refreshCoreData()}
                  onNewExperiment={() => navigate('new')}
                />
              )}
              {page === 'evaluation' && (
                <EvaluationPage
                  experiments={history}
                  selectedExperiment={currentEvalExperiment}
                  onSelectExperimentId={(id) => void handleOpenExperiment(id, 'evaluation')}
                  onOpenReport={(id) => void handleOpenExperiment(id, 'reports')}
                  onNewExperiment={() => navigate('new')}
                />
              )}
              {page === 'reports' && (
                <ReportsPage
                  experiments={history}
                  selectedExperimentId={selectedDetailId}
                  onSelectExperimentId={(id) => setSelectedDetailId(id)}
                  onNewExperiment={() => navigate('new')}
                />
              )}
              {page === 'methodology' && <MethodologyPage />}
            </motion.div>
          </AnimatePresence>
        </main>
      </div>
        </motion.div>
      )}
      </AnimatePresence>
    </MotionConfig>
  );
}
