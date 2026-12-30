export type ExperimentCondition = 'E1' | 'E2' | 'E3';

export type ExperimentStatus =
  | 'queued'
  | 'running'
  | 'completed'
  | 'unverified'
  | 'incomplete'
  | 'blocked'
  | 'failed'
  | 'timed_out'
  | 'stopped';

export type ExecutionMode = 'gemini' | 'fallback' | 'hybrid';

export type PersonaVerificationState = 'yes' | 'no' | 'unverified' | 'not_applicable';

export type ConstraintVerificationState = 'verified' | 'not_applied' | 'unverified' | 'not_applicable';

export type EvaluationSource = 'gemini' | 'fallback' | 'not_scored' | 'unknown';

export type ResearchEligibilityStatus = 'eligible' | 'ineligible' | 'needs_review';

export type InformationExtractionStatus = 'verified' | 'incomplete' | 'not_applicable';

export type EvidenceVerificationStatus = 'verified' | 'unverified' | 'incomplete' | 'not_applicable';

export interface InfoExtractionRecord {
  requestedInformation: string;
  extractedDefinition: string | null;
  identifiedKeyComponents: string[];
  summary: string | null;
  sourceUrl: string | null;
  supportingText: string | null;
  missingRequirements: string[];
  extractionStatus: 'verified' | 'incomplete';
  evidenceStatus: 'verified' | 'incomplete';
  verificationNote: string;
}

export type FallbackCategory =
  | 'none'
  | 'timeout'
  | 'rate_limit'
  | 'auth_error'
  | 'network_error'
  | 'invalid_response'
  | 'unconfigured'
  | 'access_restriction'
  | 'api_error';

export type ActionType =
  | 'navigate'
  | 'click'
  | 'type'
  | 'search'
  | 'scroll'
  | 'select'
  | 'press'
  | 'wait'
  | 'inspect'
  | 'go_back'
  | 'stop';

export interface Persona {
  id: string;
  code: string;
  name: string;
  age: number;
  experience: string;
  patience: number; // 1-10
  memory: number; // 1-10
  visualAbility: number; // 1-10
  languageFluency: string;
  behaviour: string;
  profile: string;
  cognitiveCharacteristics: string[];
  interactionPreferences: string[];
  behaviouralRules: string[];
  decisionStrategy: string;
  taskExecutionStrategy: string;
  isCustom?: boolean;
  createdAt?: string;
}

export type DecisionSource = 'gemini' | 'fallback' | 'browser_layer';

export interface ExperimentAction {
  id?: number;
  experimentId?: string;
  actionNumber: number;
  actionType: ActionType;
  targetElement: string;
  selector?: string;
  inputValue?: string;
  reasoningSummary: string;
  observation?: string;
  status: 'success' | 'failed' | 'blocked' | 'skipped';
  decisionSource?: DecisionSource;
  timestamp: string;
  pageUrl?: string;
  pageTitle?: string;
  screenshotRef?: string | null;
  errorDetails?: string | null;
  durationMs?: number;
  model?: string | null;
  apiStatus?: GeminiApiStatus | null;
  apiLatencyMs?: number | null;
  retryCount?: number;
  personaInstructionsSent?: boolean | null;
  personaBehaviorNote?: string | null;
  e3ConstraintNote?: string | null;
}

export type IssueClassification = 'usability_defect' | 'task_website_mismatch';

export interface TaskMismatchObservation {
  detected: boolean;
  classification: 'Task-Website Mismatch';
  reason: string;
  evidence: string;
  websiteDomainType?: string;
  requestedTaskDomain?: string;
}

export type AccessRestrictionKind =
  | 'captcha_bot_protection'
  | 'maintenance_downtime'
  | 'waf_geo_block'
  | 'external_rate_limit'
  | 'http_error'
  | 'empty_inaccessible_page';

export interface AccessRestrictionInfo {
  kind: AccessRestrictionKind;
  label: string;
  reason: string;
  evidence: string;
  httpStatus?: number | null;
}

export type GeminiApiStatus =
  | 'ok'
  | 'rate_limited'
  | 'timeout'
  | 'network_error'
  | 'invalid_response'
  | 'auth_error'
  | 'upstream_error'
  | 'error'
  | 'not_called';

export interface GeminiAttemptRecord {
  attempt: number;
  model: string;
  stage: 'action' | 'evaluation';
  status: GeminiApiStatus;
  httpStatus: number | null;
  latencyMs: number;
  networkLatencyMs: number | null;
  parseMs: number | null;
  retryDelayAfterMs: number | null;
  error: string | null;
  timestamp: string;
  errorSource: 'upstream' | 'application' | 'network' | 'auth' | 'quota' | 'cancelled' | 'none';
}

export type TaskIntentKind =
  | 'product_comparison'
  | 'product_browsing'
  | 'product_discovery'
  | 'information_retrieval'
  | 'form_completion'
  | 'general_browsing';

export type ExecutionPhase =
  | 'launching'
  | 'navigating'
  | 'readiness_check'
  | 'observing'
  | 'awaiting_gemini'
  | 'executing_action'
  | 'evaluating'
  | 'completed'
  | 'stopped'
  | 'failed';

export type PageReadinessStrategy =
  | 'static'
  | 'form'
  | 'commerce'
  | 'dynamic_spa'
  | 'blocked'
  | 'unknown';

export interface LiveExecutionProgress {
  currentStep: number;
  currentPhase: ExecutionPhase;
  currentAction: string | null;
  phaseStartedAt: string;
  lastUpdatedAt: string;
  navigationSucceeded: boolean | null;
  pageReady: boolean | null;
  readinessTimedOut: boolean;
  readinessStrategy?: PageReadinessStrategy;
  browserLaunchDurationMs: number | null;
  browserReused?: boolean;
  navigationDurationMs: number | null;
  readinessDurationMs: number | null;
  observationDurationMs: number | null;
  geminiDurationMs: number | null;
  actionExecutionDurationMs: number | null;
  verificationDurationMs: number | null;
  cumulativeObservationMs: number;
  cumulativeGeminiMs: number;
  cumulativeActionExecutionMs: number;
  cumulativeVerificationMs: number;
  totalElapsedMs: number;
  lastPhaseMessage: string | null;
  blockedSubresourcesCount?: number;
  dnsLookupsPerformed?: number;
  dnsCacheHits?: number;
  jsErrorsCount?: number;
  staleElementRetries?: number;
  // Granular non-overlapping phase breakdown (optional for backward compatibility)
  geminiPromptPrepDurationMs?: number | null;
  geminiNetworkDurationMs?: number | null;
  geminiParseDurationMs?: number | null;
  geminiRetryDelayDurationMs?: number | null;
  actionValidationDurationMs?: number | null;
  locatorDetectionDurationMs?: number | null;
  browserInteractionDurationMs?: number | null;
  postActionReadinessDurationMs?: number | null;
  screenshotCaptureDurationMs?: number | null;
  evidenceVerificationDurationMs?: number | null;
  heuristicEvaluationDurationMs?: number | null;
  cumulativeGeminiPromptPrepMs?: number;
  cumulativeGeminiNetworkMs?: number;
  cumulativeGeminiParseMs?: number;
  cumulativeGeminiRetryDelayMs?: number;
  cumulativeActionValidationMs?: number;
  cumulativeLocatorDetectionMs?: number;
  cumulativeBrowserInteractionMs?: number;
  cumulativePostActionReadinessMs?: number;
  cumulativeScreenshotCaptureMs?: number;
  cumulativeEvidenceVerificationMs?: number;
  promptCharsLast?: number | null;
  memoryRssMb?: number | null;
}

export interface ExecutionTrace {
  geminiConfigured: boolean;
  geminiModel: string;
  primaryModel?: string | null;
  modelSwitched?: boolean;
  modelSwitchReason?: string | null;
  apiAttempts?: GeminiAttemptRecord[];
  taskConstraintsSummary?: string | null;
  geminiCallsAttempted: number;
  geminiCallsSucceeded: number;
  geminiActionDecisions: number;
  geminiEvaluationUsed: boolean;
  fallbackActionDecisions: number;
  browserLayerStops: number;
  captchaDetectedBy: 'browser_layer' | 'gemini' | null;
  accessRestrictionKind: AccessRestrictionKind | null;
  personaInjectedToGemini: boolean;
  personaInstructionsSent?: boolean | null;
  personaInstructionsSentCount?: number;
  personaReasoningObserved?: boolean;
  personaActionsObserved?: boolean;
  personaActionsObservedCount?: number;
  personaBehaviorVerified?: 'verified' | 'unverified' | 'not_applicable';
  personaBehaviorNotes?: string[];
  e3ConstraintsSent?: boolean | null;
  e3ConstraintsVerified?: ConstraintVerificationState;
  e3ConstraintNotes?: string[];
  systemPromptDigest?: string | null;
  evaluationSource?: EvaluationSource;
  infoExtraction?: InfoExtractionRecord | null;
  fallbackCategory?: FallbackCategory | null;
  fallbackReason?: string | null;
  researchEligibility?: ResearchEligibilityStatus;
  researchEligibilityReason?: string | null;
  personaExcludedFromComparison?: boolean;
  personaExclusionReason?: string | null;
  personaCode: string;
  conditionApplied: ExperimentCondition;
  lastApiStatus: GeminiApiStatus;
  lastApiError: string | null;
  retryWindow?: string | null;
  avgGeminiLatencyMs: number | null;
  validationRejections: number;
  searchExecutions: number;
  taskIntent?: TaskIntentKind | null;
  observedProductsCount?: number;
  detailPagesInspectedCount?: number;
  listingLevelProductsCount?: number;
  listingLevelEvidence?: string | null;
  productDetailRateLimited?: boolean;
  rateLimitRetryCount?: number;
  liveProgress?: LiveExecutionProgress | null;
}

export interface CanonicalExecutionMetadata {
  executionMode: ExecutionMode;
  executionModeLabel: 'Gemini AI' | 'Hybrid Gemini + Fallback' | 'Deterministic Fallback';
  executionModeReason: string | null;
  geminiActions: number;
  fallbackActions: number;
  browserLayerActions: number;
  apiCallsAttempted: number;
  apiCallsSucceeded: number;
  apiCallsFailed: number;
  lastApiStatus: GeminiApiStatus;
  lastApiError: string | null;
  retryWindow: string | null;
  fallbackCategory: FallbackCategory;
  fallbackCategoryLabel: string;
  fallbackReason: string | null;
  personaInstructionsSent: PersonaVerificationState;
  personaInstructionsSentLabel: string;
  personaInstructionsIncludedCount: number;
  personaReasoningObserved: boolean;
  personaActionsObserved: boolean;
  personaActionsObservedCount: number;
  personaBehaviorVerified: PersonaVerificationState;
  personaBehaviorVerifiedLabel: string;
  e3ConstraintsStatus: ConstraintVerificationState;
  e3ConstraintsLabel: string;
  evaluationSource: EvaluationSource;
  evaluationSourceLabel: string;
  informationExtractionStatus: InformationExtractionStatus;
  informationExtractionStatusLabel: string;
  evidenceVerificationStatus: EvidenceVerificationStatus;
  evidenceVerificationStatusLabel: string;
  infoExtraction: InfoExtractionRecord | null;
  researchEligibility: ResearchEligibilityStatus;
  researchEligibilityLabel: 'Eligible' | 'Ineligible' | 'Needs Review';
  researchEligibilityReason: string;
  personaComparisonIncluded: boolean;
  taskCompleted: boolean;
  hasTraceMetadata: boolean;
  validationRejections: number;
  captchaDetectedBy: 'browser_layer' | 'gemini' | null;
  taskIntent: TaskIntentKind | null;
  observedProductsCount: number;
  detailPagesInspectedCount: number;
  listingLevelProductsCount: number;
  productDetailRateLimited: boolean;
  rateLimitRetryCount: number;
  avgGeminiLatencyMs: number | null;
  configuredModel: string;
}

export interface UsabilityIssue {
  id?: number;
  experimentId?: string;
  issueCode: string;
  heuristicId: number;
  heuristicCategory: string;
  classification?: IssueClassification;
  description: string;
  evidence: string;
  severity: 0 | 1 | 2 | 3 | 4;
  affectedElement: string;
  userImpact: string;
  suggestedImprovement: string;
  screenshotRef?: string | null;
}

export interface HeuristicScore {
  heuristicId: number;
  name: string;
  score: number; // 0-100 evidence-based usability rating, or null if not observable
  issueCount: number;
  maxSeverity: number;
  notes: string;
}

export interface ExperimentMetrics {
  taskCompleted: boolean;
  taskCompletionRate: number; // 0 or 100 for single experiment
  actionSuccessRate: number; // 0-100
  totalActions: number;
  successfulActions: number;
  failedActions: number;
  retries: number;
  executionTimeMs: number;
  usabilityIssueCount: number; // Strictly genuine website usability defects (excludes task-website mismatches)
  averageSeverity: number; // Strictly over genuine website usability defects
  usabilityScore: number; // 0-100 derived from heuristics & genuine issues
  taskMismatchDetected?: boolean;
  excludedMismatchCount?: number;
}

export interface ExperimentRecord {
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
  isLegacyExcluded: boolean;
  completionEvidence: string | null;
  stopReason: string | null;
  summary: string | null;
  taskMismatch?: TaskMismatchObservation | null;
  accessRestriction?: AccessRestrictionInfo | null;
  executionTrace?: ExecutionTrace | null;
  canonical?: CanonicalExecutionMetadata;
  startedAt: string;
  completedAt: string | null;
  metrics: ExperimentMetrics;
  actions: ExperimentAction[];
  issues: UsabilityIssue[];
  heuristicScores: HeuristicScore[];
  finalScreenshotRef?: string | null;
}

export interface ResearchReportSection {
  number: number;
  title: string;
  content: string;
}

export interface ResearchReport {
  schemaVersion?: number;
  experimentId: string;
  generatedAt: string;
  executionMode: ExecutionMode;
  canonicalMetadata?: CanonicalExecutionMetadata;
  title: string;
  paperTitle: string;
  sections: ResearchReportSection[];
}

export interface AnalyticsSummary {
  totalRuns: number;
  realAiRuns: number;
  hybridRuns?: number;
  fallbackRuns: number;
  eligibleRuns?: number;
  ineligibleRuns?: number;
  needsReviewRuns?: number;
  geminiEvalRuns?: number;
  fallbackEvalRuns?: number;
  unavailableEvalRuns?: number;
  legacyExcludedRuns: number;
  completedRuns: number;
  unverifiedRuns: number;
  incompleteRuns: number;
  blockedRuns: number;
  accessRestrictedRuns: number;
  failedRuns: number;
  timedOutRuns: number;
  stoppedRuns: number;
  taskMismatchRuns: number;
  taskFailureRuns: number;
  excludedMismatchObservations: number;
  averageActionSuccessRate: number;
  averageUsabilityScore: number;
  scoredRunsCount?: number;
  totalDetectedIssues: number; // Genuine website usability defects only
  activePersonasCount: number;
  outcomeDistribution: Array<{ name: string; value: number; key: string }>;
  executionModeDistribution: Array<{ name: string; value: number; key: string }>;
  conditionComparison: Array<{
    condition: ExperimentCondition;
    label: string;
    runs: number;
    mismatchRuns: number;
    blockedRuns?: number;
    completionRate: number;
    avgActionSuccessRate: number;
    avgUsabilityScore: number;
    avgIssues: number;
    avgDurationSec: number;
  }>;
  personaPerformance: Array<{
    personaId: string;
    personaName: string;
    runs: number;
    completionRate: number;
    avgActionSuccessRate: number;
    avgUsabilityScore: number;
    avgIssues: number;
  }>;
  runsOverTime: Array<{
    date: string;
    runs: number;
    completed: number;
    aiRuns: number;
    hybridRuns?: number;
    fallbackRuns: number;
  }>;
  heuristicFrequency: Array<{
    heuristicId: number;
    name: string;
    shortName: string;
    count: number;
    avgSeverity: number;
  }>;
  severityDistribution: Array<{
    severity: number;
    label: string;
    count: number;
  }>;
  topIssues: Array<{
    heuristicCategory: string;
    description: string;
    severity: number;
    count: number;
  }>;
  recentExperiments: ExperimentRecord[];
}

export interface ComparisonResponse {
  eligible: boolean;
  message: string;
  totalEligible: number;
  records: ExperimentRecord[];
  byCondition: Array<{
    condition: ExperimentCondition;
    label: string;
    runs: number;
    mismatchRuns: number;
    blockedRuns?: number;
    completionRate: number;
    avgActionSuccessRate: number;
    avgExecutionTimeSec: number;
    avgIssues: number;
    avgSeverity: number;
    avgUsabilityScore: number;
  }>;
  personaImpact: Array<{
    personaId: string;
    personaName: string;
    runs: number;
    completionRate: number;
    avgActionSuccessRate: number;
    avgIssues: number;
    avgDurationSec: number;
  }>;
  severityBreakdown: Array<{
    condition: ExperimentCondition;
    cosmetic: number;
    minor: number;
    major: number;
    critical: number;
  }>;
  behaviouralDifferences: string[];
  excludedFromPersonaComparisonCount?: number;
  personaComparisonExcludedIds?: string[];
  eligibleForPersonaCount?: number;
  needsReviewCount?: number;
  ineligibleCount?: number;
  personaComparisonExcludedReasons?: Array<{
    id: string;
    status: ResearchEligibilityStatus;
    reason: string;
  }>;
}

export const RESEARCH_PAPER_TITLE =
  'LLM Agents for Usability Testing: Autonomous Persona Simulation and Heuristic Evaluation';

export const HEURISTICS: Array<{ id: number; name: string; shortName: string; description: string }> = [
  {
    id: 1,
    name: 'Visibility of system status',
    shortName: 'System status',
    description: 'Keep users informed about what is going on through appropriate feedback within reasonable time.',
  },
  {
    id: 2,
    name: 'Match between system and real world',
    shortName: 'Real-world match',
    description: 'Speak the users’ language with words, phrases, and concepts familiar to the user.',
  },
  {
    id: 3,
    name: 'User control and freedom',
    shortName: 'User control',
    description: 'Provide clearly marked exits, undo/back paths, and safe recovery from mistaken choices.',
  },
  {
    id: 4,
    name: 'Consistency and standards',
    shortName: 'Consistency',
    description: 'Follow platform conventions so words, controls, and actions mean the same thing throughout.',
  },
  {
    id: 5,
    name: 'Error prevention',
    shortName: 'Error prevention',
    description: 'Design interfaces that prevent errors before they occur via clear constraints and labels.',
  },
  {
    id: 6,
    name: 'Recognition rather than recall',
    shortName: 'Recognition',
    description: 'Minimize memory load by making objects, actions, and options visible and self-explanatory.',
  },
  {
    id: 7,
    name: 'Flexibility and efficiency',
    shortName: 'Efficiency',
    description: 'Support streamlined paths and concise flows without unnecessary friction or repetitive steps.',
  },
  {
    id: 8,
    name: 'Aesthetic and minimalist design',
    shortName: 'Minimalism',
    description: 'Avoid irrelevant or competing clutter that dilutes attention from primary task controls.',
  },
  {
    id: 9,
    name: 'Error recognition and recovery',
    shortName: 'Error recovery',
    description: 'Express errors in plain language, indicate the problem precisely, and suggest a fix.',
  },
  {
    id: 10,
    name: 'Help and documentation',
    shortName: 'Help & docs',
    description: 'Provide easy-to-search, concise guidance focused on concrete user tasks when needed.',
  },
];

export const SEVERITY_LABELS: Record<0 | 1 | 2 | 3 | 4, string> = {
  0: 'No usability issue',
  1: 'Cosmetic issue',
  2: 'Minor usability problem',
  3: 'Major usability problem',
  4: 'Critical usability problem',
};

export const EXPERIMENT_CONDITIONS: Record<
  ExperimentCondition,
  { code: ExperimentCondition; name: string; title: string; summary: string; details: string[] }
> = {
  E1: {
    code: 'E1',
    name: 'Baseline',
    title: 'E1 — Baseline',
    summary: 'Normal autonomous agent without explicit persona simulation.',
    details: [
      'Establishes objective baseline task completion and navigation efficiency.',
      'Uses neutral, goal-directed reasoning over extracted DOM structure.',
      'Logs usability defects without persona-specific cognitive friction.',
    ],
  },
  E2: {
    code: 'E2',
    name: 'Persona Only',
    title: 'E2 — Persona Only',
    summary: 'Agent embodies the selected user persona profile and interaction style.',
    details: [
      'Applies persona age, technical experience, patience, memory, and language profile.',
      'Evaluates labels, navigation depth, and control clarity through that user’s lens.',
      'Captures persona-specific hesitation, misinterpretations, and friction.',
    ],
  },
  E3: {
    code: 'E3',
    name: 'Persona + Human Constraints',
    title: 'E3 — Persona + Human Constraints',
    summary: 'Applies persona profile plus bounded cognitive and interaction constraints.',
    details: [
      'Enforces limited working memory (forgets distant instructions unless re-observed).',
      'Applies patience abandonment thresholds on repeated failures or confusing detours.',
      'Evaluates small, dense, jargon-heavy, or low-clarity controls under realistic stress.',
    ],
  },
};

export const DEFAULT_PERSONAS: Persona[] = [
  {
    id: 'p1',
    code: 'P1',
    name: 'First-Time User',
    age: 22,
    experience: 'Beginner',
    patience: 7,
    memory: 4,
    visualAbility: 5,
    languageFluency: 'Fluent English',
    behaviour: 'Needs clear instructions and simple navigation.',
    profile:
      'A 22-year-old university student visiting unfamiliar web portals for the first time. Comfortable opening websites and filling basic forms, but easily uncertain when labels lack clear context.',
    cognitiveCharacteristics: [
      'Relies on visible headings and explicit step cues rather than guessing hidden conventions.',
      'Moderate working memory; may need to re-check requirements across page transitions.',
      'Generally patient when feedback confirms progress is being made.',
    ],
    interactionPreferences: [
      'Plain button labels describing the exact outcome.',
      'Single-column forms with clear required indicators.',
      'Immediate confirmation after selecting links or submitting inputs.',
    ],
    behaviouralRules: [
      'Inspect unfamiliar sections before committing to destructive or irreversible actions.',
      'Prefer primary navigation links with explicit event or action names over icon-only controls.',
      'Flag missing guidance, vague CTA wording, or hidden registration details as friction.',
    ],
    decisionStrategy: 'Seeks the most clearly labeled route matching task keywords and verifies context before typing.',
    taskExecutionStrategy: 'Stepwise exploration: read headings, locate target section, confirm fields, fill dummy details carefully.',
  },
  {
    id: 'p2',
    code: 'P2',
    name: 'Elderly User',
    age: 65,
    experience: 'Low',
    patience: 5,
    memory: 3,
    visualAbility: 3,
    languageFluency: 'Fluent English',
    behaviour: 'Needs readable text, clear controls, and simple workflows.',
    profile:
      'A 65-year-old occasional web user with lower visual acuity and limited familiarity with modern web patterns such as hamburger menus, subtle icon buttons, or multi-column dense layouts.',
    cognitiveCharacteristics: [
      'Low working memory; prefers keeping critical instructions visible next to controls.',
      'Lower visual scanning speed; dense or tiny interactive targets increase confusion.',
      'Moderate patience; becomes cautious when unsure whether a click took effect.',
    ],
    interactionPreferences: [
      'High-contrast, readable typography and spacious form inputs.',
      'Explicit text labels alongside every button and navigation option.',
      'Predictable confirmation messages and easy back navigation.',
    ],
    behaviouralRules: [
      'Avoid relying on ambiguous abbreviations, faint links, or tightly packed controls.',
      'Stop and flag forms or layouts that lack visible labels or clear status feedback.',
      'Move cautiously through unfamiliar screens and double-check entered details.',
    ],
    decisionStrategy: 'Chooses large, readable, clearly labeled text links and avoids dense secondary menus unless necessary.',
    taskExecutionStrategy: 'Cautious linear navigation: read visible content thoroughly, inspect controls slowly, verify each step.',
  },
  {
    id: 'p3',
    code: 'P3',
    name: 'Impatient User',
    age: 28,
    experience: 'Average',
    patience: 3,
    memory: 5,
    visualAbility: 6,
    languageFluency: 'Fluent English',
    behaviour: 'Dislikes delays, unnecessary steps, and confusing navigation.',
    profile:
      'A 28-year-old busy professional who expects direct, fast pathways to complete tasks. Scans pages quickly rather than reading long paragraphs and abandons workflows that feel circular or bloated.',
    cognitiveCharacteristics: [
      'Very low patience threshold for repeated clicks, dead ends, or redundant forms.',
      'High scanning speed; focuses on prominent CTAs, headings, and search controls.',
      'Average working memory, but expects minimal unnecessary form fields.',
    ],
    interactionPreferences: [
      'Direct action buttons visible above the fold.',
      'Minimal steps and zero redundant interstitial screens.',
      'Instant validation and concise error messaging.',
    ],
    behaviouralRules: [
      'Take the shortest plausible path to the goal rather than reading every detail.',
      'Penalize multi-step detours, bloated marketing text, or repeated validation failures.',
      'Abandon safely and report frustration if stuck in a loop or encountering excessive friction.',
    ],
    decisionStrategy: 'Prioritizes prominent primary CTAs and direct shortcuts; avoids slow exploratory detours.',
    taskExecutionStrategy: 'Rapid goal-seeking: scan headings, jump immediately to registration or target action, submit quickly.',
  },
  {
    id: 'p4',
    code: 'P4',
    name: 'Non-Native English Speaker',
    age: 25,
    experience: 'Average',
    patience: 6,
    memory: 4,
    visualAbility: 4,
    languageFluency: 'Intermediate English (L2)',
    behaviour: 'May struggle with complex language, unclear labels, and technical terminology.',
    profile:
      'A 25-year-old international student with average digital literacy but intermediate English comprehension. Idioms, dense academic prose, jargon, and ambiguous form labels slow comprehension.',
    cognitiveCharacteristics: [
      'Higher cognitive load when parsing complex sentences, acronyms, or idiomatic copy.',
      'Moderate-to-low working memory while translating unfamiliar UI terminology.',
      'Good patience, willing to inspect clues if wording is reasonably accessible.',
    ],
    interactionPreferences: [
      'Short, concrete labels using everyday vocabulary.',
      'Example formats (placeholders) inside specialized form inputs.',
      'Consistent terminology across navigation, headings, and buttons.',
    ],
    behaviouralRules: [
      'Identify jargon, acronyms, or ambiguous English labels that hinder comprehension.',
      'Prefer universal terms like Register, Submit, Email, Events, Next, Back.',
      'Report comprehension gaps whenever terminology shifts across pages.',
    ],
    decisionStrategy: 'Matches literal keywords in labels and checks surrounding context when encountering unfamiliar terminology.',
    taskExecutionStrategy: 'Careful literal reading: map task terms directly to short labels, inspect placeholders before filling fields.',
  },
];

export const CAMPUSCONNECT_PRESET = {
  name: 'CampusConnect (Built-in Demo)',
  url: 'demo://campusconnect',
  task: 'Find the AI Innovation Summit event details and complete the student registration form using dummy test details.',
  description:
    'Optional local multi-page university events portal featuring realistic UX patterns, schedule details, and a student registration form with deliberate minor usability friction points for benchmarking E1, E2, and E3.',
};
