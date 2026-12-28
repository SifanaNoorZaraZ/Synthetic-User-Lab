import type {
  AnalyticsSummary,
  ComparisonResponse,
  ExperimentCondition,
  ExperimentRecord,
  Persona,
  ResearchReport,
} from '../../shared/types.ts';

const TOKEN_STORAGE_KEY = 'sul_browser_identity_token_v1';

export function getApiBase(): string {
  const configured = import.meta.env.VITE_API_BASE_URL as string | undefined;
  return configured ? configured.replace(/\/+$/, '') : '';
}

export interface BrowserSession {
  token: string;
  browserId: string;
  expiresAt: string;
  isNew: boolean;
}

export interface HealthResponse {
  status: string;
  service: string;
  timestamp: string;
  ai: {
    configured: boolean;
    model: string;
    defaultMode: 'gemini' | 'fallback';
  };
  browser: {
    playwrightAvailable: boolean;
    activeSessions: number;
  };
  database: {
    engine: string;
  };
}

let cachedToken: string | null = null;
let tokenPromise: Promise<BrowserSession> | null = null;

function readStoredToken(): string | null {
  try {
    return localStorage.getItem(TOKEN_STORAGE_KEY);
  } catch {
    return null;
  }
}

function storeToken(token: string): void {
  cachedToken = token;
  try {
    localStorage.setItem(TOKEN_STORAGE_KEY, token);
  } catch {
    // ignore storage restriction
  }
}

export async function ensureBrowserToken(forceRefresh = false): Promise<BrowserSession> {
  if (!forceRefresh && tokenPromise) return tokenPromise;
  const existing = forceRefresh ? null : cachedToken || readStoredToken();

  tokenPromise = (async () => {
    const res = await fetch(`${getApiBase()}/session/browser-token`, {
      method: 'GET',
      credentials: 'include',
      headers: existing ? { 'X-Browser-Token': existing } : {},
    });
    if (!res.ok) {
      throw new Error('Could not initialize anonymous browser session.');
    }
    const data = (await res.json()) as BrowserSession;
    storeToken(data.token);
    return data;
  })().finally(() => {
    tokenPromise = null;
  });

  return tokenPromise;
}

async function apiFetch<T>(path: string, init: RequestInit = {}, retried = false): Promise<T> {
  const session = await ensureBrowserToken(false);
  const headers = new Headers(init.headers || {});
  headers.set('X-Browser-Token', session.token);
  if (init.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const res = await fetch(`${getApiBase()}${path}`, {
    ...init,
    headers,
    credentials: 'include',
  });

  if (res.status === 401 && !retried) {
    await ensureBrowserToken(true);
    return apiFetch<T>(path, init, true);
  }

  if (!res.ok) {
    let message = `Request failed (${res.status})`;
    try {
      const payload = (await res.json()) as { error?: string };
      if (payload.error) message = payload.error;
    } catch {
      // ignore non-JSON error
    }
    throw new Error(message);
  }

  return (await res.json()) as T;
}

export const api = {
  async health(): Promise<HealthResponse> {
    const res = await fetch(`${getApiBase()}/health`, { credentials: 'include' });
    if (!res.ok) throw new Error('Backend health check failed.');
    return (await res.json()) as HealthResponse;
  },

  async getPersonas(): Promise<Persona[]> {
    const data = await apiFetch<{ personas: Persona[] }>('/personas');
    return data.personas;
  },

  async createPersona(payload: Omit<Persona, 'id' | 'code' | 'isCustom' | 'createdAt'>): Promise<Persona> {
    const data = await apiFetch<{ persona: Persona }>('/personas', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    return data.persona;
  },

  async deletePersona(personaId: string): Promise<void> {
    await apiFetch(`/personas/${encodeURIComponent(personaId)}`, { method: 'DELETE' });
  },

  async runExperiment(payload: {
    websiteUrl: string;
    taskDescription: string;
    condition: ExperimentCondition;
    personaId: string;
    maxSteps: number;
    notes?: string;
  }): Promise<{ experimentId: string; status: string; experiment: ExperimentRecord; streamUrl: string }> {
    return apiFetch('/experiments/run', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async stopExperiment(experimentId: string): Promise<{ stopped: boolean; status: string }> {
    return apiFetch(`/experiments/${encodeURIComponent(experimentId)}/stop`, { method: 'POST' });
  },

  async deleteExperiment(experimentId: string): Promise<void> {
    await apiFetch(`/experiments/${encodeURIComponent(experimentId)}`, { method: 'DELETE' });
  },

  async getExperiment(experimentId: string): Promise<ExperimentRecord> {
    const data = await apiFetch<{ experiment: ExperimentRecord }>(
      `/experiments/${encodeURIComponent(experimentId)}`,
    );
    return data.experiment;
  },

  async getHistory(filters?: {
    search?: string;
    condition?: string;
    personaId?: string;
    status?: string;
    dateFrom?: string;
    dateTo?: string;
  }): Promise<ExperimentRecord[]> {
    const params = new URLSearchParams();
    if (filters?.search) params.set('search', filters.search);
    if (filters?.condition && filters.condition !== 'all') params.set('condition', filters.condition);
    if (filters?.personaId && filters.personaId !== 'all') params.set('personaId', filters.personaId);
    if (filters?.status && filters.status !== 'all') params.set('status', filters.status);
    if (filters?.dateFrom) params.set('dateFrom', filters.dateFrom);
    if (filters?.dateTo) params.set('dateTo', filters.dateTo);
    const qs = params.toString();
    const data = await apiFetch<{ experiments: ExperimentRecord[] }>(
      `/experiments/history${qs ? `?${qs}` : ''}`,
    );
    return data.experiments;
  },

  async compareSaved(ids?: string[], includeSupplementary = false): Promise<ComparisonResponse> {
    const params = new URLSearchParams();
    if (ids && ids.length > 0) params.set('ids', ids.join(','));
    if (includeSupplementary) params.set('includeSupplementary', 'true');
    const qs = params.toString() ? `?${params.toString()}` : '';
    return apiFetch<ComparisonResponse>(`/experiments/compare-saved${qs}`);
  },

  async getAnalytics(): Promise<AnalyticsSummary> {
    return apiFetch<AnalyticsSummary>('/analytics/summary');
  },

  async getReport(experimentId: string): Promise<{ report: ResearchReport; experiment: ExperimentRecord }> {
    return apiFetch(`/reports/${encodeURIComponent(experimentId)}`);
  },

  async getDownloadUrl(experimentId: string, format: 'pdf' | 'csv'): Promise<string> {
    const session = await ensureBrowserToken(false);
    return `${getApiBase()}/reports/${encodeURIComponent(experimentId)}/download?format=${format}&browserToken=${encodeURIComponent(session.token)}`;
  },
};
