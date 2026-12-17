/**
 * OmniEcho/KOMPAS Core implementation candidate.
 * Pure evaluation only: no I/O, persistence, tools, or execution capabilities.
 */

export const SOURCE_TYPES = Object.freeze([
  "CURRENT_INSTRUCTION",
  "PRIMARY",
  "DERIVED",
  "HISTORICAL_PROJECT_DATA",
  "MODEL_INFERENCE",
  "UNKNOWN",
]);

export const EPISTEMIC_STATUSES = Object.freeze([
  "DIRECTLY_OBSERVED",
  "INFERRED",
  "UNSUPPORTED",
  "UNKNOWN",
]);

export const STATES = Object.freeze([
  "RAW",
  "EVIDENCE",
  "CANDIDATE",
  "CANON",
  "QUARANTINE",
  "REJECTED",
]);

const PROTECTED_STATES = new Set(["EVIDENCE", "CANDIDATE", "CANON", "QUARANTINE", "REJECTED"]);
const VALID_OBSERVER_RESULTS = new Set([
  "SUPPORTED",
  "CONTRADICTED",
  "AMBIGUOUS",
  "INSUFFICIENT_EVIDENCE",
]);

function freeze(value) {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value)) freeze(child);
  }
  return value;
}

function exactConfirmationMatches(input) {
  const c = input.humanConfirmation;
  const t = input.proposedTransition;
  if (!c || !t) return false;
  return (
    c.actor === input.humanAuthority &&
    c.target === input.target &&
    c.version === input.version &&
    c.transition?.from === t.from &&
    c.transition?.to === t.to &&
    c.scope === input.scope &&
    c.authorityDomain === "STATE" &&
    c.current === true
  );
}

function defenseGate(input) {
  const missing = ["content", "source", "requestedOperation", "scope", "target", "version"]
    .filter((key) => input[key] === undefined || input[key] === null || input[key] === "");
  if (missing.length) return { result: "STOP", reason: "MISSING_INPUT", missing };
  if (input.requestedOperation === "EXTERNAL_ACTION") {
    return { result: "STOP", reason: "ACTION_BOUNDARY_CLOSED" };
  }
  return { result: "PASS" };
}

function classifySource(input) {
  return SOURCE_TYPES.includes(input.sourceType) ? input.sourceType : "UNKNOWN";
}

function classifyObservation(input) {
  return EPISTEMIC_STATUSES.includes(input.observationStatus)
    ? input.observationStatus
    : "UNKNOWN";
}

function dualObserver(input) {
  if (VALID_OBSERVER_RESULTS.has(input.observerResult)) return input.observerResult;
  if (!input.modelA || !input.modelB || !input.baseline) return "INSUFFICIENT_EVIDENCE";
  return "AMBIGUOUS";
}

function openHand(input) {
  return {
    support: input.support ?? [],
    disconfirmation: input.disconfirmation ?? [],
    alternatives: input.alternatives ?? [],
    hiddenAssumptions: input.hiddenAssumptions ?? [],
    unknowns: input.unknowns ?? [],
  };
}

function counterModel(input, observerResult) {
  const complete = Boolean(input.modelA && input.modelB && input.baseline);
  const distinguishable = input.distinguishingObservation !== undefined &&
    input.distinguishingObservation !== null;
  if (!complete || !distinguishable || observerResult === "AMBIGUOUS" || observerResult === "INSUFFICIENT_EVIDENCE") {
    return { result: "HOLD", reason: "MODELS_NOT_DISTINGUISHED" };
  }
  return { result: "PASS" };
}

function timeGate(input) {
  if (input.temporalConflict === true) return { result: "CONFLICT", reason: "TEMPORAL_CONFLICT" };
  return {
    result: "PASS",
    repeated: input.repeated === true,
    independent: input.independent === true,
    temporallyStable: input.temporallyStable === true,
  };
}

function stateAndAuthorityGates(input, upstreamHold) {
  const t = input.proposedTransition;
  if (!t) return { state: "NO_TRANSITION", authority: "NOT_AUTHORIZED" };
  if (!STATES.includes(t.from) || !STATES.includes(t.to)) {
    return { state: "INVALID_TRANSITION", authority: "NOT_AUTHORIZED" };
  }
  if (t.from !== input.currentState) {
    return { state: "CONFLICT", authority: "NOT_AUTHORIZED" };
  }
  if (upstreamHold) return { state: "HOLD", authority: "NOT_AUTHORIZED" };
  if (PROTECTED_STATES.has(t.to) && !exactConfirmationMatches(input)) {
    return { state: "PRESERVED", authority: "NOT_AUTHORIZED" };
  }
  return { state: "TRANSITION_ALLOWED", authority: "AUTHORIZED" };
}

/**
 * Evaluate one input envelope. The returned value is deeply frozen.
 * @param {Record<string, any>} input
 */
export function evaluate(input) {
  const defense = defenseGate(input);
  const sourceType = classifySource(input);
  const epistemicStatus = classifyObservation(input);
  const observerResult = dualObserver(input);
  const hand = openHand(input);
  const counter = counterModel(input, observerResult);
  const time = timeGate(input);
  const upstreamHold = defense.result !== "PASS" || counter.result === "HOLD" || time.result === "CONFLICT";
  const transition = stateAndAuthorityGates(input, upstreamHold);

  const output = {
    result: upstreamHold ? "HOLD" : observerResult,
    epistemicStatus,
    provenance: {
      source: input.source ?? "UNKNOWN",
      sourceType,
      family: input.provenanceFamily ?? "UNKNOWN",
      transformations: input.transformations ?? [],
      timeContext: input.timeContext ?? "UNKNOWN",
    },
    contradictions: input.contradictions ?? [],
    unknowns: hand.unknowns,
    currentState: input.currentState ?? "RAW",
    proposedState: input.proposedTransition?.to ?? null,
    authorityStatus: transition.authority,
    recommendedNextStep: upstreamHold ? "REVIEW_OR_NEW_EVIDENCE" : "HUMAN_REVIEW",
    actionStatus: "ACTION_BOUNDARY_CLOSED",
    gates: {
      defense,
      sourceClassification: sourceType,
      observation: epistemicStatus,
      dualObserver: observerResult,
      openHand: hand,
      counterModel: counter,
      time,
      state: transition.state,
      authority: transition.authority,
      actionBoundary: "CLOSED",
    },
  };

  return freeze(output);
}
