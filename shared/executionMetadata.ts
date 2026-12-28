import type {
  CanonicalExecutionMetadata,
  ConstraintVerificationState,
  EvaluationSource,
  EvidenceVerificationStatus,
  ExecutionMode,
  ExperimentRecord,
  FallbackCategory,
  GeminiApiStatus,
  InformationExtractionStatus,
  PersonaVerificationState,
  ResearchEligibilityStatus,
} from './types.ts';

export type CanonicalExperimentInput = Pick<
  ExperimentRecord,
  | 'condition'
  | 'status'
  | 'executionMode'
  | 'executionModeReason'
  | 'aiModel'
  | 'isLegacyExcluded'
  | 'taskMismatch'
  | 'accessRestriction'
  | 'executionTrace'
  | 'actions'
  | 'metrics'
>;

export function formatExecutionModeLabel(
  mode: ExecutionMode,
): 'Gemini AI' | 'Hybrid Gemini + Fallback' | 'Deterministic Fallback' {
  if (mode === 'gemini') return 'Gemini AI';
  if (mode === 'hybrid') return 'Hybrid Gemini + Fallback';
  return 'Deterministic Fallback';
}

export function formatEvaluationSourceLabel(
  source: EvaluationSource,
): 'Gemini AI Evaluation' | 'Fallback Rule-Based Evaluation' | 'Evaluation Unavailable' {
  if (source === 'gemini') return 'Gemini AI Evaluation';
  if (source === 'fallback') return 'Fallback Rule-Based Evaluation';
  return 'Evaluation Unavailable';
}

export function formatEligibilityLabel(
  status: ResearchEligibilityStatus,
): 'Eligible' | 'Ineligible' | 'Needs Review' {
  if (status === 'eligible') return 'Eligible';
  if (status === 'ineligible') return 'Ineligible';
  return 'Needs Review';
}

export function formatInfoExtractionStatusLabel(status: InformationExtractionStatus): string {
  if (status === 'verified') return 'Verified';
  if (status === 'incomplete') return 'Incomplete';
  return 'Not applicable';
}

export function formatEvidenceVerificationStatusLabel(status: EvidenceVerificationStatus): string {
  if (status === 'verified') return 'Verified';
  if (status === 'unverified') return 'Unverified';
  if (status === 'incomplete') return 'Incomplete';
  return 'Not applicable';
}

export function formatFallbackCategoryLabel(category: FallbackCategory): string {
  switch (category) {
    case 'timeout':
      return 'Gemini Request Timeout';
    case 'rate_limit':
      return 'HTTP 429 Rate Limit / Quota Exhausted';
    case 'auth_error':
      return 'Gemini Auth / API Key Error';
    case 'network_error':
      return 'Network / Connection Failure';
    case 'invalid_response':
      return 'Invalid / Malformed Gemini API Response';
    case 'unconfigured':
      return 'Gemini API Key Not Configured';
    case 'access_restriction':
      return 'Target Access Restriction (Stopped Before Planning)';
    case 'api_error':
      return 'Gemini API / Upstream Error';
    default:
      return 'None';
  }
}

export function classifyFallbackCategory(params: {
  executionMode: ExecutionMode;
  evaluationSource?: EvaluationSource;
  lastApiStatus: GeminiApiStatus;
  reasonText: string | null;
  hasAccessRestriction: boolean;
  geminiActions: number;
  fallbackActions: number;
  explicitCategory?: FallbackCategory | null;
}): FallbackCategory {
  if (params.explicitCategory && params.explicitCategory !== 'none') {
    return params.explicitCategory;
  }
  const combined = `${params.reasonText || ''}`.toLowerCase();
  const evalIsGemini = params.evaluationSource == null || params.evaluationSource === 'gemini';
  if (params.executionMode === 'gemini' && evalIsGemini && params.lastApiStatus === 'ok' && !combined.includes('fallback')) {
    return 'none';
  }
  if (params.lastApiStatus === 'rate_limited' || /429|rate[- ]?limit|quota|resource_exhausted/.test(combined)) {
    return 'rate_limit';
  }
  if (params.lastApiStatus === 'timeout' || /timed? ?out|timeout|deadline/.test(combined)) {
    return 'timeout';
  }
  if (
    params.lastApiStatus === 'network_error' ||
    /econnreset|econnrefused|enotfound|eai_again|fetch failed|socket hang up|network error|connection reset|dns/.test(combined)
  ) {
    return 'network_error';
  }
  if (
    params.lastApiStatus === 'invalid_response' ||
    /malformed json|invalid json|invalid api response|empty response|schema mismatch/.test(combined)
  ) {
    return 'invalid_response';
  }
  if (params.lastApiStatus === 'auth_error' || /api[_ ]?key|unauthoriz|invalid key|401|403 auth/.test(combined)) {
    return 'auth_error';
  }
  if (/not configured|key is unset|key unset/.test(combined)) {
    return 'unconfigured';
  }
  if (params.hasAccessRestriction && params.geminiActions === 0 && params.fallbackActions === 0) {
    return 'access_restriction';
  }
  if (
    params.executionMode !== 'gemini' ||
    params.evaluationSource === 'fallback' ||
    params.lastApiStatus === 'upstream_error' ||
    params.lastApiStatus === 'error'
  ) {
    return 'api_error';
  }
  return 'none';
}

function describeEvalFailureReason(
  lastApiError: string | null,
  rawFallbackReason: string | null,
  lastApiStatus: GeminiApiStatus,
): string {
  const combined = `${lastApiError || ''} ${rawFallbackReason || ''}`.trim();
  const httpMatch = combined.match(/\bHTTP\s*(5\d\d|4\d\d)\b/i) || combined.match(/\b(503|502|504|500|429|401|403)\b/);
  if (httpMatch) {
    const code = httpMatch[1];
    return `because the Gemini service returned HTTP ${code}`;
  }
  if (/service_unavailable|service unavailable/i.test(combined)) {
    return 'because the Gemini service returned HTTP 503';
  }
  if (lastApiStatus === 'rate_limited' || /rate[- ]?limit|quota/i.test(combined)) {
    return 'due to a Gemini rate limit or quota limit (HTTP 429)';
  }
  if (lastApiStatus === 'timeout' || /timed? ?out|timeout|deadline/i.test(combined)) {
    return 'because the Gemini evaluation request timed out';
  }
  if (lastApiStatus === 'network_error') {
    return 'due to a network failure reaching the Gemini service';
  }
  if (lastApiStatus === 'invalid_response') {
    return 'because Gemini returned an invalid evaluation response';
  }
  if (lastApiStatus === 'auth_error') {
    return 'due to a Gemini authentication error';
  }
  if (lastApiStatus === 'upstream_error') {
    return 'due to a Gemini upstream service error';
  }
  return 'due to an upstream Gemini error';
}

export function deriveCanonicalExecutionMetadata(exp: CanonicalExperimentInput): CanonicalExecutionMetadata {
  const trace = exp.executionTrace ?? null;
  const actions = exp.actions || [];
  const actionsWithSource = actions.filter((a) => Boolean(a.decisionSource));
  const actionGeminiCount = actionsWithSource.filter((a) => a.decisionSource === 'gemini').length;
  const actionFallbackCount = actionsWithSource.filter((a) => a.decisionSource === 'fallback').length;
  const browserLayerActions =
    trace?.browserLayerStops != null && actionsWithSource.length === 0
      ? trace.browserLayerStops
      : actionsWithSource.filter((a) => a.decisionSource === 'browser_layer').length;

  const hasTraceMetadata = trace !== null;
  const traceGeminiCount = hasTraceMetadata ? Math.max(0, Number(trace.geminiActionDecisions ?? 0)) : 0;
  const traceFallbackCount = hasTraceMetadata ? Math.max(0, Number(trace.fallbackActionDecisions ?? 0)) : 0;
  // Prefer actual browser-action logs whenever decisionSource is recorded; fall back to trace counts for list views/legacy rows.
  const hasActionLogProvenance = actionGeminiCount + actionFallbackCount > 0;
  const geminiActions = hasActionLogProvenance ? actionGeminiCount : hasTraceMetadata ? traceGeminiCount : 0;
  const fallbackActions = hasActionLogProvenance ? actionFallbackCount : hasTraceMetadata ? traceFallbackCount : 0;

  // A. Execution Mode — determined strictly from browser-action execution provenance, NOT evaluation provenance.
  let executionMode: ExecutionMode;
  if (geminiActions > 0 && fallbackActions > 0) {
    executionMode = 'hybrid';
  } else if (geminiActions > 0 && fallbackActions === 0) {
    executionMode = 'gemini';
  } else if (geminiActions === 0 && fallbackActions > 0) {
    executionMode = 'fallback';
  } else {
    executionMode =
      exp.executionMode === 'gemini' || exp.executionMode === 'hybrid' || exp.executionMode === 'fallback'
        ? exp.executionMode
        : 'fallback';
  }

  const executionModeLabel = formatExecutionModeLabel(executionMode);

  const apiCallsAttempted = Math.max(0, Number(trace?.geminiCallsAttempted ?? 0));
  const apiCallsSucceeded = Math.min(apiCallsAttempted, Math.max(0, Number(trace?.geminiCallsSucceeded ?? 0)));
  const apiCallsFailed = Math.max(0, apiCallsAttempted - apiCallsSucceeded);
  const lastApiStatus: GeminiApiStatus = trace?.lastApiStatus ?? 'not_called';
  const lastApiError = trace?.lastApiError ?? null;
  const retryWindow = trace?.retryWindow ?? null;

  // C. Evaluation Source — strictly independent from browser-action Execution Mode.
  const isUnscoredAccessBlock = Boolean(exp.accessRestriction) && exp.metrics.usabilityIssueCount === 0;
  let evaluationSource: EvaluationSource;
  if (isUnscoredAccessBlock) {
    evaluationSource = 'not_scored';
  } else if (trace?.evaluationSource) {
    evaluationSource = trace.evaluationSource;
  } else if (hasTraceMetadata) {
    evaluationSource = trace.geminiEvaluationUsed ? 'gemini' : 'fallback';
  } else if (executionMode === 'fallback') {
    evaluationSource = 'fallback';
  } else {
    evaluationSource = 'unknown';
  }

  const evaluationSourceLabel = formatEvaluationSourceLabel(evaluationSource);

  const rawFallbackReason =
    executionMode === 'gemini' && evaluationSource === 'gemini' && apiCallsFailed === 0
      ? null
      : trace?.fallbackReason || exp.executionModeReason || lastApiError || null;

  const fallbackCategory = classifyFallbackCategory({
    executionMode,
    evaluationSource,
    lastApiStatus,
    reasonText: `${rawFallbackReason || ''} ${lastApiError || ''}`.trim() || null,
    hasAccessRestriction: Boolean(exp.accessRestriction),
    geminiActions,
    fallbackActions,
    explicitCategory: trace?.fallbackCategory ?? null,
  });

  const fallbackCategoryLabel = formatFallbackCategoryLabel(fallbackCategory);
  const fallbackReason =
    rawFallbackReason ||
    (fallbackCategory !== 'none' && (executionMode !== 'gemini' || evaluationSource !== 'gemini')
      ? fallbackCategoryLabel
      : null);

  // Separate "Persona Instructions Sent" from "Persona Behavior Verified" and E3 constraints.
  let personaInstructionsSent: PersonaVerificationState;
  let personaInstructionsSentLabel: string;
  let personaBehaviorVerified: PersonaVerificationState;
  let personaBehaviorVerifiedLabel: string;
  let e3ConstraintsStatus: ConstraintVerificationState;
  let e3ConstraintsLabel: string;

  if (exp.condition === 'E1') {
    personaInstructionsSent = 'not_applicable';
    personaInstructionsSentLabel = 'Not applicable (E1 baseline)';
    personaBehaviorVerified = 'not_applicable';
    personaBehaviorVerifiedLabel = 'Not applicable (E1 baseline)';
    e3ConstraintsStatus = 'not_applicable';
    e3ConstraintsLabel = 'Not applicable (E1 baseline)';
  } else if (!hasTraceMetadata && actionsWithSource.length === 0) {
    personaInstructionsSent = 'unverified';
    personaInstructionsSentLabel = 'Unverified (missing execution trace)';
    personaBehaviorVerified = 'unverified';
    personaBehaviorVerifiedLabel = 'Unverified (missing execution trace)';
    e3ConstraintsStatus = exp.condition === 'E3' ? 'unverified' : 'not_applicable';
    e3ConstraintsLabel =
      exp.condition === 'E3' ? 'Unverified (missing execution trace)' : 'Not applicable (E2)';
  } else if (geminiActions === 0) {
    // Fallback actions must NEVER count as proof that Gemini simulated a persona.
    personaInstructionsSent = 'no';
    personaInstructionsSentLabel = 'No (0 successful Gemini agent actions)';
    personaBehaviorVerified = 'no';
    personaBehaviorVerifiedLabel = 'No (fallback cannot simulate persona)';
    e3ConstraintsStatus = exp.condition === 'E3' ? 'not_applied' : 'not_applicable';
    e3ConstraintsLabel =
      exp.condition === 'E3'
        ? 'Not applied (fallback-only execution)'
        : 'Not applicable (E2)';
  } else {
    const sentFlag =
      trace?.personaInstructionsSent !== undefined
        ? trace.personaInstructionsSent
        : trace?.personaInjectedToGemini !== undefined
          ? trace.personaInjectedToGemini
          : null;

    if (sentFlag === true) {
      personaInstructionsSent = 'yes';
      personaInstructionsSentLabel =
        executionMode === 'hybrid'
          ? `Yes (partial — ${geminiActions} Gemini action(s) only; ${fallbackActions} fallback)`
          : `Yes (included in successful Gemini request${trace?.personaInstructionsSentCount ? ` ×${trace.personaInstructionsSentCount}` : ''})`;
    } else if (sentFlag === false) {
      personaInstructionsSent = 'no';
      personaInstructionsSentLabel = 'No (not included in Gemini request)';
    } else {
      personaInstructionsSent = 'unverified';
      personaInstructionsSentLabel = 'Unverified';
    }

    if (executionMode === 'hybrid') {
      // A hybrid run cannot verify full-session persona simulation because fallback actions did not use Gemini.
      personaBehaviorVerified = 'unverified';
      personaBehaviorVerifiedLabel = 'Unverified (hybrid run — fallback actions do not simulate persona)';
    } else if (personaInstructionsSent === 'no') {
      personaBehaviorVerified = 'no';
      personaBehaviorVerifiedLabel = 'No (persona instructions were not sent)';
    } else if (personaInstructionsSent === 'yes' && trace?.personaBehaviorVerified === 'verified') {
      personaBehaviorVerified = 'yes';
      personaBehaviorVerifiedLabel = 'Verified';
    } else {
      personaBehaviorVerified = 'unverified';
      personaBehaviorVerifiedLabel = 'Unverified';
    }

    if (exp.condition === 'E3') {
      if (executionMode === 'hybrid') {
        e3ConstraintsStatus = 'unverified';
        e3ConstraintsLabel = 'Unverified (partial — fallback actions did not enforce E3)';
      } else if (personaInstructionsSent === 'no') {
        e3ConstraintsStatus = 'not_applied';
        e3ConstraintsLabel = 'Not applied';
      } else if (trace?.e3ConstraintsVerified === 'verified' && personaBehaviorVerified === 'yes') {
        e3ConstraintsStatus = 'verified';
        e3ConstraintsLabel = 'Verified';
      } else {
        e3ConstraintsStatus = 'unverified';
        e3ConstraintsLabel = 'Unverified';
      }
    } else {
      e3ConstraintsStatus = 'not_applicable';
      e3ConstraintsLabel = 'Not applicable (E2)';
    }
  }

  const personaInstructionsIncludedCount =
    exp.condition === 'E1'
      ? 0
      : Math.max(
          0,
          Number(
            trace?.personaInstructionsSentCount ??
              (personaInstructionsSent === 'yes' ? geminiActions : 0),
          ),
        );
  const actionPersonaNotesCount = actions.filter(
    (a) => a.decisionSource === 'gemini' && Boolean(a.personaBehaviorNote),
  ).length;
  const actionPersonaNonStopNotesCount = actions.filter(
    (a) => a.decisionSource === 'gemini' && a.actionType !== 'stop' && Boolean(a.personaBehaviorNote),
  ).length;
  const personaReasoningObserved =
    exp.condition === 'E1'
      ? false
      : Boolean(
          trace?.personaReasoningObserved ??
            ((trace?.personaBehaviorNotes?.length ?? 0) > 0 || actionPersonaNotesCount > 0),
        );
  const personaActionsObservedCount =
    exp.condition === 'E1'
      ? 0
      : Math.max(
          0,
          Number(trace?.personaActionsObservedCount ?? actionPersonaNonStopNotesCount),
        );
  const personaActionsObserved =
    exp.condition === 'E1'
      ? false
      : Boolean(trace?.personaActionsObserved ?? personaActionsObservedCount > 0);

  // If the trace explicitly records zero reasoning/action evidence (e.g. prompt sent without observed behavior),
  // never report Persona Behavior Verified as Verified.
  if (
    exp.condition !== 'E1' &&
    personaBehaviorVerified === 'yes' &&
    (trace?.personaReasoningObserved === false ||
      (Array.isArray(trace?.personaBehaviorNotes) &&
        trace.personaBehaviorNotes.length === 0 &&
        !personaReasoningObserved &&
        !personaActionsObserved))
  ) {
    personaBehaviorVerified = 'unverified';
    personaBehaviorVerifiedLabel = 'Unverified (prompt sent; persona-specific behavior not observed)';
  }

  // Information Extraction & Evidence Verification statuses
  const infoExtraction = trace?.infoExtraction ?? null;
  const isInfoTask = trace?.taskIntent === 'information_retrieval' || Boolean(infoExtraction);
  let informationExtractionStatus: InformationExtractionStatus;
  if (isInfoTask) {
    informationExtractionStatus = infoExtraction?.extractionStatus === 'verified' ? 'verified' : 'incomplete';
  } else {
    informationExtractionStatus = 'not_applicable';
  }
  const informationExtractionStatusLabel = formatInfoExtractionStatusLabel(informationExtractionStatus);

  let evidenceVerificationStatus: EvidenceVerificationStatus;
  if (infoExtraction) {
    evidenceVerificationStatus = infoExtraction.evidenceStatus === 'verified' ? 'verified' : 'incomplete';
  } else if (trace?.taskIntent === 'information_retrieval') {
    evidenceVerificationStatus = exp.status === 'completed' ? 'unverified' : 'incomplete';
  } else if (exp.accessRestriction) {
    evidenceVerificationStatus = 'not_applicable';
  } else if (exp.status === 'completed') {
    evidenceVerificationStatus = 'verified';
  } else {
    evidenceVerificationStatus = 'incomplete';
  }
  const evidenceVerificationStatusLabel = formatEvidenceVerificationStatusLabel(evidenceVerificationStatus);

  // D. Research Eligibility — strictly decoupled from Task Status and requires BOTH pure Gemini browser execution
  //    AND verified Gemini AI Evaluation (plus condition-specific persona/E3 verification).
  let researchEligibility: ResearchEligibilityStatus;
  let researchEligibilityReason: string;
  let personaComparisonIncluded = false;

  if (exp.status === 'running' || exp.status === 'queued') {
    researchEligibility = 'needs_review';
    researchEligibilityReason = 'Experiment is still running; research eligibility will be determined upon completion.';
  } else if (exp.isLegacyExcluded) {
    researchEligibility = 'ineligible';
    researchEligibilityReason = 'Excluded legacy scripted run.';
  } else if (exp.accessRestriction) {
    researchEligibility = 'ineligible';
    researchEligibilityReason = `External access restriction (${exp.accessRestriction.label}) prevented observing the live target website. Excluded from usability scoring and persona comparison.`;
  } else if (exp.taskMismatch?.detected) {
    researchEligibility = 'ineligible';
    researchEligibilityReason = 'Task-Website Mismatch — requested task does not belong to the target website domain. Excluded from primary usability and persona comparison.';
  } else if (!hasTraceMetadata) {
    researchEligibility = 'needs_review';
    researchEligibilityReason = 'Historical record lacks execution trace metadata; Gemini execution, evaluation provenance, and persona injection cannot be verified.';
  } else if (executionMode === 'hybrid') {
    if ((exp.condition === 'E2' || exp.condition === 'E3') && personaInstructionsSent === 'no') {
      researchEligibility = 'ineligible';
      researchEligibilityReason = `Hybrid run (${geminiActions} Gemini action(s), ${fallbackActions} fallback action(s)) where persona instructions were not sent to Gemini for ${exp.condition}.`;
    } else {
      researchEligibility = 'needs_review';
      researchEligibilityReason = `Hybrid run (${geminiActions} Gemini action(s), ${fallbackActions} fallback action(s)). Gemini did not execute the full session; excluded from primary persona comparison unless reviewed separately.`;
    }
  } else if (executionMode === 'fallback' || geminiActions === 0) {
    researchEligibility = 'ineligible';
    researchEligibilityReason =
      exp.condition === 'E1'
        ? 'Fallback-only baseline run (0 Gemini agent actions). Ineligible as a Gemini AI experiment.'
        : `Fallback-only run (${exp.condition}) with 0 Gemini agent actions. Deterministic fallback cannot qualify as a Gemini persona experiment.`;
  } else if (exp.status !== 'completed') {
    // Incomplete, unverified, blocked, failed, timed_out, or stopped runs must NEVER be treated as eligible completed-task research outcomes.
    researchEligibility = 'needs_review';
    researchEligibilityReason =
      exp.status === 'blocked'
        ? 'Task ended as blocked before verified completion. Excluded from primary completed-task research outcomes.'
        : `Task ended with status "${exp.status}" (not completed). Incomplete or unverified runs cannot be treated as eligible completed-task research outcomes.`;
  } else if (evaluationSource === 'fallback') {
    // Pure Gemini browser execution completed, but evaluation used rule-based fallback — NEVER mark Eligible for primary pure-Gemini analysis.
    const why = describeEvalFailureReason(lastApiError, rawFallbackReason, lastApiStatus);
    researchEligibility = 'needs_review';
    researchEligibilityReason = `Browser execution completed successfully, but Gemini evaluation was unavailable ${why}. The usability score was generated using rule-based fallback evaluation and is excluded from primary pure-Gemini analysis.`;
  } else if (evaluationSource !== 'gemini') {
    // Evaluation unavailable / unknown / not scored
    researchEligibility = 'needs_review';
    researchEligibilityReason =
      'Browser execution completed successfully, but a verified Gemini AI evaluation is unavailable for this run. Excluded from primary pure-Gemini analysis.';
  } else if (
    trace?.taskIntent === 'information_retrieval' &&
    (informationExtractionStatus !== 'verified' || evidenceVerificationStatus !== 'verified')
  ) {
    researchEligibility = 'needs_review';
    researchEligibilityReason =
      infoExtraction?.verificationNote ||
      'Information retrieval task lacks verified extracted answer content and supporting browser evidence. Excluded from primary pure-Gemini research.';
  } else {
    // Pure Gemini browser execution + Completed task + Verified Gemini AI Evaluation
    if (exp.condition === 'E1') {
      researchEligibility = 'eligible';
      researchEligibilityReason =
        'Eligible — completed pure Gemini AI baseline run (E1; persona constraints intentionally disabled) with verified Gemini AI evaluation.';
      personaComparisonIncluded = true;
    } else if (exp.condition === 'E2') {
      if (personaInstructionsSent === 'no') {
        researchEligibility = 'ineligible';
        researchEligibilityReason = 'Pure Gemini E2 run where persona instructions were not sent.';
      } else if (personaInstructionsSent === 'yes' && personaBehaviorVerified === 'yes') {
        researchEligibility = 'eligible';
        researchEligibilityReason =
          'Eligible — completed pure Gemini AI run with verified persona injection (E2) and verified Gemini AI evaluation.';
        personaComparisonIncluded = true;
      } else {
        researchEligibility = 'needs_review';
        researchEligibilityReason = 'Pure Gemini E2 run where persona injection or behavior could not be verified.';
      }
    } else {
      // E3
      if (personaInstructionsSent === 'no') {
        researchEligibility = 'ineligible';
        researchEligibilityReason = 'Pure Gemini E3 run where persona instructions were not sent.';
      } else if (
        personaInstructionsSent === 'yes' &&
        personaBehaviorVerified === 'yes' &&
        e3ConstraintsStatus === 'verified'
      ) {
        researchEligibility = 'eligible';
        researchEligibilityReason =
          'Eligible — completed pure Gemini AI run with verified persona, verified E3 human constraints, and verified Gemini AI evaluation.';
        personaComparisonIncluded = true;
      } else {
        researchEligibility = 'needs_review';
        researchEligibilityReason = 'Pure Gemini E3 run where persona or E3 human-constraint verification is incomplete.';
      }
    }
  }

  return {
    executionMode,
    executionModeLabel,
    executionModeReason: exp.executionModeReason ?? null,
    geminiActions,
    fallbackActions,
    browserLayerActions,
    apiCallsAttempted,
    apiCallsSucceeded,
    apiCallsFailed,
    lastApiStatus,
    lastApiError,
    retryWindow,
    fallbackCategory,
    fallbackCategoryLabel,
    fallbackReason,
    personaInstructionsSent,
    personaInstructionsSentLabel,
    personaInstructionsIncludedCount,
    personaReasoningObserved,
    personaActionsObserved,
    personaActionsObservedCount,
    personaBehaviorVerified,
    personaBehaviorVerifiedLabel,
    e3ConstraintsStatus,
    e3ConstraintsLabel,
    evaluationSource,
    evaluationSourceLabel,
    informationExtractionStatus,
    informationExtractionStatusLabel,
    evidenceVerificationStatus,
    evidenceVerificationStatusLabel,
    infoExtraction,
    researchEligibility,
    researchEligibilityLabel: formatEligibilityLabel(researchEligibility),
    researchEligibilityReason,
    personaComparisonIncluded,
    taskCompleted: Boolean(exp.metrics.taskCompleted),
    hasTraceMetadata,
    validationRejections: trace?.validationRejections ?? 0,
    captchaDetectedBy: trace?.captchaDetectedBy ?? null,
    taskIntent: trace?.taskIntent ?? null,
    observedProductsCount: trace?.observedProductsCount ?? 0,
    detailPagesInspectedCount: trace?.detailPagesInspectedCount ?? trace?.observedProductsCount ?? 0,
    listingLevelProductsCount: trace?.listingLevelProductsCount ?? 0,
    productDetailRateLimited: Boolean(trace?.productDetailRateLimited),
    rateLimitRetryCount: Math.max(0, Number(trace?.rateLimitRetryCount ?? 0)),
    avgGeminiLatencyMs: trace?.avgGeminiLatencyMs ?? null,
    configuredModel: trace?.geminiModel || exp.aiModel,
  };
}
