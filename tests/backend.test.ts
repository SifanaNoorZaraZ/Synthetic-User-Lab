import assert from 'node:assert/strict';
import http from 'node:http';
import { after, before, describe, it } from 'node:test';
import { chromium } from 'playwright-core';
import { createApiApp } from '../server.ts';
import {
  acquireBrowserInstance,
  capturePageSnapshot,
  closeSharedBrowserForShutdown,
  extractRateLimitOriginKey,
  fillInputReliably,
  formatListingLevelEvidence,
  getBrowserLaunchArgs,
  isNonEssentialTelemetryRequest,
  isPlaywrightAvailable,
  isRateLimitResponse,
  releaseBrowserInstance,
  waitForPageReady,
} from '../server/browserAgent.ts';
import {
  appendExperimentAction,
  finalizeExperiment,
  getExperimentById,
  insertExperimentSkeleton,
  resetDbForTesting,
  updateExperimentProgress,
} from '../server/db.ts';
import { renderCampusConnectPage } from '../server/demoCampusConnect.ts';
import {
  analyzeActionProgress,
  assessInfoTaskProgress,
  buildActionPromptPayload,
  buildDeterministicHeuristicEvaluation,
  buildPersonaConditionSystemPrompt,
  classifyGeminiError,
  computeRetryDelayMs,
  computeStateFingerprint,
  decideFallbackAction,
  detectTaskDomainMismatch,
  detectTaskIntent,
  executeGeminiJsonWithPolicy,
  extractBudgetConstraint,
  extractRetryWindow,
  extractSearchQueryFromTask,
  formatTableSummaryLine,
  getInFlightGeminiRequestCount,
  parseRetryWindowToMs,
  findSearchControls,
  getConfiguredFallbackModel,
  getConfiguredModel,
  getGeminiActionThinkingLevel,
  getGeminiEvalThinkingLevel,
  getGeminiEvalTimeoutMs,
  getGeminiMaxRetries,
  getGeminiTimeoutMs,
  isBackwardOrExitControl,
  isGroundedE3Note,
  isGroundedPersonaNote,
  isInfoExtractionTaskDescription,
  isRegistrationTaskDescription,
  isSearchTaskDescription,
  parsePriceValue,
  rankProductsForTask,
  recordCollectedInfoEntry,
  resetGeminiCooldownForTesting,
  validateAgentDecision,
  verifyInfoRetrievalEvidence,
  verifyProductDiscoveryEvidence,
  verifyRegistrationMilestones,
  type CollectedInfoEntry,
  type ObservedProductRecord,
} from '../server/gemini.ts';
import { buildResearchReport } from '../server/reports.ts';
import {
  clearDnsValidationCacheForTesting,
  createBrowserToken,
  getDnsValidationStats,
  isPrivateOrReservedIp,
  validatePublicUrl,
  verifyBrowserToken,
} from '../server/security.ts';
import {
  classifyFallbackCategory,
  deriveCanonicalExecutionMetadata,
  formatFallbackCategoryLabel,
} from '../shared/executionMetadata.ts';
import {
  DEFAULT_PERSONAS,
  HEURISTICS,
  type ExperimentAction,
  type ExperimentRecord,
  type ResearchReport,
} from '../shared/types.ts';

let server: http.Server;
let baseUrl: string;

async function req(
  path: string,
  options: RequestInit = {},
): Promise<{ status: number; headers: Headers; body: string; json: <T>() => T }> {
  const res = await fetch(`${baseUrl}${path}`, options);
  const body = await res.text();
  return {
    status: res.status,
    headers: res.headers,
    body,
    json: <T>() => JSON.parse(body) as T,
  };
}

describe('Synthetic User Lab Backend API & Security', () => {
  before(async () => {
    resetDbForTesting(':memory:');
    const app = createApiApp();
    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const addr = server.address();
        if (addr && typeof addr === 'object') {
          baseUrl = `http://127.0.0.1:${addr.port}`;
        }
        resolve();
      });
    });
  });

  after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it('returns healthy status from GET /health', async () => {
    const res = await req('/health');
    assert.equal(res.status, 200);
    const data = res.json<{ status: string; database: { engine: string }; browser: { playwrightAvailable: boolean } }>();
    assert.equal(data.status, 'ok');
    assert.equal(data.database.engine, 'sqlite');
    assert.equal(typeof data.browser.playwrightAvailable, 'boolean');
  });

  it('issues and verifies HMAC-signed anonymous browser tokens', async () => {
    const res = await req('/session/browser-token');
    assert.equal(res.status, 200);
    const data = res.json<{ token: string; browserId: string; isNew: boolean }>();
    assert.equal(data.isNew, true);
    assert.match(data.browserId, /^br_[a-f0-9]{32}$/);
    const verified = verifyBrowserToken(data.token);
    assert.equal(verified?.browserId, data.browserId);

    // Reject tampered token
    assert.equal(verifyBrowserToken(`${data.token}tamper`), null);
    const { token: fresh } = createBrowserToken();
    assert.ok(verifyBrowserToken(fresh));
  });

  it('rejects unauthenticated access to protected endpoints', async () => {
    const hist = await req('/experiments/history');
    assert.equal(hist.status, 401);
    const analytics = await req('/analytics/summary');
    assert.equal(analytics.status, 401);
    const run = await req('/experiments/run', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ websiteUrl: 'demo://campusconnect', taskDescription: 'Test task description' }),
    });
    assert.equal(run.status, 401);
  });

  it('blocks SSRF targets, private IPs, metadata endpoints, and non-http schemes', async () => {
    assert.equal(isPrivateOrReservedIp('127.0.0.1'), true);
    assert.equal(isPrivateOrReservedIp('10.0.0.5'), true);
    assert.equal(isPrivateOrReservedIp('172.16.4.1'), true);
    assert.equal(isPrivateOrReservedIp('192.168.1.10'), true);
    assert.equal(isPrivateOrReservedIp('169.254.169.254'), true);
    assert.equal(isPrivateOrReservedIp('::1'), true);
    assert.equal(isPrivateOrReservedIp('93.184.216.34'), false);

    assert.equal((await validatePublicUrl('http://localhost:3000')).valid, false);
    assert.equal((await validatePublicUrl('http://127.0.0.1/admin')).valid, false);
    assert.equal((await validatePublicUrl('http://169.254.169.254/latest/meta-data/')).valid, false);
    assert.equal((await validatePublicUrl('file:///etc/passwd')).valid, false);
    assert.equal((await validatePublicUrl('ftp://example.com')).valid, false);
    assert.equal((await validatePublicUrl('demo://campusconnect')).isDemoTarget, true);
    assert.equal((await validatePublicUrl('https://93.184.216.34/', { skipDns: true })).valid, true);
  });

  it('isolates visitor histories, computes comparison gracefully, and generates PDF/CSV reports', async () => {
    const tA = (await req('/session/browser-token')).json<{ token: string; browserId: string }>();
    const tB = (await req('/session/browser-token')).json<{ token: string; browserId: string }>();

    // Empty state comparison must NOT return HTTP 400
    const emptyCmp = await req('/experiments/compare-saved', {
      headers: { 'X-Browser-Token': tA.token },
    });
    assert.equal(emptyCmp.status, 200);
    assert.equal(emptyCmp.json<{ eligible: boolean }>().eligible, false);

    // Seed two real DB records for Browser A only
    const seed = (id: string, condition: 'E1' | 'E2', personaIdx: number) => {
      insertExperimentSkeleton({
        id,
        browserId: tA.browserId,
        websiteUrl: 'demo://campusconnect',
        isDemoTarget: true,
        taskDescription: 'Complete CampusConnect registration using dummy details',
        condition,
        personaId: DEFAULT_PERSONAS[personaIdx].id,
        personaSnapshot: DEFAULT_PERSONAS[personaIdx],
        maxSteps: 8,
        notes: 'Automated test run',
        status: 'running',
        executionMode: 'fallback',
        executionModeReason: 'Unit test seed',
        aiModel: 'gemini-helium',
        startedAt: new Date().toISOString(),
      });
      appendExperimentAction(id, {
        actionNumber: 1,
        actionType: 'navigate',
        targetElement: 'demo://campusconnect',
        reasoningSummary: 'Loaded sandbox landing page',
        observation: 'Landing heading visible',
        status: 'success',
        timestamp: new Date().toISOString(),
        durationMs: 400,
      });
      finalizeExperiment({
        experimentId: id,
        status: 'completed',
        executionMode: 'fallback',
        executionModeReason: 'Unit test seed',
        completionEvidence: 'Registration confirmed reference CC-102938',
        stopReason: 'Confirmed',
        summary: 'Completed test run',
        completedAt: new Date().toISOString(),
        executionTimeMs: 3200,
        taskCompleted: true,
        totalActions: 1,
        successfulActions: 1,
        failedActions: 0,
        retries: 0,
        actionSuccessRate: 100,
        issues: [
          {
            issueCode: 'UI-01',
            heuristicId: 2,
            heuristicCategory: HEURISTICS[1].name,
            description: 'Abbreviated SID label lacks plain language.',
            evidence: 'Observed "SID Code" label',
            severity: 2,
            affectedElement: 'SID Code',
            userImpact: 'Moderate confusion for non-native speakers.',
            suggestedImprovement: 'Rename to Student ID Number.',
          },
        ],
        heuristicScores: HEURISTICS.map((h) => ({
          heuristicId: h.id,
          name: h.name,
          score: h.id === 2 ? 68 : 84,
          issueCount: h.id === 2 ? 1 : 0,
          maxSeverity: h.id === 2 ? 2 : 0,
          notes: 'Seeded check',
        })),
      });
    };

    seed('exp_test_001', 'E1', 0);
    seed('exp_test_002', 'E2', 3);

    // Browser A sees 2 records & eligible comparison
    const histA = (await req('/experiments/history', { headers: { 'X-Browser-Token': tA.token } })).json<{ total: number }>();
    assert.equal(histA.total, 2);

    const cmpA = (await req('/experiments/compare-saved', { headers: { 'X-Browser-Token': tA.token } })).json<{
      eligible: boolean;
      totalEligible: number;
    }>();
    assert.equal(cmpA.eligible, true);
    assert.equal(cmpA.totalEligible, 2);

    // Browser B MUST NOT see Browser A's private experiment history
    const histB = (await req('/experiments/history', { headers: { 'X-Browser-Token': tB.token } })).json<{ total: number }>();
    assert.equal(histB.total, 0);
    const crossRead = await req('/experiments/exp_test_001', { headers: { 'X-Browser-Token': tB.token } });
    assert.equal(crossRead.status, 404);

    // Analytics reflects real DB counts
    const analyticsA = (await req('/analytics/summary', { headers: { 'X-Browser-Token': tA.token } })).json<{
      totalRuns: number;
      fallbackRuns: number;
      totalDetectedIssues: number;
    }>();
    assert.equal(analyticsA.totalRuns, 2);
    assert.equal(analyticsA.fallbackRuns, 2);
    assert.equal(analyticsA.totalDetectedIssues, 2);

    // Report JSON + CSV + PDF download
    const reportRes = await req('/reports/exp_test_001', { headers: { 'X-Browser-Token': tA.token } });
    assert.equal(reportRes.status, 200);
    assert.equal(reportRes.json<{ report: { sections: unknown[] } }>().report.sections.length, 15);

    const csvRes = await req('/reports/exp_test_001/download?format=csv', { headers: { 'X-Browser-Token': tA.token } });
    assert.equal(csvRes.status, 200);
    assert.ok(csvRes.body.includes('exp_test_001'));

    const pdfRes = await fetch(`${baseUrl}/reports/exp_test_001/download?format=pdf`, {
      headers: { 'X-Browser-Token': tA.token },
    });
    assert.equal(pdfRes.status, 200);
    assert.equal(pdfRes.headers.get('content-type'), 'application/pdf');
    const pdfBuf = Buffer.from(await pdfRes.arrayBuffer());
    assert.equal(pdfBuf.subarray(0, 4).toString(), '%PDF');
  });

  it('rejects SSRF URLs via POST /experiments/run before launching browser', async () => {
    const t = (await req('/session/browser-token')).json<{ token: string }>();
    const res = await req('/experiments/run', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Browser-Token': t.token },
      body: JSON.stringify({
        websiteUrl: 'http://127.0.0.1:3000/secret',
        taskDescription: 'Attempt forbidden internal request',
        condition: 'E1',
        personaId: 'p1',
        maxSteps: 5,
      }),
    });
    assert.equal(res.status, 400);
    assert.equal(res.json<{ code: string }>().code, 'URL_BLOCKED');
  });

  it('classifies AI Innovation Summit registration on Amazon.in as Task-Website Mismatch without usability penalties', () => {
    const mismatchExp: ExperimentRecord = {
      id: 'exp_mismatch_unit',
      browserId: 'br_unit_test',
      websiteUrl: 'https://www.amazon.in',
      isDemoTarget: false,
      completionEvidence: null,
      summary: '',
      taskDescription: 'Register for the AI Innovation Summit conference using dummy attendee details',
      condition: 'E2',
      personaId: DEFAULT_PERSONAS[0].id,
      personaSnapshot: DEFAULT_PERSONAS[0],
      maxSteps: 8,
      notes: '',
      status: 'incomplete',
      executionMode: 'fallback',
      executionModeReason: 'Deterministic unit test',
      aiModel: 'gemini-helium',
      stopReason: 'No event registration workflow exists on this retail marketplace.',
      startedAt: new Date().toISOString(),
      completedAt: new Date().toISOString(),
      actions: [
        {
          actionNumber: 1,
          actionType: 'navigate',
          targetElement: 'https://www.amazon.in',
          reasoningSummary: 'Loaded Amazon.in homepage to locate AI Innovation Summit registration.',
          observation: 'Observed e-commerce shopping cart, electronics deals, add to cart, buy now, and Amazon Prime navigation.',
          status: 'success',
          timestamp: new Date().toISOString(),
          durationMs: 650,
        },
        {
          actionNumber: 2,
          actionType: 'stop',
          targetElement: 'https://www.amazon.in',
          reasoningSummary: 'Stopped because Amazon.in is an online shopping store and does not host AI Innovation Summit registration.',
          observation: 'No conference or summit registration form was present.',
          status: 'success',
          timestamp: new Date().toISOString(),
          durationMs: 200,
        },
      ],
      issues: [],
      heuristicScores: [],
      metrics: {
        taskCompleted: false,
        taskCompletionRate: 0,
        totalActions: 2,
        successfulActions: 2,
        failedActions: 0,
        retries: 0,
        executionTimeMs: 850,
        actionSuccessRate: 100,
        usabilityIssueCount: 0,
        averageSeverity: 0,
        usabilityScore: 0,
      },
      isLegacyExcluded: false,
    };

    const mismatch = detectTaskDomainMismatch(mismatchExp);
    assert.ok(mismatch, 'Expected mismatch detector to flag Amazon.in summit registration');
    assert.equal(mismatch.detected, true);
    assert.equal(mismatch.classification, 'Task-Website Mismatch');

    const evalRes = buildDeterministicHeuristicEvaluation(mismatchExp, 'Unit test', mismatch);
    assert.equal(evalRes.taskMismatch?.detected, true);
    assert.equal(evalRes.taskMismatch?.classification, 'Task-Website Mismatch');
    assert.equal(evalRes.issues.length, 0, 'Mismatch must not produce a Nielsen heuristic defect');
    assert.ok(
      evalRes.scores.every((s) => s.score >= 84),
      'Target website heuristics must not be penalized for an unrelated task',
    );
    assert.ok(evalRes.summary.includes('Task-Website Mismatch'));
  });

  it('preserves genuine usability defects during a mismatched run and excludes mismatches from analytics and reports', async () => {
    const t = (await req('/session/browser-token')).json<{ token: string; browserId: string }>();

    // Run 1: Normal CampusConnect run with one genuine defect (severity 2)
    insertExperimentSkeleton({
      id: 'exp_normal_001',
      browserId: t.browserId,
      websiteUrl: 'demo://campusconnect',
      isDemoTarget: true,
      taskDescription: 'Complete CampusConnect registration',
      condition: 'E1',
      personaId: DEFAULT_PERSONAS[0].id,
      personaSnapshot: DEFAULT_PERSONAS[0],
      maxSteps: 8,
      notes: '',
      status: 'running',
      executionMode: 'gemini',
      aiModel: 'gemini-helium',
      startedAt: new Date().toISOString(),
    });
    appendExperimentAction('exp_normal_001', {
      actionNumber: 1,
      actionType: 'navigate',
      targetElement: 'demo://campusconnect',
      reasoningSummary: 'Loaded sandbox',
      observation: 'Observed SID Code label',
      status: 'success',
      timestamp: new Date().toISOString(),
      durationMs: 300,
    });
    finalizeExperiment({
      experimentId: 'exp_normal_001',
      status: 'completed',
      executionMode: 'gemini',
      completionEvidence: 'Confirmed',
      stopReason: 'Done',
      summary: 'Completed normally',
      completedAt: new Date().toISOString(),
      executionTimeMs: 2000,
      taskCompleted: true,
      totalActions: 1,
      successfulActions: 1,
      failedActions: 0,
      retries: 0,
      actionSuccessRate: 100,
      issues: [
        {
          issueCode: 'UI-01',
          heuristicId: 2,
          heuristicCategory: HEURISTICS[1].name,
          description: 'Abbreviated SID Code label lacks explanation.',
          evidence: 'Observed "SID Code"',
          severity: 2,
          affectedElement: 'SID Code',
          userImpact: 'Minor confusion.',
          suggestedImprovement: 'Use Student ID Number.',
        },
      ],
      heuristicScores: HEURISTICS.map((h) => ({
        heuristicId: h.id,
        name: h.name,
        score: h.id === 2 ? 70 : 84,
        issueCount: h.id === 2 ? 1 : 0,
        maxSeverity: h.id === 2 ? 2 : 0,
        notes: 'Check',
      })),
    });

    // Run 2: Mismatch-only run on Amazon.in (must NOT be counted as a defect or drag usability score)
    const amazonMismatchExp: ExperimentRecord = {
      id: 'exp_amazon_mismatch_only',
      browserId: t.browserId,
      websiteUrl: 'https://www.amazon.in',
      isDemoTarget: false,
      completionEvidence: null,
      summary: '',
      taskDescription: 'Register for the AI Innovation Summit conference',
      condition: 'E1',
      personaId: DEFAULT_PERSONAS[0].id,
      personaSnapshot: DEFAULT_PERSONAS[0],
      maxSteps: 8,
      notes: '',
      status: 'incomplete',
      executionMode: 'fallback',
      executionModeReason: 'Test',
      aiModel: 'gemini-helium',
      stopReason: 'Website is retail e-commerce, no event registration.',
      startedAt: new Date().toISOString(),
      completedAt: new Date().toISOString(),
      actions: [
        {
          actionNumber: 1,
          actionType: 'navigate',
          targetElement: 'https://www.amazon.in',
          reasoningSummary: 'Loaded retail storefront',
          observation: 'Shopping cart, add to cart, buy now, electronics deals',
          status: 'success',
          timestamp: new Date().toISOString(),
          durationMs: 400,
        },
      ],
      issues: [],
      heuristicScores: [],
      metrics: {
        taskCompleted: false,
        taskCompletionRate: 0,
        totalActions: 1,
        successfulActions: 1,
        failedActions: 0,
        retries: 0,
        executionTimeMs: 400,
        actionSuccessRate: 100,
        usabilityIssueCount: 0,
        averageSeverity: 0,
        usabilityScore: 0,
      },
      isLegacyExcluded: false,
    };

    const mismatchEval = buildDeterministicHeuristicEvaluation(amazonMismatchExp, 'Unit test');
    insertExperimentSkeleton({
      id: amazonMismatchExp.id,
      browserId: t.browserId,
      websiteUrl: amazonMismatchExp.websiteUrl,
      isDemoTarget: false,
      taskDescription: amazonMismatchExp.taskDescription,
      condition: 'E1',
      personaId: amazonMismatchExp.personaId,
      personaSnapshot: amazonMismatchExp.personaSnapshot,
      maxSteps: 8,
      notes: '',
      status: 'running',
      executionMode: 'fallback',
      aiModel: 'gemini-helium',
      startedAt: amazonMismatchExp.startedAt,
    });
    appendExperimentAction(amazonMismatchExp.id, amazonMismatchExp.actions[0]);
    finalizeExperiment({
      experimentId: amazonMismatchExp.id,
      status: 'incomplete',
      executionMode: 'fallback',
      completionEvidence: null,
      stopReason: amazonMismatchExp.stopReason,
      summary: mismatchEval.summary,
      completedAt: amazonMismatchExp.completedAt!,
      executionTimeMs: 400,
      taskCompleted: false,
      totalActions: 1,
      successfulActions: 1,
      failedActions: 0,
      retries: 0,
      actionSuccessRate: 100,
      issues: mismatchEval.issues,
      heuristicScores: mismatchEval.scores,
      taskMismatch: mismatchEval.taskMismatch,
    });

    // Run 3: Mixed scenario (mismatch + genuine failed action defect severity 3)
    const mixedExp: ExperimentRecord = {
      ...amazonMismatchExp,
      id: 'exp_amazon_mixed',
      actions: [
        amazonMismatchExp.actions[0],
        {
          actionNumber: 2,
          actionType: 'click',
          targetElement: 'Search Button',
          reasoningSummary: 'Clicked search button to verify if summit exists.',
          observation: 'Click timed out',
          errorDetails: 'Locator timeout after 5000ms',
          status: 'failed',
          timestamp: new Date().toISOString(),
          durationMs: 5000,
        },
      ],
    };
    const mixedEval = buildDeterministicHeuristicEvaluation(mixedExp, 'Unit test');
    assert.equal(mixedEval.taskMismatch?.detected, true);
    assert.equal(mixedEval.issues.length, 1, 'Genuine failed-action defect must be preserved');
    assert.equal(mixedEval.issues[0].heuristicId, 9);
    assert.equal(mixedEval.issues[0].classification, 'usability_defect');

    insertExperimentSkeleton({
      id: mixedExp.id,
      browserId: t.browserId,
      websiteUrl: mixedExp.websiteUrl,
      isDemoTarget: false,
      taskDescription: mixedExp.taskDescription,
      condition: 'E2',
      personaId: mixedExp.personaId,
      personaSnapshot: mixedExp.personaSnapshot,
      maxSteps: 8,
      notes: '',
      status: 'running',
      executionMode: 'fallback',
      aiModel: 'gemini-helium',
      startedAt: mixedExp.startedAt,
    });
    for (const a of mixedExp.actions) appendExperimentAction(mixedExp.id, a);
    finalizeExperiment({
      experimentId: mixedExp.id,
      status: 'incomplete',
      executionMode: 'fallback',
      completionEvidence: null,
      stopReason: mixedExp.stopReason,
      summary: mixedEval.summary,
      completedAt: mixedExp.completedAt!,
      executionTimeMs: 5400,
      taskCompleted: false,
      totalActions: 2,
      successfulActions: 1,
      failedActions: 1,
      retries: 0,
      actionSuccessRate: 50,
      issues: mixedEval.issues,
      heuristicScores: mixedEval.scores,
      taskMismatch: mixedEval.taskMismatch,
    });

    // Verify stored records preserve mismatch AND genuine defect separately
    const savedMismatchOnly = getExperimentById(t.browserId, 'exp_amazon_mismatch_only');
    assert.equal(savedMismatchOnly?.taskMismatch?.classification, 'Task-Website Mismatch');
    assert.equal(savedMismatchOnly?.metrics.usabilityIssueCount, 0);
    assert.equal(savedMismatchOnly?.metrics.averageSeverity, 0);
    assert.equal(savedMismatchOnly?.metrics.excludedMismatchCount, 1);

    const savedMixed = getExperimentById(t.browserId, 'exp_amazon_mixed');
    assert.equal(savedMixed?.taskMismatch?.detected, true);
    assert.equal(savedMixed?.metrics.usabilityIssueCount, 1);
    assert.equal(savedMixed?.metrics.averageSeverity, 3);
    assert.equal(savedMixed?.metrics.excludedMismatchCount, 1);

    // Historical record (Run 1) remains untouched and defaults cleanly
    const savedHistorical = getExperimentById(t.browserId, 'exp_normal_001');
    assert.equal(savedHistorical?.taskMismatch, null);
    assert.equal(savedHistorical?.metrics.usabilityIssueCount, 1);

    // Verify analytics distinguishes task mismatches from non-mismatch failures and genuine defects
    const analytics = (await req('/analytics/summary', { headers: { 'X-Browser-Token': t.token } })).json<{
      totalRuns: number;
      taskMismatchRuns: number;
      taskFailureRuns: number;
      totalDetectedIssues: number;
      excludedMismatchObservations: number;
      outcomeDistribution: Array<{ key: string; name: string; value: number }>;
    }>();
    assert.equal(analytics.totalRuns, 3);
    assert.equal(analytics.taskMismatchRuns, 2);
    assert.equal(analytics.taskFailureRuns, 0);
    assert.equal(analytics.totalDetectedIssues, 2, 'Only the 2 genuine defects should be counted');
    assert.equal(analytics.excludedMismatchObservations, 2);
    assert.ok(analytics.outcomeDistribution.some((o) => o.key === 'task_mismatch' && o.value === 2));

    // Verify report JSON & CSV export clearly distinguish mismatch observation
    const reportRes = await req('/reports/exp_amazon_mismatch_only', {
      headers: { 'X-Browser-Token': t.token },
    });
    assert.equal(reportRes.status, 200);
    assert.ok(reportRes.body.includes('Task-Website Mismatch'));
    assert.ok(reportRes.body.includes('NOT a Nielsen heuristic violation'));

    const csvRes = await req('/reports/exp_amazon_mixed/download?format=csv', {
      headers: { 'X-Browser-Token': t.token },
    });
    assert.equal(csvRes.status, 200);
    assert.ok(csvRes.body.includes('issue_classification'));
    assert.ok(csvRes.body.includes('task_mismatch_observation'));
    assert.ok(csvRes.body.includes('task_website_mismatch'));
    assert.ok(csvRes.body.includes('usability_defect'));
  });

  it('distinguishes Gemini quota exhaustion (non-retryable) from temporary timeouts and transient errors', () => {
    const quota = classifyGeminiError(
      new Error('429 Rate limit exceeded for model gemini-helium (limit: 20 requests per day on Free Tier). Please retry in 16h30m23s.'),
    );
    assert.equal(quota.code, 'QUOTA_EXHAUSTED');
    assert.equal(quota.retryable, false, 'Daily quota exhaustion must not trigger pointless retry loops');
    assert.ok(quota.message.includes('429'));
    assert.ok(quota.message.includes('Deterministic Fallback'));

    const timeout = classifyGeminiError(new Error('Request timed out after 15000ms'));
    assert.equal(timeout.code, 'TIMEOUT');
    assert.equal(timeout.retryable, true);
    assert.ok(timeout.message.includes('15000ms'));

    const upstream = classifyGeminiError(new Error('503 Service Unavailable'));
    assert.equal(upstream.code, 'UPSTREAM_ERROR');
    assert.equal(upstream.retryable, true);

    const badKey = classifyGeminiError(new Error('403 PERMISSION_DENIED'));
    assert.equal(badKey.code, 'API_KEY_INVALID');
    assert.equal(badKey.retryable, false);
  });

  it('executes Amazon-style search & nude lipstick product extraction in fallback mode using real Playwright DOM', async () => {
    const task = 'Find me a lipstick which is nude in colour.';
    assert.equal(isSearchTaskDescription(task), true);
    assert.equal(extractSearchQueryFromTask(task), 'nude lipstick');

    const pw = isPlaywrightAvailable();
    assert.equal(pw.available, true, 'Playwright Chromium should be available in test environment');

    const browser = await chromium.launch({
      headless: true,
      executablePath: pw.executablePath || undefined,
      args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage', '--disable-gpu'],
    });

    try {
      const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });

      // 1. Dense storefront HTML with 70 nav links BEFORE Amazon's search bar (tests priority sorting!)
      const navLinks = Array.from({ length: 70 }, (_, i) => `<a href="/cat-${i}">Category ${i}</a>`).join('');
      await page.setContent(`
        <html>
          <head><title>Online Shopping site in India: Amazon.in</title></head>
          <body>
            <header>${navLinks}</header>
            <form id="nav-search-bar-form" role="search" name="site-search" action="/s">
              <label for="twotabsearchtextbox">Search Amazon.in</label>
              <input id="twotabsearchtextbox" type="text" name="field-keywords" placeholder="Search Amazon.in" aria-label="Search Amazon.in" role="searchbox" />
              <input id="nav-search-submit-button" type="submit" value="Go" />
            </form>
            <button>Add to Cart</button>
            <button>Buy Now</button>
          </body>
        </html>
      `);

      const landingSnap = await capturePageSnapshot(page);
      assert.equal(landingSnap.hasCaptchaOrBlock, false);
      const { searchInput, searchSubmit } = findSearchControls(landingSnap.interactiveElements);
      assert.equal(searchInput?.id, 'twotabsearchtextbox', 'Must prioritize Amazon search bar ahead of 70 nav links');
      assert.equal(searchSubmit?.id, 'nav-search-submit-button', 'Must detect Amazon search submit control');

      const step1 = decideFallbackAction({
        taskDescription: task,
        persona: DEFAULT_PERSONAS[0],
        condition: 'E1',
        snapshot: landingSnap,
        history: [],
      });
      assert.equal(step1.actionType, 'type');
      assert.equal(step1.targetRefId, searchInput?.refId);
      assert.equal(step1.inputValue, 'nude lipstick');

      // Actually fill the search bar in Playwright & re-inspect DOM
      await page.locator(`[data-sul-id="${step1.targetRefId}"]`).fill(step1.inputValue!);
      const afterTypeSnap = await capturePageSnapshot(page);
      const step2 = decideFallbackAction({
        taskDescription: task,
        persona: DEFAULT_PERSONAS[0],
        condition: 'E1',
        snapshot: afterTypeSnap,
        history: [
          {
            actionNumber: 1,
            actionType: 'navigate',
            targetElement: 'https://www.amazon.in/',
            reasoningSummary: 'Loaded storefront',
            status: 'success',
            timestamp: new Date().toISOString(),
          },
          {
            actionNumber: 2,
            actionType: 'type',
            targetElement: step1.targetDescription,
            inputValue: step1.inputValue || undefined,
            reasoningSummary: step1.reasoningSummary,
            status: 'success',
            timestamp: new Date().toISOString(),
          },
        ],
      });
      assert.equal(step2.actionType, 'click');
      assert.equal(step2.targetRefId, afterTypeSnap.interactiveElements.find((e) => e.id === 'nav-search-submit-button')?.refId);

      // 2. Search results DOM with real product cards (one nude lipstick, one red lipstick)
      await page.setContent(`
        <html>
          <head><title>Amazon.in : nude lipstick</title></head>
          <body>
            <h1>Results</h1>
            <div data-component-type="s-search-result" data-asin="B001NUDE">
              <h2><a href="/dp/B001NUDE"><span>Lakme 9to5 Matte Lipstick — Nude Dream 3.6g</span></a></h2>
              <span class="a-price"><span class="a-offscreen">₹349</span></span>
              <span class="a-icon-alt">4.3 out of 5 stars</span>
              <button>Add to Cart</button>
            </div>
            <div data-component-type="s-search-result" data-asin="B002RED">
              <h2><a href="/dp/B002RED"><span>Classic Crimson Red Satin Lipstick 4g</span></a></h2>
              <span class="a-price"><span class="a-offscreen">₹299</span></span>
              <span class="a-icon-alt">4.0 out of 5 stars</span>
            </div>
          </body>
        </html>
      `);

      const resultsSnap = await capturePageSnapshot(page);
      assert.equal(resultsSnap.productListings?.length, 2);
      const step3 = decideFallbackAction({
        taskDescription: task,
        persona: DEFAULT_PERSONAS[0],
        condition: 'E1',
        snapshot: { ...resultsSnap, url: 'https://www.amazon.in/s?k=nude+lipstick' },
        history: [
          {
            actionNumber: 2,
            actionType: 'type',
            targetElement: 'Search Amazon.in',
            inputValue: 'nude lipstick',
            reasoningSummary: 'Entered query',
            status: 'success',
            timestamp: new Date().toISOString(),
          },
          {
            actionNumber: 3,
            actionType: 'click',
            targetElement: 'Go',
            reasoningSummary: 'Submitted search',
            status: 'success',
            timestamp: new Date().toISOString(),
          },
        ],
      });
      assert.equal(step3.actionType, 'stop');
      assert.equal(step3.taskAppearsComplete, true);
      assert.ok(step3.completionEvidence?.includes('Lakme 9to5 Matte Lipstick — Nude Dream 3.6g'));
      assert.ok(step3.completionEvidence?.includes('₹349'));
      assert.ok(!step3.completionEvidence?.includes('Classic Crimson Red'), 'Should filter to nude shade matches');

      // 3. Amazon bot-protection validateCaptcha interstitial detection & non-penalty evaluation
      await page.setContent(`
        <html>
          <head><title>Amazon.in</title></head>
          <body>
            <!-- To discuss automated access to Amazon data please contact api-services-support@amazon.com. -->
            <h4>Click the button below to continue shopping</h4>
            <form method="get" action="/errors_page/validateCaptcha">
              <input type="hidden" name="field-keywords" value="" />
              <button type="submit">Continue shopping</button>
            </form>
          </body>
        </html>
      `);
      const blockedSnap = await capturePageSnapshot(page);
      assert.equal(blockedSnap.hasCaptchaOrBlock, true, 'Must detect Amazon validateCaptcha interstitial as bot gate');
      assert.ok(blockedSnap.blockReason?.includes('validateCaptcha'));

      const blockedEval = buildDeterministicHeuristicEvaluation(
        {
          websiteUrl: 'https://www.amazon.in/',
          taskDescription: task,
          condition: 'E1',
          executionMode: 'fallback',
          personaSnapshot: DEFAULT_PERSONAS[0],
          status: 'blocked',
          completionEvidence: null,
          stopReason: blockedSnap.blockReason || 'Blocked by CAPTCHA',
          actions: [
            {
              actionNumber: 1,
              actionType: 'navigate',
              targetElement: 'https://www.amazon.in/',
              reasoningSummary: 'Opened Amazon.in',
              status: 'success',
              timestamp: new Date().toISOString(),
            },
            {
              actionNumber: 2,
              actionType: 'stop',
              targetElement: 'Access Verification / CAPTCHA',
              reasoningSummary: 'Stopped safely at bot gate',
              errorDetails: blockedSnap.blockReason,
              status: 'blocked',
              timestamp: new Date().toISOString(),
            },
          ],
        },
        'Gemini API quota or rate limit exceeded (HTTP 429).',
      );
      assert.equal(blockedEval.issues.length, 0, 'Bot protection block must not be recorded as a website usability defect');
      assert.ok(blockedEval.scores.every((s) => s.score === 0), 'Unobservable bot-blocked runs must be marked score=0 (Not scored), not inflated to 84');
      assert.ok(blockedEval.summary.includes('bot-verification'));
    } finally {
      await browser.close();
    }
  });

  it('filters backward and exit controls without blocking forward registration links', () => {
    assert.equal(isRegistrationTaskDescription('Register for the AI Innovation Summit using dummy test info'), true);

    assert.equal(isBackwardOrExitControl({ text: 'Back to Events' }), true);
    assert.equal(isBackwardOrExitControl({ text: 'Go Back' }), true);
    assert.equal(isBackwardOrExitControl({ text: 'Previous' }), true);
    assert.equal(isBackwardOrExitControl({ text: 'Home' }), true);
    assert.equal(isBackwardOrExitControl({ text: 'Cancel' }), true);
    assert.equal(isBackwardOrExitControl({ text: 'Exit' }), true);
    assert.equal(isBackwardOrExitControl({ text: 'Return to Events Directory' }), true);

    assert.equal(isBackwardOrExitControl({ text: 'Proceed to Student Registration' }), false);
    assert.equal(isBackwardOrExitControl({ text: 'Student Registration' }), false);
    assert.equal(isBackwardOrExitControl({ text: 'Registration Form' }), false);
    assert.equal(isBackwardOrExitControl({ text: 'Confirm RSVP' }), false);
    assert.equal(isBackwardOrExitControl({ text: 'Register Now' }), false);
  });

  it('preserves task context and verifies full CampusConnect registration flow in real Playwright', async () => {
    const task = 'Find the AI Innovation Summit on CampusConnect and register using dummy test details.';
    const pw = isPlaywrightAvailable();
    assert.equal(pw.available, true, 'Playwright Chromium should be available in test environment');

    const browser = await chromium.launch({
      headless: true,
      executablePath: pw.executablePath || undefined,
      args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage', '--disable-gpu'],
    });

    try {
      const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });

      // 1. Event details page (even with a synthetic "Direct Summit Bypass" shortcut added)
      const detailsHtml = renderCampusConnectPage('/events/ai-innovation-summit').body.replace(
        '<a class="btn-ghost" href="demo://campusconnect/events">Back to Events</a>',
        '<a class="btn-ghost" href="demo://campusconnect/events">Back to Events</a><a class="btn-ghost" href="demo://campusconnect/bypass">Direct Summit Bypass</a>',
      );
      await page.setContent(detailsHtml);
      const detailsSnap = {
        ...(await capturePageSnapshot(page)),
        url: 'demo://campusconnect/events/ai-innovation-summit',
      };

      const history: ExperimentAction[] = [
        {
          actionNumber: 1,
          actionType: 'navigate',
          targetElement: 'demo://campusconnect',
          pageUrl: 'demo://campusconnect',
          reasoningSummary: 'Loaded CampusConnect portal',
          status: 'success',
          timestamp: new Date().toISOString(),
        },
        {
          actionNumber: 2,
          actionType: 'click',
          targetElement: 'AI Innovation Summit 2026',
          pageUrl: 'demo://campusconnect/events/ai-innovation-summit',
          reasoningSummary: 'Opened AI Innovation Summit details',
          status: 'success',
          timestamp: new Date().toISOString(),
        },
      ];

      const detailsDecision = decideFallbackAction({
        taskDescription: task,
        persona: DEFAULT_PERSONAS[0],
        condition: 'E1',
        snapshot: detailsSnap,
        history,
      });
      assert.equal(detailsDecision.actionType, 'click');
      assert.match(detailsDecision.targetDescription, /Proceed to Student Registration/i);
      assert.doesNotMatch(detailsDecision.targetDescription, /Back to Events|Direct Summit Bypass/i);

      // 2. Registration form page: fills required dummy fields, skips pre-populated selects, clicks Confirm RSVP
      await page.setContent(renderCampusConnectPage('/register').body);

      for (let i = 0; i < 6; i++) {
        const formSnap = {
          ...(await capturePageSnapshot(page)),
          url: 'demo://campusconnect/register?event=ai-innovation-summit',
        };
        const decision = decideFallbackAction({
          taskDescription: task,
          persona: DEFAULT_PERSONAS[0],
          condition: 'E1',
          snapshot: formSnap,
          history,
        });

        if (decision.actionType === 'type' && decision.targetRefId) {
          await page.locator(`[data-sul-id="${decision.targetRefId}"]`).fill(decision.inputValue || '');
          history.push({
            actionNumber: history.length + 1,
            actionType: 'type',
            targetElement: decision.targetDescription,
            inputValue: decision.inputValue || undefined,
            pageUrl: formSnap.url,
            reasoningSummary: decision.reasoningSummary,
            status: 'success',
            timestamp: new Date().toISOString(),
          });
        } else if (decision.actionType === 'select' && decision.targetRefId) {
          const optVal = decision.inputValue || '';
          const loc = page.locator(`[data-sul-id="${decision.targetRefId}"]`);
          await loc.selectOption({ label: optVal }).catch(() => loc.selectOption(optVal));
          history.push({
            actionNumber: history.length + 1,
            actionType: 'select',
            targetElement: decision.targetDescription,
            inputValue: optVal,
            pageUrl: formSnap.url,
            reasoningSummary: decision.reasoningSummary,
            status: 'success',
            timestamp: new Date().toISOString(),
          });
        } else if (decision.actionType === 'click' && decision.targetRefId) {
          // Clicking Confirm RSVP must NEVER prematurely declare task complete before confirmation DOM renders
          assert.equal(decision.taskAppearsComplete, false);
          assert.match(decision.targetDescription, /Confirm RSVP/i);
          history.push({
            actionNumber: history.length + 1,
            actionType: 'click',
            targetElement: decision.targetDescription,
            pageUrl: formSnap.url,
            reasoningSummary: decision.reasoningSummary,
            status: 'success',
            timestamp: new Date().toISOString(),
          });
          break;
        } else {
          assert.fail(`Unexpected fallback action during CampusConnect registration: ${JSON.stringify(decision)}`);
        }
      }

      // Ensure already-selected dropdowns (eventSelect, attendance) were NOT needlessly touched
      const selectedTargets = history.filter((h) => h.actionType === 'select').map((h) => h.targetElement);
      assert.equal(selectedTargets.length, 1, 'Should only select the unselected required Track/Department dropdown');

      // Ensure dummy inputs were entered
      assert.ok(history.filter((h) => h.actionType === 'type').length >= 3, 'Should fill name, email, and student ID');

      // Verify premature milestone check fails BEFORE confirmation page appears
      const beforeConfirmSnap = {
        ...(await capturePageSnapshot(page)),
        url: 'demo://campusconnect/register?event=ai-innovation-summit',
      };
      const prematureCheck = verifyRegistrationMilestones({
        taskDescription: task,
        history,
        snapshot: beforeConfirmSnap,
        completionEvidence: 'Clicked Confirm RSVP',
      });
      assert.equal(prematureCheck.verified, false);
      assert.ok(prematureCheck.missing.some((m) => /confirmation/i.test(m)));

      // 3. Confirmation screen rendered after form submission
      await page.setContent(`
        <html>
          <head><title>Registration Confirmed — CampusConnect</title></head>
          <body>
            <div class="confirm-box">
              <h1>You are registered for the AI Innovation Summit 2026</h1>
              <p>Reference ID: CC-948210 · Confirmed</p>
            </div>
          </body>
        </html>
      `);
      const confirmSnap = {
        ...(await capturePageSnapshot(page)),
        url: 'demo://campusconnect/register/confirmed',
      };
      const confirmDecision = decideFallbackAction({
        taskDescription: task,
        persona: DEFAULT_PERSONAS[0],
        condition: 'E1',
        snapshot: confirmSnap,
        history,
      });
      assert.equal(confirmDecision.actionType, 'stop');
      assert.equal(confirmDecision.taskAppearsComplete, true);
      assert.ok(confirmDecision.completionEvidence);
      const verifiedCheck = verifyRegistrationMilestones({
        taskDescription: task,
        history,
        snapshot: confirmSnap,
        completionEvidence: confirmDecision.completionEvidence,
      });
      assert.equal(verifiedCheck.verified, true);
      assert.equal(verifiedCheck.missing.length, 0);
    } finally {
      await browser.close();
    }
  });

  it('rejects premature Confirm & Register Pass completion without verified form data or confirmation', () => {
    const check = verifyRegistrationMilestones({
      taskDescription: 'Register for the AI Innovation Summit',
      history: [
        {
          actionNumber: 1,
          actionType: 'click',
          targetElement: 'Confirm & Register Pass',
          pageUrl: 'https://example.org/summit',
          reasoningSummary: 'Clicked button',
          status: 'success',
          timestamp: new Date().toISOString(),
        },
      ],
      snapshot: {
        url: 'https://example.org/summit',
        title: 'AI Innovation Summit',
        headings: ['AI Innovation Summit'],
        bodyExcerpt: 'Summit overview and pass options. Please complete your registration details.',
        scrollY: 0,
        scrollHeight: 900,
        interactiveElements: [],
        visibleErrors: [],
        hasLoginWall: false,
        hasPaymentForm: false,
        hasCaptchaOrBlock: false,
      },
      completionEvidence: 'Clicked Confirm & Register Pass',
    });
    assert.equal(check.verified, false);
    assert.ok(check.missing.some((m) => /dummy registration fields/i.test(m)));
    assert.ok(check.missing.some((m) => /confirmation/i.test(m)));
  });

  it('tracks DOM/scroll state fingerprints and stops when prior scroll revealed no new content', () => {
    const baseSnap = {
      url: 'demo://campusconnect/events',
      title: 'Events',
      headings: ['Upcoming Events'],
      bodyExcerpt: 'AI Innovation Summit 2026 details listed below.',
      scrollY: 0,
      scrollHeight: 1800,
      interactiveElements: [],
      visibleErrors: [],
      hasLoginWall: false,
      hasPaymentForm: false,
      hasCaptchaOrBlock: false,
    };

    const fpA = computeStateFingerprint(baseSnap);
    const fpA_copy = computeStateFingerprint({ ...baseSnap });
    const fpScrolled = computeStateFingerprint({ ...baseSnap, scrollY: 650 });
    const fpChangedText = computeStateFingerprint({ ...baseSnap, bodyExcerpt: 'Loaded more events including Quantum Lab.' });

    assert.equal(fpA, fpA_copy);
    assert.notEqual(fpA, fpScrolled);
    assert.notEqual(fpA, fpChangedText);

    const stopDecision = decideFallbackAction({
      taskDescription: 'Find the registration button for the summit',
      persona: DEFAULT_PERSONAS[0],
      condition: 'E1',
      snapshot: baseSnap,
      history: [
        {
          actionNumber: 1,
          actionType: 'scroll',
          targetElement: 'Viewport (down)',
          reasoningSummary: 'Scrolled to inspect below the fold',
          observation: 'No new content revealed (scroll position unchanged at 0px).',
          status: 'success',
          timestamp: new Date().toISOString(),
        },
      ],
    });
    assert.equal(stopDecision.actionType, 'stop');
    assert.equal(stopDecision.taskAppearsComplete, false);
    assert.match(stopDecision.reasoningSummary, /no new content|unchanged|progress/i);
  });

  it('reproduces CampusConnect live DOM quirks without newsletter hijack, HUB CampusConnect detour, or Reserve Seat misclick', async () => {
    const task = 'Find the AI Innovation Summit 2026 event and register for it using dummy student details.';
    const pw = isPlaywrightAvailable();
    assert.equal(pw.available, true, 'Playwright Chromium should be available in test environment');

    const browser = await chromium.launch({
      headless: true,
      executablePath: pw.executablePath || undefined,
      args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage', '--disable-gpu'],
    });

    try {
      const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });

      // 1. Landing page matching https://campusconnect-demo-nine.vercel.app/
      await page.setContent(`
        <html>
          <head><title>CampusConnect — Events</title></head>
          <body>
            <header>
              <a href="index.html" class="brand-link">
                <span class="brand-badge">Hub</span>
                <span class="brand-name">CampusConnect</span>
              </a>
              <nav>
                <a href="index.html">Upcoming Events</a>
                <a href="event-details.html">Featured Summit</a>
              </nav>
            </header>
            <main>
              <a href="event-details.html" class="btn-obscure">Direct Summit Bypass »</a>
              <article class="event-card">
                <h2>AI Innovation Summit 2026</h2>
                <a href="event-details.html" class="btn btn-primary">View &amp; Register</a>
              </article>
              <article class="event-card">
                <h2>National Student HackFest</h2>
                <button class="btn">Reserve Seat</button>
              </article>
              <article class="event-card">
                <h2>Human Factors &amp; Usability Symposium</h2>
                <a href="event-details.html" class="btn">Details</a>
              </article>
            </main>
            <footer>
              <input type="email" placeholder="Join campus newsletter..." />
              <a href="event-details.html">AI Summit 2026</a>
            </footer>
          </body>
        </html>
      `);

      const homeSnap = {
        ...(await capturePageSnapshot(page)),
        url: 'https://campusconnect-demo-nine.vercel.app/',
      };
      const newsletterEl = homeSnap.interactiveElements.find((e) => e.placeholder?.includes('newsletter'));
      const reserveBtn = homeSnap.interactiveElements.find((e) => e.text === 'Reserve Seat');
      const hubLink = homeSnap.interactiveElements.find((e) => e.text.includes('CampusConnect'));

      assert.equal(newsletterEl?.isNewsletterInput, true);
      assert.equal(reserveBtn?.type, 'button', 'Standalone <button> outside a <form> must not default to submit');
      assert.equal(hubLink?.isBrandHomeLink, true);
      assert.equal(isBackwardOrExitControl(hubLink!, 'https://campusconnect-demo-nine.vercel.app/event-details'), true);

      const step1 = decideFallbackAction({
        taskDescription: task,
        persona: DEFAULT_PERSONAS[0],
        condition: 'E1',
        snapshot: homeSnap,
        history: [],
      });
      assert.equal(step1.actionType, 'click');
      assert.equal(step1.targetDescription, 'View & Register');

      // 2. Event details page with inline #eventRegistrationForm and .form-error-feedback banner
      await page.setContent(`
        <html>
          <head><title>AI Innovation Summit 2026 — Event Details &amp; Registration | CampusConnect</title></head>
          <body>
            <header>
              <a href="index.html" class="brand-link"><span class="brand-badge">Hub</span><span class="brand-name">CampusConnect</span></a>
              <a href="index.html">← Back to Events</a>
              <a href="event-details.html">AI Innovation Summit</a>
            </header>
            <main>
              <h1>AI Innovation Summit 2026</h1>
              <aside>
                <div class="form-card">
                  <h3>Student Registration</h3>
                  <div id="formFeedback" class="form-error-feedback" style="display: block;">Please enter both your full first and last name separated by a space.</div>
                  <form id="eventRegistrationForm" novalidate>
                    <label for="studentName">Full Name *</label>
                    <input type="text" id="studentName" name="name" required />
                    <label for="studentEmail">College Email *</label>
                    <input type="email" id="studentEmail" name="email" required />
                    <label for="studentPhone">Phone Number *</label>
                    <input type="tel" id="studentPhone" name="phone" required />
                    <label for="studentCollege">College / Department *</label>
                    <input type="text" id="studentCollege" name="college" required />
                    <label for="sessionTrack">Preferred Session Track</label>
                    <select id="sessionTrack" name="track">
                      <option value="agents" selected>Track A: Autonomous Agent Architecture</option>
                      <option value="hci">Track B: Human Factors</option>
                    </select>
                    <button type="submit" id="submitRegistrationBtn">Confirm &amp; Register Pass</button>
                  </form>
                </div>
              </aside>
            </main>
            <footer><a href="index.html">Return to Home</a></footer>
          </body>
        </html>
      `);

      const detailsSnap = {
        ...(await capturePageSnapshot(page)),
        url: 'https://campusconnect-demo-nine.vercel.app/event-details',
      };
      assert.equal(detailsSnap.visibleErrors.length, 1, 'Must capture visible .form-error-feedback validation banner');
      assert.match(detailsSnap.visibleErrors[0], /first and last name/i);

      const history: ExperimentAction[] = [
        {
          actionNumber: 1,
          actionType: 'click',
          targetElement: 'View & Register',
          pageUrl: 'https://campusconnect-demo-nine.vercel.app/event-details',
          reasoningSummary: 'Opened AI Innovation Summit details',
          status: 'success',
          timestamp: new Date().toISOString(),
        },
      ];

      // Fill all 4 required fields with valid dummy values, skip pre-selected sessionTrack, then click Confirm & Register Pass
      for (let i = 0; i < 6; i++) {
        const snap = {
          ...(await capturePageSnapshot(page)),
          url: 'https://campusconnect-demo-nine.vercel.app/event-details',
        };
        const d = decideFallbackAction({
          taskDescription: task,
          persona: DEFAULT_PERSONAS[0],
          condition: 'E1',
          snapshot: snap,
          history,
        });
        if (d.actionType === 'type' && d.targetRefId) {
          await page.locator(`[data-sul-id="${d.targetRefId}"]`).fill(d.inputValue || '');
          history.push({
            actionNumber: history.length + 1,
            actionType: 'type',
            targetElement: d.targetDescription,
            inputValue: d.inputValue || undefined,
            pageUrl: snap.url,
            reasoningSummary: d.reasoningSummary,
            status: 'success',
            timestamp: new Date().toISOString(),
          });
        } else if (d.actionType === 'click' && d.targetRefId) {
          assert.equal(d.targetDescription, 'Confirm & Register Pass');
          assert.equal(d.taskAppearsComplete, false);
          history.push({
            actionNumber: history.length + 1,
            actionType: 'click',
            targetElement: d.targetDescription,
            pageUrl: snap.url,
            reasoningSummary: d.reasoningSummary,
            status: 'success',
            timestamp: new Date().toISOString(),
          });
          break;
        } else {
          assert.fail(`Unexpected action on inline CampusConnect form: ${JSON.stringify(d)}`);
        }
      }
      assert.equal(history.filter((h) => h.actionType === 'type').length, 4);

      // 3. Confirmation screen with Delegate Pass ID
      await page.setContent(`
        <html>
          <head><title>Registration Confirmed — AI Innovation Summit 2026 | CampusConnect</title></head>
          <body>
            <h1>Registration Confirmed!</h1>
            <p>Delegate Pass ID: CC-620087</p>
            <p>Student Name: Alex Rivera</p>
          </body>
        </html>
      `);
      const confirmSnap = {
        ...(await capturePageSnapshot(page)),
        url: 'https://campusconnect-demo-nine.vercel.app/confirmation',
      };
      const finalDecision = decideFallbackAction({
        taskDescription: task,
        persona: DEFAULT_PERSONAS[0],
        condition: 'E1',
        snapshot: confirmSnap,
        history,
      });
      assert.equal(finalDecision.actionType, 'stop');
      assert.equal(finalDecision.taskAppearsComplete, true);
      const milestone = verifyRegistrationMilestones({
        taskDescription: task,
        history,
        snapshot: confirmSnap,
        completionEvidence: finalDecision.completionEvidence,
      });
      assert.equal(milestone.verified, true);
      assert.equal(milestone.missing.length, 0);
    } finally {
      await browser.close();
    }
  });

  it('classifies Site Maintenance, WAF/HTTP errors, and empty/inaccessible pages as access restrictions rather than usability defects', async () => {
    const pw = isPlaywrightAvailable();
    assert.equal(pw.available, true, 'Playwright Chromium should be available in test environment');

    const browser = await chromium.launch({
      headless: true,
      executablePath: pw.executablePath || undefined,
      args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage', '--disable-gpu'],
    });

    try {
      const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });

      // 1. Myntra-style Site Maintenance page served with HTTP 200
      await page.setContent(`
        <html>
          <head><title>Site Maintenance</title></head>
          <body>
            <h1>Oops! Something went wrong</h1>
            <p>Please contact your administrator</p>
          </body>
        </html>
      `);
      const maintSnap = await capturePageSnapshot(page, { httpStatus: 200 });
      assert.equal(maintSnap.hasCaptchaOrBlock, true);
      assert.equal(maintSnap.accessRestriction?.kind, 'maintenance_downtime');
      assert.equal(maintSnap.accessRestriction?.label, 'Site Maintenance / Downtime');
      assert.match(maintSnap.accessRestriction?.evidence || '', /HTTP 200/);
      assert.match(maintSnap.accessRestriction?.evidence || '', /Site Maintenance/);

      const maintStop = decideFallbackAction({
        taskDescription: 'Find me a nude lipstick on Myntra',
        persona: DEFAULT_PERSONAS[0],
        condition: 'E1',
        snapshot: maintSnap,
        history: [],
      });
      assert.equal(maintStop.actionType, 'stop');
      assert.equal(maintStop.taskAppearsComplete, false);
      assert.equal(maintStop.targetDescription, 'Site Maintenance / Downtime');

      const maintEval = buildDeterministicHeuristicEvaluation(
        {
          websiteUrl: 'https://www.myntra.com/',
          taskDescription: 'Find me a nude lipstick on Myntra',
          condition: 'E1',
          executionMode: 'fallback',
          personaSnapshot: DEFAULT_PERSONAS[0],
          status: 'blocked',
          completionEvidence: null,
          stopReason: `${maintSnap.accessRestriction?.label}: ${maintSnap.accessRestriction?.reason} (${maintSnap.accessRestriction?.evidence})`,
          actions: [
            {
              actionNumber: 1,
              actionType: 'navigate',
              targetElement: 'https://www.myntra.com/',
              reasoningSummary: 'Opened Myntra',
              observation: 'Loaded "Site Maintenance" (HTTP 200)',
              status: 'success',
              timestamp: new Date().toISOString(),
            },
            {
              actionNumber: 2,
              actionType: 'stop',
              targetElement: 'Site Maintenance / Downtime',
              reasoningSummary: maintSnap.accessRestriction?.reason || '',
              observation: maintSnap.accessRestriction?.evidence,
              errorDetails: maintSnap.accessRestriction?.reason,
              status: 'blocked',
              timestamp: new Date().toISOString(),
            },
          ],
        },
        null,
      );
      assert.equal(maintEval.issues.length, 0, 'Site maintenance must NOT be counted as a usability defect');
      assert.ok(maintEval.scores.every((s) => s.score === 0), 'Maintenance page must be marked score=0 (Not scored)');
      assert.match(maintEval.summary, /site maintenance/i);
      assert.match(maintEval.summary, /access restriction/i);
      assert.match(maintEval.summary, /Evaluation Unavailable/);
      assert.doesNotMatch(maintEval.summary, /Fallback Rule-Based Evaluation/);

      // 2. WAF / Akamai Access Denied interstitial (HTTP 403)
      await page.setContent(`
        <html>
          <head><title>Access Denied</title></head>
          <body>
            <h1>Access Denied</h1>
            <p>You don't have permission to access this page on this server. Reference #18.9c3f1102</p>
          </body>
        </html>
      `);
      const wafSnap = await capturePageSnapshot(page, { httpStatus: 403 });
      assert.equal(wafSnap.hasCaptchaOrBlock, true);
      assert.equal(wafSnap.accessRestriction?.kind, 'waf_geo_block');
      assert.match(wafSnap.accessRestriction?.evidence || '', /HTTP 403/);

      // 3. HTTP 503 error page without maintenance text
      await page.setContent(`
        <html>
          <head><title>503 Error</title></head>
          <body><p>Gateway error occurred.</p></body>
        </html>
      `);
      const httpErrSnap = await capturePageSnapshot(page, { httpStatus: 503 });
      assert.equal(httpErrSnap.hasCaptchaOrBlock, true);
      assert.equal(httpErrSnap.accessRestriction?.kind, 'http_error');
      assert.equal(httpErrSnap.accessRestriction?.label, 'HTTP 503 Access Error');

      // 4. Completely empty / blank page handled honestly in fallback & excluded from defects
      await page.setContent('<html><head><title></title></head><body></body></html>');
      const emptySnap = await capturePageSnapshot(page, { httpStatus: 200 });
      assert.equal(emptySnap.interactiveElements.length, 0);
      assert.equal(emptySnap.bodyExcerpt.length, 0);

      const emptyStop = decideFallbackAction({
        taskDescription: 'Find running shoes under 2000',
        persona: DEFAULT_PERSONAS[0],
        condition: 'E1',
        snapshot: emptySnap,
        history: [],
      });
      assert.equal(emptyStop.actionType, 'stop');
      assert.equal(emptyStop.taskAppearsComplete, false);
      assert.equal(emptyStop.targetDescription, 'Empty / Inaccessible Page');
      assert.match(emptyStop.shouldStopReason || '', /no interactive controls/i);

      const emptyEval = buildDeterministicHeuristicEvaluation(
        {
          websiteUrl: 'https://example-empty.test/',
          taskDescription: 'Find running shoes under 2000',
          condition: 'E1',
          executionMode: 'fallback',
          personaSnapshot: DEFAULT_PERSONAS[0],
          status: 'blocked',
          completionEvidence: null,
          stopReason: 'Empty / Inaccessible Page: Target page rendered empty or inaccessible content (0 interactive controls, 0 visible text characters).',
          actions: [
            {
              actionNumber: 1,
              actionType: 'navigate',
              targetElement: 'https://example-empty.test/',
              reasoningSummary: 'Opened URL',
              status: 'success',
              timestamp: new Date().toISOString(),
            },
            {
              actionNumber: 2,
              actionType: 'stop',
              targetElement: 'Empty / Inaccessible Page',
              reasoningSummary: 'Stopped honestly on blank page',
              observation: 'HTTP 200, title="(empty)", controls=0, bodyChars=0',
              status: 'blocked',
              timestamp: new Date().toISOString(),
            },
          ],
        },
        null,
      );
      assert.equal(emptyEval.issues.length, 0, 'Empty/inaccessible page must NOT be counted as a usability defect');
      assert.ok(emptyEval.scores.every((s) => s.score === 0), 'Empty inaccessible page must be marked score=0 (Not scored)');
      assert.match(emptyEval.summary, /empty or inaccessible page/i);
    } finally {
      await browser.close();
    }
  });

  it('parses real prices, ranks affordable nude lipsticks, respects budget caps, and never fabricates missing ratings', async () => {
    assert.equal(parsePriceValue('₹349'), 349);
    assert.equal(parsePriceValue('Rs. 1,299.50'), 1299.5);
    assert.equal(parsePriceValue('$14.99'), 14.99);
    assert.equal(parsePriceValue(undefined), null);

    const budget = extractBudgetConstraint('Find an affordable nude lipstick suitable for everyday use under ₹500');
    assert.equal(budget.wantsAffordable, true);
    assert.equal(budget.maxPrice, 500);

    const pw = isPlaywrightAvailable();
    assert.equal(pw.available, true);
    const browser = await chromium.launch({
      headless: true,
      executablePath: pw.executablePath || undefined,
      args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage', '--disable-gpu'],
    });

    try {
      const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
      await page.setContent(`
        <html>
          <head><title>Storefront Catalog</title></head>
          <body>
            <h1>Makeup Results</h1>
            <article class="product-card">
              <h3>Luxury Velvet Nude Lipstick</h3>
              <span class="price">₹1,250</span>
              <span class="rating">4.6 out of 5 stars</span>
              <button>Add to Cart</button>
            </article>
            <article class="product-card">
              <h3>Everyday Matte Nude Lipstick</h3>
              <span class="price">₹299</span>
              <p>Soft daily wearable nude shade</p>
              <button>Add to Cart</button>
            </article>
            <article class="product-card">
              <h3>Classic Nude Satin Lipstick</h3>
              <span class="price">₹449</span>
              <span class="rating">4.2 out of 5 stars</span>
            </article>
            <article class="product-card">
              <h3>Budget Crimson Red Lipstick</h3>
              <span class="price">₹199</span>
              <span class="rating">4.1 out of 5 stars</span>
            </article>
          </body>
        </html>
      `);
      const snap = await capturePageSnapshot(page);
      const ranked = rankProductsForTask(snap.productListings || [], 'Find an affordable nude lipstick suitable for everyday use under ₹500');
      assert.equal(ranked.recommended?.product.title, 'Everyday Matte Nude Lipstick');
      assert.equal(ranked.recommended?.numericPrice, 299);
      assert.ok(ranked.matches.every((m) => m.product.title.toLowerCase().includes('nude')));
      assert.ok(ranked.matches.every((m) => (m.numericPrice ?? 0) <= 500));

      const decision = decideFallbackAction({
        taskDescription: 'Find an affordable nude lipstick suitable for everyday use under ₹500',
        persona: DEFAULT_PERSONAS[0],
        condition: 'E2',
        snapshot: snap,
        history: [],
      });
      assert.equal(decision.actionType, 'stop');
      assert.equal(decision.taskAppearsComplete, true);
      assert.ok(decision.completionEvidence?.includes('Everyday Matte Nude Lipstick'));
      assert.ok(decision.completionEvidence?.includes('₹299'));
      assert.match(decision.usabilityNote || '', /omitted price or rating|not invented/i);
    } finally {
      await browser.close();
    }
  });

  it('completes a universal multi-control form (date, number, radio, required checkbox, select, textarea, submit) in real Playwright', async () => {
    const pw = isPlaywrightAvailable();
    assert.equal(pw.available, true);
    const browser = await chromium.launch({
      headless: true,
      executablePath: pw.executablePath || undefined,
      args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage', '--disable-gpu'],
    });

    try {
      const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
      await page.setContent(`
        <html>
          <head><title>Workshop Application</title></head>
          <body>
            <h1>Workshop Registration Form</h1>
            <form id="ws-form">
              <label for="fullName">Full Name</label>
              <input id="fullName" name="fullName" type="text" required />
              <label for="email">Email Address</label>
              <input id="email" name="email" type="email" required />
              <label for="arrival">Arrival Date</label>
              <input id="arrival" name="arrival" type="date" required />
              <label for="teamSize">Team Size</label>
              <input id="teamSize" name="teamSize" type="number" required />
              <label for="track">Track</label>
              <select id="track" name="track" required>
                <option value="">Choose track</option>
                <option value="ai">AI Systems</option>
                <option value="hci">HCI Design</option>
              </select>
              <label><input type="radio" name="sessionMode" value="in-person" required /> In-Person</label>
              <label><input type="radio" name="sessionMode" value="remote" required /> Remote</label>
              <label><input id="agree" type="checkbox" name="agree" required /> I agree to the sandbox test rules</label>
              <button type="submit">Register Now</button>
            </form>
          </body>
        </html>
      `);

      const history: ExperimentAction[] = [];
      let submitted = false;
      for (let i = 0; i < 12; i++) {
        const snap = await capturePageSnapshot(page);
        const dec = decideFallbackAction({
          taskDescription: 'Complete the workshop registration form using dummy details',
          persona: DEFAULT_PERSONAS[0],
          condition: 'E1',
          snapshot: snap,
          history,
        });
        if (dec.actionType === 'type' && dec.targetRefId) {
          await page.locator(`[data-sul-id="${dec.targetRefId}"]`).fill(dec.inputValue || '');
        } else if (dec.actionType === 'select' && dec.targetRefId) {
          const loc = page.locator(`[data-sul-id="${dec.targetRefId}"]`);
          await loc.selectOption({ label: dec.inputValue || '' }).catch(() => loc.selectOption(dec.inputValue || ''));
        } else if (dec.actionType === 'click' && dec.targetRefId) {
          if (/register now/i.test(dec.targetDescription)) {
            submitted = true;
            break;
          }
          await page.locator(`[data-sul-id="${dec.targetRefId}"]`).click();
        }
        history.push({
          actionNumber: history.length + 1,
          actionType: dec.actionType,
          targetElement: dec.targetDescription,
          inputValue: dec.inputValue || undefined,
          pageUrl: snap.url,
          reasoningSummary: dec.reasoningSummary,
          status: 'success',
          timestamp: new Date().toISOString(),
        });
      }

      assert.equal(submitted, true, 'Agent must fill all controls before submitting');
      assert.equal(await page.locator('#fullName').inputValue(), 'Alex Rivera');
      assert.equal(await page.locator('#email').inputValue(), 'alex.rivera@example.edu');
      assert.equal(await page.locator('#arrival').inputValue(), '2026-12-20');
      assert.equal(await page.locator('#teamSize').inputValue(), '2');
      assert.equal(await page.locator('#track').inputValue(), 'ai');
      assert.equal(await page.locator('input[name="sessionMode"]').first().isChecked(), true);
      assert.equal(await page.locator('#agree').isChecked(), true);
    } finally {
      await browser.close();
    }
  });

  it('extracts verified informational content on documentation / university pages', async () => {
    const task = 'Check the library office hours and contact email';
    assert.equal(isInfoExtractionTaskDescription(task), true);

    const pw = isPlaywrightAvailable();
    assert.equal(pw.available, true);
    const browser = await chromium.launch({
      headless: true,
      executablePath: pw.executablePath || undefined,
      args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage', '--disable-gpu'],
    });

    try {
      const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
      await page.setContent(`
        <html>
          <head><title>University Library</title></head>
          <body>
            <h1>Library Office Hours &amp; Contact</h1>
            <p>Monday to Friday: 8:00 AM – 8:00 PM. Contact email: library@university.example.edu</p>
          </body>
        </html>
      `);
      const snap = await capturePageSnapshot(page);
      const dec = decideFallbackAction({
        taskDescription: task,
        persona: DEFAULT_PERSONAS[0],
        condition: 'E1',
        snapshot: snap,
        history: [],
      });
      assert.equal(dec.actionType, 'stop');
      assert.equal(dec.taskAppearsComplete, true);
      assert.match(dec.completionEvidence || '', /8:00 AM/i);
    } finally {
      await browser.close();
    }
  });

  it('differentiates E1 vs E2 vs E3 and personas P1–P4 in actual agent decisions', () => {
    const formSnap = {
      url: 'https://example.edu/register',
      title: 'Register',
      headings: ['Event Registration'],
      bodyExcerpt: 'Submit your completed registration.',
      scrollY: 0,
      scrollHeight: 800,
      visibleErrors: [],
      hasLoginWall: false,
      hasPaymentForm: false,
      hasCaptchaOrBlock: false,
      interactiveElements: [
        {
          refId: 'el_1',
          tag: 'input',
          type: 'text',
          name: 'name',
          text: 'Full Name',
          value: 'Alex Rivera',
          required: true,
          inForm: true,
          formId: 'reg',
        },
        {
          refId: 'el_2',
          tag: 'input',
          type: 'text',
          name: 'notes',
          text: 'Optional Notes',
          value: '',
          required: false,
          inForm: true,
          formId: 'reg',
        },
        {
          refId: 'el_3',
          tag: 'button',
          type: 'submit',
          text: 'Submit Registration',
          inForm: true,
          formId: 'reg',
        },
      ],
    };

    const p1 = DEFAULT_PERSONAS[0];
    const p2 = DEFAULT_PERSONAS[1]; // Elderly User (cautious)
    const p3 = DEFAULT_PERSONAS[2]; // Impatient User (patience 3)
    const p4 = DEFAULT_PERSONAS[3]; // Non-Native Speaker (cautious)

    // E1 baseline fills even optional field neutrally
    const e1Action = decideFallbackAction({
      taskDescription: 'Complete registration form',
      persona: p3,
      condition: 'E1',
      snapshot: formSnap,
      history: [],
    });
    assert.equal(e1Action.actionType, 'type');
    assert.equal(e1Action.targetDescription, 'Optional Notes');

    // E2 P3 impatient skips optional field once required fields are filled and submits directly
    const readyFormSnap = {
      ...formSnap,
      interactiveElements: formSnap.interactiveElements.map((el) =>
        el.refId === 'el_1' ? { ...el, value: 'Alex Rivera' } : el,
      ),
    };
    const e2P3 = decideFallbackAction({
      taskDescription: 'Complete registration form',
      persona: p3,
      condition: 'E2',
      snapshot: {
        ...readyFormSnap,
        interactiveElements: [
          { ...readyFormSnap.interactiveElements[0], value: '' },
          readyFormSnap.interactiveElements[1],
          readyFormSnap.interactiveElements[2],
        ],
      },
      history: [],
    });
    assert.equal(e2P3.actionType, 'type');
    assert.equal(e2P3.targetDescription, 'Full Name', 'P3 must prioritize required field over optional field in E2');

    // E2 P2 & P4 perform deliberate pre-submit inspect step before clicking Submit; E1 submits immediately
    const filledRequiredOnly = {
      ...formSnap,
      interactiveElements: [formSnap.interactiveElements[0], formSnap.interactiveElements[2]],
    };
    const e1Submit = decideFallbackAction({
      taskDescription: 'Complete registration form',
      persona: p2,
      condition: 'E1',
      snapshot: filledRequiredOnly,
      history: [],
    });
    assert.equal(e1Submit.actionType, 'click', 'E1 baseline must submit directly without persona pause');

    const e2P2Inspect = decideFallbackAction({
      taskDescription: 'Complete registration form',
      persona: p2,
      condition: 'E2',
      snapshot: filledRequiredOnly,
      history: [],
    });
    assert.equal(e2P2Inspect.actionType, 'inspect', 'E2 P2 must pause to inspect form before submitting');

    const e2P4Inspect = decideFallbackAction({
      taskDescription: 'Complete registration form',
      persona: p4,
      condition: 'E2',
      snapshot: filledRequiredOnly,
      history: [],
    });
    assert.equal(e2P4Inspect.actionType, 'inspect', 'E2 P4 must pause to inspect form before submitting');

    // E3 P3 abandons early after 2 failed actions, while E1 continues
    const failedHistory: ExperimentAction[] = [
      { actionNumber: 1, actionType: 'click', targetElement: 'Next', reasoningSummary: 'Try', status: 'failed', timestamp: new Date().toISOString() },
      { actionNumber: 2, actionType: 'click', targetElement: 'Submit', reasoningSummary: 'Retry', status: 'failed', timestamp: new Date().toISOString() },
    ];
    const e3P3Abandon = decideFallbackAction({
      taskDescription: 'Complete registration form',
      persona: p3,
      condition: 'E3',
      snapshot: filledRequiredOnly,
      history: failedHistory,
    });
    assert.equal(e3P3Abandon.actionType, 'stop');
    assert.equal(e3P3Abandon.taskAppearsComplete, false);
    assert.match(e3P3Abandon.shouldStopReason || '', /patience/i);

    const e1Continues = decideFallbackAction({
      taskDescription: 'Complete registration form',
      persona: p1,
      condition: 'E1',
      snapshot: filledRequiredOnly,
      history: failedHistory,
    });
    assert.equal(e1Continues.actionType, 'click', 'E1 baseline must not abandon due to persona patience');
  });

  it('excludes unobservable access-restricted runs from Analytics averageUsabilityScore and supports unverified status', async () => {
    const t = (await req('/session/browser-token')).json<{ token: string; browserId: string }>();

    // Seed 1 normal completed run with usabilityScore 80
    insertExperimentSkeleton({
      id: 'exp_scored_ok',
      browserId: t.browserId,
      websiteUrl: 'demo://campusconnect',
      isDemoTarget: true,
      taskDescription: 'Register for AI Summit',
      condition: 'E1',
      personaId: 'p1',
      personaSnapshot: DEFAULT_PERSONAS[0],
      maxSteps: 8,
      notes: '',
      status: 'running',
      executionMode: 'fallback',
      aiModel: 'gemini-helium',
      startedAt: new Date().toISOString(),
    });
    finalizeExperiment({
      experimentId: 'exp_scored_ok',
      status: 'completed',
      executionMode: 'fallback',
      completionEvidence: 'Confirmed',
      stopReason: 'Done',
      summary: 'OK',
      completedAt: new Date().toISOString(),
      executionTimeMs: 1200,
      taskCompleted: true,
      totalActions: 3,
      successfulActions: 3,
      failedActions: 0,
      retries: 0,
      actionSuccessRate: 100,
      issues: [],
      heuristicScores: HEURISTICS.map((h) => ({ heuristicId: h.id, name: h.name, score: 80, issueCount: 0, maxSeverity: 0, notes: 'OK' })),
    });

    // Seed 1 blocked access-restricted run (must yield usabilityScore 0 and be excluded from averages)
    insertExperimentSkeleton({
      id: 'exp_blocked_captcha',
      browserId: t.browserId,
      websiteUrl: 'https://example-shop.test/',
      isDemoTarget: false,
      taskDescription: 'Find nude lipstick',
      condition: 'E1',
      personaId: 'p1',
      personaSnapshot: DEFAULT_PERSONAS[0],
      maxSteps: 8,
      notes: '',
      status: 'running',
      executionMode: 'fallback',
      aiModel: 'gemini-helium',
      startedAt: new Date().toISOString(),
    });
    finalizeExperiment({
      experimentId: 'exp_blocked_captcha',
      status: 'blocked',
      executionMode: 'fallback',
      completionEvidence: null,
      stopReason: 'CAPTCHA gate',
      summary: 'Blocked by CAPTCHA',
      accessRestriction: {
        kind: 'captcha_bot_protection',
        label: 'Access Verification / CAPTCHA',
        reason: 'Bot protection challenge served.',
        evidence: 'HTTP 200, validateCaptcha',
        httpStatus: 200,
      },
      completedAt: new Date().toISOString(),
      executionTimeMs: 900,
      taskCompleted: false,
      totalActions: 2,
      successfulActions: 1,
      failedActions: 0,
      retries: 0,
      actionSuccessRate: 50,
      issues: [],
      heuristicScores: HEURISTICS.map((h) => ({ heuristicId: h.id, name: h.name, score: 0, issueCount: 0, maxSeverity: 0, notes: 'Not scored' })),
    });

    // Seed 1 unverified run
    insertExperimentSkeleton({
      id: 'exp_unverified_01',
      browserId: t.browserId,
      websiteUrl: 'https://example-form.test/',
      isDemoTarget: false,
      taskDescription: 'Submit contact form',
      condition: 'E2',
      personaId: 'p2',
      personaSnapshot: DEFAULT_PERSONAS[1],
      maxSteps: 8,
      notes: '',
      status: 'running',
      executionMode: 'fallback',
      aiModel: 'gemini-helium',
      startedAt: new Date().toISOString(),
    });
    finalizeExperiment({
      experimentId: 'exp_unverified_01',
      status: 'unverified',
      executionMode: 'fallback',
      completionEvidence: null,
      stopReason: 'Submitted form but no confirmation banner appeared.',
      summary: 'Unverified outcome',
      completedAt: new Date().toISOString(),
      executionTimeMs: 1500,
      taskCompleted: false,
      totalActions: 4,
      successfulActions: 4,
      failedActions: 0,
      retries: 0,
      actionSuccessRate: 100,
      issues: [],
      heuristicScores: HEURISTICS.map((h) => ({ heuristicId: h.id, name: h.name, score: 80, issueCount: 0, maxSeverity: 0, notes: 'Observed' })),
    });

    const analytics = (await req('/analytics/summary', { headers: { 'X-Browser-Token': t.token } })).json<{
      totalRuns: number;
      unverifiedRuns: number;
      accessRestrictedRuns: number;
      averageUsabilityScore: number;
    }>();
    assert.equal(analytics.totalRuns, 3);
    assert.equal(analytics.unverifiedRuns, 1);
    assert.equal(analytics.accessRestrictedRuns, 1);
    assert.equal(analytics.averageUsabilityScore, 80, 'Blocked access-restricted run must NOT distort average usability score');

    const reportRes = await req('/reports/exp_blocked_captcha', { headers: { 'X-Browser-Token': t.token } });
    assert.equal(reportRes.status, 200);
    assert.ok(reportRes.body.includes('Not scored (access restricted)'));

    const csvRes = await req('/reports/exp_blocked_captcha/download?format=csv', { headers: { 'X-Browser-Token': t.token } });
    assert.equal(csvRes.status, 200);
    assert.ok(csvRes.body.includes('access_restriction_observation'));
  });

  it('validates Gemini action decisions against real DOM elements and blocks unsafe clicks', () => {
    const snap = {
      url: 'https://shop.example.test/search?k=lipstick',
      title: 'Shop Results',
      headings: ['Results'],
      bodyExcerpt: 'Showing nude lipstick results',
      scrollY: 0,
      scrollHeight: 900,
      visibleErrors: [],
      hasCaptchaOrBlock: false,
      hasLoginWall: false,
      hasPaymentForm: false,
      interactiveElements: [
        { refId: 'el_1', tag: 'input', type: 'search', isSearchControl: true, text: 'Search', placeholder: 'Search products' },
        { refId: 'el_2', tag: 'button', text: 'Add to Cart' },
        { refId: 'el_3', tag: 'select', text: 'Shade', options: ['Nude Rose', 'Warm Caramel'] },
        { refId: 'el_4', tag: 'button', text: 'Disabled Submit', disabled: true },
      ],
    };

    const baseDec = {
      targetRefId: 'el_99',
      targetDescription: 'Hallucinated link',
      inputValue: null,
      reasoningSummary: 'Test',
      observation: 'Test',
      usabilityNote: null,
      taskAppearsComplete: false,
      completionEvidence: null,
      shouldStopReason: null,
      executionMode: 'gemini' as const,
    };

    const missingRef = validateAgentDecision({ ...baseDec, actionType: 'click' }, snap);
    assert.equal(missingRef.valid, false);
    assert.equal(missingRef.decision.actionType, 'inspect');
    assert.equal(missingRef.decision.validationRejected, true);

    const disabledClick = validateAgentDecision({ ...baseDec, actionType: 'click', targetRefId: 'el_4' }, snap);
    assert.equal(disabledClick.valid, false);
    assert.equal(disabledClick.decision.actionType, 'inspect');

    const unsafeCart = validateAgentDecision({ ...baseDec, actionType: 'click', targetRefId: 'el_2', targetDescription: 'Add to Cart' }, snap);
    assert.equal(unsafeCart.valid, false);
    assert.equal(unsafeCart.decision.actionType, 'stop');

    const badSelect = validateAgentDecision({ ...baseDec, actionType: 'select', targetRefId: 'el_3', inputValue: 'Neon Blue' }, snap);
    assert.equal(badSelect.valid, false);

    const goodSelect = validateAgentDecision({ ...baseDec, actionType: 'select', targetRefId: 'el_3', inputValue: 'nude rose' }, snap);
    assert.equal(goodSelect.valid, true);
    assert.equal(goodSelect.decision.inputValue, 'Nude Rose');

    const badSearch = validateAgentDecision({ ...baseDec, actionType: 'search', targetRefId: 'el_1', inputValue: '   ' }, snap);
    assert.equal(badSearch.valid, false);

    const goodSearch = validateAgentDecision({ ...baseDec, actionType: 'search', targetRefId: 'el_1', inputValue: 'nude lipstick' }, snap);
    assert.equal(goodSearch.valid, true);
    assert.equal(goodSearch.decision.targetRefId, 'el_1');

    const badNav = validateAgentDecision({ ...baseDec, actionType: 'navigate', targetRefId: null, inputValue: 'javascript:alert(1)' }, snap);
    assert.equal(badNav.valid, false);
  });

  it('extracts review counts and dynamically rendered content in real Playwright', async () => {
    const pw = isPlaywrightAvailable();
    assert.equal(pw.available, true);
    const browser = await chromium.launch({
      headless: true,
      executablePath: pw.executablePath || undefined,
      args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage', '--disable-gpu'],
    });

    try {
      const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
      await page.setContent(`
        <html>
          <head><title>Dynamic Catalog</title></head>
          <body>
            <h1>Cosmetics Store</h1>
            <div id="catalog"></div>
            <script>
              setTimeout(() => {
                document.getElementById('catalog').innerHTML = \`
                  <article class="product-card">
                    <h3>Velvet Matte Nude Lipstick</h3>
                    <span class="price">₹349</span>
                    <span class="rating">4.4 out of 5 stars</span>
                    <span class="review-count">(1,280 reviews)</span>
                    <p>Shade: Soft Peach Nude</p>
                  </article>
                \`;
              }, 120);
            </script>
          </body>
        </html>
      `);
      await page.waitForTimeout(260);
      const snap = await capturePageSnapshot(page, { httpStatus: 200 });
      assert.equal((snap.productListings || []).length, 1);
      const item = snap.productListings![0];
      assert.equal(item.title, 'Velvet Matte Nude Lipstick');
      assert.equal(item.price, '₹349');
      assert.match(item.rating || '', /4\.4/);
      assert.match(item.reviews || '', /1,280/);
    } finally {
      await browser.close();
    }
  });

  it('persists ExecutionTrace and decisionSource across SQLite and research reports', async () => {
    const tokRes = await req('/session/browser-token');
    const t = tokRes.json<{ token: string; browserId: string }>();

    insertExperimentSkeleton({
      id: 'exp_trace_01',
      browserId: t.browserId,
      websiteUrl: 'https://www.amazon.in/',
      isDemoTarget: false,
      taskDescription: 'find me some nude lipsticks',
      condition: 'E2',
      personaId: 'p1',
      personaSnapshot: DEFAULT_PERSONAS[0],
      maxSteps: 10,
      notes: '',
      status: 'running',
      executionMode: 'gemini',
      aiModel: 'gemini-helium',
      startedAt: new Date().toISOString(),
    });
    appendExperimentAction('exp_trace_01', {
      actionNumber: 1,
      actionType: 'navigate',
      targetElement: 'https://www.amazon.in/',
      reasoningSummary: 'Loaded landing page',
      observation: 'HTTP 200',
      status: 'success',
      decisionSource: 'browser_layer',
      timestamp: new Date().toISOString(),
    });
    appendExperimentAction('exp_trace_01', {
      actionNumber: 2,
      actionType: 'stop',
      targetElement: 'Access Verification / CAPTCHA',
      reasoningSummary: 'Stopped safely before bot challenge.',
      observation: 'validateCaptcha form detected',
      status: 'blocked',
      decisionSource: 'browser_layer',
      timestamp: new Date().toISOString(),
    });
    finalizeExperiment({
      experimentId: 'exp_trace_01',
      status: 'blocked',
      executionMode: 'fallback',
      executionModeReason: 'Access restriction detected by browser inspection layer before agent action planning (0 Gemini browser actions).',
      completionEvidence: null,
      stopReason: 'Access Verification / CAPTCHA',
      summary: 'Blocked by CAPTCHA gate',
      accessRestriction: {
        kind: 'captcha_bot_protection',
        label: 'Access Verification / CAPTCHA',
        reason: 'Bot verification challenge returned with HTTP 200.',
        evidence: 'HTTP 200, controls=3',
        httpStatus: 200,
      },
      executionTrace: {
        geminiConfigured: true,
        geminiModel: 'gemini-helium',
        geminiCallsAttempted: 0,
        geminiCallsSucceeded: 0,
        geminiActionDecisions: 0,
        geminiEvaluationUsed: false,
        fallbackActionDecisions: 0,
        browserLayerStops: 1,
        captchaDetectedBy: 'browser_layer',
        accessRestrictionKind: 'captcha_bot_protection',
        personaInjectedToGemini: false,
        personaCode: 'P1',
        conditionApplied: 'E2',
        lastApiStatus: 'not_called',
        lastApiError: null,
        avgGeminiLatencyMs: null,
        validationRejections: 0,
        searchExecutions: 0,
      },
      completedAt: new Date().toISOString(),
      executionTimeMs: 1400,
      taskCompleted: false,
      totalActions: 2,
      successfulActions: 1,
      failedActions: 0,
      retries: 0,
      actionSuccessRate: 50,
      issues: [],
      heuristicScores: HEURISTICS.map((h) => ({ heuristicId: h.id, name: h.name, score: 0, issueCount: 0, maxSeverity: 0, notes: 'Not scored' })),
    });

    const fetched = getExperimentById(t.browserId, 'exp_trace_01');
    assert.ok(fetched);
    assert.equal(fetched!.executionTrace?.captchaDetectedBy, 'browser_layer');
    assert.equal(fetched!.executionTrace?.geminiActionDecisions, 0);
    assert.equal(fetched!.executionTrace?.personaInjectedToGemini, false);
    assert.equal(fetched!.actions[0].decisionSource, 'browser_layer');
    assert.equal(fetched!.actions[1].decisionSource, 'browser_layer');

    const reportRes = await req('/reports/exp_trace_01', { headers: { 'X-Browser-Token': t.token } });
    assert.equal(reportRes.status, 200);
    assert.ok(reportRes.body.includes('captchaDetectedBy=browser_layer'));
    assert.ok(reportRes.body.includes('0 Gemini action(s)'));
  });

  it('streams SSE headers cleanly and reconciles orphaned running experiments on stop', async () => {
    const tokRes = await req('/session/browser-token');
    const t = tokRes.json<{ token: string; browserId: string }>();

    insertExperimentSkeleton({
      id: 'exp_orphan_01',
      browserId: t.browserId,
      websiteUrl: 'https://example.edu/',
      isDemoTarget: false,
      taskDescription: 'Check office hours',
      condition: 'E1',
      personaId: 'p1',
      personaSnapshot: DEFAULT_PERSONAS[0],
      maxSteps: 5,
      notes: '',
      status: 'running',
      executionMode: 'fallback',
      aiModel: 'gemini-helium',
      startedAt: new Date().toISOString(),
    });

    // Reconcile orphaned running run via POST /stop
    const stopRes = await req('/experiments/exp_orphan_01/stop', {
      method: 'POST',
      headers: { 'X-Browser-Token': t.token },
    });
    assert.equal(stopRes.status, 200);
    const stopBody = stopRes.json<{ stopped: boolean; status: string }>();
    assert.equal(stopBody.stopped, true);
    assert.equal(stopBody.status, 'stopped');

    // Now SSE stream should deliver snapshot + complete cleanly with anti-buffering headers
    const sseRes = await req(`/experiments/exp_orphan_01/stream?browserToken=${encodeURIComponent(t.token)}`);
    assert.equal(sseRes.status, 200);
    assert.match(sseRes.headers.get('content-type') || '', /text\/event-stream/);
    assert.equal(sseRes.headers.get('x-accel-buffering'), 'no');
    assert.ok(sseRes.body.includes('event: snapshot'));
    assert.ok(sseRes.body.includes('event: complete'));
  });

  it('does not falsely block accessible pages with hidden reCAPTCHA iframes or prose mentioning maintenance/CAPTCHA', async () => {
    const pw = isPlaywrightAvailable();
    assert.equal(pw.available, true);
    const browser = await chromium.launch({
      headless: true,
      executablePath: pw.executablePath || undefined,
      args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage', '--disable-gpu'],
    });

    try {
      const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
      await page.setContent(`
        <html>
          <head><title>University Support Portal</title></head>
          <body>
            <header>
              <a href="/home">Home</a><a href="/faq">FAQ</a><a href="/docs">Docs</a>
              <a href="/contact">Contact</a><a href="/events">Events</a>
            </header>
            <main>
              <h1>Account Help &amp; Security</h1>
              <p>${'Our portal uses automated checks to keep accounts safe. If you see a message asking to verify you are human or during scheduled maintenance windows, contact support. '.repeat(8)}</p>
              <a href="/s1">Guide 1</a><a href="/s2">Guide 2</a><a href="/s3">Guide 3</a>
              <a href="/s4">Guide 4</a><a href="/s5">Guide 5</a><a href="/s6">Guide 6</a>
              <input type="search" placeholder="Search help articles" />
              <button type="button">Search</button>
            </main>
            <iframe src="https://www.google.com/recaptcha/api2/anchor" style="width:0;height:0;border:0;visibility:hidden;"></iframe>
          </body>
        </html>
      `);
      const snap = await capturePageSnapshot(page, { httpStatus: 200 });
      assert.equal(snap.hasCaptchaOrBlock, false, 'Accessible page with hidden reCAPTCHA iframe and prose text must NOT be blocked');
      assert.equal(snap.accessRestriction, null);
    } finally {
      await browser.close();
    }
  });

  it('extracts product listings from generic [data-id] cards with obfuscated classes', async () => {
    const pw = isPlaywrightAvailable();
    assert.equal(pw.available, true);
    const browser = await chromium.launch({
      headless: true,
      executablePath: pw.executablePath || undefined,
      args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage', '--disable-gpu'],
    });

    try {
      const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
      await page.setContent(`
        <html>
          <head><title>Nude Lipstick Search</title></head>
          <body>
            <div data-id="PROD1">
              <a href="/p/1" title="Moisture Matte Nude Lipstick (Carnation)">Moisture Matte Nude Lipstick</a>
              <span>4.1(69,643)</span>
              <span>₹484</span>
            </div>
            <div data-id="PROD2">
              <a href="/p/2" title="Comfort Matte Lipstick Rose Nude">Comfort Matte Lipstick Rose Nude</a>
              <span>4.0(967)</span>
              <span>₹159</span>
            </div>
          </body>
        </html>
      `);
      const snap = await capturePageSnapshot(page, { httpStatus: 200 });
      assert.equal((snap.productListings || []).length, 2);
      assert.equal(snap.productListings![0].title, 'Moisture Matte Nude Lipstick (Carnation)');
      assert.equal(snap.productListings![0].price, '₹484');
      assert.match(snap.productListings![0].rating || '', /4\.1/);
      assert.match(snap.productListings![0].reviews || '', /69,643/);
      assert.equal(snap.productListings![1].price, '₹159');
    } finally {
      await browser.close();
    }
  });

  it('extracts full title attrs, clean currency prices, and word-class star ratings from article.product_pod cards', async () => {
    const pw = isPlaywrightAvailable();
    assert.equal(pw.available, true);
    const browser = await chromium.launch({
      headless: true,
      executablePath: pw.executablePath || undefined,
      args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage', '--disable-gpu'],
    });

    try {
      const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
      await page.setContent(`
        <html>
          <head><title>All products | Books to Scrape</title></head>
          <body>
            <article class="product_pod">
              <p class="star-rating Three"><i class="icon-star"></i><i class="icon-star"></i><i class="icon-star"></i></p>
              <h3><a href="catalogue/a-light-in-the-attic_1000/index.html" title="A Light in the Attic">A Light in the ...</a></h3>
              <div class="product_price">
                <p class="price_color">£51.77</p>
                <p class="instock availability">In stock</p>
                <button type="submit">Add to basket</button>
              </div>
            </article>
            <article class="product_pod">
              <p class="star-rating Five"><i class="icon-star"></i></p>
              <h3><a href="catalogue/sharp-objects_997/index.html" title="Sharp Objects">Sharp Objects</a></h3>
              <div class="product_price">
                <p class="price_color">£23.82</p>
                <p class="instock availability">In stock</p>
              </div>
            </article>
          </body>
        </html>
      `);
      const snap = await capturePageSnapshot(page, { httpStatus: 200 });
      assert.equal(snap.productListings?.length, 2);
      assert.equal(snap.productListings![0].title, 'A Light in the Attic');
      assert.equal(snap.productListings![0].price, '£51.77');
      assert.equal(snap.productListings![0].rating, '3 out of 5');
      assert.equal(snap.productListings![1].title, 'Sharp Objects');
      assert.equal(snap.productListings![1].price, '£23.82');
      assert.equal(snap.productListings![1].rating, '5 out of 5');

      const ranked = rankProductsForTask(
        snap.productListings!,
        'Find an affordable book under £30 and compare the visible prices and ratings.',
      );
      assert.equal(ranked.matches.length, 1);
      assert.equal(ranked.matches[0].product.title, 'Sharp Objects');
      assert.equal(ranked.matches[0].product.price, '£23.82');
      assert.equal(ranked.recommended?.product.title, 'Sharp Objects');

      const decision = decideFallbackAction({
        taskDescription: 'Find an affordable book under £30 and compare the visible prices and ratings.',
        persona: DEFAULT_PERSONAS[0],
        condition: 'E1',
        snapshot: { ...snap, url: 'https://books.toscrape.com/' },
        history: [],
      });
      assert.equal(decision.actionType, 'stop');
      assert.equal(decision.taskAppearsComplete, true);
      assert.ok(decision.completionEvidence?.includes('Sharp Objects'));
      assert.ok(decision.completionEvidence?.includes('£23.82'));
      assert.ok(decision.completionEvidence?.includes('5 out of 5'));
      assert.ok(!decision.completionEvidence?.includes('A Light in the Attic'), 'Over-budget £51.77 book must be excluded');
    } finally {
      await browser.close();
    }
  });

  it('classifies on-page definition/summary tasks as info extraction rather than search bar submission', () => {
    const task = 'Find and summarize the definition of usability and list its key components on the page.';
    assert.equal(isSearchTaskDescription(task), false);
    assert.equal(isInfoExtractionTaskDescription(task), true);

    const decision = decideFallbackAction({
      taskDescription: task,
      persona: DEFAULT_PERSONAS[0],
      condition: 'E2',
      snapshot: {
        url: 'https://en.wikipedia.org/wiki/Usability',
        title: 'Usability - Wikipedia',
        headings: ['Contents', 'Usability', 'Introduction', 'Definition', 'ISO standards'],
        bodyExcerpt:
          'Usability is the ease of use and learnability of a human-made object such as a tool or device. In software engineering, usability is the degree to which a software can be used by specified consumers to achieve quantified objectives with effectiveness, efficiency, and satisfaction.',
        scrollY: 0,
        scrollHeight: 4200,
        interactiveElements: [
          {
            refId: 'el_search',
            tag: 'input',
            type: 'search',
            role: 'searchbox',
            placeholder: 'Search Wikipedia',
            isSearchControl: true,
            text: '',
            disabled: false,
            required: false,
          },
        ],
        visibleErrors: [],
        hasLoginWall: false,
        hasPaymentForm: false,
        hasCaptchaOrBlock: false,
      },
      history: [],
    });
    assert.notEqual(decision.actionType, 'search');
    assert.equal(decision.taskAppearsComplete, false);
    assert.equal(decision.completionEvidence, null);
  });

  it('returns empty matches when a generic budget cap excludes every listed product without inventing cheaper options', () => {
    const ranked = rankProductsForTask(
      [
        { title: 'Item Alpha', price: '£51.77', rating: '3 out of 5' },
        { title: 'Item Beta', price: '£42.00', rating: '4 out of 5' },
      ],
      'Find an affordable book under £15',
    );
    assert.equal(ranked.matches.length, 0);
    assert.equal(ranked.recommended, null);
  });

  it('handles laptop-comparison task by clicking real product links and navigating back safely instead of searching the task sentence', async () => {
    const task =
      'Browse laptop listings, open at least two laptop product pages, compare prices, descriptions, and review counts, and navigate back safely.';

    const extracted = extractSearchQueryFromTask(task);
    assert.equal(extracted, 'laptop', 'Must never convert the whole task sentence into a search query');
    assert.ok(!/browse|listings|open|compare|safely/i.test(extracted));

    const intent = detectTaskIntent(task);
    assert.equal(intent.kind, 'product_comparison');
    assert.equal(intent.wantsComparison, true);
    assert.equal(intent.minProductsToInspect, 2);
    assert.equal(intent.requiresSearchBar, false);

    const pw = isPlaywrightAvailable();
    assert.equal(pw.available, true);
    const browser = await chromium.launch({
      headless: true,
      executablePath: pw.executablePath || undefined,
      args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage', '--disable-gpu'],
    });

    try {
      const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
      await page.setContent(`
        <html>
          <head><title>Laptops Catalogue</title></head>
          <body>
            <header>
              <form role="search"><input type="search" placeholder="Search store" /><button type="submit">Search</button></form>
            </header>
            <main>
              <article class="product-card">
                <h3><a href="https://shop.example/product/thinkpad-14" title="ThinkPad 14 Business Laptop">ThinkPad 14 Business Laptop</a></h3>
                <p class="price">$899.00</p>
                <span class="review-count">142 reviews</span>
                <p class="description">14-inch IPS, 16GB RAM, 512GB SSD</p>
              </article>
              <article class="product-card">
                <h3><a href="https://shop.example/product/swiftbook-air" title="SwiftBook Air 13 Laptop">SwiftBook Air 13 Laptop</a></h3>
                <p class="price">$649.00</p>
                <p class="description">13.3-inch display, 8GB RAM, 256GB SSD</p>
              </article>
            </main>
          </body>
        </html>
      `);

      const catalogSnap = {
        ...(await capturePageSnapshot(page, { httpStatus: 200 })),
        url: 'https://shop.example/category/laptops',
      };
      assert.equal(catalogSnap.productListings?.length, 2);
      assert.ok(catalogSnap.productListings![0].detailLinkRefId, 'Must capture clickable refId for product link #1');
      assert.ok(catalogSnap.productListings![1].detailLinkRefId, 'Must capture clickable refId for product link #2');

      const observed: ObservedProductRecord[] = [];
      const history: ExperimentAction[] = [
        {
          actionNumber: 1,
          actionType: 'navigate',
          targetElement: 'https://shop.example/category/laptops',
          pageUrl: 'https://shop.example/category/laptops',
          reasoningSummary: 'Loaded laptops catalogue page',
          status: 'success',
          timestamp: new Date().toISOString(),
        },
      ];

      // Step 1 on catalogue: MUST click first product link, NEVER type into search box
      const d1 = decideFallbackAction({
        taskDescription: task,
        persona: DEFAULT_PERSONAS[0],
        condition: 'E1',
        snapshot: catalogSnap,
        history,
        observedProducts: observed,
      });
      assert.equal(d1.actionType, 'click');
      assert.equal(d1.targetRefId, catalogSnap.productListings![0].detailLinkRefId);
      assert.match(d1.targetDescription, /ThinkPad 14/);
      history.push({
        actionNumber: 2,
        actionType: 'click',
        targetElement: d1.targetDescription,
        pageUrl: 'https://shop.example/product/thinkpad-14',
        reasoningSummary: d1.reasoningSummary,
        status: 'success',
        timestamp: new Date().toISOString(),
      });

      // Step 2 on product #1 detail page: extracts genuine visible metadata & navigates back safely
      await page.setContent(`
        <html>
          <head><title>ThinkPad 14 Business Laptop</title></head>
          <body>
            <main>
              <div class="product_main">
                <h1>ThinkPad 14 Business Laptop</h1>
                <p class="price_color">$899.00</p>
                <span class="review-count">142 reviews</span>
                <p class="product-description">14-inch IPS anti-glare laptop with 16GB RAM and 512GB NVMe SSD.</p>
              </div>
            </main>
          </body>
        </html>
      `);
      const p1Snap = {
        ...(await capturePageSnapshot(page, { httpStatus: 200 })),
        url: 'https://shop.example/product/thinkpad-14',
      };
      assert.ok(p1Snap.productDetail);
      assert.equal(p1Snap.productDetail!.price, '$899.00');
      assert.match(p1Snap.productDetail!.reviews || '', /142 reviews/);
      observed.push({ ...p1Snap.productDetail!, source: 'detail_page' });

      const d2 = decideFallbackAction({
        taskDescription: task,
        persona: DEFAULT_PERSONAS[0],
        condition: 'E1',
        snapshot: p1Snap,
        history,
        observedProducts: observed,
      });
      assert.equal(d2.actionType, 'go_back');
      history.push({
        actionNumber: 2,
        actionType: 'go_back',
        targetElement: d2.targetDescription,
        pageUrl: 'https://shop.example/category/laptops',
        reasoningSummary: d2.reasoningSummary,
        status: 'success',
        timestamp: new Date().toISOString(),
      });

      // Step 3 back on catalogue: clicks second distinct laptop product link
      const d3 = decideFallbackAction({
        taskDescription: task,
        persona: DEFAULT_PERSONAS[0],
        condition: 'E1',
        snapshot: catalogSnap,
        history,
        observedProducts: observed,
      });
      assert.equal(d3.actionType, 'click');
      assert.equal(d3.targetRefId, catalogSnap.productListings![1].detailLinkRefId);
      assert.match(d3.targetDescription, /SwiftBook Air 13/);

      // Step 4 on product #2 detail page (review count intentionally absent — must NEVER be invented)
      await page.setContent(`
        <html>
          <head><title>SwiftBook Air 13 Laptop</title></head>
          <body>
            <main>
              <div class="product_main">
                <h1>SwiftBook Air 13 Laptop</h1>
                <p class="price_color">$649.00</p>
                <p class="product-description">Lightweight 13.3-inch ultrabook with 8GB RAM and 256GB SSD.</p>
              </div>
            </main>
          </body>
        </html>
      `);
      const p2Snap = {
        ...(await capturePageSnapshot(page, { httpStatus: 200 })),
        url: 'https://shop.example/product/swiftbook-air',
      };
      assert.ok(p2Snap.productDetail);
      assert.equal(p2Snap.productDetail!.price, '$649.00');
      assert.equal(p2Snap.productDetail!.reviews, undefined, 'Missing review count must never be fabricated');
      observed.push({ ...p2Snap.productDetail!, source: 'detail_page' });

      const d4 = decideFallbackAction({
        taskDescription: task,
        persona: DEFAULT_PERSONAS[0],
        condition: 'E1',
        snapshot: p2Snap,
        history,
        observedProducts: observed,
      });
      assert.equal(d4.actionType, 'stop');
      assert.equal(d4.taskAppearsComplete, true);
      assert.ok(d4.completionEvidence?.includes('ThinkPad 14 Business Laptop'));
      assert.ok(d4.completionEvidence?.includes('$899.00'));
      assert.ok(d4.completionEvidence?.includes('142 reviews'));
      assert.ok(d4.completionEvidence?.includes('SwiftBook Air 13 Laptop'));
      assert.ok(d4.completionEvidence?.includes('$649.00'));
      assert.ok(d4.completionEvidence?.includes('reviews: not displayed'));
    } finally {
      await browser.close();
    }
  });

  it('uses visible navigation links on general browsing tasks and reports incomplete when comparison lacks enough product pages', () => {
    const browseIntent = detectTaskIntent('Explore the website navigation and inspect the laptops section.');
    assert.equal(browseIntent.requiresSearchBar, false);

    const browseDecision = decideFallbackAction({
      taskDescription: 'Explore the website navigation and inspect the laptops section.',
      persona: DEFAULT_PERSONAS[0],
      condition: 'E1',
      snapshot: {
        url: 'https://shop.example/',
        title: 'Tech Store Home',
        headings: ['Welcome'],
        bodyExcerpt: 'Browse our computers and laptops catalog.',
        scrollY: 0,
        scrollHeight: 900,
        productListings: [],
        interactiveElements: [
          {
            refId: 'el_search',
            tag: 'input',
            type: 'search',
            placeholder: 'Search',
            isSearchControl: true,
            text: '',
            disabled: false,
            required: false,
          },
          {
            refId: 'el_nav_laptops',
            tag: 'a',
            href: 'https://shop.example/laptops',
            text: 'Laptops',
            disabled: false,
            required: false,
          },
        ],
        visibleErrors: [],
        hasLoginWall: false,
        hasPaymentForm: false,
        hasCaptchaOrBlock: false,
      },
      history: [],
    });
    assert.equal(browseDecision.actionType, 'click');
    assert.equal(browseDecision.targetRefId, 'el_nav_laptops', 'Must click category navigation instead of forcing search input');

    // Only 1 product page available when 2 requested -> must stop honestly as incomplete
    const incompleteCmp = decideFallbackAction({
      taskDescription: 'Browse laptop listings and compare at least two laptops.',
      persona: DEFAULT_PERSONAS[0],
      condition: 'E1',
      snapshot: {
        url: 'https://shop.example/category/laptops',
        title: 'Laptops',
        headings: ['Laptops'],
        bodyExcerpt: 'Only one laptop currently listed.',
        scrollY: 0,
        scrollHeight: 700,
        productListings: [
          { title: 'Only One Laptop', price: '$799', href: 'https://shop.example/product/only-one', detailLinkRefId: 'el_p1' },
        ],
        interactiveElements: [
          { refId: 'el_p1', tag: 'a', href: 'https://shop.example/product/only-one', text: 'Only One Laptop', disabled: false, required: false },
        ],
        visibleErrors: [],
        hasLoginWall: false,
        hasPaymentForm: false,
        hasCaptchaOrBlock: false,
      },
      history: [],
      observedProducts: [{ url: 'https://shop.example/product/only-one', title: 'Only One Laptop', price: '$799', source: 'detail_page' }],
    });
    assert.equal(incompleteCmp.actionType, 'stop');
    assert.equal(incompleteCmp.taskAppearsComplete, false);
    assert.match(incompleteCmp.shouldStopReason || '', /1\/2/);
  });

  it('extracts HTTP 429 retry window and excludes E3 fallback runs (Persona Injected: No) from persona-comparison research', async () => {
    const withHeader = Object.assign(new Error('429 Too Many Requests'), { headers: { 'retry-after': '45' } });
    const classified = classifyGeminiError(withHeader);
    assert.equal(classified.code, 'QUOTA_EXHAUSTED');
    assert.equal(classified.retryable, false);
    assert.equal(classified.retryWindow, '45s');
    assert.ok(classified.message.includes('Retry window: 45s'));

    const t = (await req('/session/browser-token')).json<{ token: string; browserId: string }>();

    const seedRun = (
      id: string,
      condition: 'E1' | 'E2' | 'E3',
      personaIdx: number,
      executionMode: 'gemini' | 'fallback',
      personaInjected: boolean,
      excluded: boolean,
    ) => {
      insertExperimentSkeleton({
        id,
        browserId: t.browserId,
        websiteUrl: 'demo://campusconnect',
        isDemoTarget: true,
        taskDescription: 'Complete registration form',
        condition,
        personaId: DEFAULT_PERSONAS[personaIdx].id,
        personaSnapshot: DEFAULT_PERSONAS[personaIdx],
        maxSteps: 6,
        notes: '',
        status: 'running',
        executionMode,
        aiModel: 'gemini-helium',
        startedAt: new Date().toISOString(),
      });
      finalizeExperiment({
        experimentId: id,
        status: executionMode === 'gemini' ? 'completed' : 'incomplete',
        executionMode,
        executionModeReason: executionMode === 'fallback' ? classified.message : null,
        completionEvidence: null,
        stopReason: 'Test finalize',
        summary: 'Test summary',
        executionTrace: {
          geminiConfigured: true,
          geminiModel: 'gemini-helium',
          geminiCallsAttempted: 1,
          geminiCallsSucceeded: executionMode === 'gemini' ? 1 : 0,
          geminiActionDecisions: executionMode === 'gemini' ? 1 : 0,
          geminiEvaluationUsed: executionMode === 'gemini',
          fallbackActionDecisions: executionMode === 'fallback' ? 1 : 0,
          browserLayerStops: 0,
          captchaDetectedBy: null,
          accessRestrictionKind: null,
          personaInjectedToGemini: personaInjected,
          personaExcludedFromComparison: excluded,
          personaExclusionReason: excluded ? 'Gemini unavailable; excluded from persona-comparison research.' : null,
          personaCode: DEFAULT_PERSONAS[personaIdx].code,
          conditionApplied: condition,
          lastApiStatus: executionMode === 'gemini' ? 'ok' : 'rate_limited',
          lastApiError: executionMode === 'fallback' ? classified.message : null,
          retryWindow: executionMode === 'fallback' ? '45s' : null,
          avgGeminiLatencyMs: executionMode === 'gemini' ? 1200 : null,
          validationRejections: 0,
          searchExecutions: 0,
          taskIntent: 'form_completion',
          observedProductsCount: 0,
        },
        completedAt: new Date().toISOString(),
        executionTimeMs: 1500,
        taskCompleted: executionMode === 'gemini',
        totalActions: 1,
        successfulActions: 1,
        failedActions: 0,
        retries: 0,
        actionSuccessRate: 100,
        issues: [],
        heuristicScores: [],
      });
    };

    seedRun('exp_e1_ai', 'E1', 0, 'gemini', false, false);
    seedRun('exp_e3_fb_excl', 'E3', 2, 'fallback', false, true);

    const cmpRes = await req('/experiments/compare-saved', { headers: { 'X-Browser-Token': t.token } });
    assert.equal(cmpRes.status, 200);
    const cmp = cmpRes.json<{
      eligible: boolean;
      excludedFromPersonaComparisonCount: number;
      personaComparisonExcludedIds: string[];
      personaImpact: Array<{ personaId: string }>;
      behaviouralDifferences: string[];
    }>();
    assert.equal(cmp.eligible, true);
    assert.equal(cmp.excludedFromPersonaComparisonCount, 1);
    assert.deepEqual(cmp.personaComparisonExcludedIds, ['exp_e3_fb_excl']);
    assert.ok(!cmp.personaImpact.some((p) => p.personaId === 'p3'), 'E3 fallback run must be excluded from personaImpact');
    assert.ok(cmp.behaviouralDifferences.some((d) => d.includes('exp_e3_fb_excl')));

    const repRes = await req('/reports/exp_e3_fb_excl', { headers: { 'X-Browser-Token': t.token } });
    assert.equal(repRes.status, 200);
    assert.ok(repRes.body.includes('personaInjected=No'));
    assert.ok(repRes.body.includes('retryWindow=45s'));
    assert.ok(repRes.body.includes('Excluded from persona-comparison research'));
  });

  it('recovers safely from a malformed SQLite database file by backing it up and initializing a clean schema', async () => {
    const fs = await import('node:fs');
    const os = await import('node:os');
    const path = await import('node:path');
    const { closeDb, getDb } = await import('../server/db.ts');

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sul-db-recovery-'));
    const corruptPath = path.join(tmpDir, 'synthetic_user_lab.db');
    fs.writeFileSync(corruptPath, 'NOT A VALID SQLITE DATABASE HEADER!!');

    const prevEnv = process.env.DATABASE_PATH;
    try {
      closeDb();
      process.env.DATABASE_PATH = corruptPath;
      const recovered = getDb();
      const row = recovered.prepare('SELECT COUNT(*) as n FROM experiments').get() as { n: number };
      assert.equal(row.n, 0);
      const backups = fs.readdirSync(tmpDir).filter((f) => f.includes('.corrupt-') && f.includes('.bak'));
      assert.equal(backups.length, 1, 'Corrupt database file must be preserved as a .bak backup');
    } finally {
      closeDb();
      if (prevEnv === undefined) delete process.env.DATABASE_PATH;
      else process.env.DATABASE_PATH = prevEnv;
      fs.rmSync(tmpDir, { recursive: true, force: true });
      resetDbForTesting(':memory:');
    }
  });

  it('extracts numeric data-rating attribute instead of misclassifying review counts as star ratings', async () => {
    const pw = isPlaywrightAvailable();
    assert.equal(pw.available, true);
    const browser = await chromium.launch({
      headless: true,
      executablePath: pw.executablePath || undefined,
      args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage', '--disable-gpu'],
    });
    try {
      const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
      await page.setContent(`
        <html>
          <head><title>Laptops</title></head>
          <body>
            <div class="thumbnail">
              <h4><a href="/product/60" title="Asus VivoBook X441NA-GA190">Asus VivoBook...</a></h4>
              <h4 class="price">$295.99</h4>
              <div class="ratings">
                <p class="review-count"><span itemprop="reviewCount">14</span> reviews</p>
                <p data-rating="3"><span class="ws-icon-star"></span><span class="ws-icon-star"></span><span class="ws-icon-star"></span></p>
              </div>
            </div>
          </body>
        </html>
      `);
      const snap = await capturePageSnapshot(page, { httpStatus: 200 });
      assert.equal(snap.productListings?.length, 1);
      assert.equal(snap.productListings![0].title, 'Asus VivoBook X441NA-GA190');
      assert.equal(snap.productListings![0].price, '$295.99');
      assert.equal(snap.productListings![0].rating, '3 out of 5');
      assert.equal(snap.productListings![0].reviews, '14 reviews');
    } finally {
      await browser.close();
    }
  });

  it('serves the built-in ShopSmart sandbox with working search, budget filters, laptops, specs, and customer reviews', async () => {
    const check = await validatePublicUrl('demo://shopsmart');
    assert.equal(check.valid, true);
    assert.equal(check.isDemoTarget, true);
    assert.equal(check.normalizedUrl, 'demo://shopsmart');

    const homeRes = await req('/demo/shopsmart');
    assert.equal(homeRes.status, 200);
    assert.ok(homeRes.body.includes('ShopSmart Sandbox'));
    assert.ok(homeRes.body.includes('/demo/shopsmart/category/laptops'));

    const searchRes = await req('/demo/shopsmart/search?q=nude+lipstick&maxPrice=500');
    assert.equal(searchRes.status, 200);
    assert.ok(searchRes.body.includes('Velvet Matte Nude Lipstick'));
    assert.ok(searchRes.body.includes('₹299'));
    assert.ok(!searchRes.body.includes('Luxe Velvet Lip Tint — Bare Caramel Nude'), 'Over-budget ₹649 tint must be filtered out');
    assert.ok(!searchRes.body.includes('Classic Red'), 'Non-nude red shade must be filtered out');

    const { renderShopSmartPage } = await import('../server/demoShopSmart.ts');
    const detail = renderShopSmartPage('/product/lenova-ideanote-15-pro');
    assert.equal(detail.status, 200);
    assert.ok(detail.body.includes('16GB LPDDR5 RAM'));
    assert.ok(detail.body.includes('412 customer reviews'));

    const pw = isPlaywrightAvailable();
    assert.equal(pw.available, true);
    const browser = await chromium.launch({
      headless: true,
      executablePath: pw.executablePath || undefined,
      args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage', '--disable-gpu'],
    });
    try {
      const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
      await page.setContent(renderShopSmartPage('/category/laptops').body);
      const snap = await capturePageSnapshot(page, { httpStatus: 200 });
      assert.equal(snap.hasCaptchaOrBlock, false);
      assert.equal(snap.productListings?.length, 4);
      assert.equal(snap.productListings![0].rating, '4.1 out of 5');
      assert.ok((snap.productListings![0].price || '').includes('₹'));
    } finally {
      await browser.close();
    }
  });

  it('enforces canonical execution metadata and research eligibility across reports, analytics, comparison, and CSV (Cases A–F)', async () => {
    const { deriveCanonicalExecutionMetadata } = await import('../shared/executionMetadata.ts');
    const { saveReport } = await import('../server/db.ts');
    const { REPORT_SCHEMA_VERSION } = await import('../server/reports.ts');

    const t = (await req('/session/browser-token')).json<{ token: string; browserId: string }>();
    const headers = { 'X-Browser-Token': t.token };
    const p1 = DEFAULT_PERSONAS[0];

    const seedCase = (opts: {
      id: string;
      condition: 'E1' | 'E2' | 'E3';
      status: ExperimentRecord['status'];
      taskCompleted: boolean;
      completionEvidence: string | null;
      executionMode: 'gemini' | 'fallback' | 'hybrid';
      executionModeReason: string | null;
      actions: Array<{ source: 'gemini' | 'fallback' | 'browser_layer'; type?: ExperimentAction['actionType']; target?: string }>;
      executionTrace: ExperimentRecord['executionTrace'];
      useFallbackEval?: boolean;
      emptyScores?: boolean;
    }) => {
      insertExperimentSkeleton({
        id: opts.id,
        browserId: t.browserId,
        websiteUrl: 'demo://shopsmart',
        isDemoTarget: true,
        taskDescription: 'Compare two laptops and recommend one suitable option.',
        condition: opts.condition,
        personaId: p1.id,
        personaSnapshot: p1,
        maxSteps: 8,
        notes: 'Canonical metadata regression test',
        status: 'running',
        executionMode: opts.executionMode,
        executionModeReason: opts.executionModeReason,
        aiModel: 'gemini-helium',
        startedAt: new Date().toISOString(),
      });

      const recordedActions: ExperimentAction[] = opts.actions.map((a, idx) => ({
        actionNumber: idx + 1,
        actionType: a.type ?? (idx === opts.actions.length - 1 ? 'stop' : 'click'),
        targetElement: a.target ?? `Control ${idx + 1}`,
        reasoningSummary: `Step ${idx + 1} executed by ${a.source} under ${opts.condition}.`,
        observation: `Observed state after step ${idx + 1}.`,
        status: 'success',
        decisionSource: a.source,
        timestamp: new Date().toISOString(),
        pageUrl: 'demo://shopsmart',
        pageTitle: 'ShopSmart Sandbox',
        screenshotRef: idx === 0 ? 'data:image/png;base64,iVBORw0KGgo=' : null,
        durationMs: 120,
      }));

      for (const act of recordedActions) {
        appendExperimentAction(opts.id, act);
      }

      const evalResult = opts.useFallbackEval
        ? buildDeterministicHeuristicEvaluation(
            {
              websiteUrl: 'demo://shopsmart',
              taskDescription: 'Compare two laptops and recommend one suitable option.',
              condition: opts.condition,
              personaSnapshot: p1,
              status: opts.status,
              completionEvidence: opts.completionEvidence,
              stopReason: opts.taskCompleted ? 'Completed' : 'Stopped',
              actions: recordedActions,
              executionMode: opts.executionMode,
              executionTrace: opts.executionTrace,
            },
            opts.executionModeReason,
            null,
          )
        : null;

      finalizeExperiment({
        experimentId: opts.id,
        status: opts.status,
        executionMode: opts.executionMode,
        executionModeReason: opts.executionModeReason,
        completionEvidence: opts.completionEvidence,
        stopReason: opts.taskCompleted ? 'Task completed with verified browser evidence.' : 'Fallback terminated early.',
        summary: evalResult ? evalResult.summary : 'Gemini verified evaluation summary.',
        executionTrace: opts.executionTrace,
        completedAt: new Date().toISOString(),
        executionTimeMs: 2400,
        taskCompleted: opts.taskCompleted,
        totalActions: recordedActions.length,
        successfulActions: recordedActions.length,
        failedActions: 0,
        retries: 0,
        actionSuccessRate: recordedActions.length > 0 ? 100 : 0,
        issues: evalResult ? evalResult.issues : [],
        heuristicScores: opts.emptyScores
          ? []
          : evalResult
            ? evalResult.scores
            : HEURISTICS.map((h) => ({
                heuristicId: h.id,
                name: h.name,
                score: 86,
                issueCount: 0,
                maxSeverity: 0,
                notes: '[Gemini evidence] Smooth flow observed.',
              })),
      });

      return evalResult;
    };

    const getReportAndAssertParity = async (id: string) => {
      const expRes = await req(`/experiments/${id}`, { headers });
      assert.equal(expRes.status, 200);
      const exp = expRes.json<{ experiment: ExperimentRecord }>().experiment;
      const meta = exp.canonical!;
      assert.ok(meta, `Experiment ${id} must include canonical metadata`);
      const recomputed = deriveCanonicalExecutionMetadata(exp);
      assert.equal(meta.executionMode, recomputed.executionMode);
      assert.equal(meta.researchEligibility, recomputed.researchEligibility);

      const repRes = await req(`/reports/${id}`, { headers });
      assert.equal(repRes.status, 200);
      const report = repRes.json<{ report: { schemaVersion: number; executionMode: string; canonicalMetadata: typeof meta; sections: Array<{ number: number; content: string }> } }>().report;
      assert.equal(report.schemaVersion, REPORT_SCHEMA_VERSION);
      assert.equal(report.executionMode, meta.executionMode);
      assert.deepEqual(report.canonicalMetadata, meta);

      const sec1 = report.sections.find((s) => s.number === 1)!.content;
      const sec9 = report.sections.find((s) => s.number === 9)!.content;
      const sec10 = report.sections.find((s) => s.number === 10)!.content;
      const sec12 = report.sections.find((s) => s.number === 12)!.content;

      assert.ok(sec1.includes(`Execution Mode: ${meta.executionModeLabel}`), `Sec1 mode mismatch for ${id}`);
      assert.ok(sec1.includes(`Research Eligibility: ${meta.researchEligibilityLabel}`), `Sec1 eligibility mismatch for ${id}`);
      assert.ok(sec1.includes(`Persona Instructions Sent: ${meta.personaInstructionsSentLabel}`), `Sec1 persona sent mismatch for ${id}`);
      assert.ok(sec1.includes(`Persona Behavior Verified: ${meta.personaBehaviorVerifiedLabel}`), `Sec1 persona behavior mismatch for ${id}`);
      assert.ok(sec1.includes(`E3 Human Constraints: ${meta.e3ConstraintsLabel}`), `Sec1 E3 mismatch for ${id}`);
      assert.ok(sec1.includes(`Evaluation Source: ${meta.evaluationSourceLabel}`), `Sec1 eval source mismatch for ${id}`);
      assert.ok(sec9.includes(`Evaluation Source: ${meta.evaluationSourceLabel}`), `Sec9 eval source mismatch for ${id}`);
      assert.ok(sec10.includes(`Execution Mode: ${meta.executionModeLabel}`), `Sec10 mode mismatch for ${id}`);
      assert.ok(sec10.includes(`Research Eligibility: ${meta.researchEligibilityLabel}`), `Sec10 eligibility mismatch for ${id}`);
      assert.ok(sec10.includes(`Persona Instructions Sent: ${meta.personaInstructionsSentLabel}`), `Sec10 persona sent mismatch for ${id}`);
      assert.ok(sec10.includes(`Persona Behavior Verified: ${meta.personaBehaviorVerifiedLabel}`), `Sec10 persona behavior mismatch for ${id}`);
      assert.ok(sec10.includes(`E3 Human Constraints: ${meta.e3ConstraintsLabel}`), `Sec10 E3 mismatch for ${id}`);
      assert.ok(sec12.includes(meta.researchEligibilityLabel), `Sec12 eligibility mismatch for ${id}`);

      const csvRes = await req(`/reports/${id}/download?format=csv`, { headers });
      assert.equal(csvRes.status, 200);
      if (exp.actions.length > 0) {
        assert.ok(csvRes.body.includes(meta.executionModeLabel), `CSV mode label mismatch for ${id}`);
        assert.ok(csvRes.body.includes(meta.researchEligibilityLabel), `CSV eligibility mismatch for ${id}`);
        assert.ok(csvRes.body.includes(meta.personaBehaviorVerifiedLabel), `CSV persona behavior mismatch for ${id}`);
      }
      return { exp, meta, sec1, sec9, sec10, sec12, csv: csvRes.body };
    };

    // Case A: Pure Gemini run with verified P1 + E3 injection
    seedCase({
      id: 'exp_case_a_pure_gemini',
      condition: 'E3',
      status: 'completed',
      taskCompleted: true,
      completionEvidence: 'Compared Lenova IdeaNote 15 Pro and AeroBook 14.',
      executionMode: 'gemini',
      executionModeReason: null,
      actions: [{ source: 'gemini' }, { source: 'gemini' }],
      executionTrace: {
        geminiConfigured: true,
        geminiModel: 'gemini-helium',
        geminiCallsAttempted: 3,
        geminiCallsSucceeded: 3,
        geminiActionDecisions: 2,
        geminiEvaluationUsed: true,
        fallbackActionDecisions: 0,
        browserLayerStops: 0,
        captchaDetectedBy: null,
        accessRestrictionKind: null,
        personaInjectedToGemini: true,
        personaInstructionsSent: true,
        personaInstructionsSentCount: 2,
        personaBehaviorVerified: 'verified',
        e3ConstraintsSent: true,
        e3ConstraintsVerified: 'verified',
        evaluationSource: 'gemini',
        fallbackCategory: 'none',
        fallbackReason: null,
        personaExcludedFromComparison: false,
        personaExclusionReason: null,
        personaCode: 'P1',
        conditionApplied: 'E3',
        lastApiStatus: 'ok',
        lastApiError: null,
        retryWindow: null,
        avgGeminiLatencyMs: 900,
        validationRejections: 0,
        searchExecutions: 1,
        taskIntent: 'product_comparison',
        observedProductsCount: 2,
      },
    });
    const resA = await getReportAndAssertParity('exp_case_a_pure_gemini');
    assert.equal(resA.meta.executionMode, 'gemini');
    assert.equal(resA.meta.researchEligibility, 'eligible');
    assert.equal(resA.meta.personaInstructionsSent, 'yes');
    assert.equal(resA.meta.personaBehaviorVerified, 'yes');
    assert.equal(resA.meta.e3ConstraintsStatus, 'verified');
    assert.equal(resA.meta.personaComparisonIncluded, true);
    assert.equal(resA.meta.apiCallsAttempted, 3);
    assert.equal(resA.meta.apiCallsSucceeded, 3);
    assert.equal(resA.meta.apiCallsFailed, 0);

    // Case B: Fallback-only run after Gemini timeout
    seedCase({
      id: 'exp_case_b_fb_timeout',
      condition: 'E3',
      status: 'incomplete',
      taskCompleted: false,
      completionEvidence: null,
      executionMode: 'fallback',
      executionModeReason: 'Gemini request timed out after 15000ms.',
      actions: [{ source: 'fallback' }, { source: 'fallback' }],
      useFallbackEval: true,
      executionTrace: {
        geminiConfigured: true,
        geminiModel: 'gemini-helium',
        geminiCallsAttempted: 1,
        geminiCallsSucceeded: 0,
        geminiActionDecisions: 0,
        geminiEvaluationUsed: false,
        fallbackActionDecisions: 2,
        browserLayerStops: 0,
        captchaDetectedBy: null,
        accessRestrictionKind: null,
        personaInjectedToGemini: false,
        personaInstructionsSent: false,
        personaInstructionsSentCount: 0,
        personaBehaviorVerified: 'unverified',
        e3ConstraintsSent: false,
        e3ConstraintsVerified: 'not_applied',
        evaluationSource: 'fallback',
        fallbackCategory: 'timeout',
        fallbackReason: 'Gemini request timed out after 15000ms.',
        personaExcludedFromComparison: true,
        personaExclusionReason: 'Fallback-only execution',
        personaCode: 'P1',
        conditionApplied: 'E3',
        lastApiStatus: 'timeout',
        lastApiError: 'Gemini request timed out after 15000ms.',
        retryWindow: null,
        avgGeminiLatencyMs: null,
        validationRejections: 0,
        searchExecutions: 0,
        taskIntent: 'product_comparison',
        observedProductsCount: 0,
      },
    });
    const resB = await getReportAndAssertParity('exp_case_b_fb_timeout');
    assert.equal(resB.meta.executionMode, 'fallback');
    assert.equal(resB.meta.fallbackCategory, 'timeout');
    assert.equal(resB.meta.personaInstructionsSent, 'no');
    assert.equal(resB.meta.personaBehaviorVerified, 'no');
    assert.equal(resB.meta.e3ConstraintsStatus, 'not_applied');
    assert.equal(resB.meta.evaluationSource, 'fallback');
    assert.equal(resB.meta.researchEligibility, 'ineligible');
    assert.equal(resB.meta.personaComparisonIncluded, false);

    // Case C: Hybrid run (1 Gemini action + 2 fallback actions after timeout) — matches exp_9a5b117e44d92ae6 bug scenario!
    seedCase({
      id: 'exp_case_c_hybrid',
      condition: 'E3',
      status: 'incomplete',
      taskCompleted: false,
      completionEvidence: null,
      executionMode: 'fallback', // Deliberately wrong DB column to prove canonical metadata overrides it
      executionModeReason: 'Gemini request timed out after step 1.',
      actions: [{ source: 'gemini' }, { source: 'fallback' }, { source: 'fallback' }],
      useFallbackEval: true,
      executionTrace: {
        geminiConfigured: true,
        geminiModel: 'gemini-helium',
        geminiCallsAttempted: 2,
        geminiCallsSucceeded: 1,
        geminiActionDecisions: 1,
        geminiEvaluationUsed: false,
        fallbackActionDecisions: 2,
        browserLayerStops: 0,
        captchaDetectedBy: null,
        accessRestrictionKind: null,
        personaInjectedToGemini: true,
        personaInstructionsSent: true,
        personaInstructionsSentCount: 1,
        personaBehaviorVerified: 'unverified',
        e3ConstraintsSent: true,
        e3ConstraintsVerified: 'unverified',
        evaluationSource: 'fallback',
        fallbackCategory: 'timeout',
        fallbackReason: 'Gemini request timed out after step 1.',
        personaExcludedFromComparison: true,
        personaExclusionReason: 'Hybrid run',
        personaCode: 'P1',
        conditionApplied: 'E3',
        lastApiStatus: 'timeout',
        lastApiError: 'Gemini request timed out after step 1.',
        retryWindow: null,
        avgGeminiLatencyMs: 1100,
        validationRejections: 0,
        searchExecutions: 1,
        taskIntent: 'product_comparison',
        observedProductsCount: 1,
      },
    });
    // Seed a stale legacy cached report (schemaVersion 1) and confirm GET /reports/:id regenerates it cleanly
    saveReport(t.browserId, {
      schemaVersion: 1,
      experimentId: 'exp_case_c_hybrid',
      generatedAt: new Date(0).toISOString(),
      executionMode: 'fallback',
      title: 'Stale report',
      paperTitle: 'Stale paper',
      sections: [{ number: 1, title: 'Experiment Overview', content: 'Persona Injected: Yes' }],
    });
    const resC = await getReportAndAssertParity('exp_case_c_hybrid');
    assert.equal(resC.meta.executionMode, 'hybrid');
    assert.equal(resC.meta.executionModeLabel, 'Hybrid Gemini + Fallback');
    assert.equal(resC.meta.geminiActions, 1);
    assert.equal(resC.meta.fallbackActions, 2);
    assert.equal(resC.meta.apiCallsAttempted, 2);
    assert.equal(resC.meta.apiCallsSucceeded, 1);
    assert.equal(resC.meta.apiCallsFailed, 1);
    assert.equal(resC.meta.personaInstructionsSent, 'yes');
    assert.match(resC.meta.personaInstructionsSentLabel, /partial/i);
    assert.equal(resC.meta.personaBehaviorVerified, 'unverified');
    assert.equal(resC.meta.e3ConstraintsStatus, 'unverified');
    assert.equal(resC.meta.researchEligibility, 'needs_review');
    assert.equal(resC.meta.personaComparisonIncluded, false);
    assert.ok(!resC.sec1.includes('Persona Injected: No'), 'Hybrid report summary must never say Persona Injected: No');
    assert.ok(!resC.sec1.includes('Persona Instructions Sent: No'), 'Hybrid report must say Yes (partial), never No');
    assert.ok(!resC.sec1.includes('Stale report'), 'Stale cached report must be regenerated');
    // Historical screenshot evidence preserved untouched
    assert.equal(resC.exp.actions[0].screenshotRef, 'data:image/png;base64,iVBORw0KGgo=');

    // Case D: Gemini HTTP 429 rate-limit failure
    seedCase({
      id: 'exp_case_d_rate_limit',
      condition: 'E2',
      status: 'incomplete',
      taskCompleted: false,
      completionEvidence: null,
      executionMode: 'fallback',
      executionModeReason: 'Gemini HTTP 429 quota exhausted. Retry window: 60s.',
      actions: [{ source: 'fallback' }],
      useFallbackEval: true,
      executionTrace: {
        geminiConfigured: true,
        geminiModel: 'gemini-helium',
        geminiCallsAttempted: 1,
        geminiCallsSucceeded: 0,
        geminiActionDecisions: 0,
        geminiEvaluationUsed: false,
        fallbackActionDecisions: 1,
        browserLayerStops: 0,
        captchaDetectedBy: null,
        accessRestrictionKind: null,
        personaInjectedToGemini: false,
        personaInstructionsSent: false,
        personaBehaviorVerified: 'unverified',
        e3ConstraintsSent: null,
        e3ConstraintsVerified: 'not_applicable',
        evaluationSource: 'fallback',
        fallbackCategory: 'rate_limit',
        fallbackReason: 'Gemini HTTP 429 quota exhausted. Retry window: 60s.',
        personaExcludedFromComparison: true,
        personaExclusionReason: 'HTTP 429',
        personaCode: 'P1',
        conditionApplied: 'E2',
        lastApiStatus: 'rate_limited',
        lastApiError: '429 Too Many Requests',
        retryWindow: '60s',
        avgGeminiLatencyMs: null,
        validationRejections: 0,
        searchExecutions: 0,
        taskIntent: 'product_comparison',
        observedProductsCount: 0,
      },
    });
    const resD = await getReportAndAssertParity('exp_case_d_rate_limit');
    assert.equal(resD.meta.fallbackCategory, 'rate_limit');
    assert.equal(resD.meta.retryWindow, '60s');
    assert.equal(resD.meta.researchEligibility, 'ineligible');
    assert.ok(resD.sec1.includes('retryWindow=60s'));

    // Case E: Persona injection missing or unverified (both legacy null trace & hybrid omitted flag)
    seedCase({
      id: 'exp_case_e_legacy_unverified',
      condition: 'E3',
      status: 'completed',
      taskCompleted: true,
      completionEvidence: 'Historical record before trace schema existed.',
      executionMode: 'gemini',
      executionModeReason: null,
      actions: [],
      executionTrace: null,
    });
    const resELegacy = await getReportAndAssertParity('exp_case_e_legacy_unverified');
    assert.equal(resELegacy.meta.personaInstructionsSent, 'unverified');
    assert.match(resELegacy.meta.personaInstructionsSentLabel, /Unverified/);
    assert.equal(resELegacy.meta.personaBehaviorVerified, 'unverified');
    assert.equal(resELegacy.meta.e3ConstraintsStatus, 'unverified');
    assert.equal(resELegacy.meta.researchEligibility, 'needs_review');
    assert.equal(resELegacy.meta.personaComparisonIncluded, false);

    // Hybrid run with undefined persona flags must say Unverified / Needs Review in BOTH summary and canonical metadata
    const hybridUnverifiedEval = buildDeterministicHeuristicEvaluation(
      {
        websiteUrl: 'demo://shopsmart',
        taskDescription: 'Compare two laptops.',
        condition: 'E3',
        personaSnapshot: p1,
        status: 'incomplete',
        completionEvidence: null,
        stopReason: 'Stopped after fallback',
        actions: [
          {
            actionNumber: 1,
            actionType: 'click',
            targetElement: 'Laptops',
            reasoningSummary: 'Opened laptops',
            status: 'success',
            decisionSource: 'gemini',
            timestamp: new Date().toISOString(),
          },
          {
            actionNumber: 2,
            actionType: 'stop',
            targetElement: 'Stop',
            reasoningSummary: 'Stopped',
            status: 'skipped',
            decisionSource: 'fallback',
            timestamp: new Date().toISOString(),
          },
        ],
        executionMode: 'hybrid',
        executionTrace: {
          geminiConfigured: true,
          geminiModel: 'gemini-helium',
          geminiCallsAttempted: 2,
          geminiCallsSucceeded: 1,
          geminiActionDecisions: 1,
          geminiEvaluationUsed: false,
          fallbackActionDecisions: 1,
          browserLayerStops: 0,
          captchaDetectedBy: null,
          accessRestrictionKind: null,
          personaInjectedToGemini: undefined as unknown as boolean,
          personaExcludedFromComparison: true,
          personaExclusionReason: 'Unverified',
          personaCode: 'P1',
          conditionApplied: 'E3',
          lastApiStatus: 'timeout',
          lastApiError: 'Timeout',
          retryWindow: null,
          avgGeminiLatencyMs: 900,
          validationRejections: 0,
          searchExecutions: 0,
          taskIntent: 'product_comparison',
          observedProductsCount: 0,
        },
      },
      'Timeout',
      null,
    );
    assert.ok(hybridUnverifiedEval.summary.includes('Persona Instructions Sent: Unverified.'));
    assert.ok(hybridUnverifiedEval.summary.includes('Research Eligibility: Needs Review.'));
    assert.ok(!hybridUnverifiedEval.summary.includes('Persona Instructions Sent: No.'));

    // Case F: Completed task with research eligibility marked Ineligible (fallback-only completed run)
    seedCase({
      id: 'exp_case_f_completed_ineligible',
      condition: 'E3',
      status: 'completed',
      taskCompleted: true,
      completionEvidence: 'Inspected 2 laptops on demo://shopsmart using deterministic fallback.',
      executionMode: 'fallback',
      executionModeReason: 'GEMINI_API_KEY is not configured.',
      actions: [{ source: 'fallback' }, { source: 'fallback' }],
      useFallbackEval: true,
      executionTrace: {
        geminiConfigured: false,
        geminiModel: 'gemini-helium',
        geminiCallsAttempted: 0,
        geminiCallsSucceeded: 0,
        geminiActionDecisions: 0,
        geminiEvaluationUsed: false,
        fallbackActionDecisions: 2,
        browserLayerStops: 0,
        captchaDetectedBy: null,
        accessRestrictionKind: null,
        personaInjectedToGemini: false,
        personaInstructionsSent: false,
        personaBehaviorVerified: 'unverified',
        e3ConstraintsSent: false,
        e3ConstraintsVerified: 'not_applied',
        evaluationSource: 'fallback',
        fallbackCategory: 'unconfigured',
        fallbackReason: 'GEMINI_API_KEY is not configured.',
        personaExcludedFromComparison: true,
        personaExclusionReason: 'Fallback-only',
        personaCode: 'P1',
        conditionApplied: 'E3',
        lastApiStatus: 'not_called',
        lastApiError: null,
        retryWindow: null,
        avgGeminiLatencyMs: null,
        validationRejections: 0,
        searchExecutions: 1,
        taskIntent: 'product_comparison',
        observedProductsCount: 2,
      },
    });
    const resF = await getReportAndAssertParity('exp_case_f_completed_ineligible');
    assert.equal(resF.exp.status, 'completed');
    assert.equal(resF.exp.metrics.taskCompleted, true);
    assert.equal(resF.meta.taskCompleted, true);
    assert.equal(resF.meta.researchEligibility, 'ineligible');
    assert.equal(resF.meta.personaComparisonIncluded, false);
    assert.ok(resF.sec1.includes('Task Status: COMPLETED (Task Completed: Yes)'));
    assert.ok(resF.sec1.includes('Research Eligibility: Ineligible'));

    // Also verify insufficient-evidence completed run is NOT awarded an inflated usability score
    const unscoredCompleted = buildDeterministicHeuristicEvaluation(
      {
        websiteUrl: 'demo://shopsmart',
        taskDescription: 'Compare two laptops.',
        condition: 'E3',
        personaSnapshot: p1,
        status: 'completed',
        completionEvidence: null,
        stopReason: 'No actions recorded',
        actions: [],
        executionMode: 'fallback',
        executionTrace: null,
      },
      null,
      null,
    );
    assert.ok(unscoredCompleted.scores.every((s) => s.score === 0 && /not scored|insufficient/i.test(s.notes)));

    // Verify Analytics & Comparison reflect canonical counts identically
    const analyticsRes = await req('/analytics/summary', { headers });
    assert.equal(analyticsRes.status, 200);
    const analytics = analyticsRes.json<{
      totalRuns: number;
      realAiRuns: number;
      hybridRuns: number;
      fallbackRuns: number;
      eligibleRuns: number;
      needsReviewRuns: number;
      ineligibleRuns: number;
    }>();
    assert.equal(analytics.totalRuns, 6);
    assert.equal(analytics.realAiRuns, 2); // Case A + Case E (legacy gemini mode)
    assert.equal(analytics.hybridRuns, 1); // Case C
    assert.equal(analytics.fallbackRuns, 3); // Cases B, D, F
    assert.equal(analytics.eligibleRuns, 1); // Case A only!
    assert.equal(analytics.needsReviewRuns, 2); // Cases C & E
    assert.equal(analytics.ineligibleRuns, 3); // Cases B, D, F

    const cmpRes = await req('/experiments/compare-saved', { headers });
    assert.equal(cmpRes.status, 200);
    const cmp = cmpRes.json<{
      eligible: boolean;
      eligibleForPersonaCount: number;
      needsReviewCount: number;
      ineligibleCount: number;
      personaComparisonExcludedIds: string[];
    }>();
    assert.equal(cmp.eligible, true);
    assert.equal(cmp.eligibleForPersonaCount, 1);
    assert.equal(cmp.needsReviewCount, 2);
    assert.equal(cmp.ineligibleCount, 3);
    assert.deepEqual(
      cmp.personaComparisonExcludedIds.sort(),
      [
        'exp_case_b_fb_timeout',
        'exp_case_c_hybrid',
        'exp_case_d_rate_limit',
        'exp_case_e_legacy_unverified',
        'exp_case_f_completed_ineligible',
      ].sort(),
    );
  });

  it('enforces safe Gemini timeout defaults, AbortController cancellation, delayed success, bounded retries, error classification, prompt preservation, and hybrid recovery', async () => {
    resetGeminiCooldownForTesting();

    // 1. Model-aware timeout, thinking-level & retry defaults (fast free-tier flash-lite default + heavy-model override)
    const prevModel = process.env.GEMINI_MODEL;
    const prevTimeout = process.env.GEMINI_TIMEOUT_MS;
    const prevEvalTimeout = process.env.GEMINI_EVAL_TIMEOUT_MS;
    try {
      delete process.env.GEMINI_MODEL;
      delete process.env.GEMINI_TIMEOUT_MS;
      delete process.env.GEMINI_EVAL_TIMEOUT_MS;
      assert.equal(getConfiguredModel(), 'gemini-3.5-flash-lite');
      assert.equal(getGeminiActionThinkingLevel(), 'minimal');
      assert.equal(getGeminiEvalThinkingLevel(), 'low');
      assert.ok(getGeminiTimeoutMs() >= 25_000, `Expected flash-lite action timeout >= 25000ms, got ${getGeminiTimeoutMs()}`);
      assert.ok(getGeminiEvalTimeoutMs() >= 35_000, `Expected flash-lite eval timeout >= 35000ms, got ${getGeminiEvalTimeoutMs()}`);

      process.env.GEMINI_MODEL = 'gemini-helium';
      assert.equal(getGeminiActionThinkingLevel(), 'minimal');
      assert.equal(getGeminiEvalThinkingLevel(), 'low');
      assert.ok(getGeminiTimeoutMs() >= 60_000, `Expected helium action timeout >= 60000ms, got ${getGeminiTimeoutMs()}`);
      assert.ok(getGeminiEvalTimeoutMs() >= 75_000, `Expected helium eval timeout >= 75000ms, got ${getGeminiEvalTimeoutMs()}`);
    } finally {
      if (prevModel === undefined) delete process.env.GEMINI_MODEL;
      else process.env.GEMINI_MODEL = prevModel;
      if (prevTimeout === undefined) delete process.env.GEMINI_TIMEOUT_MS;
      else process.env.GEMINI_TIMEOUT_MS = prevTimeout;
      if (prevEvalTimeout === undefined) delete process.env.GEMINI_EVAL_TIMEOUT_MS;
      else process.env.GEMINI_EVAL_TIMEOUT_MS = prevEvalTimeout;
    }
    assert.ok(getGeminiMaxRetries() <= 2, `Expected max retries <= 2, got ${getGeminiMaxRetries()}`);

    // 2. Hanging request aborts underlying AbortSignal on timeout and never overlaps concurrent attempts
    let activeConcurrent = 0;
    let maxConcurrent = 0;
    const seenSignals: AbortSignal[] = [];
    const timeoutRes = await executeGeminiJsonWithPolicy<{ ok: boolean }>({
      timeoutMs: 40,
      maxRetries: 2,
      retryBaseDelayMs: 5,
      retryOnLongTimeout: false,
      executor: async (signal) => {
        seenSignals.push(signal);
        activeConcurrent += 1;
        maxConcurrent = Math.max(maxConcurrent, activeConcurrent);
        return new Promise((_resolve, reject) => {
          signal.addEventListener(
            'abort',
            () => {
              activeConcurrent -= 1;
              reject(new Error('Request aborted by test timeout'));
            },
            { once: true },
          );
        });
      },
    });
    assert.ok('error' in timeoutRes);
    assert.equal(timeoutRes.code, 'TIMEOUT');
    assert.equal(timeoutRes.apiMeta.status, 'timeout');
    assert.equal(maxConcurrent, 1, 'Timed-out attempt must be aborted before any retry runs');
    assert.ok(seenSignals.length >= 1 && seenSignals.every((s) => s.aborted), 'Every timed-out attempt signal must be aborted');

    // 3. Long timeout (>20s) does NOT trigger a duplicate retry wait when retryOnLongTimeout=false
    // Simulated by verifying non-retryable long-timeout behavior via an immediate TIMEOUT error at timeoutMs > 20000
    let longTimeoutCalls = 0;
    const longTimeoutRes = await executeGeminiJsonWithPolicy<{ ok: boolean }>({
      timeoutMs: 25_000,
      maxRetries: 2,
      retryBaseDelayMs: 1,
      retryOnLongTimeout: false,
      executor: async () => {
        longTimeoutCalls += 1;
        throw new Error('Gemini request timed out after 25000ms.');
      },
    });
    assert.ok('error' in longTimeoutRes);
    assert.equal(longTimeoutRes.code, 'TIMEOUT');
    assert.equal(longTimeoutCalls, 1, 'Long timeout must not fire a second duplicate wait');

    // 4. Successful delayed response completes cleanly with attemptsMade=1 and no fallback
    const delayedRes = await executeGeminiJsonWithPolicy<{ actionType: string }>({
      timeoutMs: 250,
      maxRetries: 1,
      retryBaseDelayMs: 1,
      executor: async (signal) => {
        await new Promise((resolve) => setTimeout(resolve, 60));
        assert.equal(signal.aborted, false);
        return { output_text: JSON.stringify({ actionType: 'click' }) };
      },
    });
    assert.ok('data' in delayedRes);
    assert.equal(delayedRes.data.actionType, 'click');
    assert.equal(delayedRes.attemptsMade, 1);
    assert.equal(delayedRes.apiMeta.status, 'ok');
    assert.equal(delayedRes.apiMeta.succeeded, true);

    // 5. Bounded retries succeed on transient upstream (503), network (fetch failed), empty response, and malformed JSON
    for (const scenario of [
      { label: 'upstream 503', err: new Error('503 Service Unavailable') },
      { label: 'network fetch failed', err: new Error('TypeError: fetch failed (ECONNRESET)') },
      { label: 'empty output_text', empty: true },
      { label: 'malformed JSON', raw: '{not valid json' },
    ]) {
      let attempt = 0;
      const res = await executeGeminiJsonWithPolicy<{ ok: boolean }>({
        timeoutMs: 500,
        maxRetries: 2,
        retryBaseDelayMs: 1,
        executor: async () => {
          attempt += 1;
          if (attempt === 1) {
            if (scenario.empty) return { output_text: '   ' };
            if (scenario.raw) return { output_text: scenario.raw };
            throw scenario.err!;
          }
          return { output_text: JSON.stringify({ ok: true }) };
        },
      });
      assert.ok('data' in res, `Expected retry success for ${scenario.label}`);
      assert.equal(res.attemptsMade, 2, `Expected 2 attempts for ${scenario.label}`);
      assert.equal(res.data.ok, true);
    }

    // 6. Terminal invalid response exhausts bounded retries and reports invalid_response distinctly
    let invalidAttempts = 0;
    const invalidRes = await executeGeminiJsonWithPolicy<{ ok: boolean }>({
      timeoutMs: 500,
      maxRetries: 1,
      retryBaseDelayMs: 1,
      executor: async () => {
        invalidAttempts += 1;
        return { output_text: 'not-json-at-all' };
      },
    });
    assert.ok('error' in invalidRes);
    assert.equal(invalidRes.code, 'INVALID_RESPONSE');
    assert.equal(invalidRes.apiMeta.status, 'invalid_response');
    assert.equal(invalidAttempts, 2);

    // 7. Non-retryable HTTP 429 and 401 do NOT retry
    resetGeminiCooldownForTesting();
    let rlAttempts = 0;
    const rlRes = await executeGeminiJsonWithPolicy<{ ok: boolean }>({
      timeoutMs: 500,
      maxRetries: 2,
      retryBaseDelayMs: 1,
      executor: async () => {
        rlAttempts += 1;
        throw new Error('HTTP 429 RESOURCE_EXHAUSTED quota exceeded. Please retry in 22s.');
      },
    });
    assert.ok('error' in rlRes);
    assert.equal(rlRes.code, 'QUOTA_EXHAUSTED');
    assert.equal(rlRes.apiMeta.status, 'rate_limited');
    assert.equal(rlAttempts, 1, 'HTTP 429 must not retry inside executeGeminiJsonWithPolicy');
    resetGeminiCooldownForTesting();

    let authAttempts = 0;
    const authRes = await executeGeminiJsonWithPolicy<{ ok: boolean }>({
      timeoutMs: 500,
      maxRetries: 2,
      retryBaseDelayMs: 1,
      executor: async () => {
        authAttempts += 1;
        throw new Error('401 Unauthorized: API_KEY_INVALID');
      },
    });
    assert.ok('error' in authRes);
    assert.equal(authRes.code, 'API_KEY_INVALID');
    assert.equal(authRes.apiMeta.status, 'auth_error');
    assert.equal(authAttempts, 1, 'Auth errors must not retry');

    // 8. Caller AbortSignal stops immediately with CANCELLED and zero retries
    const preAborted = new AbortController();
    preAborted.abort();
    let preAbortedCalls = 0;
    const cancelledPre = await executeGeminiJsonWithPolicy<{ ok: boolean }>({
      timeoutMs: 500,
      maxRetries: 2,
      retryBaseDelayMs: 1,
      signal: preAborted.signal,
      executor: async () => {
        preAbortedCalls += 1;
        return { output_text: '{}' };
      },
    });
    assert.ok('error' in cancelledPre);
    assert.equal(cancelledPre.code, 'CANCELLED');
    assert.equal(preAbortedCalls, 0);

    const midController = new AbortController();
    let midCalls = 0;
    const cancelledMidPromise = executeGeminiJsonWithPolicy<{ ok: boolean }>({
      timeoutMs: 500,
      maxRetries: 2,
      retryBaseDelayMs: 1,
      signal: midController.signal,
      executor: async (signal) => {
        midCalls += 1;
        return new Promise((_resolve, reject) => {
          signal.addEventListener('abort', () => reject(new Error('Caller stopped')), { once: true });
        });
      },
    });
    setTimeout(() => midController.abort(), 20);
    const cancelledMid = await cancelledMidPromise;
    assert.ok('error' in cancelledMid);
    assert.equal(cancelledMid.code, 'CANCELLED');
    assert.equal(midCalls, 1);

    // 9. Distinct error classification across timeout, rate limit, network failure, invalid response, and auth error
    assert.equal(classifyGeminiError(new Error('Gemini request timed out after 60000ms')).code, 'TIMEOUT');
    assert.equal(classifyGeminiError(new Error('429 RESOURCE_EXHAUSTED')).code, 'QUOTA_EXHAUSTED');
    assert.equal(classifyGeminiError(new Error('ECONNRESET socket hang up')).code, 'NETWORK_ERROR');
    assert.equal(classifyGeminiError(new Error('Unexpected token < in invalid JSON response')).code, 'INVALID_RESPONSE');
    assert.equal(classifyGeminiError(new Error('401 invalid API key')).code, 'API_KEY_INVALID');
    assert.equal(
      classifyFallbackCategory({
        executionMode: 'fallback',
        lastApiStatus: 'network_error',
        reasonText: 'fetch failed',
        hasAccessRestriction: false,
        geminiActions: 0,
        fallbackActions: 1,
      }),
      'network_error',
    );
    assert.equal(
      classifyFallbackCategory({
        executionMode: 'fallback',
        lastApiStatus: 'invalid_response',
        reasonText: 'Malformed JSON from Gemini',
        hasAccessRestriction: false,
        geminiActions: 0,
        fallbackActions: 1,
      }),
      'invalid_response',
    );
    assert.equal(formatFallbackCategoryLabel('network_error'), 'Network / Connection Failure');
    assert.equal(formatFallbackCategoryLabel('invalid_response'), 'Invalid / Malformed Gemini API Response');
    // Manual cancellation wording must not be misclassified as timeout
    assert.notEqual(
      classifyGeminiError(new Error('Request aborted by user')).code,
      'TIMEOUT',
    );

    // 10. Compacted system prompt preserves 100% of persona profile & E3 constraints
    const p1 = DEFAULT_PERSONAS[0];
    const sysPromptE3 = buildPersonaConditionSystemPrompt(p1, 'E3');
    for (const required of [
      p1.code,
      p1.name,
      p1.behaviour,
      p1.profile,
      p1.decisionStrategy,
      p1.taskExecutionStrategy,
      'Bounded Working Memory',
      'Patience Threshold',
      'Perceptual & Reading Friction',
      ...p1.cognitiveCharacteristics,
      ...p1.interactionPreferences,
      ...p1.behaviouralRules,
    ]) {
      assert.ok(sysPromptE3.includes(required), `System prompt missing required persona/E3 text: ${required.slice(0, 60)}`);
    }

    // 11. Action prompt payload caps elements <= 40, prioritizes modal/search/form over footer/newsletter,
    // keeps product detail specs/price/rating/reviews, and deduplicates identical ariaLabel/placeholder
    const manyElements: Array<Record<string, unknown>> = Array.from({ length: 55 }, (_, i) => ({
      refId: `e_footer_${i}`,
      tag: 'a',
      text: `Footer Link ${i}`,
      inFooter: true,
      isNewsletterInput: i < 5,
      priority: 1,
    }));
    manyElements.push(
      {
        refId: 'e_search',
        tag: 'input',
        text: 'Search laptops',
        ariaLabel: 'Search laptops',
        placeholder: 'Search laptops',
        isSearchControl: true,
        inForm: true,
        priority: 10,
      },
      {
        refId: 'e_modal_btn',
        tag: 'button',
        text: 'Close Dialog',
        inModal: true,
        priority: 5,
      },
    );
    const payload = buildActionPromptPayload({
      taskDescription: 'Compare two laptops and choose one.',
      condition: 'E3',
      persona: p1,
      stepNumber: 3,
      maxSteps: 10,
      history: [
        { actionNumber: 1, actionType: 'click', targetElement: 'Old 1', status: 'success', decisionSource: 'gemini', timestamp: '' },
        { actionNumber: 2, actionType: 'click', targetElement: 'Old 2', status: 'success', decisionSource: 'gemini', timestamp: '' },
        { actionNumber: 3, actionType: 'click', targetElement: 'Keep 3', status: 'success', decisionSource: 'gemini', timestamp: '' },
        { actionNumber: 4, actionType: 'click', targetElement: 'Keep 4', status: 'success', decisionSource: 'gemini', timestamp: '' },
        { actionNumber: 5, actionType: 'click', targetElement: 'Keep 5', status: 'success', decisionSource: 'gemini', timestamp: '' },
      ] as ExperimentAction[],
      snapshot: {
        url: 'demo://shopsmart/laptops/1',
        title: 'ApexBook 14',
        headings: ['ApexBook 14'],
        visibleErrors: [],
        hasCaptchaOrBlock: false,
        hasLoginWall: false,
        hasPaymentForm: false,
        scrollY: 0,
        scrollHeight: 1200,
        bodyExcerpt: 'x'.repeat(2500),
        interactiveElements: manyElements as never,
        productListings: [],
        productDetail: {
          url: 'demo://shopsmart/laptops/1',
          title: 'ApexBook 14 Pro',
          price: '$899',
          rating: '4.6/5',
          reviews: '128 reviews',
          specs: ['16GB RAM', '512GB NVMe SSD', '14-inch IPS'],
        },
      },
    });
    const elementLines = payload.split('ELEMENTS:\n')[1].split('\nHISTORY:\n')[0].trim().split('\n');
    assert.ok(elementLines.length <= 40, `Expected <= 40 elements, got ${elementLines.length}`);
    assert.ok(payload.includes('[e_search]'));
    assert.ok(payload.includes('[e_modal_btn]'));
    assert.ok(!payload.includes('aria="Search laptops"'), 'Duplicate ariaLabel matching text must be omitted');
    assert.ok(!payload.includes('ph="Search laptops"'), 'Duplicate placeholder matching text must be omitted');
    assert.ok(payload.includes('CURRENT PRODUCT DETAIL:'));
    assert.ok(payload.includes('COMPARISON PROGRESS: 0/2'));
    assert.ok(payload.includes('16GB RAM'));
    assert.ok(payload.includes('128 reviews'));
    assert.ok(!payload.includes('Old 1'), 'E3 history should cap to last 3 actions');
    assert.ok(payload.includes('Keep 5'));

    // 11b. All 4 personas (P1–P4) produce distinct E2/E3 prompts with zero persona leakage into E1
    const e1Prompt = buildPersonaConditionSystemPrompt(DEFAULT_PERSONAS[0], 'E1');
    const e1PromptP3 = buildPersonaConditionSystemPrompt(DEFAULT_PERSONAS[2], 'E1');
    assert.equal(e1Prompt, e1PromptP3, 'E1 baseline must not leak persona instructions');
    assert.ok(!e1Prompt.includes('ADDITIONAL E3 HUMAN CONSTRAINTS ACTIVE'));
    const e2Prompts = DEFAULT_PERSONAS.map((p) => buildPersonaConditionSystemPrompt(p, 'E2'));
    const e3Prompts = DEFAULT_PERSONAS.map((p) => buildPersonaConditionSystemPrompt(p, 'E3'));
    assert.equal(new Set(e2Prompts).size, 4, 'All 4 personas must produce distinct E2 system prompts');
    assert.equal(new Set(e3Prompts).size, 4, 'All 4 personas must produce distinct E3 system prompts');
    for (let i = 0; i < 4; i++) {
      assert.ok(e2Prompts[i].includes(DEFAULT_PERSONAS[i].code));
      assert.ok(!e2Prompts[i].includes('ADDITIONAL E3 HUMAN CONSTRAINTS ACTIVE'));
      assert.ok(e3Prompts[i].includes('ADDITIONAL E3 HUMAN CONSTRAINTS ACTIVE'));
    }

    // 12. Hybrid recovery: action 1 Gemini, action 2 timeout fallback, action 3 Gemini recovered
    // Must report honestly as hybrid (2 Gemini, 1 fallback), Needs Review, and preserve all recorded actions
    const hybridRecoveredMeta = deriveCanonicalExecutionMetadata({
      status: 'completed',
      condition: 'E3',
      executionMode: 'hybrid',
      executionModeReason: 'Step 2 timed out; Gemini recovered on step 3.',
      aiModel: 'gemini-helium',
      isLegacyExcluded: false,
      metrics: {
        taskCompleted: true,
        taskCompletionRate: 100,
        actionSuccessRate: 100,
        totalActions: 3,
        successfulActions: 3,
        failedActions: 0,
        retries: 0,
        executionTimeMs: 95_000,
        usabilityIssueCount: 0,
        averageSeverity: 0,
        usabilityScore: 72,
      },
      actions: [
        { actionNumber: 1, actionType: 'click', targetElement: 'Laptops', reasoningSummary: 'Open laptops', status: 'success', decisionSource: 'gemini', timestamp: '' },
        { actionNumber: 2, actionType: 'click', targetElement: 'ApexBook 14', reasoningSummary: 'Timeout fallback', status: 'success', decisionSource: 'fallback', timestamp: '' },
        { actionNumber: 3, actionType: 'click', targetElement: 'NovaBook 15', reasoningSummary: 'Recovered Gemini', status: 'success', decisionSource: 'gemini', timestamp: '' },
      ],
      executionTrace: {
        geminiConfigured: true,
        geminiModel: 'gemini-helium',
        geminiCallsAttempted: 3,
        geminiCallsSucceeded: 2,
        geminiActionDecisions: 2,
        geminiEvaluationUsed: true,
        fallbackActionDecisions: 1,
        browserLayerStops: 0,
        captchaDetectedBy: null,
        accessRestrictionKind: null,
        personaInjectedToGemini: true,
        personaInstructionsSent: true,
        personaBehaviorVerified: 'verified',
        e3ConstraintsSent: true,
        e3ConstraintsVerified: 'verified',
        evaluationSource: 'gemini',
        fallbackCategory: 'timeout',
        fallbackReason: 'Gemini request timed out after 60000ms on step 2.',
        personaExcludedFromComparison: true,
        personaExclusionReason: 'Hybrid run',
        personaCode: 'P1',
        conditionApplied: 'E3',
        lastApiStatus: 'ok',
        lastApiError: null,
        retryWindow: null,
        avgGeminiLatencyMs: 32000,
        validationRejections: 0,
        searchExecutions: 0,
        taskIntent: 'product_comparison',
        observedProductsCount: 2,
      },
    });
    assert.equal(hybridRecoveredMeta.executionMode, 'hybrid');
    assert.equal(hybridRecoveredMeta.geminiActions, 2);
    assert.equal(hybridRecoveredMeta.fallbackActions, 1);
    assert.equal(hybridRecoveredMeta.apiCallsAttempted, 3);
    assert.equal(hybridRecoveredMeta.apiCallsSucceeded, 2);
    assert.equal(hybridRecoveredMeta.apiCallsFailed, 1);
    assert.equal(hybridRecoveredMeta.fallbackCategory, 'timeout');
    assert.equal(hybridRecoveredMeta.researchEligibility, 'needs_review');
  });

  it('recovers from transient HTTP 5xx with jittered backoff, honors Retry-After/cancellation/deadline, persists per-action telemetry, and strictly grounds persona/E3 verification', async () => {
    resetGeminiCooldownForTesting();

    // 1. Exponential backoff + positive jitter + Retry-After honoring
    const d0 = computeRetryDelayMs({ attempt: 0, baseDelayMs: 500, maxDelayMs: 5000, jitterFn: () => 0 });
    const d0Jitter = computeRetryDelayMs({ attempt: 0, baseDelayMs: 500, maxDelayMs: 5000, jitterFn: () => 1 });
    const d1 = computeRetryDelayMs({ attempt: 1, baseDelayMs: 500, maxDelayMs: 5000, jitterFn: () => 0 });
    const dHint = computeRetryDelayMs({ attempt: 0, baseDelayMs: 500, maxDelayMs: 5000, retryWindow: '3s', jitterFn: () => 0 });
    assert.equal(d0, 500);
    assert.equal(d0Jitter, 625);
    assert.equal(d1, 1000);
    assert.equal(dHint, 3000);

    // 2. Transient HTTP 503 recovers on retry #2 with full apiMeta telemetry
    let transientAttempt = 0;
    const recovered5xx = await executeGeminiJsonWithPolicy<{ actionType: string }>({
      model: 'gemini-3.5-flash-lite',
      stage: 'action',
      timeoutMs: 500,
      maxRetries: 2,
      retryBaseDelayMs: 5,
      jitterFn: () => 0.5,
      executor: async () => {
        transientAttempt += 1;
        if (transientAttempt === 1) {
          const err = Object.assign(new Error('503 UNAVAILABLE: Backend temporarily overloaded'), { status: 503 });
          throw err;
        }
        return { output_text: JSON.stringify({ actionType: 'click' }) };
      },
    });
    assert.ok('data' in recovered5xx);
    assert.equal(recovered5xx.attemptsMade, 2);
    assert.equal(recovered5xx.apiMeta.retryCount, 1);
    assert.equal(recovered5xx.apiMeta.httpStatus, 200);
    assert.equal(recovered5xx.apiMeta.model, 'gemini-3.5-flash-lite');
    assert.equal(recovered5xx.apiMeta.stage, 'action');

    // 3. Repeated HTTP 503 exhausts bounded retries (3 total attempts) and preserves safe provider detail (redacting keys)
    let repeatAttempt = 0;
    const repeated5xx = await executeGeminiJsonWithPolicy<{ actionType: string }>({
      model: 'gemini-3.5-flash-lite',
      stage: 'evaluation',
      timeoutMs: 500,
      maxRetries: 2,
      retryBaseDelayMs: 5,
      jitterFn: () => 0,
      executor: async () => {
        repeatAttempt += 1;
        throw Object.assign(
          new Error('Service temporarily overloaded AIzaSySecretKeyValue1234567890'),
          { status: 503, error: { message: 'Service temporarily overloaded AIzaSySecretKeyValue1234567890' } },
        );
      },
    });
    assert.ok('error' in repeated5xx);
    assert.equal(repeatAttempt, 3);
    assert.equal(repeated5xx.code, 'UPSTREAM_ERROR');
    assert.equal(repeated5xx.apiMeta.status, 'upstream_error');
    assert.equal(repeated5xx.apiMeta.httpStatus, 503);
    assert.equal(repeated5xx.apiMeta.retryCount, 2);
    assert.equal(repeated5xx.apiMeta.stage, 'evaluation');
    assert.ok(repeated5xx.apiMeta.providerError?.includes('[REDACTED_KEY]'));
    assert.ok(!repeated5xx.error.includes('AIzaSySecretKeyValue1234567890'));

    // 4. Cancellation during retry backoff aborts immediately without firing another attempt
    const cancelDuringBackoff = new AbortController();
    let backoffAttempts = 0;
    const backoffPromise = executeGeminiJsonWithPolicy<{ ok: boolean }>({
      timeoutMs: 500,
      maxRetries: 2,
      retryBaseDelayMs: 400,
      jitterFn: () => 0,
      signal: cancelDuringBackoff.signal,
      executor: async () => {
        backoffAttempts += 1;
        throw Object.assign(new Error('HTTP 503 UNAVAILABLE'), { status: 503 });
      },
    });
    setTimeout(() => cancelDuringBackoff.abort(), 30);
    const cancelledBackoff = await backoffPromise;
    assert.ok('error' in cancelledBackoff);
    assert.equal(cancelledBackoff.code, 'CANCELLED');
    assert.equal(backoffAttempts, 1, 'Abort during retry backoff must prevent second attempt');

    // 5. Session deadline stops retrying when remaining budget cannot fit backoff + safety margin
    let deadlineAttempts = 0;
    const deadlineRes = await executeGeminiJsonWithPolicy<{ ok: boolean }>({
      timeoutMs: 500,
      maxRetries: 2,
      retryBaseDelayMs: 300,
      jitterFn: () => 0,
      deadlineAtMs: Date.now() + 250,
      executor: async () => {
        deadlineAttempts += 1;
        throw Object.assign(new Error('HTTP 502 Bad Gateway'), { status: 502 });
      },
    });
    assert.ok('error' in deadlineRes);
    assert.equal(deadlineRes.code, 'SESSION_DEADLINE');
    assert.equal(deadlineAttempts, 1);

    // 6. Strict grounded persona & E3 verification rejects generic filler text
    const p1 = DEFAULT_PERSONAS[0];
    const p3 = DEFAULT_PERSONAS[2];
    assert.equal(isGroundedPersonaNote('clicking next', p1), false);
    assert.equal(isGroundedPersonaNote('Avoid error and click quickly', p1), false);
    assert.equal(
      isGroundedPersonaNote('As a first-time user unfamiliar with this layout, I selected the clearly labeled Laptops link.', p1),
      true,
    );
    assert.equal(
      isGroundedPersonaNote('As an impatient user, I skipped the lengthy description and jumped straight to specs.', p3),
      true,
    );
    assert.equal(isGroundedE3Note('Following the task requirements to compare items.'), false);
    assert.equal(isGroundedE3Note('Avoid error and click quickly'), false);
    assert.equal(
      isGroundedE3Note('Due to bounded working memory, I relied only on information visible on the current page after prior details disappeared.'),
      true,
    );

    // 7. Per-action telemetry persists cleanly in SQLite and appears in the generated research report
    const testId = 'exp_5xx_telemetry_test';
    const browserId = 'br_5xx_test';
    insertExperimentSkeleton({
      id: testId,
      browserId,
      websiteUrl: 'demo://shopsmart',
      isDemoTarget: true,
      taskDescription: 'Compare two laptops.',
      condition: 'E3',
      personaId: p1.id,
      personaSnapshot: p1,
      maxSteps: 6,
      notes: '',
      status: 'completed',
      executionMode: 'gemini',
      executionModeReason: null,
      aiModel: 'gemini-3.5-flash-lite',
      startedAt: new Date().toISOString(),
    });
    appendExperimentAction(testId, {
      actionNumber: 2,
      actionType: 'click',
      targetElement: 'Laptops',
      reasoningSummary: 'Clicked Laptops link.',
      observation: 'Navigated to listing page.',
      status: 'success',
      decisionSource: 'gemini',
      timestamp: new Date().toISOString(),
      pageUrl: 'demo://shopsmart/laptops',
      model: 'gemini-3.5-flash-lite',
      apiStatus: 'ok',
      apiLatencyMs: 1450,
      retryCount: 1,
      personaInstructionsSent: true,
      personaBehaviorNote: 'As a first-time user unfamiliar with the catalog, I chose the clearest category label.',
      e3ConstraintNote: 'Relying only on visible labels due to bounded working memory on this screen.',
    });
    const saved = getExperimentById(browserId, testId);
    assert.ok(saved);
    const act = saved!.actions[0];
    assert.equal(act.model, 'gemini-3.5-flash-lite');
    assert.equal(act.apiStatus, 'ok');
    assert.equal(act.apiLatencyMs, 1450);
    assert.equal(act.retryCount, 1);
    assert.equal(act.personaInstructionsSent, true);
    assert.ok(act.personaBehaviorNote?.includes('first-time user'));
    assert.ok(act.e3ConstraintNote?.includes('working memory'));

    const report = buildResearchReport(saved!);
    const timeline = report.sections.find((s) => s.number === 7)?.content || '';
    assert.ok(timeline.includes('model=gemini-3.5-flash-lite'));
    assert.ok(timeline.includes('latency=1450ms'));
    assert.ok(timeline.includes('retries=1'));
    assert.ok(timeline.includes('Persona Evidence:'));
    assert.ok(timeline.includes('E3 Evidence:'));

    // 8. Honest hybrid/Needs Review eligibility when 3 Gemini actions + 1 HTTP 5xx fallback action occur under E3
    const hybrid5xxMeta = deriveCanonicalExecutionMetadata({
      status: 'completed',
      condition: 'E3',
      executionMode: 'hybrid',
      executionModeReason: 'Gemini service temporarily unavailable (HTTP 503): overloaded.',
      aiModel: 'gemini-3.5-flash-lite',
      isLegacyExcluded: false,
      metrics: {
        taskCompleted: true,
        taskCompletionRate: 100,
        actionSuccessRate: 100,
        totalActions: 4,
        successfulActions: 4,
        failedActions: 0,
        retries: 0,
        executionTimeMs: 18_000,
        usabilityIssueCount: 0,
        averageSeverity: 0,
        usabilityScore: 0,
      },
      actions: [
        { actionNumber: 1, actionType: 'click', targetElement: 'Laptops', reasoningSummary: 'Open', status: 'success', decisionSource: 'gemini', timestamp: '' },
        { actionNumber: 2, actionType: 'click', targetElement: 'Aceris', reasoningSummary: 'Inspect 1', status: 'success', decisionSource: 'gemini', timestamp: '' },
        { actionNumber: 3, actionType: 'go_back', targetElement: 'Back', reasoningSummary: '503 fallback', status: 'success', decisionSource: 'fallback', timestamp: '' },
        { actionNumber: 4, actionType: 'click', targetElement: 'Lenova', reasoningSummary: 'Recovered', status: 'success', decisionSource: 'gemini', timestamp: '' },
      ],
      executionTrace: {
        geminiConfigured: true,
        geminiModel: 'gemini-3.5-flash-lite',
        geminiCallsAttempted: 4,
        geminiCallsSucceeded: 3,
        geminiActionDecisions: 3,
        geminiEvaluationUsed: false,
        fallbackActionDecisions: 1,
        browserLayerStops: 0,
        captchaDetectedBy: null,
        accessRestrictionKind: null,
        personaInjectedToGemini: true,
        personaInstructionsSent: true,
        personaBehaviorVerified: 'unverified',
        e3ConstraintsSent: true,
        e3ConstraintsVerified: 'unverified',
        evaluationSource: 'fallback',
        fallbackCategory: 'api_error',
        fallbackReason: 'Gemini service temporarily unavailable (HTTP 503): overloaded.',
        personaExcludedFromComparison: true,
        personaExclusionReason: 'Hybrid run',
        personaCode: 'P1',
        conditionApplied: 'E3',
        lastApiStatus: 'upstream_error',
        lastApiError: 'HTTP 503',
        retryWindow: null,
        avgGeminiLatencyMs: 1500,
        validationRejections: 0,
        searchExecutions: 0,
        taskIntent: 'product_comparison',
        observedProductsCount: 2,
      },
    });
    assert.equal(hybrid5xxMeta.executionMode, 'hybrid');
    assert.equal(hybrid5xxMeta.personaBehaviorVerified, 'unverified');
    assert.equal(hybrid5xxMeta.e3ConstraintsStatus, 'unverified');
    assert.equal(hybrid5xxMeta.researchEligibility, 'needs_review');
    assert.equal(hybrid5xxMeta.personaComparisonIncluded, false);
  });

  it('matches laptop category pages without repeating "laptop" in card titles, enforces budgets/attributes, and extracts WebScraper detail star/swatch specs', async () => {
    const laptops = [
      { title: 'Asus VivoBook X441NA-GA190', price: '$295.99', rating: '3 out of 5', reviews: '14 reviews', description: '14", Celeron N3450, 4GB, 128GB SSD' },
      { title: 'Prestigio SmartBook 133S Dark Grey', price: '$299', rating: '2 out of 5', reviews: '8 reviews', description: '13.3", Celeron N3350, 4GB, 32GB' },
      { title: 'Lenovo V510 Black', price: '$484.23', rating: '3 out of 5', reviews: '8 reviews', description: '15.6", Core i3, 4GB, 128GB SSD' },
    ];
    const pageCtx = 'https://webscraper.io/test-sites/e-commerce/allinone/computers/laptops Allinone | Web Scraper Test Sites Laptops';

    // 1. Category context satisfies broad "laptop" token without dropping real laptop cards
    const found = rankProductsForTask(laptops, 'find me a laptop', pageCtx);
    assert.equal(found.matches.length, 3);
    assert.equal(found.recommended?.product.title, 'Asus VivoBook X441NA-GA190');

    // 2. Budget cap still strictly enforced on category pages
    const under300 = rankProductsForTask(laptops, 'find a laptop under $300', pageCtx);
    assert.equal(under300.matches.length, 2);
    assert.ok(under300.matches.every((m) => (m.numericPrice ?? Infinity) <= 300));

    // 3. Specific attribute/brand token still strictly filtered on category pages
    const gaming = rankProductsForTask(laptops, 'find a gaming laptop', pageCtx);
    assert.equal(gaming.matches.length, 0);

    // 4. Fallback completes "find me a laptop" directly on /computers/laptops instead of scrolling twice and stopping incomplete
    const p1 = DEFAULT_PERSONAS[0];
    const decision = decideFallbackAction({
      taskDescription: 'find me a laptop',
      condition: 'E3',
      persona: p1,
      history: [{ actionNumber: 1, actionType: 'navigate', targetElement: 'https://webscraper.io/test-sites/e-commerce/allinone/computers/laptops', reasoningSummary: '', observation: '', status: 'success', timestamp: '', pageUrl: 'https://webscraper.io/test-sites/e-commerce/allinone/computers/laptops' }],
      snapshot: {
        url: 'https://webscraper.io/test-sites/e-commerce/allinone/computers/laptops',
        title: 'Allinone | Web Scraper Test Sites',
        headings: ['Laptops'],
        bodyExcerpt: 'Laptops Asus VivoBook Prestigio SmartBook Lenovo V510',
        interactiveElements: [],
        productListings: laptops,
        productDetail: null,
        visibleErrors: [],
        hasCaptchaOrBlock: false,
        hasLoginWall: false,
        hasPaymentForm: false,
        scrollY: 0,
        scrollHeight: 1600,
      },
      observedProducts: [],
    });
    assert.equal(decision.actionType, 'stop');
    assert.equal(decision.taskAppearsComplete, true);
    assert.ok(decision.completionEvidence?.includes('Asus VivoBook X441NA-GA190'));

    // 5. Fallback wording never falsely claims "Search executed" when no search happened
    const noMatchDecision = decideFallbackAction({
      taskDescription: 'find a gaming laptop',
      condition: 'E3',
      persona: p1,
      history: [
        { actionNumber: 1, actionType: 'navigate', targetElement: 'https://webscraper.io/test-sites/e-commerce/allinone/computers/laptops', reasoningSummary: '', observation: '', status: 'success', timestamp: '', pageUrl: 'https://webscraper.io/test-sites/e-commerce/allinone/computers/laptops' },
        { actionNumber: 2, actionType: 'scroll', targetElement: 'down', reasoningSummary: '', observation: '', status: 'success', timestamp: '' },
        { actionNumber: 3, actionType: 'scroll', targetElement: 'down', reasoningSummary: '', observation: '', status: 'success', timestamp: '' },
      ],
      snapshot: {
        url: 'https://webscraper.io/test-sites/e-commerce/allinone/computers/laptops',
        title: 'Allinone | Web Scraper Test Sites',
        headings: ['Laptops'],
        bodyExcerpt: 'Laptops Asus VivoBook',
        interactiveElements: [],
        productListings: laptops,
        productDetail: null,
        visibleErrors: [],
        hasCaptchaOrBlock: false,
        hasLoginWall: false,
        hasPaymentForm: false,
        scrollY: 900,
        scrollHeight: 1000,
      },
      observedProducts: [],
    });
    assert.equal(noMatchDecision.actionType, 'stop');
    assert.equal(noMatchDecision.taskAppearsComplete, false);
    assert.ok(!/Search executed/i.test(noMatchDecision.shouldStopReason || ''));

    // 6. Real Playwright capturePageSnapshot extracts WebScraper detail star icons, swatch specs, and skips bogus 'item' card
    const pwInfo = isPlaywrightAvailable();
    if (!pwInfo.available) return;
    const browser = await chromium.launch({
      executablePath: pwInfo.executablePath || undefined,
      headless: true,
      args: ['--no-sandbox', '--disable-setuid-sandbox'],
    });
    try {
      const page = await browser.newPage();
      await page.route('https://example.test/test-sites/e-commerce/allinone/product/60', (route) => {
        route.fulfill({
          status: 200,
          contentType: 'text/html',
          body: `<!doctype html><html><head><title>Web Scraper Cloud</title></head><body>
            <div class="product-wrapper card-body">
              <img alt="item" src="cart.png">
              <div class="caption">
                <h4 class="price"><span itemprop="price">$295.99</span></h4>
                <h4 class="title" itemprop="name">Asus VivoBook X441NA-GA190</h4>
                <p class="description" itemprop="description">Asus VivoBook X441NA-GA190 Chocolate Black, 14", Celeron N3450, 4GB, 128GB SSD</p>
              </div>
              <label class="memory">HDD:</label>
              <div class="swatches">
                <button type="button" class="btn swatch active" value="128">128</button>
                <button type="button" class="btn swatch" value="256">256</button>
                <button type="button" class="btn swatch" value="512">512</button>
                <button type="button" class="btn swatch disabled" value="1024">1024</button>
              </div>
              <div class="ratings" itemprop="aggregateRating">
                <p class="review-count">
                  <span itemprop="reviewCount">14</span> reviews
                  <span class="ws-icon ws-icon-star"></span>
                  <span class="ws-icon ws-icon-star"></span>
                  <span class="ws-icon ws-icon-star"></span>
                </p>
              </div>
            </div>
          </body></html>`,
        });
      });
      await page.goto('https://example.test/test-sites/e-commerce/allinone/product/60', { waitUntil: 'domcontentloaded' });
      const snap = await capturePageSnapshot(page, { httpStatus: 200 });
      assert.equal(snap.productListings?.length || 0, 0);
      assert.equal(snap.productDetail?.title, 'Asus VivoBook X441NA-GA190');
      assert.equal(snap.productDetail?.price, '$295.99');
      assert.equal(snap.productDetail?.rating, '3 out of 5');
      assert.equal(snap.productDetail?.reviews, '14 reviews');
      assert.ok(snap.productDetail?.specs?.includes('HDD: 128, 256, 512'));
    } finally {
      await browser.close();
    }
  });

  it('classifies multi-digit budget and home decor queries as product_discovery, preserves after-click URL-unchanged notes in HISTORY, and captures target="_blank" popup tabs', async () => {
    // 1. Multi-digit budget without currency symbol ("under 1000") + home decor query
    const decorIntent = detectTaskIntent('Find me home decor for christmas under 1000');
    assert.equal(decorIntent.kind, 'product_discovery');
    assert.equal(decorIntent.requiresSearchBar, true);
    assert.equal(decorIntent.searchQuery, 'home decor christmas');
    assert.equal(extractBudgetConstraint('Find me home decor for christmas under 1000').maxPrice, 1000);

    const lampsIntent = detectTaskIntent('Find me lamps under 500');
    assert.equal(lampsIntent.kind, 'product_discovery');
    assert.equal(extractBudgetConstraint('Find me lamps under 500').maxPrice, 500);

    // 2. Fallback stops with verified matching decor items under ₹1000 instead of clicking random links
    const p1 = DEFAULT_PERSONAS[0];
    const decorListings = [
      { title: 'MG TRADING New_Christmas Tree - 3 Feet Artificial Christmas Tree', price: '₹455', rating: '4.1 out of 5' },
      { title: 'GadgetWave Christmas Home Decoration Gift Item', price: '₹299', rating: '4.3 out of 5' },
      { title: 'Luxury Premium Christmas Tree 7ft Decor', price: '₹3,499', rating: '4.5 out of 5' },
    ];
    const fb = decideFallbackAction({
      taskDescription: 'Find me home decor for christmas under 1000',
      condition: 'E2',
      persona: p1,
      history: [
        { actionNumber: 1, actionType: 'navigate', targetElement: 'https://www.flipkart.com/', reasoningSummary: '', observation: '', status: 'success', timestamp: '' },
        { actionNumber: 2, actionType: 'search', targetElement: 'Search', inputValue: 'home decor christmas', reasoningSummary: '', observation: '', status: 'success', timestamp: '', pageUrl: 'https://www.flipkart.com/search?q=home+decor+christmas' },
      ],
      snapshot: {
        url: 'https://www.flipkart.com/search?q=home+decor+christmas',
        title: 'Christmas Home Decor',
        headings: [],
        bodyExcerpt: 'Christmas Home Decor',
        interactiveElements: [],
        productListings: decorListings,
        productDetail: null,
        visibleErrors: [],
        hasCaptchaOrBlock: false,
        hasLoginWall: false,
        hasPaymentForm: false,
        scrollY: 0,
        scrollHeight: 1200,
      },
      observedProducts: [],
    });
    assert.equal(fb.actionType, 'stop');
    assert.equal(fb.taskAppearsComplete, true);
    assert.ok(fb.completionEvidence?.includes('₹299'));
    assert.ok(!fb.completionEvidence?.includes('₹3,499'));

    // 3. HISTORY keeps factual after-click "URL unchanged" outcome visible
    const payload = buildActionPromptPayload({
      taskDescription: 'Find me home decor for christmas under 1000',
      condition: 'E2',
      persona: p1,
      stepNumber: 4,
      maxSteps: 10,
      history: [
        {
          actionNumber: 3,
          actionType: 'click',
          targetElement: 'MG TRADING New_Christmas Tree',
          reasoningSummary: 'Inspect tree',
          observation: 'URL unchanged after click (https://www.flipkart.com/search?q=christmas) — do not repeat this click. Viewing results.',
          status: 'success',
          timestamp: '',
        },
      ],
      snapshot: {
        url: 'https://www.flipkart.com/search?q=christmas',
        title: 'Christmas Decor',
        headings: [],
        bodyExcerpt: 'Results',
        interactiveElements: [],
        productListings: decorListings,
        productDetail: null,
        visibleErrors: [],
        hasCaptchaOrBlock: false,
        hasLoginWall: false,
        hasPaymentForm: false,
        scrollY: 0,
        scrollHeight: 1000,
      },
    });
    assert.ok(payload.includes('URL unchanged after click'));
    assert.ok(payload.includes('do not repeat this click'));

    // 4. Real Playwright target="_blank" popup capture redirects active page cleanly and closes extra tab
    const pwInfo = isPlaywrightAvailable();
    if (!pwInfo.available) return;
    const browser = await chromium.launch({
      executablePath: pwInfo.executablePath || undefined,
      headless: true,
      args: ['--no-sandbox', '--disable-setuid-sandbox'],
    });
    try {
      const ctx = await browser.newContext();
      const page = await ctx.newPage();
      await ctx.route('https://example.test/**', (route) => {
        const u = route.request().url();
        if (u.includes('/p/tree')) {
          route.fulfill({ status: 200, contentType: 'text/html', body: '<!doctype html><html><title>Tree Detail</title><body><h1>Christmas Tree</h1><span>₹455</span></body></html>' });
        } else {
          route.fulfill({ status: 200, contentType: 'text/html', body: '<!doctype html><html><title>Search</title><body><a target="_blank" href="https://example.test/p/tree">Tree Card</a></body></html>' });
        }
      });
      await page.goto('https://example.test/search', { waitUntil: 'domcontentloaded' });
      const popupP = ctx.waitForEvent('page', { timeout: 3000 });
      await page.locator('a').click();
      const popup = await popupP;
      await popup.waitForLoadState('domcontentloaded');
      const popupUrl = popup.url();
      await popup.close();
      await page.goto(popupUrl, { waitUntil: 'domcontentloaded' });
      assert.equal(page.url(), 'https://example.test/p/tree');
      assert.equal(ctx.pages().length, 1);
      await ctx.close();
    } finally {
      await browser.close();
    }
  });

  it('classifies HTTP 429 as external_rate_limit, caps cooldown retries per host, preserves listing-level evidence separately from detail-page inspections, and blocks incomplete/rate-limited eligibility', async () => {
    // 1. Per-host origin key guarantees distinct product URLs share ONE cooldown retry bucket
    assert.equal(
      extractRateLimitOriginKey('https://www.flipkart.com/product-a/p/itm123'),
      extractRateLimitOriginKey('https://www.flipkart.com/product-b/p/itm456'),
    );
    assert.notEqual(
      extractRateLimitOriginKey('https://www.flipkart.com/product-a/p/itm123'),
      extractRateLimitOriginKey('https://webscraper.io/test-sites/e-commerce/allinone/product/60'),
    );

    // 2. Listing-level formatter captures name, price, rating, reviews without claiming detail-page inspection
    const listings = [
      { title: 'ZenCrafts Christmas Wreath Wall Hanging', price: '₹299', rating: '4.3 out of 5', reviews: '128 ratings' },
      { title: 'MG TRADING Artificial Christmas Tree 3ft', price: '₹455', rating: '4.1 out of 5', reviews: '64 ratings' },
    ];
    const formatted = formatListingLevelEvidence(listings, 5);
    assert.equal(formatted.count, 2);
    assert.ok(formatted.summary.includes('ZenCrafts Christmas Wreath Wall Hanging | ₹299 | 4.3 out of 5 | 128 ratings'));
    assert.ok(formatted.summary.includes('MG TRADING Artificial Christmas Tree 3ft | ₹455 | 4.1 out of 5 | 64 ratings'));

    // 3. Real Playwright HTTP 429 detection classifies as external_rate_limit (both HTTP 429 status and Retry-in-Xs body)
    const pwInfo = isPlaywrightAvailable();
    if (pwInfo.available) {
      const browser = await chromium.launch({
        executablePath: pwInfo.executablePath || undefined,
        headless: true,
        args: ['--no-sandbox', '--disable-setuid-sandbox'],
      });
      try {
        const ctx = await browser.newContext();
        const page = await ctx.newPage();
        await ctx.route('https://example.test/**', (route) => {
          const u = route.request().url();
          if (u.includes('/p/429')) {
            route.fulfill({
              status: 429,
              contentType: 'text/html',
              body: '<!doctype html><html><title>Flipkart</title><body><p>Wow, looks like all of India is here! Retry in 3s</p></body></html>',
            });
          } else {
            route.fulfill({
              status: 200,
              contentType: 'text/html',
              body: '<!doctype html><html><title>Throttle</title><body><p>Too many requests. Retry in 4s</p><button>Retry</button></body></html>',
            });
          }
        });
        const resp429 = await page.goto('https://example.test/p/429', { waitUntil: 'domcontentloaded' });
        const snap429 = await capturePageSnapshot(page, { httpStatus: resp429?.status() ?? null });
        assert.equal(snap429.hasCaptchaOrBlock, true);
        assert.equal(snap429.accessRestriction?.kind, 'external_rate_limit');
        assert.equal(snap429.accessRestriction?.label, 'External Website Rate Limit (HTTP 429)');
        assert.equal(snap429.accessRestriction?.httpStatus, 429);
        assert.equal(isRateLimitResponse({ httpStatus: 429, accessRestriction: snap429.accessRestriction }), true);

        const respBody = await page.goto('https://example.test/throttle', { waitUntil: 'domcontentloaded' });
        const snapBody = await capturePageSnapshot(page, { httpStatus: respBody?.status() ?? null });
        assert.equal(snapBody.accessRestriction?.kind, 'external_rate_limit');
        assert.equal(isRateLimitResponse({ httpStatus: 200, bodyExcerpt: snapBody.bodyExcerpt, interactiveElementCount: snapBody.interactiveElements.length }), true);
        await ctx.close();
      } finally {
        await browser.close();
      }
    }

    // 4. Prompt payload & fallback strictly distinguish listing-level evidence from verified detail-page inspections
    const p1 = DEFAULT_PERSONAS[0];
    const compareTask = 'Compare two Christmas home decor items under 1000 by specs and customer reviews';
    const prompt = buildActionPromptPayload({
      taskDescription: compareTask,
      condition: 'E2',
      persona: p1,
      stepNumber: 3,
      maxSteps: 10,
      history: [],
      observedProducts: [],
      snapshot: {
        url: 'https://www.flipkart.com/search?q=christmas+decor',
        title: 'Christmas Decor',
        headings: [],
        bodyExcerpt: 'Christmas Decor results',
        interactiveElements: [],
        productListings: listings,
        productDetail: null,
        visibleErrors: [],
        hasCaptchaOrBlock: false,
        hasLoginWall: false,
        hasPaymentForm: false,
        scrollY: 0,
        scrollHeight: 1200,
      },
    });
    assert.ok(prompt.includes('OBSERVED PRODUCTS (verified detail pages inspected: 0):'));
    assert.ok(prompt.includes('VISIBLE LISTINGS (listing-level only — NOT verified product-detail inspections):'));
    assert.ok(prompt.includes('COMPARISON PROGRESS: 0/2 distinct product detail pages verified.'));
    assert.ok(prompt.includes('Listing cards alone do NOT count as detail-page inspections.'));

    const fbCompare = decideFallbackAction({
      taskDescription: compareTask,
      condition: 'E2',
      persona: p1,
      history: [],
      observedProducts: [],
      snapshot: {
        url: 'https://www.flipkart.com/search?q=christmas+decor',
        title: 'Christmas Decor',
        headings: [],
        bodyExcerpt: 'Christmas Decor results',
        interactiveElements: [],
        productListings: listings,
        productDetail: null,
        visibleErrors: [],
        hasCaptchaOrBlock: false,
        hasLoginWall: false,
        hasPaymentForm: false,
        scrollY: 0,
        scrollHeight: 1200,
      },
    });
    assert.equal(fbCompare.actionType, 'stop');
    assert.equal(fbCompare.taskAppearsComplete, false);
    assert.match(fbCompare.shouldStopReason || '', /0\/2/);

    // 5. Canonical metadata, heuristic evaluation, and report for HTTP 429 blocked run
    const baseMetrics = {
      taskCompleted: false,
      taskCompletionRate: 0,
      actionSuccessRate: 66.7,
      totalActions: 3,
      successfulActions: 2,
      failedActions: 0,
      retries: 0,
      executionTimeMs: 9200,
      usabilityIssueCount: 0,
      averageSeverity: 0,
      usabilityScore: 0,
    };
    const rateLimitedExp = {
      id: 'exp_flipkart_429_test',
      browserId: 'br_test',
      websiteUrl: 'https://www.flipkart.com/',
      isDemoTarget: false,
      taskDescription: compareTask,
      condition: 'E2' as const,
      personaId: p1.id,
      personaSnapshot: p1,
      maxSteps: 10,
      notes: '',
      status: 'blocked' as const,
      executionMode: 'gemini' as const,
      executionModeReason: null,
      aiModel: getConfiguredModel(),
      isLegacyExcluded: false,
      completionEvidence: null,
      stopReason:
        'Search results loaded successfully (2 listing(s) preserved as listing-level evidence), but opening product detail page(s) returned HTTP 429 (external website rate limiting) after 1 cooldown retry. Stopped safely without retrying additional product links or bypassing rate limits.',
      summary: null,
      taskMismatch: null,
      accessRestriction: {
        kind: 'external_rate_limit' as const,
        label: 'External Website Rate Limit (HTTP 429)',
        reason: 'Target website returned HTTP 429 (external rate limiting) after 1 cooldown retry.',
        evidence: `HTTP 429 | Verified detail pages inspected: 0. Preserved listing-level evidence (NOT detail-page inspections): ${formatted.summary}`,
        httpStatus: 429,
      },
      executionTrace: {
        geminiConfigured: true,
        geminiModel: getConfiguredModel(),
        geminiCallsAttempted: 2,
        geminiCallsSucceeded: 2,
        geminiActionDecisions: 2,
        geminiEvaluationUsed: false,
        fallbackActionDecisions: 0,
        browserLayerStops: 1,
        captchaDetectedBy: null,
        accessRestrictionKind: 'external_rate_limit' as const,
        personaInjectedToGemini: true,
        personaInstructionsSent: true,
        personaInstructionsSentCount: 2,
        personaBehaviorVerified: 'verified' as const,
        personaBehaviorNotes: ['First-time user hesitated over dense cards.'],
        e3ConstraintsSent: null,
        e3ConstraintsVerified: 'not_applicable' as const,
        e3ConstraintNotes: [],
        systemPromptDigest: 'abc123',
        evaluationSource: 'fallback' as const,
        fallbackCategory: 'none' as const,
        fallbackReason: null,
        personaExcludedFromComparison: true,
        personaExclusionReason: null,
        personaCode: p1.code,
        conditionApplied: 'E2' as const,
        lastApiStatus: 'ok' as const,
        lastApiError: null,
        retryWindow: null,
        avgGeminiLatencyMs: 1200,
        validationRejections: 0,
        searchExecutions: 1,
        taskIntent: 'product_comparison' as const,
        observedProductsCount: 0,
        detailPagesInspectedCount: 0,
        listingLevelProductsCount: 2,
        listingLevelEvidence: formatted.summary,
        productDetailRateLimited: true,
        rateLimitRetryCount: 1,
      },
      startedAt: new Date().toISOString(),
      completedAt: new Date().toISOString(),
      metrics: baseMetrics,
      actions: [
        { actionNumber: 1, actionType: 'navigate' as const, targetElement: 'https://www.flipkart.com/', reasoningSummary: 'Opened site', status: 'success' as const, decisionSource: 'browser_layer' as const, timestamp: new Date().toISOString() },
        { actionNumber: 2, actionType: 'search' as const, targetElement: 'Search', inputValue: 'christmas decor', reasoningSummary: 'Searched', status: 'success' as const, decisionSource: 'gemini' as const, timestamp: new Date().toISOString() },
        { actionNumber: 3, actionType: 'click' as const, targetElement: 'ZenCrafts Wreath', reasoningSummary: 'Open detail', status: 'success' as const, decisionSource: 'gemini' as const, timestamp: new Date().toISOString() },
        { actionNumber: 4, actionType: 'stop' as const, targetElement: 'External Website Rate Limit (HTTP 429)', reasoningSummary: 'Stopped safely after 1 cooldown retry', status: 'blocked' as const, decisionSource: 'browser_layer' as const, timestamp: new Date().toISOString() },
      ],
      issues: [],
      heuristicScores: [],
    };
    const meta429 = deriveCanonicalExecutionMetadata(rateLimitedExp);
    assert.equal(meta429.executionMode, 'gemini');
    assert.equal(meta429.taskCompleted, false);
    assert.equal(meta429.researchEligibility, 'ineligible');
    assert.equal(meta429.personaComparisonIncluded, false);
    assert.equal(meta429.detailPagesInspectedCount, 0);
    assert.equal(meta429.listingLevelProductsCount, 2);
    assert.equal(meta429.productDetailRateLimited, true);
    assert.equal(meta429.rateLimitRetryCount, 1);

    const detEval = buildDeterministicHeuristicEvaluation(rateLimitedExp, null, null);
    assert.equal(detEval.issues.length, 0);
    assert.ok(detEval.scores.every((s) => s.score === 0 && /external website rate limiting \(HTTP 429\)/i.test(s.notes)));
    assert.ok(/external website rate limiting \(HTTP 429\)/i.test(detEval.summary));

    const report = buildResearchReport(rateLimitedExp);
    const sec1 = report.sections.find((s) => s.number === 1)!.content;
    const sec11 = report.sections.find((s) => s.number === 11)!.content;
    assert.ok(sec1.includes('detailPagesInspected=0'));
    assert.ok(sec1.includes('listingLevelCards=2'));
    assert.ok(sec1.includes('productDetailRateLimited=yes'));
    assert.ok(sec1.includes('rateLimitRetries=1'));
    assert.ok(sec11.includes('Preserved Listing-Level Evidence (2 search-result card(s) — NOT verified product-detail inspection)'));
    assert.ok(!sec11.includes('Confirmed Evidence:'));

    // 6. Pure Gemini INCOMPLETE run (even with NO accessRestriction) is NEVER marked Eligible
    const incompleteExp = {
      ...rateLimitedExp,
      id: 'exp_incomplete_gemini_test',
      status: 'incomplete' as const,
      accessRestriction: null,
      stopReason: 'Comparison incomplete: only 1/2 distinct product detail page(s) were actually opened and verified.',
      executionTrace: {
        ...rateLimitedExp.executionTrace,
        accessRestrictionKind: null,
        productDetailRateLimited: false,
        rateLimitRetryCount: 0,
        detailPagesInspectedCount: 1,
        observedProductsCount: 1,
      },
    };
    const metaIncomplete = deriveCanonicalExecutionMetadata(incompleteExp);
    assert.equal(metaIncomplete.executionMode, 'gemini');
    assert.equal(metaIncomplete.taskCompleted, false);
    assert.equal(metaIncomplete.researchEligibility, 'needs_review');
    assert.equal(metaIncomplete.personaComparisonIncluded, false);

    // 7. Pure Gemini COMPLETED WebScraper comparison run with 2 verified detail pages remains Eligible
    const completedCompareExp = {
      ...incompleteExp,
      id: 'exp_webscraper_complete_test',
      websiteUrl: 'https://webscraper.io/test-sites/e-commerce/allinone/computers/laptops',
      condition: 'E1' as const,
      status: 'completed' as const,
      completionEvidence: 'Compared 2 laptops with verified detail specs.',
      metrics: { ...baseMetrics, taskCompleted: true, taskCompletionRate: 100 },
      executionTrace: {
        ...incompleteExp.executionTrace,
        conditionApplied: 'E1' as const,
        personaInstructionsSent: null,
        personaBehaviorVerified: 'not_applicable' as const,
        geminiCallsAttempted: 3,
        geminiCallsSucceeded: 3,
        geminiEvaluationUsed: true,
        evaluationSource: 'gemini' as const,
        detailPagesInspectedCount: 2,
        observedProductsCount: 2,
      },
    };
    const metaComplete = deriveCanonicalExecutionMetadata(completedCompareExp);
    assert.equal(metaComplete.executionMode, 'gemini');
    assert.equal(metaComplete.evaluationSource, 'gemini');
    assert.equal(metaComplete.evaluationSourceLabel, 'Gemini AI Evaluation');
    assert.equal(metaComplete.taskCompleted, true);
    assert.equal(metaComplete.researchEligibility, 'eligible');
    assert.equal(metaComplete.personaComparisonIncluded, true);
    assert.equal(metaComplete.detailPagesInspectedCount, 2);
  });

  it('separates execution mode, task status, evaluation source, and research eligibility across reports, CSV, PDF, and comparison (exp_4f81e324738a4052 regression)', async () => {
    const zlib = await import('node:zlib');
    const { generateReportPdfBuffer } = await import('../server/reports.ts');
    const extractPdfText = (pdfBuf: Buffer): string => {
      const raw = pdfBuf.toString('latin1');
      const chunks: string[] = [];
      let pos = 0;
      while (true) {
        const s = raw.indexOf('stream\n', pos);
        if (s === -1) break;
        const e = raw.indexOf('\nendstream', s + 7);
        if (e === -1) break;
        const slice = pdfBuf.subarray(s + 7, e);
        pos = e + 10;
        let decoded = '';
        try {
          decoded = zlib.inflateSync(slice).toString('latin1');
        } catch {
          decoded = slice.toString('latin1');
        }
        // Parse TJ arrays without injecting spaces between kerning chunks
        for (const tj of decoded.matchAll(/\[([\s\S]*?)\]\s*TJ/g)) {
          let line = '';
          for (const m of tj[1].matchAll(/\(([^)\\]*(?:\\.[^)\\]*)*)\)|<([0-9A-Fa-f]+)>/g)) {
            if (m[1] !== undefined) {
              line += m[1].replace(/\\([()\\])/g, '$1');
            } else if (m[2] !== undefined) {
              line += Buffer.from(m[2], 'hex').toString('latin1');
            }
          }
          if (line) chunks.push(line);
        }
        // Also capture any standalone Tj hex/literal strings
        for (const tj of decoded.matchAll(/(?:\(([^)\\]*(?:\\.[^)\\]*)*)\)|<([0-9A-Fa-f]+)>)\s*Tj/g)) {
          if (tj[1] !== undefined) {
            chunks.push(tj[1].replace(/\\([()\\])/g, '$1'));
          } else if (tj[2] !== undefined) {
            chunks.push(Buffer.from(tj[2], 'hex').toString('latin1'));
          }
        }
      }
      return chunks.join('\n').replace(/\s+/g, ' ');
    };

    const t = (await req('/session/browser-token')).json<{ token: string; browserId: string }>();
    const p1 = DEFAULT_PERSONAS[0];
    const p2 = DEFAULT_PERSONAS[1];

    const seedExp = (opts: {
      id: string;
      condition: 'E1' | 'E2' | 'E3';
      persona?: typeof p1;
      status: 'completed' | 'incomplete' | 'blocked' | 'failed';
      taskCompleted: boolean;
      executionMode: 'gemini' | 'hybrid' | 'fallback';
      actions: Array<'gemini' | 'fallback' | 'browser_layer'>;
      apiAttempted: number;
      apiSucceeded: number;
      lastApiStatus: 'ok' | 'upstream_error' | 'timeout' | 'rate_limited' | 'not_called';
      lastApiError?: string | null;
      evaluationSource?: 'gemini' | 'fallback' | 'unknown' | 'not_scored';
      geminiEvaluationUsed?: boolean;
      personaInstructionsSent?: boolean | null;
      personaBehaviorVerified?: 'verified' | 'unverified' | 'not_applicable';
      e3ConstraintsSent?: boolean | null;
      e3ConstraintsVerified?: 'verified' | 'unverified' | 'not_applied' | 'not_applicable';
      fallbackReason?: string | null;
      usabilityScore?: number;
    }) => {
      const persona = opts.persona || p1;
      insertExperimentSkeleton({
        id: opts.id,
        browserId: t.browserId,
        websiteUrl: 'https://books.toscrape.com/',
        isDemoTarget: false,
        taskDescription: 'Find an affordable book under £30 and list its title and price.',
        condition: opts.condition,
        personaId: persona.id,
        personaSnapshot: persona,
        maxSteps: 6,
        notes: '',
        status: 'running',
        executionMode: opts.executionMode,
        aiModel: getConfiguredModel(),
        startedAt: new Date().toISOString(),
      });
      const actions = opts.actions.map((src, i) => ({
        actionNumber: i + 1,
        actionType: i === 0 && src === 'browser_layer' ? ('navigate' as const) : ('click' as const),
        targetElement: `Element ${i + 1}`,
        reasoningSummary: `Step ${i + 1} via ${src}`,
        observation: `Observed step ${i + 1}`,
        status: 'success' as const,
        decisionSource: src,
        durationMs: 120,
        screenshotRef: 'data:image/png;base64,iVBORw0KGgo=',
        timestamp: new Date().toISOString(),
      }));
      for (const a of actions) appendExperimentAction(opts.id, a);
      const gemActions = opts.actions.filter((s) => s === 'gemini').length;
      const fbActions = opts.actions.filter((s) => s === 'fallback').length;
      finalizeExperiment({
        experimentId: opts.id,
        status: opts.status,
        executionMode: opts.executionMode,
        executionModeReason: opts.fallbackReason ?? null,
        completionEvidence: opts.taskCompleted ? 'Found "The Requiem Red" at £22.65.' : null,
        stopReason: opts.taskCompleted ? 'Verified completion.' : 'Ended early.',
        summary: 'Test summary',
        executionTrace: {
          geminiConfigured: true,
          geminiModel: getConfiguredModel(),
          geminiCallsAttempted: opts.apiAttempted,
          geminiCallsSucceeded: opts.apiSucceeded,
          geminiActionDecisions: gemActions,
          geminiEvaluationUsed: opts.geminiEvaluationUsed ?? opts.evaluationSource === 'gemini',
          fallbackActionDecisions: fbActions,
          browserLayerStops: 0,
          captchaDetectedBy: null,
          accessRestrictionKind: null,
          personaInjectedToGemini: opts.personaInstructionsSent ?? false,
          personaInstructionsSent: opts.personaInstructionsSent ?? null,
          personaInstructionsSentCount: opts.personaInstructionsSent ? gemActions : 0,
          personaBehaviorVerified: opts.personaBehaviorVerified ?? 'unverified',
          e3ConstraintsSent: opts.e3ConstraintsSent ?? null,
          e3ConstraintsVerified: opts.e3ConstraintsVerified ?? 'not_applicable',
          evaluationSource: opts.evaluationSource,
          fallbackCategory: opts.evaluationSource === 'fallback' ? 'api_error' : 'none',
          fallbackReason: opts.fallbackReason ?? null,
          personaCode: persona.code,
          conditionApplied: opts.condition,
          lastApiStatus: opts.lastApiStatus,
          lastApiError: opts.lastApiError ?? null,
          retryWindow: null,
          avgGeminiLatencyMs: opts.apiSucceeded > 0 ? 900 : null,
          validationRejections: 0,
          searchExecutions: 0,
          taskIntent: 'product_discovery',
          observedProductsCount: 1,
        },
        completedAt: new Date().toISOString(),
        executionTimeMs: 4200,
        taskCompleted: opts.taskCompleted,
        totalActions: actions.length,
        successfulActions: actions.length,
        failedActions: 0,
        retries: 0,
        actionSuccessRate: 100,
        issues: [],
        heuristicScores: [
          {
            heuristicId: 1,
            name: 'Visibility of System Status',
            score: opts.usabilityScore ?? 90,
            issueCount: 0,
            maxSeverity: 0,
            notes: 'Status was visible.',
          },
        ],
      });
    };

    // 1. Pure Gemini browser execution + Gemini AI evaluation -> Eligible
    seedExp({
      id: 'exp_r1_eligible',
      condition: 'E1',
      status: 'completed',
      taskCompleted: true,
      executionMode: 'gemini',
      actions: ['browser_layer', 'gemini'],
      apiAttempted: 2,
      apiSucceeded: 2,
      lastApiStatus: 'ok',
      evaluationSource: 'gemini',
      geminiEvaluationUsed: true,
    });
    // 2 & 6. exp_4f81e324738a4052 scenario: Gemini browser execution + HTTP 503 + fallback evaluation -> Completed task, Gemini AI execution mode, Fallback Rule-Based Evaluation, Needs Review
    seedExp({
      id: 'exp_4f81e324738a4052',
      condition: 'E1',
      status: 'completed',
      taskCompleted: true,
      executionMode: 'gemini',
      actions: ['browser_layer', 'gemini'],
      apiAttempted: 2,
      apiSucceeded: 1,
      lastApiStatus: 'upstream_error',
      lastApiError: 'Gemini service temporarily unavailable (HTTP 503)',
      fallbackReason: 'Gemini service temporarily unavailable (HTTP 503)',
      evaluationSource: 'fallback',
      geminiEvaluationUsed: false,
      usabilityScore: 84,
    });
    // 3. Gemini browser execution + evaluation unavailable -> Evaluation Unavailable, Needs Review
    seedExp({
      id: 'exp_r3_eval_unavail',
      condition: 'E1',
      status: 'completed',
      taskCompleted: true,
      executionMode: 'gemini',
      actions: ['browser_layer', 'gemini'],
      apiAttempted: 1,
      apiSucceeded: 1,
      lastApiStatus: 'ok',
      evaluationSource: 'unknown',
      geminiEvaluationUsed: false,
    });
    // 4. Hybrid browser execution -> Hybrid Gemini + Fallback (NOT pure Gemini)
    seedExp({
      id: 'exp_r4_hybrid',
      condition: 'E1',
      status: 'completed',
      taskCompleted: true,
      executionMode: 'gemini', // deliberately wrong column to prove action logs win
      actions: ['gemini', 'fallback'],
      apiAttempted: 2,
      apiSucceeded: 1,
      lastApiStatus: 'timeout',
      evaluationSource: 'fallback',
      geminiEvaluationUsed: false,
    });
    // 5. Deterministic fallback execution -> Deterministic Fallback (NOT pure Gemini)
    seedExp({
      id: 'exp_r5_fallback',
      condition: 'E1',
      status: 'completed',
      taskCompleted: true,
      executionMode: 'fallback',
      actions: ['fallback', 'fallback'],
      apiAttempted: 1,
      apiSucceeded: 0,
      lastApiStatus: 'upstream_error',
      evaluationSource: 'fallback',
      geminiEvaluationUsed: false,
    });
    // 7. Incomplete task with Gemini evaluation -> Needs Review (NOT Eligible)
    seedExp({
      id: 'exp_r7_incomplete_gem_eval',
      condition: 'E1',
      status: 'incomplete',
      taskCompleted: false,
      executionMode: 'gemini',
      actions: ['gemini'],
      apiAttempted: 2,
      apiSucceeded: 2,
      lastApiStatus: 'ok',
      evaluationSource: 'gemini',
      geminiEvaluationUsed: true,
    });
    // 8. E2 without verified persona injection -> NOT Eligible
    seedExp({
      id: 'exp_r8_e2_unverified',
      condition: 'E2',
      persona: p2,
      status: 'completed',
      taskCompleted: true,
      executionMode: 'gemini',
      actions: ['gemini'],
      apiAttempted: 2,
      apiSucceeded: 2,
      lastApiStatus: 'ok',
      evaluationSource: 'gemini',
      geminiEvaluationUsed: true,
      personaInstructionsSent: true,
      personaBehaviorVerified: 'unverified',
    });
    // 9. E3 without verified human constraints -> NOT Eligible
    seedExp({
      id: 'exp_r9_e3_unverified',
      condition: 'E3',
      persona: p2,
      status: 'completed',
      taskCompleted: true,
      executionMode: 'gemini',
      actions: ['gemini'],
      apiAttempted: 2,
      apiSucceeded: 2,
      lastApiStatus: 'ok',
      evaluationSource: 'gemini',
      geminiEvaluationUsed: true,
      personaInstructionsSent: true,
      personaBehaviorVerified: 'verified',
      e3ConstraintsSent: true,
      e3ConstraintsVerified: 'unverified',
    });

    const getExp = (id: string) =>
      req(`/experiments/${id}`, { headers: { 'X-Browser-Token': t.token } }).then((r) =>
        r.json<{ experiment: ExperimentRecord }>().experiment,
      );

    // Verify all 9 cases via API canonical metadata
    const e1 = await getExp('exp_r1_eligible');
    assert.equal(e1.canonical?.executionModeLabel, 'Gemini AI');
    assert.equal(e1.canonical?.evaluationSourceLabel, 'Gemini AI Evaluation');
    assert.equal(e1.canonical?.researchEligibility, 'eligible');
    assert.equal(e1.canonical?.personaComparisonIncluded, true);

    const e503 = await getExp('exp_4f81e324738a4052');
    assert.equal(e503.status, 'completed');
    assert.equal(e503.canonical?.taskCompleted, true);
    assert.equal(e503.canonical?.executionMode, 'gemini');
    assert.equal(e503.canonical?.executionModeLabel, 'Gemini AI');
    assert.equal(e503.canonical?.evaluationSource, 'fallback');
    assert.equal(e503.canonical?.evaluationSourceLabel, 'Fallback Rule-Based Evaluation');
    assert.equal(e503.canonical?.researchEligibility, 'needs_review');
    assert.equal(e503.canonical?.researchEligibilityLabel, 'Needs Review');
    assert.equal(e503.canonical?.personaComparisonIncluded, false);
    assert.equal(e503.canonical?.geminiActions, 1);
    assert.equal(e503.canonical?.fallbackActions, 0);
    assert.equal(e503.canonical?.apiCallsSucceeded, 1);
    assert.equal(e503.canonical?.apiCallsFailed, 1);
    assert.equal(e503.canonical?.apiCallsAttempted, 2);
    assert.equal(
      e503.canonical?.researchEligibilityReason,
      'Browser execution completed successfully, but Gemini evaluation was unavailable because the Gemini service returned HTTP 503. The usability score was generated using rule-based fallback evaluation and is excluded from primary pure-Gemini analysis.',
    );

    const e3 = await getExp('exp_r3_eval_unavail');
    assert.equal(e3.canonical?.evaluationSourceLabel, 'Evaluation Unavailable');
    assert.equal(e3.canonical?.researchEligibility, 'needs_review');

    const e4 = await getExp('exp_r4_hybrid');
    assert.equal(e4.canonical?.executionMode, 'hybrid');
    assert.equal(e4.canonical?.executionModeLabel, 'Hybrid Gemini + Fallback');
    assert.notEqual(e4.canonical?.researchEligibility, 'eligible');

    const e5 = await getExp('exp_r5_fallback');
    assert.equal(e5.canonical?.executionMode, 'fallback');
    assert.equal(e5.canonical?.executionModeLabel, 'Deterministic Fallback');
    assert.equal(e5.canonical?.researchEligibility, 'ineligible');

    const e7 = await getExp('exp_r7_incomplete_gem_eval');
    assert.equal(e7.canonical?.evaluationSource, 'gemini');
    assert.equal(e7.canonical?.researchEligibility, 'needs_review');

    const e8 = await getExp('exp_r8_e2_unverified');
    assert.equal(e8.canonical?.researchEligibility, 'needs_review');

    const e9 = await getExp('exp_r9_e3_unverified');
    assert.equal(e9.canonical?.researchEligibility, 'needs_review');

    // 10. Report, CSV, and PDF parity check on exp_4f81e324738a4052
    const repRes = await req('/reports/exp_4f81e324738a4052', { headers: { 'X-Browser-Token': t.token } });
    assert.equal(repRes.status, 200);
    const { report } = repRes.json<{ report: ResearchReport }>();
    const sec1 = report.sections.find((s) => s.number === 1)!.content;
    assert.ok(sec1.includes('Execution Mode: Gemini AI'));
    assert.ok(sec1.includes('Task Status: COMPLETED (Task Completed: Yes)'));
    assert.ok(sec1.includes('Evaluation Source: Fallback Rule-Based Evaluation'));
    assert.ok(sec1.includes('Research Eligibility: Needs Review'));
    assert.ok(sec1.includes('HTTP 503'));
    assert.ok(sec1.includes('1/2 succeeded (1 failed; last status: upstream_error)'));

    const csvRes = await req('/reports/exp_4f81e324738a4052/download?format=csv', {
      headers: { 'X-Browser-Token': t.token },
    });
    assert.equal(csvRes.status, 200);
    assert.ok(csvRes.body.includes('Gemini AI'));
    assert.ok(csvRes.body.includes('Fallback Rule-Based Evaluation'));
    assert.ok(csvRes.body.includes('Needs Review'));
    assert.ok(csvRes.body.includes('HTTP 503'));
    assert.ok(csvRes.body.includes('upstream_error'));
    // Preserved screenshots and completed evidence untouched
    assert.equal(e503.actions[0].screenshotRef, 'data:image/png;base64,iVBORw0KGgo=');
    assert.equal(e503.completionEvidence, 'Found "The Requiem Red" at £22.65.');

    const pdfBuf = await generateReportPdfBuffer(report, e503);
    assert.ok(pdfBuf.subarray(0, 5).toString('ascii') === '%PDF-');
    const pdfText = extractPdfText(pdfBuf);
    assert.ok(pdfText.includes('Execution Mode: Gemini AI'), `PDF missing Execution Mode: ${pdfText.slice(0, 400)}`);
    assert.ok(pdfText.includes('Task Status: COMPLETED'), `PDF missing Task Status: ${pdfText.slice(0, 400)}`);
    assert.ok(pdfText.includes('Evaluation Source: Fallback Rule-Based Evaluation'), 'PDF missing Evaluation Source');
    assert.ok(pdfText.includes('Research Eligibility: Needs Review'), 'PDF missing Research Eligibility');
    assert.ok(pdfText.includes('HTTP 503'), 'PDF missing HTTP 503 explanation');

    // Default comparison excludes Needs Review / Ineligible from primary condition table, while includeSupplementary=true includes them
    const cmpPrimary = (
      await req('/experiments/compare-saved', { headers: { 'X-Browser-Token': t.token } })
    ).json<{ byCondition: Array<{ condition: string; runs: number }>; excludedFromPersonaComparisonCount: number }>();
    const e1Primary = cmpPrimary.byCondition.find((c) => c.condition === 'E1');
    assert.equal(e1Primary?.runs, 1, 'Only exp_r1_eligible should enter primary E1 comparison by default');
    assert.equal(cmpPrimary.excludedFromPersonaComparisonCount, 7);

    const cmpSupp = (
      await req('/experiments/compare-saved?includeSupplementary=true', { headers: { 'X-Browser-Token': t.token } })
    ).json<{ byCondition: Array<{ condition: string; runs: number }> }>();
    const e1Supp = cmpSupp.byCondition.find((c) => c.condition === 'E1');
    assert.equal(e1Supp?.runs, 6, 'Supplementary mode should include all 6 finished E1 records');
  });

  it('validates complete information retrieval extraction, preserves evidence on HTTP 503, enforces hybrid E2 exclusion, distinguishes sent vs verified persona, and keeps CSV/PDF statuses consistent (exp_5ee297407cf977dd)', async () => {
    const task = 'Find and summarize the definition of usability and list its key components on the page.';
    const p1 = DEFAULT_PERSONAS[0];
    const url = 'https://en.wikipedia.org/wiki/Usability';

    const makeSnap = (bodyExcerpt: string, headings: string[]) => ({
      url,
      title: 'Usability - Wikipedia',
      headings,
      bodyExcerpt,
      interactiveElements: [],
      productListings: [],
      productDetail: null,
      visibleErrors: [],
      hasCaptchaOrBlock: false,
      hasLoginWall: false,
      hasPaymentForm: false,
      scrollY: 0,
      scrollHeight: 2400,
    });

    const fullBody =
      'Usability is the ease of use and learnability of a human-made object such as a tool or device. ' +
      'According to Jakob Nielsen, usability is defined by five quality components: learnability, efficiency, memorability, errors, and satisfaction.';
    const fullDef = 'Usability is the ease of use and learnability of a human-made object such as a tool or device.';
    const fullComps = ['learnability', 'efficiency', 'memorability', 'errors', 'satisfaction'];
    const fullSummary =
      'Usability describes how easily people can learn and use a tool or interface, commonly evaluated across learnability, efficiency, memorability, error rate, and satisfaction.';

    // 1. Complete definition and components extracted -> verified / Completed
    const completeCheck = verifyInfoRetrievalEvidence({
      taskDescription: task,
      snapshot: makeSnap(fullBody, ['Usability', 'Definition', 'Components']),
      extractedDefinition: fullDef,
      identifiedKeyComponents: fullComps,
      extractedSummary: fullSummary,
      supportingText: fullDef,
      completionEvidence: `${fullDef} Key components: ${fullComps.join(', ')}.`,
      isFallback: false,
    });
    assert.equal(completeCheck.verified, true);
    assert.equal(completeCheck.record.extractionStatus, 'verified');
    assert.equal(completeCheck.record.evidenceStatus, 'verified');
    assert.equal(completeCheck.record.extractedDefinition, fullDef);
    assert.ok(completeCheck.record.identifiedKeyComponents.length >= 4);
    assert.equal(completeCheck.missingRequirements.length, 0);

    // 2. Only matching headings detected -> Incomplete
    const headingsOnlyCheck = verifyInfoRetrievalEvidence({
      taskDescription: task,
      snapshot: makeSnap('Usability Definition Components', ['Usability', 'Definition', 'Components']),
      completionEvidence: 'Matched headings: Usability, Definition, Components',
      isFallback: false,
    });
    assert.equal(headingsOnlyCheck.verified, false);
    assert.equal(headingsOnlyCheck.record.extractionStatus, 'incomplete');
    assert.equal(
      headingsOnlyCheck.verificationNote,
      'The browser located the relevant section, but the complete requested definition and key components were not verified. The task is therefore marked Incomplete.',
    );

    // 3. Partial definition extracted (truncated mid-sentence, missing components) -> Incomplete
    const partialCheck = verifyInfoRetrievalEvidence({
      taskDescription: task,
      snapshot: makeSnap('Usability is the ease of use and...', ['Usability']),
      extractedDefinition: 'Usability is the ease of use and...',
      completionEvidence: 'Usability is the ease of use and...',
      isFallback: false,
    });
    assert.equal(partialCheck.verified, false);
    assert.equal(partialCheck.record.extractionStatus, 'incomplete');
    assert.ok(partialCheck.missingRequirements.length >= 2);

    // 4. Complete answer with supporting browser evidence + pure Gemini + E2 verified -> Eligible
    const t = createBrowserToken();
    const eligibleInfoId = 'exp_info_eligible';
    insertExperimentSkeleton({
      id: eligibleInfoId,
      browserId: t.payload.browserId,
      websiteUrl: url,
      isDemoTarget: false,
      taskDescription: task,
      condition: 'E2',
      personaId: p1.id,
      personaSnapshot: p1,
      maxSteps: 6,
      notes: 'Complete pure Gemini info retrieval test',
      status: 'running',
      executionMode: 'gemini',
      aiModel: getConfiguredModel(),
      startedAt: new Date().toISOString(),
    });
    appendExperimentAction(eligibleInfoId, {
      actionNumber: 1,
      actionType: 'navigate',
      targetElement: url,
      reasoningSummary: 'Opened Wikipedia Usability page.',
      observation: 'Loaded article.',
      status: 'success',
      decisionSource: 'browser_layer',
      timestamp: new Date().toISOString(),
      pageUrl: url,
      pageTitle: 'Usability - Wikipedia',
    });
    appendExperimentAction(eligibleInfoId, {
      actionNumber: 2,
      actionType: 'stop',
      targetElement: 'Extracted Usability Definition & Components',
      reasoningSummary: 'As a first-time user P1, extracted the clear lead definition and five components.',
      observation: fullDef,
      status: 'success',
      decisionSource: 'gemini',
      timestamp: new Date().toISOString(),
      pageUrl: url,
      pageTitle: 'Usability - Wikipedia',
      personaInstructionsSent: true,
      personaBehaviorNote: 'First-time user P1 relied on clear lead definition and explicit component list.',
    });
    finalizeExperiment({
      experimentId: eligibleInfoId,
      status: 'completed',
      executionMode: 'gemini',
      executionModeReason: null,
      completionEvidence: `${fullDef} | Key Components: ${fullComps.join(', ')}`,
      stopReason: 'Task completed with verified browser evidence.',
      summary: fullSummary,
      taskMismatch: null,
      accessRestriction: null,
      executionTrace: {
        geminiConfigured: true,
        geminiModel: getConfiguredModel(),
        geminiCallsAttempted: 2,
        geminiCallsSucceeded: 2,
        geminiActionDecisions: 1,
        geminiEvaluationUsed: true,
        evaluationSource: 'gemini',
        fallbackActionDecisions: 0,
        browserLayerStops: 0,
        captchaDetectedBy: null,
        accessRestrictionKind: null,
        personaInjectedToGemini: true,
        personaInstructionsSent: true,
        personaInstructionsSentCount: 1,
        personaReasoningObserved: true,
        personaActionsObserved: false,
        personaActionsObservedCount: 0,
        personaBehaviorVerified: 'verified',
        personaBehaviorNotes: ['First-time user P1 relied on clear lead definition and explicit component list.'],
        infoExtraction: completeCheck.record,
        personaCode: p1.code,
        conditionApplied: 'E2',
        lastApiStatus: 'ok',
        lastApiError: null,
        avgGeminiLatencyMs: 650,
        validationRejections: 0,
        searchExecutions: 0,
        taskIntent: 'information_retrieval',
      },
      completedAt: new Date().toISOString(),
      executionTimeMs: 4200,
      taskCompleted: true,
      totalActions: 2,
      successfulActions: 2,
      failedActions: 0,
      retries: 0,
      actionSuccessRate: 100,
      issues: [],
      heuristicScores: HEURISTICS.map((h) => ({
        heuristicId: h.id,
        name: h.name,
        score: 90,
        issueCount: 0,
        maxSeverity: 0,
        notes: 'Verified by Gemini AI evaluation.',
      })),
      finalScreenshotRef: 'data:image/png;base64,iVBORw0KGgo=',
    });

    const eligibleExp = getExperimentById(t.payload.browserId, eligibleInfoId)!;
    assert.equal(eligibleExp.canonical?.researchEligibility, 'eligible');
    assert.equal(eligibleExp.canonical?.informationExtractionStatus, 'verified');
    assert.equal(eligibleExp.canonical?.evidenceVerificationStatus, 'verified');
    assert.equal(eligibleExp.canonical?.personaComparisonIncluded, true);

    // 5 & 6 & 7. Gemini HTTP 503 after successful navigation + fallback keyword matching -> preserves evidence, Hybrid mode, Incomplete (never Completed)
    const fbDecision = decideFallbackAction({
      taskDescription: task,
      condition: 'E2',
      persona: p1,
      history: [
        { actionNumber: 1, actionType: 'navigate', targetElement: url, reasoningSummary: '', observation: 'Loaded', status: 'success', timestamp: '' },
        { actionNumber: 2, actionType: 'scroll', targetElement: 'Viewport down', reasoningSummary: '', observation: 'Scrolled down', status: 'success', timestamp: '' },
        { actionNumber: 3, actionType: 'scroll', targetElement: 'Viewport down', reasoningSummary: '', observation: 'No new content revealed', status: 'success', timestamp: '' },
      ],
      snapshot: makeSnap(fullBody, ['Usability', 'Definition', 'Components']),
      observedProducts: [],
    });
    assert.equal(fbDecision.actionType, 'stop');
    assert.equal(fbDecision.taskAppearsComplete, false, 'Fallback keyword matching must NEVER mark information retrieval complete');
    assert.equal(fbDecision.completionEvidence, null);

    const hybridId = 'exp_5ee297407cf977dd';
    insertExperimentSkeleton({
      id: hybridId,
      browserId: t.payload.browserId,
      websiteUrl: url,
      isDemoTarget: false,
      taskDescription: task,
      condition: 'E2',
      personaId: p1.id,
      personaSnapshot: p1,
      maxSteps: 6,
      notes: 'Regression fixture matching exp_5ee297407cf977dd',
      status: 'running',
      executionMode: 'hybrid',
      executionModeReason: 'Gemini service temporarily unavailable (HTTP 503)',
      aiModel: getConfiguredModel(),
      startedAt: new Date().toISOString(),
    });
    appendExperimentAction(hybridId, {
      actionNumber: 1,
      actionType: 'navigate',
      targetElement: url,
      reasoningSummary: 'Opened target URL.',
      observation: 'Loaded Wikipedia Usability article.',
      status: 'success',
      decisionSource: 'browser_layer',
      timestamp: new Date().toISOString(),
      pageUrl: url,
      pageTitle: 'Usability - Wikipedia',
      screenshotRef: 'data:image/png;base64,navshot=',
    });
    appendExperimentAction(hybridId, {
      actionNumber: 2,
      actionType: 'scroll',
      targetElement: 'Lead section',
      reasoningSummary: 'Read top section.',
      observation: 'Saw Usability heading.',
      status: 'success',
      decisionSource: 'gemini',
      timestamp: new Date().toISOString(),
      pageUrl: url,
      pageTitle: 'Usability - Wikipedia',
      personaInstructionsSent: true,
    });
    appendExperimentAction(hybridId, {
      actionNumber: 3,
      actionType: 'inspect',
      targetElement: 'Usability section',
      reasoningSummary: 'Inspected section.',
      observation: 'Partial text visible.',
      status: 'success',
      decisionSource: 'gemini',
      timestamp: new Date().toISOString(),
      pageUrl: url,
      pageTitle: 'Usability - Wikipedia',
      personaInstructionsSent: true,
    });
    appendExperimentAction(hybridId, {
      actionNumber: 4,
      actionType: 'stop',
      targetElement: 'Incomplete Information Extraction',
      reasoningSummary: headingsOnlyCheck.verificationNote,
      observation: 'Relevant section detected, but complete definition and components not verified.',
      status: 'skipped',
      decisionSource: 'fallback',
      timestamp: new Date().toISOString(),
      pageUrl: url,
      pageTitle: 'Usability - Wikipedia',
      apiStatus: 'upstream_error',
      personaInstructionsSent: false,
    });
    finalizeExperiment({
      experimentId: hybridId,
      status: 'incomplete',
      executionMode: 'hybrid',
      executionModeReason: 'Gemini service temporarily unavailable (HTTP 503)',
      completionEvidence: null,
      stopReason: headingsOnlyCheck.verificationNote,
      summary: 'Browser navigated and inspected Wikipedia Usability page before HTTP 503 interrupted Gemini.',
      taskMismatch: null,
      accessRestriction: null,
      executionTrace: {
        geminiConfigured: true,
        geminiModel: getConfiguredModel(),
        geminiCallsAttempted: 3,
        geminiCallsSucceeded: 2,
        geminiActionDecisions: 2,
        geminiEvaluationUsed: false,
        evaluationSource: 'fallback',
        fallbackActionDecisions: 1,
        browserLayerStops: 0,
        captchaDetectedBy: null,
        accessRestrictionKind: null,
        personaInjectedToGemini: true,
        personaInstructionsSent: true,
        personaInstructionsSentCount: 2,
        personaReasoningObserved: false,
        personaActionsObserved: false,
        personaActionsObservedCount: 0,
        personaBehaviorVerified: 'unverified',
        personaBehaviorNotes: [],
        infoExtraction: headingsOnlyCheck.record,
        personaCode: p1.code,
        conditionApplied: 'E2',
        lastApiStatus: 'upstream_error',
        lastApiError: 'Gemini service temporarily unavailable (HTTP 503)',
        avgGeminiLatencyMs: 900,
        validationRejections: 0,
        searchExecutions: 0,
        taskIntent: 'information_retrieval',
      },
      completedAt: new Date().toISOString(),
      executionTimeMs: 9500,
      taskCompleted: false,
      totalActions: 4,
      successfulActions: 3,
      failedActions: 0,
      retries: 1,
      actionSuccessRate: 75,
      issues: [],
      heuristicScores: HEURISTICS.map((h) => ({
        heuristicId: h.id,
        name: h.name,
        score: 70,
        issueCount: 0,
        maxSeverity: 0,
        notes: 'Rule-based fallback note.',
      })),
      finalScreenshotRef: 'data:image/png;base64,navshot=',
    });

    const hybridExp = getExperimentById(t.payload.browserId, hybridId)!;
    // Preserves browser evidence after HTTP 503
    assert.equal(hybridExp.actions.length, 4);
    assert.equal(hybridExp.actions[0].screenshotRef, 'data:image/png;base64,navshot=');
    // Classifies Hybrid execution, Incomplete task, Fallback eval, Needs Review, Unverified persona
    assert.equal(hybridExp.status, 'incomplete');
    assert.equal(hybridExp.canonical?.executionModeLabel, 'Hybrid Gemini + Fallback');
    assert.equal(hybridExp.canonical?.geminiActions, 2);
    assert.equal(hybridExp.canonical?.fallbackActions, 1);
    assert.equal(hybridExp.canonical?.apiCallsSucceeded, 2);
    assert.equal(hybridExp.canonical?.apiCallsFailed, 1);
    assert.equal(hybridExp.canonical?.evaluationSourceLabel, 'Fallback Rule-Based Evaluation');
    assert.equal(hybridExp.canonical?.informationExtractionStatusLabel, 'Incomplete');
    assert.equal(hybridExp.canonical?.evidenceVerificationStatusLabel, 'Incomplete');
    assert.equal(hybridExp.canonical?.researchEligibilityLabel, 'Needs Review');
    assert.equal(hybridExp.canonical?.personaComparisonIncluded, false);
    assert.equal(hybridExp.canonical?.personaInstructionsSent, 'yes');
    assert.equal(hybridExp.canonical?.personaBehaviorVerified, 'unverified');

    // 8. Hybrid E2 excluded from primary pure-Gemini comparison
    const cmpRes = await req('/experiments/compare-saved', { headers: { 'X-Browser-Token': t.token } });
    const cmpJson = cmpRes.json<{
      byCondition: Array<{ condition: string; runs: number }>;
      personaComparisonExcludedIds: string[];
    }>();
    assert.ok(cmpJson.personaComparisonExcludedIds.includes(hybridId));
    assert.equal(cmpJson.byCondition.find((c) => c.condition === 'E2')?.runs, 1);

    // 9. Persona prompt sent on pure-Gemini E2 without observed behavior -> Persona behavior Unverified
    const promptOnlyMeta = deriveCanonicalExecutionMetadata({
      condition: 'E2',
      status: 'completed',
      executionMode: 'gemini',
      executionModeReason: null,
      aiModel: getConfiguredModel(),
      isLegacyExcluded: false,
      taskMismatch: null,
      accessRestriction: null,
      actions: [
        {
          actionNumber: 1,
          actionType: 'click',
          targetElement: 'Link',
          reasoningSummary: 'Clicked link.',
          observation: 'Opened page.',
          status: 'success',
          decisionSource: 'gemini',
          timestamp: new Date().toISOString(),
          personaInstructionsSent: true,
        },
      ],
      executionTrace: {
        geminiConfigured: true,
        geminiModel: getConfiguredModel(),
        geminiCallsAttempted: 2,
        geminiCallsSucceeded: 2,
        geminiActionDecisions: 1,
        geminiEvaluationUsed: true,
        evaluationSource: 'gemini',
        fallbackActionDecisions: 0,
        browserLayerStops: 0,
        captchaDetectedBy: null,
        accessRestrictionKind: null,
        personaInjectedToGemini: true,
        personaInstructionsSent: true,
        personaInstructionsSentCount: 1,
        personaReasoningObserved: false,
        personaActionsObserved: false,
        personaActionsObservedCount: 0,
        personaBehaviorVerified: 'verified', // deliberately contradicted by zero observed reasoning/actions
        personaBehaviorNotes: [],
        personaCode: 'P1',
        conditionApplied: 'E2',
        lastApiStatus: 'ok',
        lastApiError: null,
        avgGeminiLatencyMs: 500,
        validationRejections: 0,
        searchExecutions: 0,
        taskIntent: 'general_browsing',
      },
      metrics: {
        taskCompleted: true,
        taskCompletionRate: 100,
        actionSuccessRate: 100,
        totalActions: 1,
        successfulActions: 1,
        failedActions: 0,
        retries: 0,
        executionTimeMs: 1200,
        usabilityIssueCount: 0,
        averageSeverity: 0,
        usabilityScore: 90,
      },
    });
    assert.equal(promptOnlyMeta.personaInstructionsSent, 'yes');
    assert.equal(promptOnlyMeta.personaBehaviorVerified, 'unverified');
    assert.equal(promptOnlyMeta.researchEligibility, 'needs_review');

    // 10. CSV and PDF status consistency for exp_5ee297407cf977dd
    const report = buildResearchReport(hybridExp);
    const sec1 = report.sections.find((s) => s.number === 1)!.content;
    const sec11 = report.sections.find((s) => s.number === 11)!.content;
    assert.ok(sec1.includes('Execution Mode: Hybrid Gemini + Fallback'));
    assert.ok(sec1.includes('Task Status: INCOMPLETE'));
    assert.ok(sec1.includes('Evaluation Source: Fallback Rule-Based Evaluation'));
    assert.ok(sec1.includes('Research Eligibility: Needs Review'));
    assert.ok(sec1.includes('Information Extraction Status: Incomplete'));
    assert.ok(sec1.includes('Evidence Verification: Incomplete'));
    assert.ok(
      sec11.includes(
        'The browser located the relevant section, but the complete requested definition and key components were not verified. The task is therefore marked Incomplete.',
      ),
    );

    const csvRes = await req(`/reports/${hybridId}/download?format=csv`, {
      headers: { 'X-Browser-Token': t.token },
    });
    assert.equal(csvRes.status, 200);
    assert.ok(csvRes.body.includes('Hybrid Gemini + Fallback'));
    assert.ok(csvRes.body.includes('Fallback Rule-Based Evaluation'));
    assert.ok(csvRes.body.includes('Needs Review'));
    assert.ok(csvRes.body.includes('information_extraction_status'));
    assert.ok(csvRes.body.includes('evidence_verification_status'));
    assert.ok(csvRes.body.includes('Incomplete'));

    const { generateReportPdfBuffer } = await import('../server/reports.ts');
    const pdfBuf = await generateReportPdfBuffer(report, hybridExp);
    const zlib = await import('node:zlib');
    const rawPdf = pdfBuf.toString('latin1');
    const pdfChunks: string[] = [];
    let pos = 0;
    while (true) {
      const s = rawPdf.indexOf('stream\n', pos);
      if (s === -1) break;
      const e = rawPdf.indexOf('\nendstream', s + 7);
      if (e === -1) break;
      const slice = pdfBuf.subarray(s + 7, e);
      pos = e + 10;
      let decoded = '';
      try {
        decoded = zlib.inflateSync(slice).toString('latin1');
      } catch {
        decoded = slice.toString('latin1');
      }
      for (const tj of decoded.matchAll(/\[([\s\S]*?)\]\s*TJ/g)) {
        let line = '';
        for (const m of tj[1].matchAll(/\(([^)\\]*(?:\\.[^)\\]*)*)\)|<([0-9A-Fa-f]+)>/g)) {
          if (m[1] !== undefined) line += m[1].replace(/\\([()\\])/g, '$1');
          else if (m[2] !== undefined) line += Buffer.from(m[2], 'hex').toString('latin1');
        }
        if (line) pdfChunks.push(line);
      }
      for (const t of decoded.matchAll(/\(([^)\\]*(?:\\.[^)\\]*)*)\)\s*Tj/g)) {
        pdfChunks.push(t[1].replace(/\\([()\\])/g, '$1'));
      }
    }
    const pdfText = pdfChunks.join('\n');
    assert.ok(pdfText.includes('Execution Mode: Hybrid Gemini + Fallback'));
    assert.ok(pdfText.includes('Task Status: INCOMPLETE'));
    assert.ok(pdfText.includes('Evaluation Source: Fallback Rule-Based Evaluation'));
    assert.ok(pdfText.includes('Research Eligibility: Needs Review'));
    assert.ok(pdfText.includes('Information Extraction Status: Incomplete'));
    assert.ok(pdfText.includes('Evidence Verification: Incomplete'));
  });

  it('caches and deduplicates valid public DNS lookups while keeping SSRF blocks uncached and immediate', async () => {
    clearDnsValidationCacheForTesting();

    // Private IPs and blocked hostnames remain rejected immediately without DNS lookups
    const blocked1 = await validatePublicUrl('http://127.0.0.1:3000/');
    const blocked2 = await validatePublicUrl('http://metadata.google.internal/');
    assert.equal(blocked1.valid, false);
    assert.equal(blocked2.valid, false);
    assert.equal(getDnsValidationStats().lookups, 0);

    // Parallel requests for the same valid public IP literal or hostname must not run redundant lookups
    const publicIp = await validatePublicUrl('https://1.1.1.1/');
    assert.equal(publicIp.valid, true);
    assert.equal(getDnsValidationStats().lookups, 0);

    const [r1, r2, r3] = await Promise.all([
      validatePublicUrl('https://books.toscrape.com/'),
      validatePublicUrl('https://books.toscrape.com/catalogue/page-2.html'),
      validatePublicUrl('https://books.toscrape.com/static/oscar/css/styles.css'),
    ]);
    assert.equal(r1.valid, true);
    assert.equal(r2.valid, true);
    assert.equal(r3.valid, true);
    const statsAfterBurst = getDnsValidationStats();
    assert.equal(statsAfterBurst.lookups, 1, 'Parallel subresources to the same host should share one DNS lookup');
    assert.ok(statsAfterBurst.cacheHits >= 2, 'Subsequent/parallel subresources must hit in-flight or TTL cache');

    const r4 = await validatePublicUrl('https://books.toscrape.com/index.html');
    assert.equal(r4.valid, true);
    assert.equal(getDnsValidationStats().lookups, 1, 'Repeated lookup within TTL must reuse cached DNS answer');
  });

  it('filters only non-essential telemetry/media requests while preserving HTML, CSS, JS, images, APIs, and CAPTCHAs', () => {
    // Non-essential requests aborted
    assert.equal(isNonEssentialTelemetryRequest('https://www.google-analytics.com/g/collect', 'script'), true);
    assert.equal(isNonEssentialTelemetryRequest('https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js', 'script'), true);
    assert.equal(isNonEssentialTelemetryRequest('https://example.com/video.mp4', 'media'), true);
    assert.equal(isNonEssentialTelemetryRequest('https://example.com/track', 'ping'), true);

    // Essential requests preserved
    assert.equal(isNonEssentialTelemetryRequest('https://www.amazon.in/', 'document'), false);
    assert.equal(isNonEssentialTelemetryRequest('https://m.media-amazon.com/images/I/foo.jpg', 'image'), false);
    assert.equal(isNonEssentialTelemetryRequest('https://m.media-amazon.com/images/I/app.css', 'stylesheet'), false);
    assert.equal(isNonEssentialTelemetryRequest('https://m.media-amazon.com/images/I/app.js', 'script'), false);
    assert.equal(isNonEssentialTelemetryRequest('https://www.amazon.in/api/search', 'fetch'), false);
    assert.equal(isNonEssentialTelemetryRequest('https://www.amazon.in/api/cart', 'xhr'), false);
    assert.equal(isNonEssentialTelemetryRequest('https://fonts.gstatic.com/s/font.woff2', 'font'), false);
    assert.equal(isNonEssentialTelemetryRequest('https://www.google.com/recaptcha/api2/anchor', 'script'), false);
    assert.equal(isNonEssentialTelemetryRequest('https://challenges.cloudflare.com/turnstile/v0/api.js', 'script'), false);
  });

  it('returns immediately from waitForPageReady for ready content or CAPTCHA gates and persists liveProgress timings', async () => {
    const pw = isPlaywrightAvailable();
    assert.equal(pw.available, true);
    const browser = await chromium.launch({
      headless: true,
      executablePath: pw.source === 'playwright' ? undefined : pw.executablePath || undefined,
      args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage', '--disable-gpu'],
    });
    try {
      const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
      await page.setContent(`
        <html><head><title>Ready Shop</title></head><body>
          <h1>Ready Shop Catalog</h1>
          <p>${'Browse verified products with transparent pricing and customer reviews. '.repeat(4)}</p>
          <a href="/p1">Product 1</a><a href="/p2">Product 2</a><button>Search</button>
        </body></html>
      `);
      const readyRes = await waitForPageReady(page, { maxWaitMs: 1500, pollIntervalMs: 100 });
      assert.equal(readyRes.ready, true);
      assert.equal(readyRes.timedOut, false);
      assert.equal(readyRes.earlyReason, 'content_ready');
      assert.ok(readyRes.durationMs < 500, `Expected immediate ready return, got ${readyRes.durationMs}ms`);

      await page.setContent(`
        <html><head><title>Robot Check</title></head><body>
          <form action="/errors/validateCaptcha"><p>Enter the characters you see below</p><button>Continue shopping</button></form>
        </body></html>
      `);
      const capRes = await waitForPageReady(page, { maxWaitMs: 1500, pollIntervalMs: 100 });
      assert.equal(capRes.ready, false);
      assert.equal(capRes.earlyReason, 'captcha_or_block');
      assert.ok(capRes.durationMs < 500, `Expected immediate CAPTCHA detection, got ${capRes.durationMs}ms`);
    } finally {
      await browser.close();
    }

    // Verify liveProgress persists through execution_trace_json without altering SQLite schema
    const t = createBrowserToken();
    const expId = `exp_timing_${Date.now()}`;
    insertExperimentSkeleton({
      id: expId,
      browserId: t.payload.browserId,
      websiteUrl: 'https://books.toscrape.com/',
      isDemoTarget: false,
      taskDescription: 'Find top books',
      condition: 'E2',
      personaId: DEFAULT_PERSONAS[0].id,
      personaSnapshot: DEFAULT_PERSONAS[0],
      maxSteps: 5,
      notes: '',
      status: 'running',
      executionMode: 'gemini',
      aiModel: getConfiguredModel(),
      startedAt: new Date().toISOString(),
    });
    updateExperimentProgress(expId, {
      executionTimeMs: 2450,
      executionTrace: {
        geminiConfigured: true,
        geminiModel: getConfiguredModel(),
        geminiCallsAttempted: 1,
        geminiCallsSucceeded: 0,
        geminiActionDecisions: 0,
        geminiEvaluationUsed: false,
        fallbackActionDecisions: 0,
        browserLayerStops: 0,
        captchaDetectedBy: null,
        accessRestrictionKind: null,
        personaInjectedToGemini: false,
        personaCode: DEFAULT_PERSONAS[0].code,
        conditionApplied: 'E2',
        lastApiStatus: 'not_called',
        lastApiError: null,
        avgGeminiLatencyMs: null,
        validationRejections: 0,
        searchExecutions: 0,
        liveProgress: {
          currentStep: 2,
          currentPhase: 'awaiting_gemini',
          currentAction: 'Requesting Gemini AI decision (Step 2)',
          phaseStartedAt: new Date().toISOString(),
          lastUpdatedAt: new Date().toISOString(),
          navigationSucceeded: true,
          pageReady: true,
          readinessTimedOut: false,
          readinessStrategy: 'commerce',
          browserLaunchDurationMs: 12,
          browserReused: true,
          navigationDurationMs: 620,
          readinessDurationMs: 18,
          observationDurationMs: 64,
          geminiDurationMs: null,
          actionExecutionDurationMs: null,
          verificationDurationMs: 72,
          cumulativeObservationMs: 64,
          cumulativeGeminiMs: 0,
          cumulativeActionExecutionMs: 0,
          cumulativeVerificationMs: 72,
          totalElapsedMs: 2450,
          lastPhaseMessage: 'Sending page observation + P1 persona instructions to Gemini...',
          blockedSubresourcesCount: 3,
          dnsLookupsPerformed: 1,
          dnsCacheHits: 18,
          jsErrorsCount: 0,
          staleElementRetries: 0,
        },
      },
    });
    const reloaded = getExperimentById(t.payload.browserId, expId);
    assert.ok(reloaded?.executionTrace?.liveProgress);
    assert.equal(reloaded.executionTrace.liveProgress.currentPhase, 'awaiting_gemini');
    assert.equal(reloaded.executionTrace.liveProgress.navigationSucceeded, true);
    assert.equal(reloaded.executionTrace.liveProgress.pageReady, true);
    assert.equal(reloaded.executionTrace.liveProgress.readinessStrategy, 'commerce');
    assert.equal(reloaded.executionTrace.liveProgress.browserReused, true);
    assert.equal(reloaded.executionTrace.liveProgress.verificationDurationMs, 72);
    assert.equal(reloaded.executionTrace.liveProgress.navigationDurationMs, 620);
    assert.equal(reloaded.executionTrace.liveProgress.dnsCacheHits, 18);
  });

  it('reuses a warm Chromium process with isolated contexts and detects form, static, commerce, and dynamic SPA readiness strategies', async () => {
    const first = await acquireBrowserInstance();
    let ctx1: import('playwright-core').BrowserContext | null = null;
    let ctx2: import('playwright-core').BrowserContext | null = null;
    try {
      ctx1 = await first.browser.newContext({ viewport: { width: 1280, height: 720 } });
      const p1 = await ctx1.newPage();

      // Form-based page strategy
      await p1.setContent(`
        <html><head><title>Student Registration</title></head><body>
          <h1>Register</h1>
          <form><label>Name <input name="name" /></label><label>Email <input name="email" /></label><button>Submit</button></form>
        </body></html>
      `);
      const formReady = await waitForPageReady(p1, { maxWaitMs: 1000, pollIntervalMs: 80 });
      assert.equal(formReady.ready, true);
      assert.equal(formReady.strategy, 'form');

      // Dynamic SPA that starts with skeleton/root shell then hydrates
      await p1.setContent(`
        <html><head><title>SPA App</title></head><body>
          <div id="root"><div aria-busy="true" class="skeleton">Loading...</div></div>
          <script>
            setTimeout(() => {
              document.getElementById('root').innerHTML =
                '<main><h1>Dashboard</h1><p>${'Live interactive workspace content rendered asynchronously. '.repeat(4)}</p><a href="/a">One</a><a href="/b">Two</a><button>Go</button></main>';
            }, 180);
          </script>
        </body></html>
      `);
      const spaReady = await waitForPageReady(p1, { maxWaitMs: 1500, pollIntervalMs: 80 });
      assert.equal(spaReady.ready, true);
      assert.ok(spaReady.durationMs >= 150, `Expected SPA readiness to wait for hydration, got ${spaReady.durationMs}ms`);
      assert.ok(spaReady.durationMs < 900, `Expected SPA readiness to return promptly once hydrated, got ${spaReady.durationMs}ms`);

      await ctx1.close();
      ctx1 = null;
      releaseBrowserInstance();

      // Second acquisition reuses the same Chromium process while keeping context storage isolated
      const second = await acquireBrowserInstance();
      assert.equal(second.reused, true);
      assert.equal(second.browser, first.browser);
      assert.ok(second.launchDurationMs < 50, `Warm browser reuse should be near-instant, got ${second.launchDurationMs}ms`);
      ctx2 = await second.browser.newContext({ viewport: { width: 1280, height: 720 } });
      assert.notEqual(ctx2, ctx1);
    } finally {
      if (ctx1) await ctx1.close().catch(() => {});
      if (ctx2) await ctx2.close().catch(() => {});
      releaseBrowserInstance();
      await closeSharedBrowserForShutdown();
    }
  });

  it('optimizes Gemini latency/payload with full persona fidelity, verifies product-discovery budgets from DOM, records non-overlapping sub-phase timings, and applies 512MB-safe Chromium flags', async () => {
    const p1 = DEFAULT_PERSONAS[0];
    const sysE2 = buildPersonaConditionSystemPrompt(p1, 'E2');
    const sysE3 = buildPersonaConditionSystemPrompt(p1, 'E3');
    assert.ok(sysE2.includes(p1.behaviour) && sysE2.includes(p1.profile), 'E2 system prompt must preserve full persona profile');
    assert.ok(sysE3.includes('ADDITIONAL E3 HUMAN CONSTRAINTS ACTIVE'), 'E3 system prompt must preserve human constraints');

    // Action prompt stays compact when product listings are already loaded
    const richSnap = {
      url: 'https://shop.example/search?q=lipstick',
      title: 'Lipstick Results',
      headings: ['Results', 'Filters', 'Sort', 'Brands', 'Price', 'Offers', 'Delivery'],
      bodyExcerpt: 'x'.repeat(2800),
      interactiveElements: Array.from({ length: 45 }, (_, i) => ({
        refId: `el_${i}`,
        tag: i === 0 ? 'input' : 'a',
        type: i === 0 ? 'search' : undefined,
        isSearchControl: i === 0,
        text: `Lipstick Shade Option ${i}`,
        href: `https://shop.example/p/${i}`,
        priority: i < 8 ? 10 : 1,
      })),
      productListings: [
        { title: 'Velvet Matte Lipstick Ruby', price: '₹299', rating: '4.4 out of 5 stars', reviews: '(842)' },
        { title: 'Hydra Satin Lipstick Nude', price: '₹449', rating: '4.2 out of 5 stars', reviews: '(310)' },
        { title: 'Luxury Couture Lipstick Gold', price: '₹1,299', rating: '4.7 out of 5 stars', reviews: '(120)' },
      ],
      visibleErrors: [],
      hasCaptchaOrBlock: false,
      hasLoginWall: false,
      hasPaymentForm: false,
      scrollY: 0,
      scrollHeight: 3200,
    };
    const prompt = buildActionPromptPayload({
      taskDescription: 'Find me lipsticks under 500.',
      condition: 'E2',
      persona: p1,
      snapshot: richSnap,
      history: [],
      stepNumber: 2,
      maxSteps: 8,
    });
    assert.ok(prompt.length < 4000, `Expected compact listing-loaded prompt < 4000 chars, got ${prompt.length}`);
    assert.ok(prompt.includes('el_0'), 'Search control must be preserved after element prioritization');
    assert.ok(prompt.includes('₹299') && prompt.includes('₹449'), 'Matching product prices must remain in prompt');

    // Separate networkLatencyMs and parseMs recorded inside executeGeminiJsonWithPolicy
    const policyRes = await executeGeminiJsonWithPolicy<{ actionType: string }>({
      timeoutMs: 3000,
      maxRetries: 0,
      executor: async () => {
        await new Promise((r) => setTimeout(r, 25));
        return { output_text: '{"actionType":"stop"}' };
      },
    });
    assert.ok('data' in policyRes);
    assert.equal(policyRes.data.actionType, 'stop');
    assert.ok((policyRes.apiMeta.networkLatencyMs ?? 0) >= 20, `Expected networkLatencyMs >= 20ms, got ${policyRes.apiMeta.networkLatencyMs}`);
    assert.ok(typeof policyRes.apiMeta.parseMs === 'number' && policyRes.apiMeta.parseMs >= 0);

    // Deterministic product-discovery budget verification (names + prices + cap <= 500)
    const okCheck = verifyProductDiscoveryEvidence({
      taskDescription: 'Find me lipsticks under 500.',
      listings: richSnap.productListings,
      pageContextText: 'Lipstick Results',
    });
    assert.equal(okCheck.verified, true);
    assert.equal(okCheck.withinBudgetCount, 2);
    assert.ok(okCheck.summary.includes('₹299') && okCheck.summary.includes('₹449'));

    const overBudgetCheck = verifyProductDiscoveryEvidence({
      taskDescription: 'Find me lipsticks under 200.',
      listings: richSnap.productListings,
      pageContextText: 'Lipstick Results',
    });
    assert.equal(overBudgetCheck.verified, false);

    const emptyCheck = verifyProductDiscoveryEvidence({
      taskDescription: 'Find me lipsticks under 500.',
      listings: [],
    });
    assert.equal(emptyCheck.verified, false);

    // Render 512MB free-tier safe Chromium flags remain active
    const args = getBrowserLaunchArgs();
    assert.ok(args.includes('--no-sandbox'));
    assert.ok(args.includes('--disable-dev-shm-usage'));
    assert.ok(args.includes('--disable-software-rasterizer'));
    assert.ok(args.includes('--renderer-process-limit=2'));
    assert.ok(args.some((a) => a.startsWith('--js-flags=--max-old-space-size=')));
  });

  it('applies universal search, readiness, catalog extraction, and bot-gate detection across diverse website categories', async () => {
    // 1. Query extraction strips generic domains without hardcoded brand lists
    assert.equal(extractSearchQueryFromTask('Find scholarships on example-university.edu'), 'scholarships');
    assert.equal(extractSearchQueryFromTask('Find running shoes on mystore.example.com'), 'running shoe');

    // 2. Shared engine contains zero retailer-specific selectors or variable names
    const fs = await import('node:fs');
    const sharedEngineSrc =
      fs.readFileSync('server/browserAgent.ts', 'utf8') +
      fs.readFileSync('server/gemini.ts', 'utf8') +
      fs.readFileSync('server/security.ts', 'utf8');
    for (const forbidden of [
      'twotabsearchtextbox',
      'nav-search-submit',
      'amazonCards',
      'hasAmazonCaptchaForm',
      's-search-result',
      'product_pod',
      'ws-icon-star',
    ]) {
      assert.equal(sharedEngineSrc.includes(forbidden), false, `Shared engine must not contain site-specific token: ${forbidden}`);
    }

    const pw = isPlaywrightAvailable();
    assert.equal(pw.available, true);
    const browser = await chromium.launch({ headless: true, executablePath: pw.executablePath || undefined, args: getBrowserLaunchArgs() });
    try {
      const page = await browser.newPage();

      // 3. University portal search detection
      await page.setContent(`
        <html><head><title>State University</title></head><body>
          <header>${Array.from({ length: 40 }, (_, i) => `<a href="/dept-${i}">Dept ${i}</a>`).join('')}</header>
          <form role="search" action="/search">
            <input id="campus-search-box" type="search" name="query" placeholder="Search programs and courses" />
            <button id="campus-search-submit" type="submit">Find</button>
          </form>
          <main><h1>Academic Programs</h1><p>Explore undergraduate and graduate degrees across engineering, humanities, and sciences.</p></main>
        </body></html>
      `);
      const uniReady = await waitForPageReady(page, { maxWaitMs: 1200 });
      assert.equal(uniReady.ready, true);
      const uniSnap = await capturePageSnapshot(page);
      const uniSearch = findSearchControls(uniSnap.interactiveElements);
      assert.equal(uniSearch.searchInput?.id, 'campus-search-box');
      assert.equal(uniSearch.searchSubmit?.id, 'campus-search-submit');

      // 4. Government / registration form readiness
      await page.setContent(`
        <html><head><title>Permit Application</title></head><body>
          <h1>Apply</h1>
          <form action="/submit">
            <input name="fullName" type="text" placeholder="Full Name" />
            <input name="email" type="email" placeholder="Email Address" />
            <button type="submit">Submit</button>
          </form>
        </body></html>
      `);
      const formReady = await waitForPageReady(page, { maxWaitMs: 1200 });
      assert.equal(formReady.ready, true);
      assert.equal(formReady.strategy, 'form');

      // 5. News/info static page readiness & zero false product listings
      await page.setContent(`
        <html><head><title>City News</title></head><body>
          <nav><a href="/">Home</a><a href="/world">World</a><a href="/tech">Tech</a></nav>
          <main><article><h2>Transit Expansion Approved</h2><p>The municipal council approved a multi-year rail expansion plan connecting suburban campuses to downtown stations with electric commuter trains.</p></article></main>
        </body></html>
      `);
      const newsReady = await waitForPageReady(page, { maxWaitMs: 1200 });
      assert.equal(newsReady.ready, true);
      assert.equal(newsReady.strategy, 'static');
      const newsSnap = await capturePageSnapshot(page);
      assert.equal(newsSnap.productListings?.length ?? 0, 0);

      // 6. Universal schema.org Product catalog extraction (no site-specific classes)
      await page.setContent(`
        <html><head><title>Outdoor Gear Store</title></head><body>
          <h1>Catalog</h1>
          <div itemscope itemtype="https://schema.org/Product" data-product-id="sku-101">
            <h2 itemprop="name"><a href="/item/101" title="Trail Running Shoes — Waterproof">Trail Running Shoes...</a></h2>
            <span itemprop="price">$79.99</span>
            <span itemprop="ratingValue" aria-label="4.6 out of 5 stars">4.6 out of 5</span>
            <span itemprop="reviewCount">128 reviews</span>
          </div>
          <div itemscope itemtype="https://schema.org/Product" data-product-id="">
            <h2>Sponsored Placeholder</h2>
          </div>
        </body></html>
      `);
      const catReady = await waitForPageReady(page, { maxWaitMs: 1200 });
      assert.equal(catReady.ready, true);
      assert.equal(catReady.strategy, 'commerce');
      const catSnap = await capturePageSnapshot(page);
      assert.equal(catSnap.productListings?.length, 1);
      assert.equal(catSnap.productListings?.[0]?.title, 'Trail Running Shoes — Waterproof');
      assert.equal(catSnap.productListings?.[0]?.price, '$79.99');
      assert.ok(catSnap.productListings?.[0]?.rating?.includes('4.6'));
      assert.ok(catSnap.productListings?.[0]?.reviews?.includes('128'));

      // 7. Generic challenge form CAPTCHA detection on any domain
      await page.setContent(`
        <html><head><title>Security Check</title></head><body>
          <form id="challenge-form" action="/cdn-cgi/challenge-platform"><button type="submit">Verify</button></form>
        </body></html>
      `);
      const challengeReady = await waitForPageReady(page, { maxWaitMs: 1200 });
      assert.equal(challengeReady.strategy, 'blocked');
      const challengeSnap = await capturePageSnapshot(page);
      assert.equal(challengeSnap.hasCaptchaOrBlock, true);
    } finally {
      await browser.close();
    }
  });

  it('hardens Gemini 503/Retry-After parsing, locator.fill stability & reasons, and fast large-DOM observation', async () => {
    // 1. Fetch Headers.get('retry-after'), HTTP-date Retry-After, and gRPC UNAVAILABLE -> 503
    const hdrErr = { headers: new Headers({ 'Retry-After': '4' }), message: 'Service overloaded' };
    assert.equal(extractRetryWindow(hdrErr), '4s');
    assert.equal(parseRetryWindowToMs('4s'), 4000);
    const futureDate = new Date(Date.now() + 3000).toUTCString();
    const parsedDateMs = parseRetryWindowToMs(futureDate);
    assert.ok(parsedDateMs >= 500 && parsedDateMs <= 5000, `Expected HTTP-date delta near 3000ms, got ${parsedDateMs}`);
    const grpcUnavailable = classifyGeminiError({ error: { status: 'UNAVAILABLE', message: 'Backend down' } });
    assert.equal(grpcUnavailable.code, 'UPSTREAM_ERROR');
    assert.equal(grpcUnavailable.httpStatus, 503);
    assert.equal(grpcUnavailable.retryable, true);
    assert.equal(getInFlightGeminiRequestCount(), 0);

    // 2. Playwright locator.fill pre-checks, stale semantic refresh, overlay handling, and large-DOM speed
    const pw = isPlaywrightAvailable();
    assert.equal(pw.available, true);
    const browser = await chromium.launch({ headless: true, executablePath: pw.executablePath || undefined, args: getBrowserLaunchArgs() });
    try {
      const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
      const navLinks = Array.from({ length: 400 }, (_, i) => `<a href="/nav-${i}">Link ${i}</a>`).join('');
      const labelsAndInputs = Array.from(
        { length: 40 },
        (_, i) => `<label for="f-${i}">Field ${i}</label><input id="f-${i}" name="field_${i}" type="text" />`,
      ).join('');
      await page.setContent(`
        <html><head><title>Large Portal</title></head><body>
          <div style="display:none">HIDDEN_DECOY_TEXT verify you are human</div>
          <header>${navLinks}</header>
          <main>
            <form role="search">
              <label for="main-q">Search Portal</label>
              <input id="main-q" name="q" type="search" placeholder="Search articles" />
            </form>
            <input id="disabled-field" type="text" disabled />
            <input id="readonly-field" type="text" readonly value="fixed" />
            <input id="hidden-field" type="text" style="display:none" />
            <div id="rich-editor" contenteditable="true" role="textbox" style="width:200px;height:36px;border:1px solid #333;"></div>
            ${labelsAndInputs}
          </main>
        </body></html>
      `);

      const t0 = Date.now();
      const snap = await capturePageSnapshot(page);
      const obsMs = Date.now() - t0;
      assert.ok(obsMs < 400, `Expected fast large-DOM observation < 400ms, got ${obsMs}ms`);
      assert.equal(snap.bodyExcerpt.includes('HIDDEN_DECOY_TEXT'), false, 'Hidden display:none text must not leak into bodyExcerpt');
      assert.equal(snap.hasCaptchaOrBlock, false, 'Hidden CAPTCHA decoy must not trigger false block');

      const searchEl = snap.interactiveElements.find((e) => e.id === 'main-q');
      assert.ok(searchEl, 'Search input must be captured on 440+ control DOM');
      assert.ok(searchEl?.text.includes('Search Portal'), 'label[for] map must resolve input label');

      // Normal fill works
      const fillOk = await fillInputReliably({ page, refId: searchEl!.refId, meta: searchEl, value: 'quantum computing' });
      assert.equal(fillOk.method, 'fill');
      assert.equal(fillOk.verifiedValue, 'quantum computing');

      // Stale data-sul-id refreshes cleanly via semantic fallback attributes
      await page.evaluate(() => {
        const el = document.getElementById('main-q');
        el?.removeAttribute('data-sul-id');
      });
      const fillRefreshed = await fillInputReliably({ page, refId: searchEl!.refId, meta: searchEl, value: 'renewable energy' });
      assert.ok(fillRefreshed.usedFallbackSelector, 'Must recover stale element via semantic fallback selector');
      assert.equal(fillRefreshed.verifiedValue, 'renewable energy');

      // Disabled, readonly, and hidden inputs report actual human-readable reasons fast
      await assert.rejects(
        () => fillInputReliably({ page, refId: 'el_missing', meta: { refId: 'el_missing', tag: 'input', id: 'disabled-field', text: '' }, value: 'x' }),
        /disabled/i,
      );
      await assert.rejects(
        () => fillInputReliably({ page, refId: 'el_missing', meta: { refId: 'el_missing', tag: 'input', id: 'readonly-field', text: '' }, value: 'x' }),
        /read-only/i,
      );
      await assert.rejects(
        () => fillInputReliably({ page, refId: 'el_missing', meta: { refId: 'el_missing', tag: 'input', id: 'hidden-field', text: '' }, value: 'x' }),
        /hidden|detached/i,
      );

      // Contenteditable works
      const editorEl = snap.interactiveElements.find((e) => e.id === 'rich-editor');
      assert.ok(editorEl, 'contenteditable textbox should be detected');
      const ceRes = await fillInputReliably({ page, refId: editorEl!.refId, meta: editorEl, value: 'Hello world' });
      assert.equal(ceRes.verifiedValue, 'Hello world');
    } finally {
      await browser.close();
    }
  });

  it('52. Tracks per-attempt Gemini error sources & retry delays, disables silent model switching, preserves budget constraints universally, and protects research integrity', async () => {
    // 1. No silent model switching when GEMINI_FALLBACK_MODEL is unset
    const prevFallbackModel = process.env.GEMINI_FALLBACK_MODEL;
    try {
      delete process.env.GEMINI_FALLBACK_MODEL;
      assert.equal(getConfiguredFallbackModel(), null);
      process.env.GEMINI_FALLBACK_MODEL = 'gemini-3.5-flash-lite';
      assert.equal(getConfiguredFallbackModel(), 'gemini-3.5-flash-lite');
    } finally {
      if (prevFallbackModel === undefined) delete process.env.GEMINI_FALLBACK_MODEL;
      else process.env.GEMINI_FALLBACK_MODEL = prevFallbackModel;
    }

    // 2. Per-attempt telemetry separates upstream HTTP 503 vs recovery success & records retryDelayMs separately
    let upstreamCalls = 0;
    const recovered = await executeGeminiJsonWithPolicy<{ ok: boolean }>({
      model: 'primary-test-model',
      stage: 'action',
      maxRetries: 2,
      retryBaseDelayMs: 10,
      maxDelayMs: 30,
      jitterFn: () => 0.5,
      executor: async () => {
        upstreamCalls += 1;
        if (upstreamCalls === 1) {
          const err = new Error('503 Service Unavailable: model is experiencing high demand') as Error & {
            status: number;
            headers: Headers;
          };
          err.status = 503;
          err.headers = new Headers({ 'retry-after': '120' }); // Large header must be capped safely on action stage
          throw err;
        }
        return { output_text: JSON.stringify({ ok: true }) };
      },
    });
    assert.ok('data' in recovered && recovered.data.ok === true);
    assert.equal(recovered.attemptsMade, 2);
    assert.ok(Array.isArray(recovered.apiMeta.attempts) && recovered.apiMeta.attempts.length === 2);
    assert.equal(recovered.apiMeta.attempts![0].errorSource, 'upstream');
    assert.equal(recovered.apiMeta.attempts![0].httpStatus, 503);
    assert.equal(recovered.apiMeta.attempts![0].retryDelayAfterMs, 30, 'Action-stage Retry-After must be capped at maxDelayMs');
    assert.equal(recovered.apiMeta.attempts![1].errorSource, 'none');
    assert.equal(recovered.apiMeta.attempts![1].status, 'ok');
    assert.equal(recovered.apiMeta.retryDelayMs, 30);

    // 3. Application-level malformed JSON is classified as errorSource="application", distinct from upstream 503
    const badJson = await executeGeminiJsonWithPolicy<{ ok: boolean }>({
      model: 'primary-test-model',
      stage: 'action',
      maxRetries: 0,
      executor: async () => ({ output_text: 'not valid json {{{' }),
    });
    assert.ok('error' in badJson);
    assert.equal(badJson.apiMeta.attempts?.length, 1);
    assert.equal(badJson.apiMeta.attempts![0].errorSource, 'application');
    assert.equal(badJson.apiMeta.attempts![0].status, 'invalid_response');

    // 4. Exhausted upstream 503 respects bounded maxRetries and never retries indefinitely
    let always503Calls = 0;
    const exhausted = await executeGeminiJsonWithPolicy<{ ok: boolean }>({
      model: 'primary-test-model',
      stage: 'action',
      maxRetries: 1,
      retryBaseDelayMs: 5,
      maxDelayMs: 10,
      jitterFn: () => 0.5,
      executor: async () => {
        always503Calls += 1;
        const err = new Error('UNAVAILABLE: upstream overloaded') as Error & { status: number };
        err.status = 503;
        throw err;
      },
    });
    assert.ok('error' in exhausted);
    assert.equal(always503Calls, 2);
    assert.equal(exhausted.apiMeta.status, 'upstream_error');
    assert.equal(exhausted.apiMeta.attempts?.length, 2);
    assert.ok(exhausted.apiMeta.attempts!.every((a) => a.errorSource === 'upstream'));

    // 5. Task intent preserves budget constraints and injects CONSTRAINTS line into Gemini prompt
    const taskDesc = 'Find me lipsticks under 500';
    const intent = detectTaskIntent(taskDesc);
    assert.equal(intent.kind, 'product_discovery');
    assert.equal(intent.budgetMaxPrice, 500);
    assert.ok(intent.constraintsSummary?.includes('500'));

    const searchPageSnap = {
      url: 'https://shop.example.org/',
      title: 'Example Store',
      headings: ['Featured Products'],
      bodyExcerpt: 'Browse our catalog using the search box.',
      interactiveElements: [
        { refId: 'el_search', tag: 'input', type: 'search', id: 'q', placeholder: 'Search products', text: '', isSearchControl: true, priority: 90 },
        { refId: 'el_btn', tag: 'button', type: 'submit', id: 'go', text: 'Search', isSearchControl: true, priority: 85 },
      ],
      productListings: [],
      visibleErrors: [],
      hasCaptchaOrBlock: false,
      hasLoginWall: false,
      hasPaymentForm: false,
      scrollY: 0,
      scrollHeight: 900,
    };
    const promptPayload = buildActionPromptPayload({
      taskDescription: taskDesc,
      condition: 'E2',
      persona: DEFAULT_PERSONAS[0],
      snapshot: searchPageSnap,
      history: [],
      stepNumber: 1,
      maxSteps: 8,
      observedProducts: [],
      taskIntent: intent,
    });
    assert.ok(promptPayload.includes('CONSTRAINTS: budget <= 500'), 'Prompt must surface explicit budget constraint');

    // 6. Fallback search action preserves budget constraint in reasoning & observation
    const typeDecision = decideFallbackAction({
      taskDescription: taskDesc,
      condition: 'E2',
      persona: DEFAULT_PERSONAS[0],
      snapshot: searchPageSnap,
      history: [],
      observedProducts: [],
    });
    assert.equal(typeDecision.executionMode, 'fallback');
    assert.equal(typeDecision.actionType, 'type');
    assert.ok(typeDecision.reasoningSummary.includes('budget <= 500'));
    assert.ok(typeDecision.observation.includes('budget <= 500'));

    // 7. Fallback MUST refuse taskAppearsComplete=true when matching items only exceed budget cap
    const overBudgetResultsSnap = {
      ...searchPageSnap,
      url: 'https://shop.example.org/search?q=lipstick',
      title: 'Search Results: lipstick',
      scrollY: 800,
      scrollHeight: 900,
      productListings: [
        { title: 'Velvet Matte Lipstick', price: '₹799', rating: '4.5' },
        { title: 'Luxury Satin Lipstick', price: '₹999', rating: '4.7' },
      ],
    };
    const overBudgetDecision = decideFallbackAction({
      taskDescription: taskDesc,
      condition: 'E2',
      persona: DEFAULT_PERSONAS[0],
      snapshot: overBudgetResultsSnap,
      history: [{
        actionNumber: 1,
        actionType: 'type',
        targetElement: 'Search products',
        inputValue: 'lipstick',
        reasoningSummary: 'Entered lipstick',
        observation: 'ok',
        status: 'success',
        timestamp: new Date().toISOString(),
        pageUrl: searchPageSnap.url,
      }],
      observedProducts: [],
    });
    assert.equal(overBudgetDecision.taskAppearsComplete, false, 'Must never complete when only over-budget items are visible');
    assert.match(overBudgetDecision.reasoningSummary, /budget cap <= 500|exceeded/i);

    // 8. When an in-budget match exists alongside over-budget items, only qualifying matches count
    const mixedBudgetDecision = decideFallbackAction({
      taskDescription: taskDesc,
      condition: 'E2',
      persona: DEFAULT_PERSONAS[0],
      snapshot: {
        ...overBudgetResultsSnap,
        productListings: [
          { title: 'Velvet Matte Lipstick', price: '₹799', rating: '4.5' },
          { title: 'Daily Tint Lipstick', price: '₹349', rating: '4.2' },
        ],
      },
      history: [{
        actionNumber: 1,
        actionType: 'type',
        targetElement: 'Search products',
        inputValue: 'lipstick',
        reasoningSummary: 'Entered lipstick',
        observation: 'ok',
        status: 'success',
        timestamp: new Date().toISOString(),
        pageUrl: searchPageSnap.url,
      }],
      observedProducts: [],
    });
    assert.equal(mixedBudgetDecision.taskAppearsComplete, true);
    assert.ok(mixedBudgetDecision.completionEvidence?.includes('Daily Tint Lipstick'));
    assert.ok(!mixedBudgetDecision.completionEvidence?.includes('Velvet Matte Lipstick'));

    // 9. Universal task intents + all conditions (E1/E2/E3) & personas (P1-P4)
    const universalTasks = [
      { task: 'Find wireless headphones under 2500', expectedKind: 'product_discovery' },
      { task: 'Summarize the key components of solar energy on this page', expectedKind: 'information_retrieval' },
      { task: 'Check admission eligibility and tuition deadline on college portal', expectedKind: 'information_retrieval' },
      { task: 'Complete the workshop registration form with dummy details', expectedKind: 'form_completion' },
      { task: 'Browse campus dashboard notifications and news updates', expectedKind: 'information_retrieval' },
      { task: 'Open the pricing plans section in this web app', expectedKind: 'information_retrieval' },
    ];
    for (const item of universalTasks) {
      const detected = detectTaskIntent(item.task);
      assert.equal(detected.kind, item.expectedKind, `Unexpected intent for "${item.task}"`);
    }
    for (const cond of ['E1', 'E2', 'E3'] as const) {
      for (const persona of DEFAULT_PERSONAS) {
        const prompt = buildActionPromptPayload({
          taskDescription: taskDesc,
          condition: cond,
          persona,
          snapshot: searchPageSnap,
          history: [],
          stepNumber: 1,
          maxSteps: 6,
          observedProducts: [],
          taskIntent: intent,
        });
        assert.ok(prompt.includes('CONSTRAINTS: budget <= 500'));
        assert.ok(prompt.includes(`COND: ${cond}`));
        if (cond !== 'E1') assert.ok(prompt.includes(persona.code));
      }
    }
  });

  it('53. Universal viewport-aware section observation, TOC anchor jump, multi-part info extraction, and anti-scroll loop detection', async () => {
    // A. Real Chromium test: long multi-section article (generic documentation page), university portal, and gov info page
    const acquired = await acquireBrowserInstance();
    const context = await acquired.browser.newContext({ viewport: { width: 1280, height: 720 } });
    const page = await context.newPage();
    try {
      const longDocHtml = `<!doctype html>
        <html lang="en">
          <head><title>System Reliability Handbook</title></head>
          <body style="margin:0;font-family:sans-serif;line-height:1.5">
            <header style="height:260px;padding:16px">
              <nav class="toc" aria-label="Table of contents">
                <h2>Contents</h2>
                <a href="#overview">Overview</a>
                <a href="#definition">Definition</a>
                <a href="#principles">Key Principles</a>
                <a href="#history">History</a>
              </nav>
            </header>
            <main id="content">
              <h1>System Reliability Handbook</h1>
              <section id="overview">
                <h2>Overview</h2>
                <p>${'Introductory banner overview text about general handbook structure and reading order. '.repeat(28)}</p>
              </section>
              <div style="height:1100px"></div>
              <section id="definition">
                <h2>Definition</h2>
                <p>Reliability is the measurable probability that a system performs its intended function consistently under specified operating conditions for a defined period of time.</p>
                <p hidden>Hidden secret draft definition that must never be extracted as visible evidence.</p>
                <div style="display:none"><p>Display-none internal note that must never appear in activeSection or viewportText.</p></div>
                <ul>
                  <li>Availability: uptime readiness when users initiate requests</li>
                  <li>Fault tolerance: graceful degradation under partial failures</li>
                  <li>Recoverability: bounded restoration time after incidents</li>
                  <li>Consistency: predictable output across repeated invocations</li>
                </ul>
              </section>
              <div style="height:900px"></div>
              <section id="principles">
                <h2>Key Principles</h2>
                <p>Engineering teams operationalize reliability through observability, automated verification, and incremental rollout safeguards.</p>
              </section>
            </main>
          </body>
        </html>`;

      await page.setContent(longDocHtml, { waitUntil: 'load' });
      const topSnap = await capturePageSnapshot(page, { httpStatus: 200 });
      assert.equal(topSnap.activeSection?.heading, 'Overview');
      assert.ok((topSnap.sections?.length || 0) >= 3, 'Should index visible document sections');

      // Simulate clicking the TOC #definition anchor link
      await page.locator('a[href="#definition"]').click();
      await page.waitForTimeout(120);
      const jumpedSnap = await capturePageSnapshot(page, { httpStatus: 200 });

      assert.ok(jumpedSnap.scrollY > 900, `Anchor click should scroll down (got scrollY=${jumpedSnap.scrollY})`);
      assert.equal(jumpedSnap.urlHash, 'definition');
      assert.equal(jumpedSnap.activeSection?.heading, 'Definition');
      assert.equal(jumpedSnap.activeSection?.id, 'definition');
      assert.equal(jumpedSnap.activeSection?.inViewport, true);
      assert.ok(
        jumpedSnap.activeSection?.text.includes('measurable probability that a system performs its intended function'),
        'Active section must capture real visible definition paragraph below the fold',
      );
      assert.ok(
        jumpedSnap.activeSection?.listItems.length === 4,
        `Active section should capture 4 visible list items (got ${jumpedSnap.activeSection?.listItems.length})`,
      );
      assert.ok(
        !jumpedSnap.activeSection?.text.includes('Hidden secret draft') &&
          !jumpedSnap.viewportText?.includes('Display-none internal note'),
        'Hidden and display:none text must NEVER be surfaced as visible evidence',
      );
      assert.ok(
        jumpedSnap.viewportText?.includes('Availability: uptime readiness'),
        'viewportText must reflect content actually on screen at scrolled position',
      );

      // Verify state fingerprint changes meaningfully when jumping to a section
      assert.notEqual(computeStateFingerprint(topSnap), computeStateFingerprint(jumpedSnap));

      // Verify prompt payload surfaces ACTIVE SECTION, VIEWPORT TEXT, SECTIONS, and TASK CHECK
      const taskDesc = 'Find and summarize the definition of reliability and list its key components on the page.';
      const prompt = buildActionPromptPayload({
        taskDescription: taskDesc,
        condition: 'E2',
        persona: DEFAULT_PERSONAS[0],
        snapshot: jumpedSnap,
        history: [],
        stepNumber: 2,
        maxSteps: 10,
        progressWarning: 'Task-relevant content is ALREADY visible in "Definition".',
      });
      assert.ok(prompt.includes('ACTIVE SECTION (visible at current scroll position):'));
      assert.ok(prompt.includes('Definition (#definition) [IN VIEW]'));
      assert.ok(prompt.includes('VIEWPORT TEXT (currently visible on screen):'));
      assert.ok(prompt.includes('SECTIONS:'));
      assert.ok(prompt.includes('TASK CHECK: Requested=[definition, key components, summary]'));
      assert.ok(prompt.includes('LOOP WARNING:'));

      // Verify multi-part info retrieval succeeds when grounded in scrolled activeSection (even though bodyExcerpt starts at top!)
      const completeCheck = verifyInfoRetrievalEvidence({
        taskDescription: taskDesc,
        snapshot: {
          ...jumpedSnap,
          // Simulate bodyExcerpt truncated at top-of-document intro (the exact failure mode from exp_54fe05ada5181173!)
          bodyExcerpt: 'Introductory banner overview text about general handbook structure and reading order. '.repeat(12),
        },
        extractedDefinition:
          'Reliability is the measurable probability that a system performs its intended function consistently under specified operating conditions for a defined period of time.',
        identifiedKeyComponents: ['Availability', 'Fault tolerance', 'Recoverability', 'Consistency'],
        extractedSummary:
          'Reliability is the measurable probability a system performs consistently under operating conditions, composed of availability, fault tolerance, recoverability, and consistency.',
        supportingText:
          'Reliability is the measurable probability that a system performs its intended function consistently under specified operating conditions for a defined period of time.',
      });
      assert.equal(completeCheck.verified, true, `Expected complete verification, got missing: ${completeCheck.missingRequirements.join(', ')}`);
      assert.equal(completeCheck.record.identifiedKeyComponents.length, 4);

      // Verify missing components stays INCOMPLETE (never falsely marked complete!)
      const incompleteCheck = verifyInfoRetrievalEvidence({
        taskDescription: taskDesc,
        snapshot: {
          ...jumpedSnap,
          activeSection: {
            id: 'definition',
            heading: 'Definition',
            text: 'Reliability is the measurable probability that a system performs its intended function consistently under specified operating conditions for a defined period of time.',
            listItems: [],
            inViewport: true,
          },
          viewportText: 'Definition Reliability is the measurable probability that a system performs its intended function consistently under specified operating conditions.',
          bodyExcerpt: 'Introductory banner overview text.',
        },
        extractedDefinition:
          'Reliability is the measurable probability that a system performs its intended function consistently under specified operating conditions for a defined period of time.',
        identifiedKeyComponents: [],
        extractedSummary: 'Reliability measures consistent performance under operating conditions.',
      });
      assert.equal(incompleteCheck.verified, false, 'Must remain incomplete when key components are missing');
      assert.ok(incompleteCheck.missingRequirements.some((m) => m.includes('key components')));

      // Verify hidden text can NEVER verify an info-retrieval claim
      const hiddenAttempt = verifyInfoRetrievalEvidence({
        taskDescription: taskDesc,
        snapshot: jumpedSnap,
        extractedDefinition: 'Hidden secret draft definition that must never be extracted as visible evidence.',
        identifiedKeyComponents: ['Availability', 'Fault tolerance'],
        extractedSummary: 'Hidden secret draft definition for reliability handbook.',
        supportingText: 'Hidden secret draft definition that must never be extracted as visible evidence.',
      });
      assert.equal(hiddenAttempt.verified, false, 'Must reject hidden/non-visible content as evidence');

      // B. Universal check on University Portal & Government Policy page
      await page.setContent(`<!doctype html><html><head><title>State University Admissions</title></head><body><main><section id="eligibility"><h2>Eligibility Criteria</h2><p>Applicants must hold an accredited secondary diploma with a minimum 3.0 cumulative GPA and submit standardized test scores or a waiver request before the priority deadline.</p><ul><li>Official academic transcript</li><li>Personal statement essay</li><li>Two faculty recommendation letters</li></ul></section></main></body></html>`);
      const uniSnap = await capturePageSnapshot(page, { httpStatus: 200 });
      assert.equal(uniSnap.activeSection?.heading, 'Eligibility Criteria');
      assert.equal(uniSnap.activeSection?.listItems.length, 3);

      await page.setContent(`<!doctype html><html><head><title>Municipal Permit Guidelines</title></head><body><main><section id="fees"><h2>Fee Schedule</h2><p>Standard residential permit applications require a base filing fee of $125 plus inspection charges calculated by project square footage.</p></section></main></body></html>`);
      const govSnap = await capturePageSnapshot(page, { httpStatus: 200 });
      assert.equal(govSnap.activeSection?.heading, 'Fee Schedule');
      assert.ok(govSnap.activeSection?.text.includes('$125'));

      // C. Action loop detection tests (all universal scenarios)
      const mkAction = (actionNumber: number, actionType: 'scroll' | 'click' | 'search', targetElement: string, observation: string, inputValue?: string, pageUrl?: string) => ({
        actionNumber,
        actionType,
        targetElement,
        observation,
        inputValue,
        pageUrl: pageUrl || 'https://docs.example.org/handbook#definition',
        reasoningSummary: 'test',
        status: 'success' as const,
        timestamp: new Date().toISOString(),
      });

      // C1. Consecutive scrolling while target content is already visible warns at 2, halts at 4
      const warnScrollVisible = analyzeActionProgress({
        taskDescription: taskDesc,
        snapshot: jumpedSnap,
        history: [
          mkAction(1, 'click', 'Definition', 'Jumped to in-page section #definition (scroll 0→1200px).'),
          mkAction(2, 'scroll', 'Page down', 'Scrolled 1200→1850px (same section "Definition", viewport updated).'),
          mkAction(3, 'scroll', 'Page down', 'Scrolled 1850→2500px (same section "Definition", viewport updated).'),
        ],
      });
      assert.equal(warnScrollVisible.shouldWarn, true);
      assert.equal(warnScrollVisible.shouldHalt, false);
      assert.equal(warnScrollVisible.reasonKind, 'repeated_scroll_content_visible');

      const haltScrollVisible = analyzeActionProgress({
        taskDescription: taskDesc,
        snapshot: jumpedSnap,
        history: [
          mkAction(1, 'click', 'Definition', 'Jumped to in-page section #definition.'),
          mkAction(2, 'scroll', 'Page down', 'Scrolled 1200→1850px (same section "Definition").'),
          mkAction(3, 'scroll', 'Page down', 'Scrolled 1850→2500px (same section "Definition").'),
          mkAction(4, 'scroll', 'Page down', 'Scrolled 2500→3150px (same section "Definition").'),
          mkAction(5, 'scroll', 'Page down', 'Scrolled 3150→3800px (same section "Definition").'),
        ],
      });
      assert.equal(haltScrollVisible.shouldHalt, true);
      assert.equal(haltScrollVisible.reasonKind, 'repeated_scroll_content_visible');

      // C2. Legitimate single progressive scroll with new section heading is ALLOWED (no warn, no halt)
      const legitScroll = analyzeActionProgress({
        taskDescription: 'Browse product categories across the catalog',
        snapshot: { ...topSnap, scrollY: 650, scrollHeight: 3500 },
        history: [
          mkAction(1, 'scroll', 'Page down', 'Scrolled 0→650px. New section in view: "Audio Gear".'),
        ],
      });
      assert.equal(legitScroll.shouldWarn, false);
      assert.equal(legitScroll.shouldHalt, false);

      // C3. Repeated stalled scroll at bottom warns & halts safely
      const stalledScroll = analyzeActionProgress({
        taskDescription: taskDesc,
        snapshot: { ...jumpedSnap, scrollY: 2600, scrollHeight: 2800, viewportHeight: 720 },
        history: [
          mkAction(1, 'scroll', 'Page down', 'No new content revealed (scroll position unchanged at 2600/2800px).'),
          mkAction(2, 'scroll', 'Page down', 'No new content revealed (scroll position unchanged at 2600/2800px).'),
          mkAction(3, 'scroll', 'Page down', 'No new content revealed (scroll position unchanged at 2600/2800px).'),
        ],
      });
      assert.equal(stalledScroll.shouldHalt, true);
      assert.equal(stalledScroll.reasonKind, 'repeated_scroll_stalled');

      // C4. Repeated same-section anchor click & unchanged search & unchanged click
      const repeatedAnchor = analyzeActionProgress({
        taskDescription: taskDesc,
        snapshot: jumpedSnap,
        history: [
          mkAction(1, 'click', 'Definition', 'Jumped to in-page section #definition.'),
          mkAction(2, 'click', 'Definition', 'Jumped to in-page section #definition.'),
          mkAction(3, 'click', 'Definition', 'Jumped to in-page section #definition.'),
        ],
      });
      assert.equal(repeatedAnchor.shouldHalt, true);
      assert.equal(repeatedAnchor.reasonKind, 'repeated_same_anchor');

      const repeatedSearch = analyzeActionProgress({
        taskDescription: 'Search for admission deadline',
        snapshot: uniSnap,
        history: [
          mkAction(1, 'search', 'Search', 'Submitted', 'admission deadline', 'https://uni.example.edu/'),
          mkAction(2, 'search', 'Search', 'Submitted', 'admission deadline', 'https://uni.example.edu/'),
          mkAction(3, 'search', 'Search', 'Submitted', 'admission deadline', 'https://uni.example.edu/'),
        ],
      });
      assert.equal(repeatedSearch.shouldHalt, true);
      assert.equal(repeatedSearch.reasonKind, 'repeated_unchanged_search');

      const repeatedUnchangedClick = analyzeActionProgress({
        taskDescription: taskDesc,
        snapshot: govSnap,
        history: [
          mkAction(1, 'click', 'Details', 'URL unchanged after click'),
          mkAction(2, 'click', 'Details', 'URL unchanged after click'),
          mkAction(3, 'click', 'Details', 'URL unchanged after click'),
        ],
      });
      assert.equal(repeatedUnchangedClick.shouldHalt, true);
      assert.equal(repeatedUnchangedClick.reasonKind, 'repeated_unchanged_click');

      // D. Deterministic fallback stops honestly as Incomplete when activeSection is already visible instead of scrolling blindly
      const fbDecision = decideFallbackAction({
        taskDescription: taskDesc,
        condition: 'E2',
        persona: DEFAULT_PERSONAS[0],
        snapshot: {
          ...jumpedSnap,
          bodyExcerpt: 'Introductory banner overview text.',
        },
        history: [],
        observedProducts: [],
      });
      assert.equal(fbDecision.actionType, 'stop');
      assert.equal(fbDecision.taskAppearsComplete, false);
    } finally {
      await context.close();
      releaseBrowserInstance();
    }
  });

  it('54. Complex universal info retrieval: opening viewport, tables, expandable sections, multi-section/page memory, task planning, fallback & E1-E3/P1-P4 integrity', async () => {
    const acquired = await acquireBrowserInstance();
    const context = await acquired.browser.newContext({ viewport: { width: 1280, height: 720 } });
    const page = await context.newPage();
    try {
      // 1. Opening-viewport direct extraction (preserves exp_b17c75da88012a34 fast path)
      await page.setContent(`<!doctype html>
        <html>
          <head><title>Web Accessibility Guide</title></head>
          <body>
            <main>
              <h1>Web Accessibility</h1>
              <section id="intro">
                <h2>Introduction</h2>
                <p>Accessibility is the inclusive practice of ensuring websites and digital tools remain usable by people with diverse abilities and assistive technologies.</p>
                <ul>
                  <li>Perceivable: information is presented in ways users can perceive</li>
                  <li>Operable: interface controls work across keyboard and pointer input</li>
                </ul>
              </section>
            </main>
          </body>
        </html>`);
      const obsStart = Date.now();
      const openingSnap = await capturePageSnapshot(page, { httpStatus: 200 });
      const obsMs = Date.now() - obsStart;
      assert.ok(obsMs < 2000, `DOM observation should stay fast (got ${obsMs}ms)`);
      const openingTask = 'Find and summarize the definition of accessibility and list its key components.';
      const openingPlan = assessInfoTaskProgress({ taskDescription: openingTask, snapshot: openingSnap });
      assert.deepEqual(openingPlan.missingParts, [], `All opening-viewport parts should be ready immediately (missing=${openingPlan.missingParts.join(',')})`);
      assert.ok(openingPlan.planSummary.includes('extract directly with source quotes and stop'));

      // 2. HTML Tables + Hidden table exclusion + Expandable <details>/<summary> & aria-expanded controls
      await page.setContent(`<!doctype html>
        <html>
          <head><title>University Tuition & Deadlines</title></head>
          <body>
            <main>
              <section id="fees">
                <h2>Tuition Schedule</h2>
                <table>
                  <caption>Annual Tuition</caption>
                  <thead><tr><th>Program</th><th>Tuition</th><th>Priority Deadline</th></tr></thead>
                  <tbody>
                    <tr><td>Computer Science</td><td>$14,500</td><td>Jan 15</td></tr>
                    <tr><td>Data Science</td><td>$15,200</td><td>Feb 1</td></tr>
                    <tr style="display:none"><td>Secret Program</td><td>$99,999</td><td>Dec 31</td></tr>
                  </tbody>
                </table>
                <table hidden>
                  <thead><tr><th>Hidden</th></tr></thead>
                  <tbody><tr><td>Must never extract</td></tr></tbody>
                </table>
                <details>
                  <summary>Financial Aid Eligibility</summary>
                  <p>Students with minimum 3.0 GPA qualify for merit scholarships.</p>
                </details>
                <button type="button" aria-expanded="false">Show Campus Housing Details</button>
              </section>
            </main>
          </body>
        </html>`);
      const tableSnap = await capturePageSnapshot(page, { httpStatus: 200 });
      assert.equal(tableSnap.tables?.length, 1, 'Hidden table must be excluded');
      assert.equal(tableSnap.tables?.[0].caption, 'Annual Tuition');
      assert.deepEqual(tableSnap.tables?.[0].headers, ['Program', 'Tuition', 'Priority Deadline']);
      assert.equal(tableSnap.tables?.[0].rows.length, 2, 'display:none row must be excluded');
      assert.ok(!formatTableSummaryLine(tableSnap.tables![0]).includes('Secret Program'));
      assert.ok(tableSnap.activeSection?.text.includes('$14,500'), 'Table row facts must appear in activeSection.text');

      const collapsedSummary = tableSnap.interactiveElements.find((e) => e.tag === 'summary');
      assert.equal(collapsedSummary?.expanded, false, '<summary> inside closed <details> must be flagged expanded=false');
      const collapsedBtn = tableSnap.interactiveElements.find((e) => e.text.includes('Campus Housing'));
      assert.equal(collapsedBtn?.expanded, false, 'aria-expanded="false" control must be flagged expanded=false');

      // Expand the <details> control and confirm expanded=true and newly revealed text
      await page.locator('summary').click();
      const expandedSnap = await capturePageSnapshot(page, { httpStatus: 200 });
      assert.equal(expandedSnap.interactiveElements.find((e) => e.tag === 'summary')?.expanded, true);
      assert.ok(expandedSnap.bodyExcerpt.includes('merit scholarships'));

      // 3. Multi-section & multi-linked-page collected evidence memory + provenance verification
      const collected: CollectedInfoEntry[] = [];
      const page1DefSnap = {
        ...openingSnap,
        url: 'https://handbook.example.edu/accessibility#overview',
        activeSection: {
          id: 'overview',
          heading: 'Overview',
          text: 'Accessibility is the inclusive practice of ensuring websites and digital tools remain usable by people with diverse abilities and assistive technologies.',
          listItems: [],
          inViewport: true,
        },
        viewportText: 'Accessibility is the inclusive practice of ensuring websites and digital tools remain usable by people with diverse abilities and assistive technologies.',
        bodyExcerpt: 'Short intro only.',
      };
      const page2CompSnap = {
        ...tableSnap,
        url: 'https://handbook.example.edu/principles#pillars',
        activeSection: {
          id: 'pillars',
          heading: 'Key Pillars',
          text: 'Core principles guide accessible design and engineering across every user interface.',
          listItems: ['Perceivable', 'Operable', 'Understandable', 'Robust'],
          inViewport: true,
        },
        viewportText: 'Core principles guide accessible design and engineering.',
        bodyExcerpt: 'Unrelated page header text.',
      };

      assert.equal(recordCollectedInfoEntry(collected, page1DefSnap, openingTask), true);
      assert.equal(recordCollectedInfoEntry(collected, page2CompSnap, openingTask), true);
      // Duplicate non-improving visit must return false (no redundant growth)
      assert.equal(recordCollectedInfoEntry(collected, page2CompSnap, openingTask), false);
      assert.equal(collected.length, 2);

      // Multi-part task plan detects both parts are satisfied across collected + current evidence
      const multiPlan = assessInfoTaskProgress({
        taskDescription: openingTask,
        snapshot: page2CompSnap,
        collectedInfo: collected,
      });
      assert.deepEqual(multiPlan.missingParts, []);
      assert.equal(multiPlan.collectedEarlierCount, 2);

      // Multi-source verification passes using definition from Page 1 + components from Page 2
      const multiVerify = verifyInfoRetrievalEvidence({
        taskDescription: openingTask,
        snapshot: page2CompSnap,
        collectedInfo: collected,
        extractedDefinition:
          'Accessibility is the inclusive practice of ensuring websites and digital tools remain usable by people with diverse abilities and assistive technologies.',
        identifiedKeyComponents: ['Perceivable', 'Operable', 'Understandable', 'Robust'],
        extractedSummary:
          'Accessibility ensures digital tools are usable by people with diverse abilities, built around perceivable, operable, understandable, and robust pillars.',
        supportingText:
          'Accessibility is the inclusive practice of ensuring websites and digital tools remain usable by people with diverse abilities and assistive technologies.',
      });
      assert.equal(multiVerify.verified, true, `Multi-source verification failed: ${multiVerify.missingRequirements.join(', ')}`);
      assert.ok(multiVerify.verificationNote.includes('observed section(s)/page(s)'));

      // Missing/unverifiable detail remains Incomplete (never fabricated!)
      const unverifiedCheck = verifyInfoRetrievalEvidence({
        taskDescription: 'Find the annual tuition fees and admissions contact email.',
        snapshot: tableSnap,
        collectedInfo: [],
      });
      assert.equal(unverifiedCheck.verified, false);
      assert.ok(unverifiedCheck.missingRequirements.some((m) => m.includes('email')));

      // 4. Deterministic fallback verifies real table facts (tuition + deadline) without fabricating rich summaries
      const tableFallback = decideFallbackAction({
        taskDescription: 'Find the Computer Science tuition fee and priority deadline.',
        condition: 'E3',
        persona: DEFAULT_PERSONAS[2], // P3 impatient
        snapshot: tableSnap,
        history: [],
        observedProducts: [],
        collectedInfo: [],
      });
      assert.equal(tableFallback.executionMode, 'fallback');
      assert.equal(tableFallback.taskAppearsComplete, true);
      assert.ok(tableFallback.completionEvidence?.includes('$14,500'));

      // 5. Prompt preserves E1/E2/E3 & P1-P4 while surfacing TASK PLAN, VISIBLE TABLES, COLLECTED EVIDENCE, and [EXPANDABLE:collapsed]
      for (const cond of ['E1', 'E2', 'E3'] as const) {
        for (const persona of DEFAULT_PERSONAS) {
          const prompt = buildActionPromptPayload({
            taskDescription: 'Find the annual tuition fees and financial aid eligibility details.',
            condition: cond,
            persona,
            snapshot: tableSnap,
            history: [],
            stepNumber: 2,
            maxSteps: 10,
            collectedInfo: collected,
          });
          assert.ok(prompt.includes(`COND: ${cond}`));
          if (cond !== 'E1') assert.ok(prompt.includes(persona.code));
          assert.ok(prompt.includes('TASK PLAN:'));
          assert.ok(prompt.includes('VISIBLE TABLES:'));
          assert.ok(prompt.includes('COLLECTED EVIDENCE'));
          assert.ok(prompt.includes('[EXPANDABLE:collapsed]'));
        }
      }
    } finally {
      await context.close();
      releaseBrowserInstance();
    }
  });
});
