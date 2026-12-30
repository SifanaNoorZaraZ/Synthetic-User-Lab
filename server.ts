import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express, { type NextFunction, type Request, type Response } from 'express';
import { z } from 'zod';
import { createServer as createViteServer } from 'vite';
import type { ExperimentCondition, Persona } from './shared/types.ts';
import {
  closeSharedBrowserForShutdown,
  getActiveRunCount,
  hasActiveDuplicateRun,
  isPlaywrightAvailable,
  startAutonomousExperiment,
  stopActiveExperiment,
  subscribeToExperiment,
} from './server/browserAgent.ts';
import {
  closeDb,
  computeAnalyticsSummary,
  computeComparison,
  createCustomPersona,
  deleteCustomPersona,
  deleteExperiment,
  getDb,
  getExperimentById,
  getPersonaById,
  getSavedReport,
  listExperiments,
  listPersonas,
  reconcileOrphanedExperiment,
  reconcileStaleRunningExperimentsOnStartup,
  saveReport,
} from './server/db.ts';
import { renderCampusConnectPage } from './server/demoCampusConnect.ts';
import { renderShopSmartPage } from './server/demoShopSmart.ts';
import { getConfiguredModel, isGeminiKeyConfigured } from './server/gemini.ts';
import {
  REPORT_SCHEMA_VERSION,
  buildResearchReport,
  generateExperimentCsv,
  generateReportPdfBuffer,
} from './server/reports.ts';
import {
  createBrowserToken,
  extractTokenFromRequest,
  setBrowserTokenCookie,
  validatePublicUrl,
  verifyBrowserToken,
} from './server/security.ts';

interface AuthedRequest extends Request {
  browserId?: string;
  browserToken?: string;
}

const RunExperimentSchema = z.object({
  websiteUrl: z.string().trim().min(3, 'Please enter a website URL.').max(2048),
  taskDescription: z.string().trim().min(8, 'Please describe the usability task (at least 8 characters).').max(1000),
  condition: z.enum(['E1', 'E2', 'E3']).default('E2'),
  personaId: z.string().trim().min(1).max(64).default('p1'),
  maxSteps: z.coerce.number().int().min(3).max(20).default(10),
  notes: z.string().trim().max(1000).optional().default(''),
});

const CustomPersonaSchema = z.object({
  name: z.string().trim().min(2).max(60),
  age: z.coerce.number().int().min(13).max(100),
  experience: z.string().trim().min(2).max(40),
  patience: z.coerce.number().int().min(1).max(10),
  memory: z.coerce.number().int().min(1).max(10),
  visualAbility: z.coerce.number().int().min(1).max(10),
  languageFluency: z.string().trim().min(2).max(60).default('Fluent English'),
  behaviour: z.string().trim().min(5).max(300),
  profile: z.string().trim().min(10).max(800),
  cognitiveCharacteristics: z.array(z.string().trim().min(2).max(200)).min(1).max(6),
  interactionPreferences: z.array(z.string().trim().min(2).max(200)).min(1).max(6),
  behaviouralRules: z.array(z.string().trim().min(2).max(200)).min(1).max(6),
  decisionStrategy: z.string().trim().min(5).max(300),
  taskExecutionStrategy: z.string().trim().min(5).max(300),
});

export function createApiApp(): express.Express {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '1mb' }));

  // Initialize SQLite database schema on boot
  getDb();

  // Security headers
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });

  // Configurable CORS for split Vercel/Render deployment
  const allowedOrigins = (process.env.ALLOWED_ORIGINS || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  app.use((req, res, next) => {
    const origin = req.headers.origin;
    if (origin && allowedOrigins.includes(origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Access-Control-Allow-Credentials', 'true');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Browser-Token');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
    }
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  });

  const requireBrowserIdentity = (req: AuthedRequest, res: Response, next: NextFunction) => {
    const raw = extractTokenFromRequest(req);
    const verified = verifyBrowserToken(raw);
    if (!verified) {
      res.status(401).json({
        error: 'Valid anonymous browser identity token required. Please request /session/browser-token.',
        code: 'TOKEN_REQUIRED',
      });
      return;
    }
    req.browserId = verified.browserId;
    req.browserToken = raw || undefined;
    next();
  };

  // GET /health
  app.get('/health', (_req, res) => {
    const pw = isPlaywrightAvailable();
    res.json({
      status: 'ok',
      service: 'synthetic-user-lab',
      timestamp: new Date().toISOString(),
      ai: {
        configured: isGeminiKeyConfigured(),
        model: getConfiguredModel(),
        defaultMode: isGeminiKeyConfigured() ? 'gemini' : 'fallback',
      },
      browser: {
        playwrightAvailable: pw.available,
        activeSessions: getActiveRunCount(),
      },
      database: {
        engine: 'sqlite',
      },
    });
  });

  // GET /session/browser-token
  app.get('/session/browser-token', (req: Request, res: Response) => {
    const existingRaw = extractTokenFromRequest(req);
    const existing = verifyBrowserToken(existingRaw);
    if (existing && existingRaw) {
      setBrowserTokenCookie(res, existingRaw);
      res.json({
        token: existingRaw,
        browserId: existing.browserId,
        expiresAt: new Date(existing.exp).toISOString(),
        isNew: false,
      });
      return;
    }
    const { token, payload } = createBrowserToken();
    setBrowserTokenCookie(res, token);
    res.json({
      token,
      browserId: payload.browserId,
      expiresAt: new Date(payload.exp).toISOString(),
      isNew: true,
    });
  });

  // Optional direct preview of CampusConnect demo website
  app.get('/demo/campusconnect*', (req, res) => {
    const subPath = req.path.replace(/^\/demo\/campusconnect/i, '') || '/';
    const rendered = renderCampusConnectPage(subPath);
    const rewritten = rendered.body.replaceAll('demo://campusconnect', '/demo/campusconnect');
    res.status(rendered.status).type('html').send(rewritten);
  });

  // Optional direct preview of ShopSmart e-commerce sandbox
  app.get('/demo/shopsmart*', (req, res) => {
    const queryIdx = req.originalUrl.indexOf('?');
    const qs = queryIdx >= 0 ? req.originalUrl.slice(queryIdx) : '';
    const subPath = (req.path.replace(/^\/demo\/shopsmart/i, '') || '/') + qs;
    const rendered = renderShopSmartPage(subPath);
    const rewritten = rendered.body.replaceAll('demo://shopsmart', '/demo/shopsmart');
    res.status(rendered.status).type('html').send(rewritten);
  });

  // GET /personas
  app.get('/personas', requireBrowserIdentity, (req: AuthedRequest, res: Response) => {
    const personas = listPersonas(req.browserId!);
    res.json({ personas });
  });

  // POST /personas
  app.post('/personas', requireBrowserIdentity, (req: AuthedRequest, res: Response) => {
    const parsed = CustomPersonaSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: 'Invalid persona profile.',
        details: parsed.error.flatten().fieldErrors,
      });
      return;
    }
    const existing = listPersonas(req.browserId!);
    const customCount = existing.filter((p) => p.isCustom).length;
    const persona: Persona = {
      id: `cp_${crypto.randomBytes(6).toString('hex')}`,
      code: `C${customCount + 1}`,
      ...parsed.data,
      isCustom: true,
    };
    const saved = createCustomPersona(req.browserId!, persona);
    res.status(201).json({ persona: saved });
  });

  // DELETE /personas/:personaId
  app.delete('/personas/:personaId', requireBrowserIdentity, (req: AuthedRequest, res: Response) => {
    const deleted = deleteCustomPersona(req.browserId!, req.params.personaId);
    if (!deleted) {
      res.status(404).json({ error: 'Custom persona not found.' });
      return;
    }
    res.json({ deleted: true });
  });

  // Shared handler for POST /experiments/run and POST /agent/autonomous
  const handleRunExperiment = async (req: AuthedRequest, res: Response, next: NextFunction) => {
    try {
      const parsed = RunExperimentSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: 'Please check your experiment inputs.',
        details: parsed.error.flatten().fieldErrors,
      });
      return;
    }

    const { websiteUrl, taskDescription, condition, personaId, maxSteps, notes } = parsed.data;
    const urlCheck = await validatePublicUrl(websiteUrl);
    if (!urlCheck.valid || !urlCheck.normalizedUrl) {
      res.status(400).json({
        error: urlCheck.error || 'Target URL did not pass safety validation.',
        code: 'URL_BLOCKED',
      });
      return;
    }

    const persona = getPersonaById(req.browserId!, personaId);
    if (!persona) {
      res.status(404).json({ error: `Selected persona "${personaId}" was not found.` });
      return;
    }

    const pw = isPlaywrightAvailable();
    if (!pw.available) {
      res.status(503).json({
        error: 'Headless Chromium browser executable is not available in this environment. Please verify Playwright installation.',
        code: 'BROWSER_UNAVAILABLE',
      });
      return;
    }

    if (
      hasActiveDuplicateRun({
        browserId: req.browserId!,
        websiteUrl: urlCheck.normalizedUrl,
        taskDescription,
        condition: condition as ExperimentCondition,
        personaId: persona.id,
      })
    ) {
      res.status(409).json({
        error: 'An identical experiment is already running for this session. Please wait for it to finish or stop it first.',
        code: 'DUPLICATE_ACTIVE_RUN',
      });
      return;
    }

    const started = startAutonomousExperiment({
      browserId: req.browserId!,
      websiteUrl: urlCheck.normalizedUrl,
      isDemoTarget: Boolean(urlCheck.isDemoTarget),
      taskDescription,
      condition: condition as ExperimentCondition,
      persona,
      maxSteps,
      notes,
    });

    if (!started.ok) {
      res.status(started.statusCode).json({ error: started.error });
      return;
    }

    const record = getExperimentById(req.browserId!, started.experimentId);
    res.status(202).json({
      experimentId: started.experimentId,
      status: 'running',
      experiment: record,
      streamUrl: `/experiments/${started.experimentId}/stream`,
    });
    } catch (err) {
      next(err);
    }
  };

  app.post('/experiments/run', requireBrowserIdentity, handleRunExperiment);
  app.post('/agent/autonomous', requireBrowserIdentity, handleRunExperiment);

  // GET /experiments/history
  app.get('/experiments/history', requireBrowserIdentity, (req: AuthedRequest, res: Response) => {
    const experiments = listExperiments(req.browserId!, {
      search: typeof req.query.search === 'string' ? req.query.search : undefined,
      condition: typeof req.query.condition === 'string' ? req.query.condition : undefined,
      personaId: typeof req.query.personaId === 'string' ? req.query.personaId : undefined,
      status: typeof req.query.status === 'string' ? req.query.status : undefined,
      dateFrom: typeof req.query.dateFrom === 'string' ? req.query.dateFrom : undefined,
      dateTo: typeof req.query.dateTo === 'string' ? req.query.dateTo : undefined,
      includeDetails: false,
    });
    res.json({ experiments, total: experiments.length });
  });

  // GET /experiments/compare-saved (must be declared BEFORE /experiments/:experimentId)
  app.get('/experiments/compare-saved', requireBrowserIdentity, (req: AuthedRequest, res: Response) => {
    const idsParam = typeof req.query.ids === 'string' ? req.query.ids : '';
    const ids = idsParam
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const includeSupplementary = req.query.includeSupplementary === 'true';
    const comparison = computeComparison(req.browserId!, ids.length ? ids : undefined, { includeSupplementary });
    res.json(comparison);
  });

  // GET /experiments/:experimentId
  app.get('/experiments/:experimentId', requireBrowserIdentity, (req: AuthedRequest, res: Response) => {
    const exp = getExperimentById(req.browserId!, req.params.experimentId);
    if (!exp) {
      res.status(404).json({ error: 'Experiment record not found for this browser identity.' });
      return;
    }
    res.json({ experiment: exp });
  });

  // GET /experiments/:experimentId/stream (SSE live monitoring)
  app.get('/experiments/:experimentId/stream', requireBrowserIdentity, (req: AuthedRequest, res: Response) => {
    const exp = getExperimentById(req.browserId!, req.params.experimentId);
    if (!exp) {
      res.status(404).json({ error: 'Experiment not found.' });
      return;
    }

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    let closed = false;
    let heartbeat: NodeJS.Timeout | null = null;
    let unsubscribe: (() => void) | null = null;

    const cleanup = () => {
      if (closed) return;
      closed = true;
      if (heartbeat) {
        clearInterval(heartbeat);
        heartbeat = null;
      }
      if (unsubscribe) {
        unsubscribe();
        unsubscribe = null;
      }
    };

    const send = (event: string, data: unknown) => {
      if (closed || res.writableEnded || res.destroyed) return;
      try {
        res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
      } catch {
        cleanup();
      }
    };

    send('snapshot', { experiment: exp });
    if (exp.status !== 'running' && exp.status !== 'queued') {
      send('complete', { status: exp.status });
      cleanup();
      if (!res.writableEnded) res.end();
      return;
    }

    unsubscribe = subscribeToExperiment(exp.id, (ev) => {
      send(ev.type, ev);
      if (ev.type === 'complete' || ev.type === 'error') {
        const latest = getExperimentById(req.browserId!, exp.id);
        if (latest) send('snapshot', { experiment: latest });
        cleanup();
        if (!res.writableEnded) res.end();
      }
    });

    heartbeat = setInterval(() => {
      if (closed || res.writableEnded || res.destroyed) {
        cleanup();
        return;
      }
      try {
        res.write(': ping\n\n');
      } catch {
        cleanup();
      }
    }, 8000);

    req.on('close', cleanup);
    res.on('close', cleanup);
  });

  // POST /experiments/:experimentId/stop
  app.post('/experiments/:experimentId/stop', requireBrowserIdentity, (req: AuthedRequest, res: Response) => {
    const exp = getExperimentById(req.browserId!, req.params.experimentId);
    if (!exp) {
      res.status(404).json({ error: 'Experiment not found.' });
      return;
    }
    const stopped = stopActiveExperiment(exp.id);
    if (!stopped && (exp.status === 'running' || exp.status === 'queued')) {
      const reconciled = reconcileOrphanedExperiment(req.browserId!, exp.id);
      res.json({ stopped: reconciled, status: reconciled ? 'stopped' : exp.status });
      return;
    }
    res.json({ stopped, status: stopped ? 'stopping' : exp.status });
  });

  // DELETE /experiments/:experimentId
  app.delete('/experiments/:experimentId', requireBrowserIdentity, (req: AuthedRequest, res: Response) => {
    const ok = deleteExperiment(req.browserId!, req.params.experimentId);
    if (!ok) {
      res.status(404).json({ error: 'Experiment not found.' });
      return;
    }
    res.json({ deleted: true });
  });

  // GET /analytics/summary
  app.get('/analytics/summary', requireBrowserIdentity, (req: AuthedRequest, res: Response) => {
    const summary = computeAnalyticsSummary(req.browserId!);
    res.json(summary);
  });

  const isReportStale = (report: ReturnType<typeof getSavedReport>, exp: NonNullable<ReturnType<typeof getExperimentById>>) => {
    if (!report || report.schemaVersion !== REPORT_SCHEMA_VERSION || !report.canonicalMetadata) return true;
    const live = exp.canonical;
    if (!live) return false;
    return (
      report.canonicalMetadata.executionMode !== live.executionMode ||
      report.canonicalMetadata.evaluationSource !== live.evaluationSource ||
      report.canonicalMetadata.researchEligibility !== live.researchEligibility ||
      report.canonicalMetadata.geminiActions !== live.geminiActions ||
      report.canonicalMetadata.fallbackActions !== live.fallbackActions ||
      report.canonicalMetadata.apiCallsAttempted !== live.apiCallsAttempted ||
      report.canonicalMetadata.apiCallsSucceeded !== live.apiCallsSucceeded ||
      report.canonicalMetadata.apiCallsFailed !== live.apiCallsFailed ||
      report.canonicalMetadata.lastApiStatus !== live.lastApiStatus ||
      report.canonicalMetadata.personaInstructionsSent !== live.personaInstructionsSent ||
      report.canonicalMetadata.personaBehaviorVerified !== live.personaBehaviorVerified ||
      report.canonicalMetadata.e3ConstraintsStatus !== live.e3ConstraintsStatus ||
      report.canonicalMetadata.informationExtractionStatus !== live.informationExtractionStatus ||
      report.canonicalMetadata.evidenceVerificationStatus !== live.evidenceVerificationStatus
    );
  };

  // GET /reports/:experimentId
  app.get('/reports/:experimentId', requireBrowserIdentity, (req: AuthedRequest, res: Response) => {
    const exp = getExperimentById(req.browserId!, req.params.experimentId);
    if (!exp) {
      res.status(404).json({ error: 'Experiment record not found.' });
      return;
    }
    let report = getSavedReport(req.browserId!, exp.id);
    if (isReportStale(report, exp) || req.query.refresh === 'true') {
      report = buildResearchReport(exp);
      saveReport(req.browserId!, report);
    }
    res.json({ report, experiment: exp });
  });

  // GET /reports/:experimentId/download?format=pdf|csv
  app.get(
    '/reports/:experimentId/download',
    requireBrowserIdentity,
    async (req: AuthedRequest, res: Response, next: NextFunction) => {
      try {
        const exp = getExperimentById(req.browserId!, req.params.experimentId);
        if (!exp) {
          res.status(404).json({ error: 'Experiment record not found.' });
          return;
        }
        const format = String(req.query.format || 'pdf').toLowerCase();
        if (format === 'csv') {
          const csv = generateExperimentCsv(exp);
          res.setHeader('Content-Type', 'text/csv; charset=utf-8');
          res.setHeader('Content-Disposition', `attachment; filename="synthetic-user-lab-${exp.id}.csv"`);
          res.send(csv);
          return;
        }

        let report = getSavedReport(req.browserId!, exp.id);
        if (isReportStale(report, exp)) {
          report = buildResearchReport(exp);
          saveReport(req.browserId!, report);
        }
        const pdfBuffer = await generateReportPdfBuffer(report!, exp);
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Disposition', `attachment; filename="synthetic-user-lab-${exp.id}.pdf"`);
        res.send(pdfBuffer);
      } catch (err) {
        next(err);
      }
    },
  );

  // Safe error handler
  app.use((err: Error, _req: Request, res: Response, next: NextFunction) => {
    console.error('[server error]', err.message);
    if (res.headersSent) {
      next(err);
      return;
    }
    if (/malformed database schema|database disk image is malformed|sqlite_corrupt/i.test(err.message)) {
      try {
        closeDb();
        getDb();
      } catch (recoverErr) {
        console.error('[db recovery failed]', recoverErr instanceof Error ? recoverErr.message : String(recoverErr));
      }
      res.status(503).json({
        error: 'The local SQLite database schema was temporarily out of sync and has been re-initialized. Please retry your request.',
      });
      return;
    }
    res.status(500).json({ error: 'An internal server error occurred.' });
  });

  return app;
}

async function startServer() {
  const app = createApiApp();
  const reconciled = reconcileStaleRunningExperimentsOnStartup();
  if (reconciled > 0) {
    console.log(`[startup] Reconciled ${reconciled} orphaned running experiment(s) from a prior server session.`);
  }
  const isProd = process.env.NODE_ENV === 'production';
  const port = Number(process.env.PORT || 3000);

  if (!isProd) {
    const enableHmr = process.env.ENABLE_HMR === 'true' && process.env.DISABLE_HMR !== 'true';
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: enableHmr,
        ws: enableHmr ? undefined : false,
      },
      appType: 'spa',
    });
    if (!enableHmr) {
      app.get('/@vite/client', async (_req, res, next) => {
        try {
          const transformed = await vite.transformRequest('/@vite/client');
          if (!transformed?.code) {
            next();
            return;
          }
          const patched = transformed.code
            .replace('transport.connect(createHMRHandler(handleMessage));', '/* HMR WebSocket disabled */')
            .replace('setupForwardConsoleHandler(transport, forwardConsole);', '/* console forward disabled */');
          res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
          res.setHeader('Cache-Control', 'no-cache');
          res.send(patched);
        } catch (err) {
          next(err);
        }
      });
    }
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('*', (req, res, next) => {
        if (req.path.startsWith('/api') || req.path.startsWith('/experiments') || req.path.startsWith('/reports')) {
          next();
          return;
        }
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  }

  const server = app.listen(port, '0.0.0.0', () => {
    const pw = isPlaywrightAvailable();
    console.log(`Synthetic User Lab server listening on http://localhost:${port}`);
    console.log(
      pw.available
        ? `[startup] Playwright Chromium ready (source=${pw.source}).`
        : '[startup] WARNING: Playwright Chromium executable not found. Run "npm run playwright:install:deps" or verify PLAYWRIGHT_BROWSERS_PATH.',
    );
  });

  const gracefulShutdown = () => {
    void closeSharedBrowserForShutdown().finally(() => {
      server.close(() => {
        closeDb();
        process.exit(0);
      });
    });
    setTimeout(() => {
      void closeSharedBrowserForShutdown();
      closeDb();
      process.exit(0);
    }, 3000).unref();
  };
  process.once('SIGINT', gracefulShutdown);
  process.once('SIGTERM', gracefulShutdown);
}

// Only start HTTP listener when executed directly (not imported by automated tests)
const isEntryPoint = process.argv[1] && path.resolve(process.argv[1]).endsWith('server.ts');
if (isEntryPoint) {
  startServer().catch((err) => {
    console.error('Failed to start server:', err);
    process.exit(1);
  });
}
