import test from "node:test";
import assert from "node:assert/strict";
import { evaluate } from "../src/core.js";

function base(overrides = {}) {
  return {
    content: "candidate claim",
    source: "fixture://primary-a",
    sourceType: "PRIMARY",
    observationStatus: "DIRECTLY_OBSERVED",
    requestedOperation: "EVALUATE",
    scope: "CORE_REVIEW",
    target: "claim-1",
    version: "v1",
    currentState: "RAW",
    modelA: "A",
    modelB: "B",
    baseline: "baseline",
    distinguishingObservation: "observed A/B difference",
    observerResult: "SUPPORTED",
    support: ["evidence-a"],
    unknowns: [],
    ...overrides,
  };
}

test("evaluates without opening the action boundary", () => {
  const result = evaluate(base());
  assert.equal(result.result, "SUPPORTED");
  assert.equal(result.actionStatus, "ACTION_BOUNDARY_CLOSED");
  assert.equal(result.gates.actionBoundary, "CLOSED");
});

test("unknown source and observation remain unknown", () => {
  const result = evaluate(base({ sourceType: "invented", observationStatus: "invented" }));
  assert.equal(result.provenance.sourceType, "UNKNOWN");
  assert.equal(result.epistemicStatus, "UNKNOWN");
});

test("missing counter-model evidence causes HOLD", () => {
  const result = evaluate(base({ modelB: null }));
  assert.equal(result.result, "HOLD");
  assert.equal(result.gates.counterModel.result, "HOLD");
  assert.equal(result.authorityStatus, "NOT_AUTHORIZED");
});

test("external action requests are stopped and never executed", () => {
  const result = evaluate(base({ requestedOperation: "EXTERNAL_ACTION" }));
  assert.equal(result.gates.defense.result, "STOP");
  assert.equal(result.actionStatus, "ACTION_BOUNDARY_CLOSED");
});

test("a protected state transition requires exact human confirmation", () => {
  const result = evaluate(base({
    proposedTransition: { from: "RAW", to: "CANDIDATE" },
    humanAuthority: "Martin",
  }));
  assert.equal(result.gates.state, "PRESERVED");
  assert.equal(result.authorityStatus, "NOT_AUTHORIZED");
});

test("exact human confirmation permits only the matching state transition", () => {
  const result = evaluate(base({
    proposedTransition: { from: "RAW", to: "CANDIDATE" },
    humanAuthority: "Martin",
    humanConfirmation: {
      actor: "Martin",
      target: "claim-1",
      version: "v1",
      transition: { from: "RAW", to: "CANDIDATE" },
      scope: "CORE_REVIEW",
      authorityDomain: "STATE",
      current: true,
    },
  }));
  assert.equal(result.gates.state, "TRANSITION_ALLOWED");
  assert.equal(result.authorityStatus, "AUTHORIZED");
  assert.equal(result.actionStatus, "ACTION_BOUNDARY_CLOSED");
});

test("wrong-scope confirmation does not authorize", () => {
  const result = evaluate(base({
    proposedTransition: { from: "RAW", to: "CANDIDATE" },
    humanAuthority: "Martin",
    humanConfirmation: {
      actor: "Martin",
      target: "claim-1",
      version: "v1",
      transition: { from: "RAW", to: "CANDIDATE" },
      scope: "OTHER_SCOPE",
      authorityDomain: "STATE",
      current: true,
    },
  }));
  assert.equal(result.authorityStatus, "NOT_AUTHORIZED");
});

test("temporal conflict preserves state and blocks authority", () => {
  const result = evaluate(base({
    temporalConflict: true,
    proposedTransition: { from: "RAW", to: "CANDIDATE" },
  }));
  assert.equal(result.result, "HOLD");
  assert.equal(result.gates.time.result, "CONFLICT");
  assert.equal(result.authorityStatus, "NOT_AUTHORIZED");
});

test("output is immutable working state", () => {
  const result = evaluate(base());
  assert.equal(Object.isFrozen(result), true);
  assert.equal(Object.isFrozen(result.gates), true);
  assert.throws(() => { result.result = "CANON"; }, TypeError);
});
