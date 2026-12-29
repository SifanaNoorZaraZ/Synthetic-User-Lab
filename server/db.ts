import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  DEFAULT_PERSONAS,
  EXPERIMENT_CONDITIONS,
  HEURISTICS,
  type AccessRestrictionInfo,
  type AccessRestrictionKind,
  type AnalyticsSummary,
  type ComparisonResponse,
  type DecisionSource,
  type ExecutionMode,
  type ExecutionTrace,
  type ExperimentAction,
  type ExperimentCondition,
  type ExperimentRecord,
  type ExperimentStatus,
  type HeuristicScore,
  type Persona,
  type ResearchReport,
  type TaskMismatchObservation,
  type UsabilityIssue,
} from '../shared/types.ts';
import { deriveCanonicalExecutionMetadata } from '../shared/executionMetadata.ts';

let dbInstance: DatabaseSync | null = null;
let shutdownHookInstalled = false;

export function getDbPath(): string {
  return process.env.DATABASE_PATH
    ? path.resolve(process.env.DATABASE_PATH)
    : path.resolve(process.cwd(), 'data', 'synthetic_user_lab.db');
}

function isSchemaCorruptionError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return /malformed database schema|database disk image is malformed|file is not a database|sqlite_corrupt|sqlite_notadb/i.test(
    msg,
  );
}

function configureConnection(db: DatabaseSync, isFileDb: boolean): void {
  db.exec('PRAGMA busy_timeout = 5000;');
  if (isFileDb) {
    db.exec('PRAGMA journal_mode = WAL;');
    db.exec('PRAGMA synchronous = NORMAL;');
    db.exec('PRAGMA wal_autocheckpoint = 100;');
  }
  db.exec('PRAGMA foreign_keys = ON;');
}

function verifySchemaReadable(db: DatabaseSync): void {
  const tables = [
    'experiments',
    'experiment_actions',
    'usability_issues',
    'heuristic_scores',
    'custom_personas',
    'reports',
  ];
  for (const tbl of tables) {
    db.prepare(`SELECT 1 FROM ${tbl} LIMIT 1`).all();
  }
}

function backupCorruptDatabaseFiles(dbPath: string): string {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const backupBase = `${dbPath}.corrupt-${stamp}.bak`;
  for (const suffix of ['', '-wal', '-shm']) {
    const src = `${dbPath}${suffix}`;
    if (fs.existsSync(src)) {
      fs.renameSync(src, `${backupBase}${suffix}`);
    }
  }
  return backupBase;
}

export function checkpointDb(mode: 'PASSIVE' | 'TRUNCATE' = 'PASSIVE'): void {
  if (!dbInstance) return;
  try {
    dbInstance.exec(`PRAGMA wal_checkpoint(${mode});`);
  } catch {
    // ignore on :memory: or read-only/closing handles
  }
}

export function closeDb(): void {
  if (!dbInstance) return;
  try {
    dbInstance.exec('PRAGMA wal_checkpoint(TRUNCATE);');
  } catch {
    // ignore
  }
  try {
    dbInstance.close();
  } catch {
    // ignore
  }
  dbInstance = null;
}

function installShutdownHook(): void {
  if (shutdownHookInstalled) return;
  shutdownHookInstalled = true;
  const onStop = () => closeDb();
  process.once('SIGINT', onStop);
  process.once('SIGTERM', onStop);
  process.once('beforeExit', onStop);
}

export function getDb(): DatabaseSync {
  if (dbInstance) return dbInstance;
  const dbPath = getDbPath();
  const isFileDb = dbPath !== ':memory:';
  if (isFileDb) {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  }

  let db: DatabaseSync | null = null;
  try {
    db = new DatabaseSync(dbPath);
    configureConnection(db, isFileDb);
    initSchema(db);
    verifySchemaReadable(db);
    if (isFileDb) {
      try {
        db.exec('PRAGMA wal_checkpoint(PASSIVE);');
      } catch {
        // non-fatal if another reader holds a snapshot
      }
    }
  } catch (err) {
    if (db) {
      try {
        db.close();
      } catch {
        // ignore
      }
      db = null;
    }
    if (!isFileDb || !isSchemaCorruptionError(err)) {
      throw err;
    }
    const backupPath = backupCorruptDatabaseFiles(dbPath);
    console.warn(
      `[db recovery] Detected malformed SQLite schema (${err instanceof Error ? err.message : String(err)}). Backed up existing files to ${backupPath} and initialized a clean schema.`,
    );
    db = new DatabaseSync(dbPath);
    configureConnection(db, isFileDb);
    initSchema(db);
    verifySchemaReadable(db);
  }

  dbInstance = db;
  if (isFileDb) installShutdownHook();
  return db;
}

export function resetDbForTesting(customPath = ':memory:'): DatabaseSync {
  if (dbInstance) {
    try {
      dbInstance.close();
    } catch {
      // ignore
    }
    dbInstance = null;
  }
  const db = new DatabaseSync(customPath);
  configureConnection(db, customPath !== ':memory:');
  initSchema(db);
  verifySchemaReadable(db);
  dbInstance = db;
  return db;
}

function initSchema(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS experiments (
      id TEXT PRIMARY KEY,
      browser_id TEXT NOT NULL,
      website_url TEXT NOT NULL,
      is_demo_target INTEGER NOT NULL DEFAULT 0,
      task_description TEXT NOT NULL,
      condition TEXT NOT NULL,
      persona_id TEXT NOT NULL,
      persona_snapshot_json TEXT NOT NULL,
      max_steps INTEGER NOT NULL,
      notes TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL,
      execution_mode TEXT NOT NULL,
      execution_mode_reason TEXT,
      ai_model TEXT NOT NULL,
      is_legacy_excluded INTEGER NOT NULL DEFAULT 0,
      completion_evidence TEXT,
      stop_reason TEXT,
      summary TEXT,
      started_at TEXT NOT NULL,
      completed_at TEXT,
      execution_time_ms INTEGER NOT NULL DEFAULT 0,
      task_completed INTEGER NOT NULL DEFAULT 0,
      action_success_rate REAL NOT NULL DEFAULT 0,
      total_actions INTEGER NOT NULL DEFAULT 0,
      successful_actions INTEGER NOT NULL DEFAULT 0,
      failed_actions INTEGER NOT NULL DEFAULT 0,
      retries INTEGER NOT NULL DEFAULT 0,
      usability_issue_count INTEGER NOT NULL DEFAULT 0,
      average_severity REAL NOT NULL DEFAULT 0,
      usability_score REAL NOT NULL DEFAULT 0,
      task_website_mismatch INTEGER NOT NULL DEFAULT 0,
      mismatch_reason TEXT,
      mismatch_evidence TEXT,
      mismatch_website_domain TEXT,
      mismatch_task_domain TEXT,
      access_restriction_kind TEXT,
      access_restriction_label TEXT,
      access_restriction_reason TEXT,
      access_restriction_evidence TEXT,
      access_restriction_http_status INTEGER,
      execution_trace_json TEXT,
      final_screenshot_ref TEXT
    );

    CREATE INDEX IF NOT EXISTS idx_experiments_browser_id ON experiments(browser_id, started_at DESC);
    CREATE INDEX IF NOT EXISTS idx_experiments_condition ON experiments(condition);
    CREATE INDEX IF NOT EXISTS idx_experiments_status ON experiments(status);

    CREATE TABLE IF NOT EXISTS experiment_actions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      experiment_id TEXT NOT NULL,
      action_number INTEGER NOT NULL,
      action_type TEXT NOT NULL,
      target_element TEXT NOT NULL,
      selector TEXT,
      input_value TEXT,
      reasoning_summary TEXT NOT NULL,
      observation TEXT,
      status TEXT NOT NULL,
      timestamp TEXT NOT NULL,
      page_url TEXT,
      page_title TEXT,
      screenshot_ref TEXT,
      error_details TEXT,
      duration_ms INTEGER DEFAULT 0,
      decision_source TEXT,
      model TEXT,
      api_status TEXT,
      api_latency_ms INTEGER,
      retry_count INTEGER DEFAULT 0,
      persona_instructions_sent INTEGER,
      persona_behavior_note TEXT,
      e3_constraint_note TEXT,
      FOREIGN KEY (experiment_id) REFERENCES experiments(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_actions_experiment_id ON experiment_actions(experiment_id, action_number ASC);

    CREATE TABLE IF NOT EXISTS usability_issues (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      experiment_id TEXT NOT NULL,
      issue_code TEXT NOT NULL,
      heuristic_id INTEGER NOT NULL,
      heuristic_category TEXT NOT NULL,
      issue_classification TEXT NOT NULL DEFAULT 'usability_defect',
      description TEXT NOT NULL,
      evidence TEXT NOT NULL,
      severity INTEGER NOT NULL,
      affected_element TEXT NOT NULL,
      user_impact TEXT NOT NULL,
      suggested_improvement TEXT NOT NULL,
      screenshot_ref TEXT,
      FOREIGN KEY (experiment_id) REFERENCES experiments(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_issues_experiment_id ON usability_issues(experiment_id);

    CREATE TABLE IF NOT EXISTS heuristic_scores (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      experiment_id TEXT NOT NULL,
      heuristic_id INTEGER NOT NULL,
      name TEXT NOT NULL,
      score REAL NOT NULL,
      issue_count INTEGER NOT NULL DEFAULT 0,
      max_severity INTEGER NOT NULL DEFAULT 0,
      notes TEXT NOT NULL,
      FOREIGN KEY (experiment_id) REFERENCES experiments(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_scores_experiment_id ON heuristic_scores(experiment_id, heuristic_id ASC);

    CREATE TABLE IF NOT EXISTS custom_personas (
      id TEXT PRIMARY KEY,
      browser_id TEXT NOT NULL,
      code TEXT NOT NULL,
      name TEXT NOT NULL,
      age INTEGER NOT NULL,
      experience TEXT NOT NULL,
      patience INTEGER NOT NULL,
      memory INTEGER NOT NULL,
      visual_ability INTEGER NOT NULL,
      language_fluency TEXT NOT NULL,
      behaviour TEXT NOT NULL,
      profile TEXT NOT NULL,
      cognitive_characteristics_json TEXT NOT NULL,
      interaction_preferences_json TEXT NOT NULL,
      behavioural_rules_json TEXT NOT NULL,
      decision_strategy TEXT NOT NULL,
      task_execution_strategy TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_custom_personas_browser_id ON custom_personas(browser_id);

    CREATE TABLE IF NOT EXISTS reports (
      experiment_id TEXT PRIMARY KEY,
      browser_id TEXT NOT NULL,
      generated_at TEXT NOT NULL,
      execution_mode TEXT NOT NULL,
      report_json TEXT NOT NULL,
      FOREIGN KEY (experiment_id) REFERENCES experiments(id) ON DELETE CASCADE
    );
  `);

  // Non-destructive column migrations for existing historical databases
  const ensureColumn = (table: string, column: string, definition: string) => {
    const cols = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
    if (!cols.some((c) => c.name === column)) {
      try {
        db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (!/duplicate column name/i.test(msg)) {
          throw err;
        }
      }
    }
  };
  ensureColumn('experiments', 'task_website_mismatch', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn('experiments', 'mismatch_reason', 'TEXT');
  ensureColumn('experiments', 'mismatch_evidence', 'TEXT');
  ensureColumn('experiments', 'mismatch_website_domain', 'TEXT');
  ensureColumn('experiments', 'mismatch_task_domain', 'TEXT');
  ensureColumn('experiments', 'access_restriction_kind', 'TEXT');
  ensureColumn('experiments', 'access_restriction_label', 'TEXT');
  ensureColumn('experiments', 'access_restriction_reason', 'TEXT');
  ensureColumn('experiments', 'access_restriction_evidence', 'TEXT');
  ensureColumn('experiments', 'access_restriction_http_status', 'INTEGER');
  ensureColumn('experiments', 'execution_trace_json', 'TEXT');
  ensureColumn('experiment_actions', 'decision_source', 'TEXT');
  ensureColumn('experiment_actions', 'model', 'TEXT');
  ensureColumn('experiment_actions', 'api_status', 'TEXT');
  ensureColumn('experiment_actions', 'api_latency_ms', 'INTEGER');
  ensureColumn('experiment_actions', 'retry_count', 'INTEGER DEFAULT 0');
  ensureColumn('experiment_actions', 'persona_instructions_sent', 'INTEGER');
  ensureColumn('experiment_actions', 'persona_behavior_note', 'TEXT');
  ensureColumn('experiment_actions', 'e3_constraint_note', 'TEXT');
  ensureColumn('usability_issues', 'issue_classification', "TEXT NOT NULL DEFAULT 'usability_defect'");
  ensureColumn('usability_issues', 'screenshot_ref', 'TEXT');
}

function safeJsonParse<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function listPersonas(browserId: string): Persona[] {
  const db = getDb();
  const rows = db
    .prepare('SELECT * FROM custom_personas WHERE browser_id = ? ORDER BY created_at DESC')
    .all(browserId) as Array<Record<string, unknown>>;

  const custom: Persona[] = rows.map((r) => ({
    id: String(r.id),
    code: String(r.code),
    name: String(r.name),
    age: Number(r.age),
    experience: String(r.experience),
    patience: Number(r.patience),
    memory: Number(r.memory),
    visualAbility: Number(r.visual_ability),
    languageFluency: String(r.language_fluency),
    behaviour: String(r.behaviour),
    profile: String(r.profile),
    cognitiveCharacteristics: safeJsonParse<string[]>(String(r.cognitive_characteristics_json), []),
    interactionPreferences: safeJsonParse<string[]>(String(r.interaction_preferences_json), []),
    behaviouralRules: safeJsonParse<string[]>(String(r.behavioural_rules_json), []),
    decisionStrategy: String(r.decision_strategy),
    taskExecutionStrategy: String(r.task_execution_strategy),
    isCustom: true,
    createdAt: String(r.created_at),
  }));

  return [...DEFAULT_PERSONAS, ...custom];
}

export function getPersonaById(browserId: string, personaId: string): Persona | null {
  const all = listPersonas(browserId);
  return all.find((p) => p.id.toLowerCase() === personaId.toLowerCase()) || null;
}

export function createCustomPersona(browserId: string, persona: Persona): Persona {
  const db = getDb();
  const createdAt = new Date().toISOString();
  db.prepare(`
    INSERT INTO custom_personas (
      id, browser_id, code, name, age, experience, patience, memory, visual_ability,
      language_fluency, behaviour, profile, cognitive_characteristics_json,
      interaction_preferences_json, behavioural_rules_json, decision_strategy,
      task_execution_strategy, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    persona.id,
    browserId,
    persona.code,
    persona.name,
    persona.age,
    persona.experience,
    persona.patience,
    persona.memory,
    persona.visualAbility,
    persona.languageFluency,
    persona.behaviour,
    persona.profile,
    JSON.stringify(persona.cognitiveCharacteristics),
    JSON.stringify(persona.interactionPreferences),
    JSON.stringify(persona.behaviouralRules),
    persona.decisionStrategy,
    persona.taskExecutionStrategy,
    createdAt,
  );
  return { ...persona, isCustom: true, createdAt };
}

export function deleteCustomPersona(browserId: string, personaId: string): boolean {
  const db = getDb();
  const info = db
    .prepare('DELETE FROM custom_personas WHERE id = ? AND browser_id = ?')
    .run(personaId, browserId);
  return Number(info.changes) > 0;
}

export function insertExperimentSkeleton(exp: {
  id: string;
  browserId: string;
  websiteUrl: string;
  isDemoTarget: boolean;
  taskDescription: string;
  condition: ExperimentCondition;
  personaId: string;
  personaSnapshot: Persona;
  maxSteps: number;
  notes: string;
  status: ExperimentStatus;
  executionMode: ExecutionMode;
  executionModeReason?: string | null;
  aiModel: string;
  startedAt: string;
}): void {
  const db = getDb();
  db.prepare(`
    INSERT INTO experiments (
      id, browser_id, website_url, is_demo_target, task_description, condition,
      persona_id, persona_snapshot_json, max_steps, notes, status,
      execution_mode, execution_mode_reason, ai_model, is_legacy_excluded, started_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)
  `).run(
    exp.id,
    exp.browserId,
    exp.websiteUrl,
    exp.isDemoTarget ? 1 : 0,
    exp.taskDescription,
    exp.condition,
    exp.personaId,
    JSON.stringify(exp.personaSnapshot),
    exp.maxSteps,
    exp.notes,
    exp.status,
    exp.executionMode,
    exp.executionModeReason ?? null,
    exp.aiModel,
    exp.startedAt,
  );
}

export function appendExperimentAction(experimentId: string, action: ExperimentAction): void {
  const db = getDb();
  db.prepare(`
    INSERT INTO experiment_actions (
      experiment_id, action_number, action_type, target_element, selector, input_value,
      reasoning_summary, observation, status, decision_source, timestamp, page_url, page_title,
      screenshot_ref, error_details, duration_ms,
      model, api_status, api_latency_ms, retry_count,
      persona_instructions_sent, persona_behavior_note, e3_constraint_note
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    experimentId,
    action.actionNumber,
    action.actionType,
    action.targetElement,
    action.selector ?? null,
    action.inputValue ?? null,
    action.reasoningSummary,
    action.observation ?? null,
    action.status,
    action.decisionSource ?? null,
    action.timestamp,
    action.pageUrl ?? null,
    action.pageTitle ?? null,
    action.screenshotRef ?? null,
    action.errorDetails ?? null,
    action.durationMs ?? 0,
    action.model ?? null,
    action.apiStatus ?? null,
    action.apiLatencyMs ?? null,
    action.retryCount ?? 0,
    action.personaInstructionsSent == null ? null : action.personaInstructionsSent ? 1 : 0,
    action.personaBehaviorNote ?? null,
    action.e3ConstraintNote ?? null,
  );
}

export function updateExperimentProgress(
  experimentId: string,
  updates: {
    status?: ExperimentStatus;
    executionMode?: ExecutionMode;
    executionModeReason?: string | null;
    totalActions?: number;
    successfulActions?: number;
    failedActions?: number;
    retries?: number;
    actionSuccessRate?: number;
    executionTimeMs?: number;
    finalScreenshotRef?: string | null;
    executionTrace?: ExecutionTrace | null;
  },
): void {
  const db = getDb();
  const fields: string[] = [];
  const values: Array<string | number | null> = [];
  if (updates.status !== undefined) {
    fields.push('status = ?');
    values.push(updates.status);
  }
  if (updates.executionMode !== undefined) {
    fields.push('execution_mode = ?');
    values.push(updates.executionMode);
  }
  if (updates.executionModeReason !== undefined) {
    fields.push('execution_mode_reason = ?');
    values.push(updates.executionModeReason);
  }
  if (updates.totalActions !== undefined) {
    fields.push('total_actions = ?');
    values.push(updates.totalActions);
  }
  if (updates.successfulActions !== undefined) {
    fields.push('successful_actions = ?');
    values.push(updates.successfulActions);
  }
  if (updates.failedActions !== undefined) {
    fields.push('failed_actions = ?');
    values.push(updates.failedActions);
  }
  if (updates.retries !== undefined) {
    fields.push('retries = ?');
    values.push(updates.retries);
  }
  if (updates.actionSuccessRate !== undefined) {
    fields.push('action_success_rate = ?');
    values.push(updates.actionSuccessRate);
  }
  if (updates.executionTimeMs !== undefined) {
    fields.push('execution_time_ms = ?');
    values.push(updates.executionTimeMs);
  }
  if (updates.finalScreenshotRef !== undefined) {
    fields.push('final_screenshot_ref = ?');
    values.push(updates.finalScreenshotRef);
  }
  if (updates.executionTrace !== undefined) {
    fields.push('execution_trace_json = ?');
    values.push(updates.executionTrace ? JSON.stringify(updates.executionTrace) : null);
  }
  if (!fields.length) return;
  values.push(experimentId);
  db.prepare(`UPDATE experiments SET ${fields.join(', ')} WHERE id = ?`).run(...values);
}

export function reconcileOrphanedExperiment(browserId: string, experimentId: string): boolean {
  const db = getDb();
  const now = new Date().toISOString();
  const info = db
    .prepare(
      `UPDATE experiments
       SET status = 'stopped',
           stop_reason = COALESCE(stop_reason, 'Stopped because no active browser session remained (orphaned run reconciled).'),
           completed_at = COALESCE(completed_at, ?)
       WHERE id = ? AND browser_id = ? AND status IN ('running', 'queued')`,
    )
    .run(now, experimentId, browserId);
  return Number(info.changes) > 0;
}

export function reconcileStaleRunningExperimentsOnStartup(): number {
  const db = getDb();
  const now = new Date().toISOString();
  const reason = 'Stopped automatically on server restart before this experiment finished; no results were fabricated.';
  const info = db
    .prepare(
      `UPDATE experiments
       SET status = 'stopped',
           stop_reason = COALESCE(stop_reason, ?),
           summary = COALESCE(summary, ?),
           completed_at = COALESCE(completed_at, ?)
       WHERE status IN ('running', 'queued')`,
    )
    .run(reason, reason, now);
  return Number(info.changes);
}

export function finalizeExperiment(params: {
  experimentId: string;
  status: ExperimentStatus;
  executionMode: ExecutionMode;
  executionModeReason?: string | null;
  completionEvidence: string | null;
  stopReason: string | null;
  summary: string | null;
  taskMismatch?: TaskMismatchObservation | null;
  accessRestriction?: AccessRestrictionInfo | null;
  executionTrace?: ExecutionTrace | null;
  completedAt: string;
  executionTimeMs: number;
  taskCompleted: boolean;
  totalActions: number;
  successfulActions: number;
  failedActions: number;
  retries: number;
  actionSuccessRate: number;
  issues: UsabilityIssue[];
  heuristicScores: HeuristicScore[];
  finalScreenshotRef?: string | null;
}): void {
  const db = getDb();
  // Strictly exclude task-domain mismatches from website usability defect counts & average severity
  const genuineIssues = params.issues.filter((i) => i.classification !== 'task_website_mismatch');
  const issueCount = genuineIssues.length;
  const averageSeverity =
    issueCount > 0
      ? Number((genuineIssues.reduce((acc, i) => acc + i.severity, 0) / issueCount).toFixed(2))
      : 0;
  const isUnscoredBlocked = Boolean(params.accessRestriction) && issueCount === 0;
  const usabilityScore = isUnscoredBlocked
    ? 0
    : params.heuristicScores.length > 0
      ? Number(
          (
            params.heuristicScores.reduce((acc, s) => acc + s.score, 0) /
            params.heuristicScores.length
          ).toFixed(1),
        )
      : 0;
  const mismatch = params.taskMismatch?.detected ? params.taskMismatch : null;
  const restriction = params.accessRestriction || null;

  db.exec('BEGIN');
  try {
    db.prepare(`
      UPDATE experiments SET
        status = ?,
        execution_mode = ?,
        execution_mode_reason = ?,
        completion_evidence = ?,
        stop_reason = ?,
        summary = ?,
        completed_at = ?,
        execution_time_ms = ?,
        task_completed = ?,
        total_actions = ?,
        successful_actions = ?,
        failed_actions = ?,
        retries = ?,
        action_success_rate = ?,
        usability_issue_count = ?,
        average_severity = ?,
        usability_score = ?,
        task_website_mismatch = ?,
        mismatch_reason = ?,
        mismatch_evidence = ?,
        mismatch_website_domain = ?,
        mismatch_task_domain = ?,
        access_restriction_kind = ?,
        access_restriction_label = ?,
        access_restriction_reason = ?,
        access_restriction_evidence = ?,
        access_restriction_http_status = ?,
        execution_trace_json = ?,
        final_screenshot_ref = COALESCE(?, final_screenshot_ref)
      WHERE id = ?
    `).run(
      params.status,
      params.executionMode,
      params.executionModeReason ?? null,
      params.completionEvidence,
      params.stopReason,
      params.summary,
      params.completedAt,
      params.executionTimeMs,
      params.taskCompleted ? 1 : 0,
      params.totalActions,
      params.successfulActions,
      params.failedActions,
      params.retries,
      params.actionSuccessRate,
      issueCount,
      averageSeverity,
      usabilityScore,
      mismatch ? 1 : 0,
      mismatch ? mismatch.reason : null,
      mismatch ? mismatch.evidence : null,
      mismatch?.websiteDomainType ?? null,
      mismatch?.requestedTaskDomain ?? null,
      restriction?.kind ?? null,
      restriction?.label ?? null,
      restriction?.reason ?? null,
      restriction?.evidence ?? null,
      restriction?.httpStatus ?? null,
      params.executionTrace ? JSON.stringify(params.executionTrace) : null,
      params.finalScreenshotRef ?? null,
      params.experimentId,
    );

    db.prepare('DELETE FROM usability_issues WHERE experiment_id = ?').run(params.experimentId);
    const insertIssue = db.prepare(`
      INSERT INTO usability_issues (
        experiment_id, issue_code, heuristic_id, heuristic_category, issue_classification, description,
        evidence, severity, affected_element, user_impact, suggested_improvement, screenshot_ref
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    for (const issue of params.issues) {
      insertIssue.run(
        params.experimentId,
        issue.issueCode,
        issue.heuristicId,
        issue.heuristicCategory,
        issue.classification || 'usability_defect',
        issue.description,
        issue.evidence,
        issue.severity,
        issue.affectedElement,
        issue.userImpact,
        issue.suggestedImprovement,
        issue.screenshotRef ?? null,
      );
    }

    db.prepare('DELETE FROM heuristic_scores WHERE experiment_id = ?').run(params.experimentId);
    const insertScore = db.prepare(`
      INSERT INTO heuristic_scores (
        experiment_id, heuristic_id, name, score, issue_count, max_severity, notes
      ) VALUES (?, ?, ?, ?, ?, ?, ?)
    `);
    for (const score of params.heuristicScores) {
      insertScore.run(
        params.experimentId,
        score.heuristicId,
        score.name,
        score.score,
        score.issueCount,
        score.maxSeverity,
        score.notes,
      );
    }

    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

function mapExperimentRow(row: Record<string, unknown>, includeDetails: boolean): ExperimentRecord {
  const db = getDb();
  const id = String(row.id);
  const personaSnapshot = safeJsonParse<Persona>(
    String(row.persona_snapshot_json),
    DEFAULT_PERSONAS[0],
  );
  const taskCompleted = Number(row.task_completed) === 1;

  let actions: ExperimentAction[] = [];
  let issues: UsabilityIssue[] = [];
  let heuristicScores: HeuristicScore[] = [];

  if (includeDetails) {
    const actionRows = db
      .prepare('SELECT * FROM experiment_actions WHERE experiment_id = ? ORDER BY action_number ASC')
      .all(id) as Array<Record<string, unknown>>;
    actions = actionRows.map((a) => ({
      id: Number(a.id),
      experimentId: String(a.experiment_id),
      actionNumber: Number(a.action_number),
      actionType: String(a.action_type) as ExperimentAction['actionType'],
      targetElement: String(a.target_element),
      selector: a.selector ? String(a.selector) : undefined,
      inputValue: a.input_value ? String(a.input_value) : undefined,
      reasoningSummary: String(a.reasoning_summary),
      observation: a.observation ? String(a.observation) : undefined,
      status: String(a.status) as ExperimentAction['status'],
      decisionSource: a.decision_source ? (String(a.decision_source) as DecisionSource) : undefined,
      timestamp: String(a.timestamp),
      pageUrl: a.page_url ? String(a.page_url) : undefined,
      pageTitle: a.page_title ? String(a.page_title) : undefined,
      screenshotRef: a.screenshot_ref ? String(a.screenshot_ref) : null,
      errorDetails: a.error_details ? String(a.error_details) : null,
      durationMs: Number(a.duration_ms ?? 0),
      model: a.model ? String(a.model) : null,
      apiStatus: a.api_status ? (String(a.api_status) as ExperimentAction['apiStatus']) : null,
      apiLatencyMs: a.api_latency_ms != null ? Number(a.api_latency_ms) : null,
      retryCount: a.retry_count != null ? Number(a.retry_count) : 0,
      personaInstructionsSent:
        a.persona_instructions_sent == null ? null : Number(a.persona_instructions_sent) === 1,
      personaBehaviorNote: a.persona_behavior_note ? String(a.persona_behavior_note) : null,
      e3ConstraintNote: a.e3_constraint_note ? String(a.e3_constraint_note) : null,
    }));

    const issueRows = db
      .prepare('SELECT * FROM usability_issues WHERE experiment_id = ? ORDER BY severity DESC, id ASC')
      .all(id) as Array<Record<string, unknown>>;
    issues = issueRows.map((i) => ({
      id: Number(i.id),
      experimentId: String(i.experiment_id),
      issueCode: String(i.issue_code),
      heuristicId: Number(i.heuristic_id),
      heuristicCategory: String(i.heuristic_category),
      classification: (i.issue_classification === 'task_website_mismatch'
        ? 'task_website_mismatch'
        : 'usability_defect') as UsabilityIssue['classification'],
      description: String(i.description),
      evidence: String(i.evidence),
      severity: Number(i.severity) as UsabilityIssue['severity'],
      affectedElement: String(i.affected_element),
      userImpact: String(i.user_impact),
      suggestedImprovement: String(i.suggested_improvement),
      screenshotRef: i.screenshot_ref ? String(i.screenshot_ref) : null,
    }));

    const scoreRows = db
      .prepare('SELECT * FROM heuristic_scores WHERE experiment_id = ? ORDER BY heuristic_id ASC')
      .all(id) as Array<Record<string, unknown>>;
    heuristicScores = scoreRows.map((s) => ({
      heuristicId: Number(s.heuristic_id),
      name: String(s.name),
      score: Number(s.score),
      issueCount: Number(s.issue_count),
      maxSeverity: Number(s.max_severity),
      notes: String(s.notes),
    }));
  }

  const mismatchDetected = Number(row.task_website_mismatch ?? 0) === 1;
  const taskMismatch: TaskMismatchObservation | null = mismatchDetected
    ? {
        detected: true,
        classification: 'Task-Website Mismatch',
        reason: String(row.mismatch_reason || 'The assigned task falls outside the target website’s domain.'),
        evidence: String(row.mismatch_evidence || 'Observed during autonomous browser evaluation.'),
        websiteDomainType: row.mismatch_website_domain ? String(row.mismatch_website_domain) : undefined,
        requestedTaskDomain: row.mismatch_task_domain ? String(row.mismatch_task_domain) : undefined,
      }
    : null;
  const excludedMismatchCount = mismatchDetected
    ? 1 + issues.filter((i) => i.classification === 'task_website_mismatch').length
    : issues.filter((i) => i.classification === 'task_website_mismatch').length;

  const accessRestriction: AccessRestrictionInfo | null = row.access_restriction_kind
    ? {
        kind: String(row.access_restriction_kind) as AccessRestrictionKind,
        label: String(row.access_restriction_label || 'Access Restriction'),
        reason: String(row.access_restriction_reason || 'Target website restricted automated access.'),
        evidence: String(row.access_restriction_evidence || ''),
        httpStatus: row.access_restriction_http_status != null ? Number(row.access_restriction_http_status) : null,
      }
    : null;

  const record: ExperimentRecord = {
    id,
    browserId: String(row.browser_id),
    websiteUrl: String(row.website_url),
    isDemoTarget: Number(row.is_demo_target) === 1,
    taskDescription: String(row.task_description),
    condition: String(row.condition) as ExperimentCondition,
    personaId: String(row.persona_id),
    personaSnapshot,
    maxSteps: Number(row.max_steps),
    notes: String(row.notes ?? ''),
    status: String(row.status) as ExperimentStatus,
    executionMode: String(row.execution_mode) as ExecutionMode,
    executionModeReason: row.execution_mode_reason ? String(row.execution_mode_reason) : null,
    aiModel: String(row.ai_model),
    isLegacyExcluded: Number(row.is_legacy_excluded) === 1,
    completionEvidence: row.completion_evidence ? String(row.completion_evidence) : null,
    stopReason: row.stop_reason ? String(row.stop_reason) : null,
    summary: row.summary ? String(row.summary) : null,
    taskMismatch,
    accessRestriction,
    executionTrace: row.execution_trace_json
      ? safeJsonParse<ExecutionTrace | null>(String(row.execution_trace_json), null)
      : null,
    startedAt: String(row.started_at),
    completedAt: row.completed_at ? String(row.completed_at) : null,
    finalScreenshotRef: row.final_screenshot_ref ? String(row.final_screenshot_ref) : null,
    metrics: {
      taskCompleted,
      taskCompletionRate: taskCompleted ? 100 : 0,
      actionSuccessRate: Number(row.action_success_rate ?? 0),
      totalActions: Number(row.total_actions ?? 0),
      successfulActions: Number(row.successful_actions ?? 0),
      failedActions: Number(row.failed_actions ?? 0),
      retries: Number(row.retries ?? 0),
      executionTimeMs: Number(row.execution_time_ms ?? 0),
      usabilityIssueCount: Number(row.usability_issue_count ?? 0),
      averageSeverity: Number(row.average_severity ?? 0),
      usabilityScore: Number(row.usability_score ?? 0),
      taskMismatchDetected: mismatchDetected,
      excludedMismatchCount,
    },
    actions,
    issues,
    heuristicScores,
  };
  const canonical = deriveCanonicalExecutionMetadata(record);
  record.executionMode = canonical.executionMode;
  record.canonical = canonical;
  return record;
}

export function getExperimentById(browserId: string, experimentId: string): ExperimentRecord | null {
  const db = getDb();
  const row = db
    .prepare('SELECT * FROM experiments WHERE id = ? AND browser_id = ?')
    .get(experimentId, browserId) as Record<string, unknown> | undefined;
  if (!row) return null;
  return mapExperimentRow(row, true);
}

export function deleteExperiment(browserId: string, experimentId: string): boolean {
  const db = getDb();
  const info = db
    .prepare('DELETE FROM experiments WHERE id = ? AND browser_id = ?')
    .run(experimentId, browserId);
  return Number(info.changes) > 0;
}

export interface HistoryFilters {
  search?: string;
  condition?: string;
  personaId?: string;
  status?: string;
  dateFrom?: string;
  dateTo?: string;
  includeDetails?: boolean;
}

export function listExperiments(browserId: string, filters: HistoryFilters = {}): ExperimentRecord[] {
  const db = getDb();
  const clauses: string[] = ['browser_id = ?'];
  const params: Array<string | number> = [browserId];

  if (filters.condition && ['E1', 'E2', 'E3'].includes(filters.condition)) {
    clauses.push('condition = ?');
    params.push(filters.condition);
  }
  if (filters.personaId && filters.personaId !== 'all') {
    clauses.push('LOWER(persona_id) = ?');
    params.push(filters.personaId.toLowerCase());
  }
  if (filters.status && filters.status !== 'all') {
    clauses.push('status = ?');
    params.push(filters.status);
  }
  if (filters.dateFrom) {
    clauses.push('started_at >= ?');
    params.push(filters.dateFrom);
  }
  if (filters.dateTo) {
    clauses.push('started_at <= ?');
    params.push(`${filters.dateTo}T23:59:59.999Z`);
  }
  if (filters.search && filters.search.trim()) {
    const q = `%${filters.search.trim().toLowerCase()}%`;
    clauses.push('(LOWER(website_url) LIKE ? OR LOWER(task_description) LIKE ? OR LOWER(id) LIKE ? OR LOWER(notes) LIKE ?)');
    params.push(q, q, q, q);
  }

  const rows = db
    .prepare(`SELECT * FROM experiments WHERE ${clauses.join(' AND ')} ORDER BY started_at DESC LIMIT 200`)
    .all(...params) as Array<Record<string, unknown>>;

  return rows.map((r) => mapExperimentRow(r, Boolean(filters.includeDetails)));
}

export function saveReport(browserId: string, report: ResearchReport): void {
  const db = getDb();
  db.prepare(`
    INSERT INTO reports (experiment_id, browser_id, generated_at, execution_mode, report_json)
    VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(experiment_id) DO UPDATE SET
      generated_at = excluded.generated_at,
      execution_mode = excluded.execution_mode,
      report_json = excluded.report_json
  `).run(report.experimentId, browserId, report.generatedAt, report.executionMode, JSON.stringify(report));
}

export function getSavedReport(browserId: string, experimentId: string): ResearchReport | null {
  const db = getDb();
  const row = db
    .prepare('SELECT report_json FROM reports WHERE experiment_id = ? AND browser_id = ?')
    .get(experimentId, browserId) as { report_json: string } | undefined;
  if (!row) return null;
  return safeJsonParse<ResearchReport | null>(row.report_json, null);
}

export function computeAnalyticsSummary(browserId: string): AnalyticsSummary {
  const db = getDb();
  const allRows = listExperiments(browserId, { includeDetails: false });
  const legacyExcludedRuns = allRows.filter((e) => e.isLegacyExcluded).length;
  const activeRows = allRows.filter((e) => !e.isLegacyExcluded);

  const totalRuns = activeRows.length;
  const canonicalOf = (e: ExperimentRecord) => e.canonical || deriveCanonicalExecutionMetadata(e);
  const realAiRuns = activeRows.filter((e) => canonicalOf(e).executionMode === 'gemini').length;
  const hybridRuns = activeRows.filter((e) => canonicalOf(e).executionMode === 'hybrid').length;
  const fallbackRuns = activeRows.filter((e) => canonicalOf(e).executionMode === 'fallback').length;
  const eligibleRuns = activeRows.filter((e) => canonicalOf(e).researchEligibility === 'eligible').length;
  const ineligibleRuns = activeRows.filter((e) => canonicalOf(e).researchEligibility === 'ineligible').length;
  const needsReviewRuns = activeRows.filter((e) => canonicalOf(e).researchEligibility === 'needs_review').length;
  const geminiEvalRuns = activeRows.filter((e) => canonicalOf(e).evaluationSource === 'gemini').length;
  const fallbackEvalRuns = activeRows.filter((e) => canonicalOf(e).evaluationSource === 'fallback').length;
  const unavailableEvalRuns = activeRows.filter((e) => canonicalOf(e).evaluationSource !== 'gemini' && canonicalOf(e).evaluationSource !== 'fallback').length;
  const completedRuns = activeRows.filter((e) => e.status === 'completed').length;
  const unverifiedRuns = activeRows.filter((e) => e.status === 'unverified').length;
  const incompleteRuns = activeRows.filter((e) => e.status === 'incomplete').length;
  const blockedRuns = activeRows.filter((e) => e.status === 'blocked').length;
  const accessRestrictedRuns = activeRows.filter((e) => Boolean(e.accessRestriction)).length;
  const failedRuns = activeRows.filter((e) => e.status === 'failed').length;
  const timedOutRuns = activeRows.filter((e) => e.status === 'timed_out').length;
  const stoppedRuns = activeRows.filter((e) => e.status === 'stopped').length;

  const finishedRows = activeRows.filter((e) => e.status !== 'queued' && e.status !== 'running');
  const taskMismatchRuns = finishedRows.filter((e) => Boolean(e.taskMismatch?.detected)).length;
  const taskFailureRuns = finishedRows.filter(
    (e) => e.status !== 'completed' && !e.taskMismatch?.detected && !e.accessRestriction,
  ).length;
  const actionRows = finishedRows.filter((e) => e.metrics.totalActions > 0);
  const averageActionSuccessRate = actionRows.length
    ? Number(
        (
          actionRows.reduce((sum, e) => sum + e.metrics.actionSuccessRate, 0) / actionRows.length
        ).toFixed(1),
      )
    : 0;

  // Exclude both mismatch-only runs and unobservable access-restricted runs from average website usability score
  const isScoreEligible = (e: ExperimentRecord) =>
    e.metrics.usabilityScore > 0 &&
    (!e.taskMismatch?.detected || e.metrics.usabilityIssueCount > 0) &&
    (!e.accessRestriction || e.metrics.usabilityIssueCount > 0);
  const scoredRows = finishedRows.filter(isScoreEligible);
  const averageUsabilityScore = scoredRows.length
    ? Number(
        (
          scoredRows.reduce((sum, e) => sum + e.metrics.usabilityScore, 0) / scoredRows.length
        ).toFixed(1),
      )
    : 0;

  const issueRows = db
    .prepare(`
      SELECT ui.heuristic_id, ui.heuristic_category, ui.description, ui.severity
      FROM usability_issues ui
      INNER JOIN experiments e ON e.id = ui.experiment_id
      WHERE e.browser_id = ? AND e.is_legacy_excluded = 0
        AND COALESCE(ui.issue_classification, 'usability_defect') = 'usability_defect'
    `)
    .all(browserId) as Array<{
    heuristic_id: number;
    heuristic_category: string;
    description: string;
    severity: number;
  }>;

  const mismatchIssueCountRow = db
    .prepare(`
      SELECT COUNT(*) as cnt
      FROM usability_issues ui
      INNER JOIN experiments e ON e.id = ui.experiment_id
      WHERE e.browser_id = ? AND e.is_legacy_excluded = 0
        AND ui.issue_classification = 'task_website_mismatch'
    `)
    .get(browserId) as { cnt: number };

  const excludedMismatchObservations = taskMismatchRuns + Number(mismatchIssueCountRow?.cnt ?? 0);
  const totalDetectedIssues = issueRows.length;
  const activePersonasCount = listPersonas(browserId).length;

  const outcomeDistribution = [
    { name: 'Completed', value: completedRuns, key: 'completed' },
    { name: 'Unverified', value: unverifiedRuns, key: 'unverified' },
    { name: 'Task-Website Mismatch', value: taskMismatchRuns, key: 'task_mismatch' },
    {
      name: 'Incomplete (Task)',
      value: finishedRows.filter((e) => e.status === 'incomplete' && !e.taskMismatch?.detected).length,
      key: 'incomplete',
    },
    {
      name: 'Blocked (Access / Gate)',
      value: finishedRows.filter((e) => e.status === 'blocked' && !e.taskMismatch?.detected).length,
      key: 'blocked',
    },
    {
      name: 'Failed',
      value: finishedRows.filter((e) => e.status === 'failed' && !e.taskMismatch?.detected).length,
      key: 'failed',
    },
    {
      name: 'Timed Out',
      value: finishedRows.filter((e) => e.status === 'timed_out' && !e.taskMismatch?.detected).length,
      key: 'timed_out',
    },
    {
      name: 'Stopped',
      value: finishedRows.filter((e) => e.status === 'stopped' && !e.taskMismatch?.detected).length,
      key: 'stopped',
    },
  ].filter((d) => d.value > 0);

  const executionModeDistribution = [
    { name: 'Gemini AI', value: realAiRuns, key: 'gemini' },
    { name: 'Hybrid Gemini + Fallback', value: hybridRuns, key: 'hybrid' },
    { name: 'Deterministic Fallback', value: fallbackRuns, key: 'fallback' },
  ].filter((d) => d.value > 0);

  const conditionComparison = (['E1', 'E2', 'E3'] as ExperimentCondition[]).map((cond) => {
    const group = finishedRows.filter((e) => e.condition === cond);
    const runs = group.length;
    const mismatchRuns = group.filter((e) => Boolean(e.taskMismatch?.detected)).length;
    const blockedCount = group.filter((e) => e.status === 'blocked' || Boolean(e.accessRestriction)).length;
    const comp = group.filter((e) => e.status === 'completed').length;
    const avgAction = runs
      ? Number((group.reduce((s, e) => s + e.metrics.actionSuccessRate, 0) / runs).toFixed(1))
      : 0;
    const scored = group.filter(isScoreEligible);
    const avgUsability = scored.length
      ? Number((scored.reduce((s, e) => s + e.metrics.usabilityScore, 0) / scored.length).toFixed(1))
      : 0;
    const avgIssues = runs
      ? Number((group.reduce((s, e) => s + e.metrics.usabilityIssueCount, 0) / runs).toFixed(1))
      : 0;
    const avgDurationSec = runs
      ? Number((group.reduce((s, e) => s + e.metrics.executionTimeMs / 1000, 0) / runs).toFixed(1))
      : 0;

    return {
      condition: cond,
      label: EXPERIMENT_CONDITIONS[cond].name,
      runs,
      mismatchRuns,
      blockedRuns: blockedCount,
      completionRate: runs ? Number(((comp / runs) * 100).toFixed(1)) : 0,
      avgActionSuccessRate: avgAction,
      avgUsabilityScore: avgUsability,
      avgIssues,
      avgDurationSec,
    };
  });

  const isPersonaComparisonEligible = (e: ExperimentRecord) =>
    canonicalOf(e).personaComparisonIncluded;

  const personaMap = new Map<string, ExperimentRecord[]>();
  for (const e of finishedRows.filter(isPersonaComparisonEligible)) {
    const key = e.personaId.toLowerCase();
    const list = personaMap.get(key) || [];
    list.push(e);
    personaMap.set(key, list);
  }
  const personaPerformance = Array.from(personaMap.entries()).map(([personaId, group]) => {
    const runs = group.length;
    const comp = group.filter((e) => e.status === 'completed').length;
    const scored = group.filter(isScoreEligible);
    return {
      personaId,
      personaName: group[0].personaSnapshot.name,
      runs,
      completionRate: runs ? Number(((comp / runs) * 100).toFixed(1)) : 0,
      avgActionSuccessRate: runs
        ? Number((group.reduce((s, e) => s + e.metrics.actionSuccessRate, 0) / runs).toFixed(1))
        : 0,
      avgUsabilityScore: scored.length
        ? Number((scored.reduce((s, e) => s + e.metrics.usabilityScore, 0) / scored.length).toFixed(1))
        : 0,
      avgIssues: runs
        ? Number((group.reduce((s, e) => s + e.metrics.usabilityIssueCount, 0) / runs).toFixed(1))
        : 0,
    };
  });

  const dayMap = new Map<
    string,
    { runs: number; completed: number; aiRuns: number; hybridRuns: number; fallbackRuns: number }
  >();
  for (const e of activeRows) {
    const day = e.startedAt.slice(0, 10);
    const mode = canonicalOf(e).executionMode;
    const entry = dayMap.get(day) || { runs: 0, completed: 0, aiRuns: 0, hybridRuns: 0, fallbackRuns: 0 };
    entry.runs += 1;
    if (e.status === 'completed') entry.completed += 1;
    if (mode === 'gemini') entry.aiRuns += 1;
    else if (mode === 'hybrid') entry.hybridRuns += 1;
    else entry.fallbackRuns += 1;
    dayMap.set(day, entry);
  }
  const runsOverTime = Array.from(dayMap.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, stats]) => ({ date, ...stats }));

  const heuristicFrequency = HEURISTICS.map((h) => {
    const matched = issueRows.filter((i) => i.heuristic_id === h.id);
    const count = matched.length;
    const avgSeverity = count
      ? Number((matched.reduce((s, i) => s + i.severity, 0) / count).toFixed(2))
      : 0;
    return {
      heuristicId: h.id,
      name: h.name,
      shortName: h.shortName,
      count,
      avgSeverity,
    };
  });

  const severityCounts = [0, 1, 2, 3, 4].map((sev) => ({
    severity: sev,
    label: ['None (0)', 'Cosmetic (1)', 'Minor (2)', 'Major (3)', 'Critical (4)'][sev],
    count: issueRows.filter((i) => i.severity === sev).length,
  }));

  const issueAgg = new Map<string, { heuristicCategory: string; description: string; severity: number; count: number }>();
  for (const row of issueRows) {
    const key = `${row.heuristic_id}:${row.description.slice(0, 80).toLowerCase()}`;
    const existing = issueAgg.get(key);
    if (existing) {
      existing.count += 1;
      existing.severity = Math.max(existing.severity, row.severity);
    } else {
      issueAgg.set(key, {
        heuristicCategory: row.heuristic_category,
        description: row.description,
        severity: row.severity,
        count: 1,
      });
    }
  }
  const topIssues = Array.from(issueAgg.values())
    .sort((a, b) => b.count - a.count || b.severity - a.severity)
    .slice(0, 8);

  return {
    totalRuns,
    realAiRuns,
    hybridRuns,
    fallbackRuns,
    eligibleRuns,
    ineligibleRuns,
    needsReviewRuns,
    geminiEvalRuns,
    fallbackEvalRuns,
    unavailableEvalRuns,
    legacyExcludedRuns,
    completedRuns,
    unverifiedRuns,
    incompleteRuns,
    blockedRuns,
    accessRestrictedRuns,
    failedRuns,
    timedOutRuns,
    stoppedRuns,
    taskMismatchRuns,
    taskFailureRuns,
    excludedMismatchObservations,
    averageActionSuccessRate,
    averageUsabilityScore,
    scoredRunsCount: scoredRows.length,
    totalDetectedIssues,
    activePersonasCount,
    outcomeDistribution,
    executionModeDistribution,
    conditionComparison,
    personaPerformance,
    runsOverTime,
    heuristicFrequency,
    severityDistribution: severityCounts,
    topIssues,
    recentExperiments: activeRows.slice(0, 8),
  };
}

export function computeComparison(
  browserId: string,
  ids?: string[],
  options?: { includeSupplementary?: boolean },
): ComparisonResponse {
  const all = listExperiments(browserId, { includeDetails: true }).filter(
    (e) => !e.isLegacyExcluded && e.status !== 'queued' && e.status !== 'running',
  );
  const selected =
    ids && ids.length > 0 ? all.filter((e) => ids.includes(e.id)) : all;

  if (selected.length < 2) {
    return {
      eligible: false,
      totalEligible: selected.length,
      message:
        selected.length === 0
          ? 'No completed or finished experiments are saved in this browser yet. Run at least two experiments (e.g., E1 vs E2 or E2 vs E3) to unlock comparison.'
          : 'One eligible experiment found. Run at least one additional experiment under another condition or persona to compare results side by side.',
      records: selected,
      byCondition: [],
      personaImpact: [],
      severityBreakdown: [],
      behaviouralDifferences: [],
    };
  }

  const canonicalOf = (e: ExperimentRecord) => e.canonical || deriveCanonicalExecutionMetadata(e);
  const primarySelected = selected.filter((e) => canonicalOf(e).researchEligibility === 'eligible');
  const comparisonPool = options?.includeSupplementary ? selected : primarySelected;

  const byCondition = (['E1', 'E2', 'E3'] as ExperimentCondition[])
    .map((cond) => {
      const group = comparisonPool.filter((e) => e.condition === cond);
      const runs = group.length;
      if (runs === 0) return null;
      const mismatchRuns = group.filter((e) => Boolean(e.taskMismatch?.detected)).length;
      const blockedCount = group.filter((e) => e.status === 'blocked' || Boolean(e.accessRestriction)).length;
      const comp = group.filter((e) => e.status === 'completed').length;
      const defectRuns = group.filter((e) => e.metrics.usabilityIssueCount > 0);
      const scored = group.filter(
        (e) =>
          e.metrics.usabilityScore > 0 &&
          (!e.taskMismatch?.detected || e.metrics.usabilityIssueCount > 0) &&
          (!e.accessRestriction || e.metrics.usabilityIssueCount > 0),
      );
      return {
        condition: cond,
        label: EXPERIMENT_CONDITIONS[cond].name,
        runs,
        mismatchRuns,
        blockedRuns: blockedCount,
        completionRate: Number(((comp / runs) * 100).toFixed(1)),
        avgActionSuccessRate: Number(
          (group.reduce((s, e) => s + e.metrics.actionSuccessRate, 0) / runs).toFixed(1),
        ),
        avgExecutionTimeSec: Number(
          (group.reduce((s, e) => s + e.metrics.executionTimeMs / 1000, 0) / runs).toFixed(1),
        ),
        avgIssues: Number(
          (group.reduce((s, e) => s + e.metrics.usabilityIssueCount, 0) / runs).toFixed(1),
        ),
        avgSeverity: defectRuns.length
          ? Number(
              (defectRuns.reduce((s, e) => s + e.metrics.averageSeverity, 0) / defectRuns.length).toFixed(2),
            )
          : 0,
        avgUsabilityScore: scored.length
          ? Number(
              (scored.reduce((s, e) => s + e.metrics.usabilityScore, 0) / scored.length).toFixed(1),
            )
          : 0,
      };
    })
    .filter((x): x is NonNullable<typeof x> => x !== null);

  const personaEligible = selected.filter((e) => canonicalOf(e).personaComparisonIncluded);
  const personaExcluded = selected.filter((e) => !canonicalOf(e).personaComparisonIncluded);
  const eligibleForPersonaCount = personaEligible.length;
  const needsReviewCount = selected.filter((e) => canonicalOf(e).researchEligibility === 'needs_review').length;
  const ineligibleCount = selected.filter((e) => canonicalOf(e).researchEligibility === 'ineligible').length;

  const pMap = new Map<string, ExperimentRecord[]>();
  for (const e of personaEligible) {
    const k = e.personaId.toLowerCase();
    pMap.set(k, [...(pMap.get(k) || []), e]);
  }
  const personaImpact = Array.from(pMap.entries()).map(([personaId, group]) => ({
    personaId,
    personaName: group[0].personaSnapshot.name,
    runs: group.length,
    completionRate: Number(
      ((group.filter((e) => e.status === 'completed').length / group.length) * 100).toFixed(1),
    ),
    avgActionSuccessRate: Number(
      (group.reduce((s, e) => s + e.metrics.actionSuccessRate, 0) / group.length).toFixed(1),
    ),
    avgIssues: Number(
      (group.reduce((s, e) => s + e.metrics.usabilityIssueCount, 0) / group.length).toFixed(1),
    ),
    avgDurationSec: Number(
      (group.reduce((s, e) => s + e.metrics.executionTimeMs / 1000, 0) / group.length).toFixed(1),
    ),
  }));

  const severityBreakdown = (['E1', 'E2', 'E3'] as ExperimentCondition[])
    .filter((c) => comparisonPool.some((e) => e.condition === c))
    .map((condition) => {
      const issues = comparisonPool
        .filter((e) => e.condition === condition)
        .flatMap((e) => e.issues)
        .filter((i) => i.classification !== 'task_website_mismatch');
      return {
        condition,
        cosmetic: issues.filter((i) => i.severity === 1).length,
        minor: issues.filter((i) => i.severity === 2).length,
        major: issues.filter((i) => i.severity === 3).length,
        critical: issues.filter((i) => i.severity === 4).length,
      };
    });

  const behaviouralDifferences: string[] = [];
  if (personaExcluded.length > 0) {
    behaviouralDifferences.push(
      `${personaExcluded.length} experiment(s) (${personaExcluded.map((e) => `${e.id} [${e.condition} · ${canonicalOf(e).executionModeLabel} · ${canonicalOf(e).researchEligibilityLabel}]`).join(', ')}) were excluded from primary Persona Impact comparison because they did not satisfy pure Gemini persona verification.`,
    );
  }
  const totalMismatch = selected.filter((e) => Boolean(e.taskMismatch?.detected)).length;
  if (totalMismatch > 0) {
    behaviouralDifferences.push(
      `${totalMismatch} experiment(s) were classified as Task-Website Mismatch (unrelated task domain) and excluded from website usability defect counts, average severity, and heuristic score penalties.`,
    );
  }
  const totalBlockedRestricted = selected.filter((e) => Boolean(e.accessRestriction)).length;
  if (totalBlockedRestricted > 0) {
    behaviouralDifferences.push(
      `${totalBlockedRestricted} experiment(s) encountered external access restrictions (CAPTCHA, maintenance, WAF, HTTP error, or empty page) and were excluded from website usability score averages.`,
    );
  }
  if (byCondition.length >= 2) {
    const sortedByActions = [...byCondition].sort((a, b) => b.avgActionSuccessRate - a.avgActionSuccessRate);
    behaviouralDifferences.push(
      `${sortedByActions[0].condition} (${sortedByActions[0].label}) achieved the highest average action success rate at ${sortedByActions[0].avgActionSuccessRate}%, compared with ${sortedByActions[sortedByActions.length - 1].avgActionSuccessRate}% under ${sortedByActions[sortedByActions.length - 1].condition}.`,
    );
    const sortedByIssues = [...byCondition].sort((a, b) => b.avgIssues - a.avgIssues);
    behaviouralDifferences.push(
      `${sortedByIssues[0].condition} surfaced an average of ${sortedByIssues[0].avgIssues} usability issue(s) per run versus ${sortedByIssues[sortedByIssues.length - 1].avgIssues} under ${sortedByIssues[sortedByIssues.length - 1].condition}.`,
    );
  }
  if (personaImpact.length >= 2) {
    const fastest = [...personaImpact].sort((a, b) => a.avgDurationSec - b.avgDurationSec)[0];
    const slowest = [...personaImpact].sort((a, b) => b.avgDurationSec - a.avgDurationSec)[0];
    behaviouralDifferences.push(
      `Execution duration varied across personas: ${fastest.personaName} averaged ${fastest.avgDurationSec}s, while ${slowest.personaName} averaged ${slowest.avgDurationSec}s.`,
    );
  }
  const pureGeminiCount = selected.filter((e) => canonicalOf(e).executionMode === 'gemini').length;
  const hybridCount = selected.filter((e) => canonicalOf(e).executionMode === 'hybrid').length;
  const fallbackCount = selected.filter((e) => canonicalOf(e).executionMode === 'fallback').length;
  if (fallbackCount > 0 || hybridCount > 0) {
    behaviouralDifferences.push(
      `Dataset breakdown: ${pureGeminiCount} Gemini AI, ${hybridCount} Hybrid Gemini + Fallback, and ${fallbackCount} Deterministic Fallback run(s). Interpret cross-condition comparisons with execution mode, evaluation source, and research eligibility noted.`,
    );
  }

  return {
    eligible: true,
    totalEligible: selected.length,
    message: `Comparing ${selected.length} stored experiment record(s) across ${byCondition.length} condition(s). ${eligibleForPersonaCount} eligible for primary persona comparison; ${needsReviewCount} Needs Review; ${ineligibleCount} Ineligible.`,
    records: selected,
    byCondition,
    personaImpact,
    severityBreakdown,
    behaviouralDifferences,
    excludedFromPersonaComparisonCount: personaExcluded.length,
    personaComparisonExcludedIds: personaExcluded.map((e) => e.id),
    eligibleForPersonaCount,
    needsReviewCount,
    ineligibleCount,
    personaComparisonExcludedReasons: personaExcluded.map((e) => ({
      id: e.id,
      status: canonicalOf(e).researchEligibility,
      reason: canonicalOf(e).researchEligibilityReason,
    })),
  };
}
