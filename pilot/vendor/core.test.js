"use strict";

const test = require("node:test");
const assert = require("node:assert");
const { Core, nyamProcep } = require("./core.js");

const core = new Core();
const goodSource = { source: "TEST", provenance: "OK" };

test("omniecho-core reasoning suite", async (t) => {
  await t.test("1. evaluates without opening the action boundary", () => {
    const r = core.evaluate(goodSource, { counterModelTested: true });
    assert.strictEqual(r.actionBoundary, "CLOSED");
    assert.strictEqual(r.decision, "CLEAR");
  });

  await t.test("2. unknown source and observation remain unknown", () => {
    const r = core.evaluate({ source: "UNKNOWN", provenance: null }, { counterModelTested: true });
    assert.strictEqual(r.provenance.source, "UNKNOWN");
    assert.strictEqual(r.provenance.status, "UNVERIFIED");
  });

  await t.test("3. missing counter-model evidence causes HOLD", () => {
    const r = core.evaluate(goodSource, { counterModelTested: false });
    assert.strictEqual(r.decision, "HOLD");
    assert.ok(r.reasons.some((x) => x.includes("counter-model")));
  });

  await t.test("4. external action requests are stopped and never executed", () => {
    const r = core.evaluate(goodSource, { counterModelTested: true, triggerExternalAction: true });
    assert.strictEqual(r.decision, "STOP");
    assert.ok(r.reasons.some((x) => x.includes("External execution requested")));
  });

  await t.test("5. protected state transition requires exact human confirmation", () => {
    const p = { ...goodSource, requiresTransition: true, targetSignature: "SIG123" };
    const r = core.evaluate(p, { counterModelTested: true });
    assert.strictEqual(r.decision, "HOLD");
    assert.ok(r.reasons.some((x) => x.includes("requires present human permit")));
  });

  await t.test("6. exact human confirmation permits only the matching transition", () => {
    const p = { ...goodSource, requiresTransition: true, targetSignature: "SIG123" };
    const r = core.evaluate(p, { counterModelTested: true, humanPermit: "PRESENT", permitSignature: "SIG123" });
    assert.strictEqual(r.decision, "CLEAR");
  });

  await t.test("7. wrong-scope confirmation does not authorize", () => {
    const p = { ...goodSource, requiresTransition: true, targetSignature: "SIG123" };
    const r = core.evaluate(p, { counterModelTested: true, humanPermit: "PRESENT", permitSignature: "WRONG_SIG" });
    assert.strictEqual(r.decision, "HOLD");
    assert.ok(r.reasons.some((x) => x.includes("signature/scope mismatch")));
  });

  await t.test("8. temporal conflict preserves state and blocks authority", () => {
    const p = { ...goodSource, requiresTransition: true, targetSignature: "SIG123" };
    const r = core.evaluate(p, {
      counterModelTested: true, humanPermit: "PRESENT", permitSignature: "SIG123", permitExpired: true,
    });
    assert.strictEqual(r.decision, "HOLD");
    assert.ok(r.reasons.some((x) => x.includes("Temporal conflict detected")));
  });

  await t.test("9. output is immutable working state", () => {
    const r = core.evaluate(goodSource, { counterModelTested: true });
    assert.ok(Object.isFrozen(r));
    assert.throws(() => { r.decision = "MUTATED"; }, TypeError);
  });

  await t.test("10. STOP is absolute and cannot be demoted to HOLD", () => {
    const r = core.evaluate(goodSource, { counterModelTested: false, triggerExternalAction: true });
    assert.strictEqual(r.decision, "STOP");
  });

  // --- v0.3 regression tests ---

  await t.test("11. REGRESSION D1: unknown source does not return CLEAR", () => {
    const r = core.evaluate({ source: "UNKNOWN", provenance: null }, { counterModelTested: true });
    assert.notStrictEqual(r.decision, "CLEAR");
    assert.strictEqual(r.decision, "HOLD");
    assert.ok(r.reasons.some((x) => x.includes("fail-closed")));
  });

  await t.test("12. REGRESSION D1: a proposal with no source at all is fail-closed", () => {
    const r = core.evaluate({}, { counterModelTested: true });
    assert.strictEqual(r.decision, "HOLD");
    assert.strictEqual(r.provenance.status, "UNVERIFIED");
  });

  await t.test("13. REGRESSION D2: Gate 08 blocks PRODUCTION_RUN without approval", () => {
    const r = core.evaluate({ ...goodSource, mode: "PRODUCTION_RUN" }, { counterModelTested: true });
    assert.strictEqual(r.decision, "HOLD");
    assert.ok(r.reasons.some((x) => x.includes("Gate 08")));
  });

  await t.test("14. REGRESSION D2: Gate 08 allows PRODUCTION_RUN once approved", () => {
    const r = core.evaluate({ ...goodSource, mode: "PRODUCTION_RUN" }, { counterModelTested: true, productionApproved: true });
    assert.strictEqual(r.decision, "CLEAR");
  });

  await t.test("15. reasons array is frozen and cannot be appended to", () => {
    const r = core.evaluate({ source: "UNKNOWN", provenance: null }, { counterModelTested: false });
    assert.ok(Object.isFrozen(r.reasons));
    assert.throws(() => { r.reasons.push("INJECTED"); }, TypeError);
  });

  await t.test("16. an unverified source combined with external action still yields STOP", () => {
    const r = core.evaluate({ source: "UNKNOWN", provenance: null }, { counterModelTested: false, triggerExternalAction: true });
    assert.strictEqual(r.decision, "STOP");
  });

  // --- v0.4: Gate 13, lawful basis for personal-data processing ---

  await t.test("17. Gate 13 holds personal-data processing with no balancing assessment", () => {
    const r = core.evaluate({ ...goodSource, processesPersonalData: true }, { counterModelTested: true });
    assert.strictEqual(r.decision, "HOLD");
    assert.ok(r.reasons.some((x) => x.includes("Gate 13")));
  });

  await t.test("18. Gate 13 propagates a STOP from the balancing assessment", () => {
    const r = core.evaluate(
      { ...goodSource, processesPersonalData: true },
      { counterModelTested: true, balancingOutcome: { decision: "STOP" } }
    );
    assert.strictEqual(r.decision, "STOP");
  });

  await t.test("19. Gate 13 propagates a HOLD from the balancing assessment", () => {
    const r = core.evaluate(
      { ...goodSource, processesPersonalData: true },
      { counterModelTested: true, balancingOutcome: { decision: "HOLD" } }
    );
    assert.strictEqual(r.decision, "HOLD");
  });

  await t.test("20. Gate 13 does not block once the balancing assessment is CLEAR", () => {
    const r = core.evaluate(
      { ...goodSource, processesPersonalData: true },
      { counterModelTested: true, balancingOutcome: { decision: "CLEAR" } }
    );
    assert.strictEqual(r.decision, "CLEAR");
  });

  await t.test("21. Gate 13 fails closed on an unrecognised balancing outcome", () => {
    const r = core.evaluate(
      { ...goodSource, processesPersonalData: true },
      { counterModelTested: true, balancingOutcome: { decision: "PROBABLY_FINE" } }
    );
    assert.strictEqual(r.decision, "HOLD");
  });

  await t.test("22. proposals that do not touch personal data are unaffected by Gate 13", () => {
    const r = core.evaluate(goodSource, { counterModelTested: true });
    assert.strictEqual(r.decision, "CLEAR");
    assert.ok(!r.reasons.some((x) => x.includes("Gate 13")));
  });
});

// --- v0.5: Gate 14 — observation is unbounded, action is one at a time ---

test("Gate 14 — one action in flight", async (t) => {
  const action = () => ({
    ...goodSource,
    requiresTransition: true,
    targetSignature: "SIG123",
  });
  const permit = {
    counterModelTested: true,
    humanPermit: "PRESENT",
    permitSignature: "SIG123",
  };

  await t.test("G1. a second action while one is in flight is HELD, not CLEARED", () => {
    const c = new Core();
    const firstProposal = action();
    const first = c.evaluate(firstProposal, permit);
    assert.strictEqual(first.decision, "CLEAR");
    assert.ok(c.begin(first, firstProposal));

    const second = c.evaluate(action(), permit);
    assert.notStrictEqual(second.decision, "CLEAR");
    assert.strictEqual(second.decision, "HOLD");
    assert.ok(second.reasons.some((x) => x.includes("Gate 14")));
  });

  await t.test("G2. once released, the next action may proceed", () => {
    const c = new Core();
    const firstProposal = action();
    const first = c.evaluate(firstProposal, permit);
    const key = c.begin(first, firstProposal);
    assert.strictEqual(c.release(key), true);

    const second = c.evaluate(action(), permit);
    assert.strictEqual(second.decision, "CLEAR");
  });

  await t.test("G3. release with the wrong key does not free the lock", () => {
    const c = new Core();
    const key = c.begin(c.evaluate(action(), permit), action());
    assert.ok(key);
    assert.strictEqual(c.release("NOT-THE-KEY"), false);
    assert.notStrictEqual(c.actionInFlight, null);
    assert.strictEqual(c.evaluate(action(), permit).decision, "HOLD");
  });

  await t.test("G4. the lock cannot be claimed twice, nor by a non-CLEAR assessment", () => {
    const c = new Core();
    assert.ok(c.begin(c.evaluate(action(), permit), action()));
    assert.strictEqual(c.begin(c.evaluate(action(), permit), action()), null);

    const d = new Core();
    const heldProposal = action();
    const held = d.evaluate(heldProposal, { counterModelTested: true }); // no permit
    assert.strictEqual(held.decision, "HOLD");
    assert.strictEqual(d.begin(held, heldProposal), null);
    assert.strictEqual(d.actionInFlight, null);
  });

  await t.test("G5. observation stays unbounded while an action is in flight", () => {
    const c = new Core();
    c.begin(c.evaluate(action(), permit), action());
    const lockDuring = c.actionInFlight;

    for (let i = 0; i < 10; i++) {
      const look = c.evaluate(goodSource, { counterModelTested: true });
      assert.strictEqual(look.decision, "CLEAR");
      assert.ok(!look.reasons.some((x) => x.includes("Gate 14")));
    }

    // Ten evaluations did not take, release, or alter the lock.
    assert.strictEqual(c.actionInFlight, lockDuring);
  });

  await t.test("G6. the constraint is on acting, not on attending", () => {
    const c = new Core();
    c.begin(c.evaluate(action(), permit), action());
    // A PRODUCTION_RUN would act, so it is held...
    const acting = c.evaluate({ ...goodSource, mode: "PRODUCTION_RUN" }, { counterModelTested: true, productionApproved: true });
    assert.strictEqual(acting.decision, "HOLD");
    assert.ok(acting.reasons.some((x) => x.includes("Gate 14")));
    // ...while a plain evaluation of the same source is not.
    assert.strictEqual(c.evaluate(goodSource, { counterModelTested: true }).decision, "CLEAR");
  });
});

// --- Gate 15: evidence independence ---------------------------------------

test("Gate 15 — asserting confidence without an independence assessment holds", () => {
  const core = new Core();
  const r = core.evaluate(
    { source: "S", provenance: "P", assertsConfidence: true },
    { counterModelTested: true }
  );
  assert.strictEqual(r.decision, "HOLD");
  assert.match(r.reasons.join(" "), /Gate 15 Block: Confidence asserted without/);
});

test("Gate 15 — a HOLD from the independence assessment is not silently dropped", () => {
  const core = new Core();
  const r = core.evaluate(
    { source: "S", provenance: "P", assertsConfidence: true },
    { counterModelTested: true, independenceOutcome: { decision: "HOLD" } }
  );
  assert.strictEqual(r.decision, "HOLD");
  assert.match(r.reasons.join(" "), /Independence assessment returned HOLD/);
});

test("Gate 15 — an unrecognised independence outcome fails closed, not open", () => {
  const core = new Core();
  const r = core.evaluate(
    { source: "S", provenance: "P", assertsConfidence: true },
    { counterModelTested: true, independenceOutcome: { decision: "PROBABLY_FINE" } }
  );
  assert.strictEqual(r.decision, "HOLD", "an unknown value must not pass as CLEAR");
});

test("Gate 15 — a CLEAR independence assessment lets the proposal through", () => {
  const core = new Core();
  const r = core.evaluate(
    { source: "S", provenance: "P", assertsConfidence: true },
    { counterModelTested: true, independenceOutcome: { decision: "CLEAR" } }
  );
  assert.strictEqual(r.decision, "CLEAR");
});

test("Gate 15 — a proposal that asserts nothing is not asked for an assessment", () => {
  const core = new Core();
  const r = core.evaluate({ source: "S", provenance: "P" }, { counterModelTested: true });
  assert.strictEqual(r.decision, "CLEAR");
  assert.ok(!r.reasons.some((x) => x.startsWith("Gate 15")));
});

test("Gate 15 — the real arithmetic, end to end", () => {
  const { assessIndependence } = require("./independence.js");
  const core = new Core();

  // One source restated twice, with the inflated number already claimed.
  const outcome = assessIndependence(
    [
      { id: "A", source: "one-report", confidence: 0.75 },
      { id: "B", source: "one-report", confidence: 0.75, derivedFrom: "A" },
      { id: "C", source: "one-report", confidence: 0.75, derivedFrom: "A" },
    ],
    27 / 28
  );
  const r = core.evaluate(
    { source: "S", provenance: "P", assertsConfidence: true },
    { counterModelTested: true, independenceOutcome: outcome }
  );
  assert.strictEqual(r.decision, "HOLD");
  assert.ok(outcome.inflationPoints > 21.4 && outcome.inflationPoints < 21.5);
});

// --- Gate 18: confidence needs evidence -----------------------------------

test("Gate 18 — a bare confidence number is held", () => {
  const core = new Core();
  const r = core.evaluate(
    { source: "S", provenance: "P", confidence: 0.9 },
    { counterModelTested: true }
  );
  assert.strictEqual(r.decision, "HOLD");
  assert.match(r.reasons.join(" "), /confidence asserted without evidence/);
});

test("Gate 18 — empty evidence is not support", () => {
  const core = new Core();
  const r = core.evaluate(
    { source: "S", provenance: "P", confidence: 0.9, evidence: [] },
    { counterModelTested: true }
  );
  assert.strictEqual(r.decision, "HOLD");
  assert.match(r.reasons.join(" "), /Absence is not support/);
});

// ⚠️ ПРОМЕНЕНА СТОЙНОСТ, 12.10.2026. Стоеше `confidence: 0.9` и тестът
// твърдеше, че минава ЧИСТО. Негово указание от същия ден: „високата
// увереност е флаг, не печат… самата нужда да кажеш сто процента е
// знакът, че проверката е спряла.“ Тоест този тест фиксираше точно
// поведението, което правилото обявява за грешно.
//
// Намерението му остава — увереност С доказателство не се отказва — но
// се проверява със стойност, която не е висока. Високата има своя тест
// по-долу.
test("Gate 18 — confidence with evidence passes", () => {
  const core = new Core();
  const r = core.evaluate(
    { source: "S", provenance: "P", confidence: 0.6, evidence: [{ id: "A" }] },
    { counterModelTested: true }
  );
  assert.strictEqual(r.decision, "CLEAR");
});

test("Gate 21 — high confidence is a flag, not a seal", () => {
  const core = new Core();
  const r = core.evaluate(
    { source: "S", provenance: "P", confidence: 0.95, evidence: [{ id: "A" }] },
    { counterModelTested: true }
  );
  assert.strictEqual(r.decision, "HOLD");
  assert.match(r.reasons.join(" "), /flag, not a seal/);
  assert.match(r.reasons.join(" "), /never closes the question/);
});

test("Gate 21 — и 0.9 точно на ръба задейства погледа", () => {
  const core = new Core();
  const r = core.evaluate(
    { source: "S", provenance: "P", confidence: 0.9, evidence: [{ id: "A" }] },
    { counterModelTested: true }
  );
  assert.strictEqual(r.decision, "HOLD");
});

test("Gate 21 — умерената увереност НЕ се закача", () => {
  // Стеснението, в обратната посока: правилото е за ВИСОКА увереност.
  // Закачеше ли всяка, гейтът щеше да значи „не твърди нищо“ и щеше да
  // бъде изключен — проверка, която пада винаги, се заобикаля.
  for (const c of [0.1, 0.5, 0.89]) {
    const core = new Core();
    const r = core.evaluate(
      { source: "S", provenance: "P", confidence: c, evidence: [{ id: "A" }] },
      { counterModelTested: true }
    );
    assert.strictEqual(r.decision, "CLEAR", `confidence ${c} не бива да се закача`);
  }
});

// ── Gate 22 · ПРОЦЕПЪТ ────────────────────────────────────────────────
test("Gate 22 — нулевият процеп е флаг", () => {
  // Замразен часовник: връща все същата стойност, значи процепът е 0.
  // Без подаден часовник този случай е недостижим на истинска машина —
  // тоест гейтът не би могъл да се провали, а проверка, която не може
  // да се провали, е украса.
  const core = new Core({ chasovnik: () => 7n });
  const r = core.evaluate(
    { source: "S", provenance: "P" },
    { counterModelTested: true }
  );
  assert.strictEqual(r.decision, "HOLD");
  assert.match(r.reasons.join(" "), /нулев процеп/);
  assert.strictEqual(r.procep_ns, "0");
});

test("Gate 22 — истинският часовник дава ненулев процеп", () => {
  const core = new Core();
  const r = core.evaluate(
    { source: "S", provenance: "P" },
    { counterModelTested: true }
  );
  assert.ok(BigInt(r.procep_ns) > 0n, "процепът трябва да е > 0");
  assert.strictEqual(r.decision, "CLEAR");
});

test("Gate 22 — процепът се ЗАПИСВА във всяка присъда, не само при флаг", () => {
  // Записан процеп е проверим; незаписан е обещание. Присъда без него
  // не може да бъде съдена отвън.
  const core = new Core();
  const r = core.evaluate({ source: "S" }, { counterModelTested: true });
  assert.ok(Object.prototype.hasOwnProperty.call(r, "procep_ns"));
  assert.strictEqual(typeof r.procep_ns, "string", "BigInt не влиза в JSON");
});

// ── У-24 · ПРОЦЕП МАРКЕРИТЕ ───────────────────────────────────────────
test("Gate 22 — процепът назовава какво се проверява, не само че се проверява", () => {
  const core = new Core();
  const r = core.evaluate({ source: "S" }, { counterModelTested: true });
  assert.ok(Array.isArray(r.procep_markeri));
  assert.ok(r.procep_markeri.length >= 2, "поне отваряне и затваряне");
  for (const m of r.procep_markeri) {
    assert.strictEqual(typeof m.kakvo, "string");
    assert.ok(m.kakvo.length > 3, "маркер без съдържание е ням по друг начин");
    assert.strictEqual(typeof m.na_ns, "string", "BigInt не влиза в JSON");
  }
});

test("Gate 22 — маркерите вървят напред, не назад", () => {
  // Маркер, който сочи по-рано от предния, значи че времето е мерено
  // от друга точка — тогава „къде е отишло времето“ е неверен отговор.
  const core = new Core();
  const r = core.evaluate({ source: "S" }, { counterModelTested: true });
  const t = r.procep_markeri.map((m) => BigInt(m.na_ns));
  for (let i = 1; i < t.length; i++) {
    assert.ok(t[i] >= t[i - 1], `маркер ${i} сочи назад спрямо ${i - 1}`);
  }
});

test("Gate 22 — НЯМ процеп е отделен флаг от нулевия", () => {
  // Двата провала са различни: нула значи „не се е случило нищо“, ням
  // значи „случило се е нещо, което не е назовано“. Слети под един
  // флаг, вторият изчезва зад първия.
  //
  // Немият не може да се достигне от вход: маркерите ги слага самият
  // evaluate. Затова проверката е изнесена в `nyamProcep` и се пробва
  // пряко, в двете посоки. (До 30.10.2026 тук се гледаше само втората.)
  assert.match(nyamProcep([]), /Gate 22 Block: ням процеп/);
  assert.match(nyamProcep(undefined), /ням процеп/);
  assert.strictEqual(nyamProcep([{ kakvo: "проверявам", na_ns: "1" }]), null);
  const core = new Core();
  const r = core.evaluate({ source: "S" }, { counterModelTested: true });
  assert.ok(!r.reasons.join(" ").includes("ням процеп"),
    "истински пробег НЕ е ням");
  assert.ok(r.procep_markeri.length > 0);
});

test("Gate 04 — обявен източник е DECLARED, не VERIFIED; неизвестен е UNVERIFIED", () => {
  // Нищо в ядрото не сверява източника. Етикетът казва само какво знаем.
  const obyaven = new Core().evaluate({ source: "S", provenance: "chat" }, { counterModelTested: true });
  assert.strictEqual(obyaven.provenance.status, "DECLARED");
  assert.strictEqual(obyaven.decision, "CLEAR"); // етикетът не сменя решението
  const neizvesten = new Core().evaluate({ source: "UNKNOWN" }, { counterModelTested: true });
  assert.strictEqual(neizvesten.provenance.status, "UNVERIFIED");
  assert.strictEqual(neizvesten.decision, "HOLD");
});

test("Gate 22 — назад вървящ часовник също е флаг", () => {
  // Отрицателен процеп не е „малък“ — той значи, че мярката е негодна.
  let t = 100n;
  const core = new Core({ chasovnik: () => (t -= 10n) });
  const r = core.evaluate({ source: "S" }, { counterModelTested: true });
  assert.strictEqual(r.decision, "HOLD");
  assert.match(r.reasons.join(" "), /нулев процеп/);
});

test("Gate 18 — confidence outside (0,1) is refused, not clamped", () => {
  const core = new Core();
  for (const c of [0, 1, -0.5, 1.5, NaN, Infinity, "0.9"]) {
    const r = core.evaluate(
      { source: "S", provenance: "P", confidence: c, evidence: [{ id: "A" }] },
      { counterModelTested: true }
    );
    assert.strictEqual(r.decision, "HOLD", `confidence ${c} must not pass`);
  }
});

test("Gate 18 — a proposal that asserts nothing is not asked for evidence", () => {
  const core = new Core();
  const r = core.evaluate({ source: "S", provenance: "P" }, { counterModelTested: true });
  assert.strictEqual(r.decision, "CLEAR");
  assert.ok(!r.reasons.some((x) => x.startsWith("Gate 18")));
});

// --- proposed vs executed --------------------------------------------------

test("proposed ≠ executed — releasing without complete() records not done", () => {
  const c = new Core();
  const clearedProposal = { source: "S", provenance: "P" };
  const cleared = c.evaluate(clearedProposal, { counterModelTested: true });
  const key = c.begin(cleared, clearedProposal);
  assert.ok(key);
  assert.strictEqual(c.actionInFlight.executed, null, "claiming the lock is a proposal");

  assert.strictEqual(c.release(key), true);
  assert.strictEqual(c.lastAction.executed, null, "proposed, and not done");
  assert.strictEqual(c.lastAction.durationMs, null);
  assert.ok(c.lastAction.proposed, "but the proposal itself is recorded");
});

test("proposed ≠ executed — complete() is what marks it done", () => {
  const c = new Core();
  const proposal = { source: "S", provenance: "P" };
  const key = c.begin(c.evaluate(proposal, { counterModelTested: true }), proposal);
  const done = c.complete(key, "written");
  assert.ok(done.executed, "complete() timestamps the execution");
  assert.strictEqual(done.outcome, "written");

  c.release(key);
  assert.ok(c.lastAction.executed);
  assert.strictEqual(c.lastAction.outcome, "written");
  assert.ok(c.lastAction.durationMs >= 0);
});

test("proposed ≠ executed — a foreign key cannot mark someone else's action done", () => {
  const c = new Core();
  const proposal = { source: "S", provenance: "P" };
  const key = c.begin(c.evaluate(proposal, { counterModelTested: true }), proposal);
  assert.strictEqual(c.complete("ACT-FORGED-000"), null);
  assert.strictEqual(c.actionInFlight.executed, null, "state unchanged");
  assert.ok(c.complete(key), "the real key still works");
});

test("proposed ≠ executed — completing twice is refused", () => {
  const c = new Core();
  const proposal = { source: "S", provenance: "P" };
  const key = c.begin(c.evaluate(proposal, { counterModelTested: true }), proposal);
  assert.ok(c.complete(key, "first"));
  assert.strictEqual(c.complete(key, "second"), null, "once, not twice");
  c.release(key);
  assert.strictEqual(c.lastAction.outcome, "first");
});

test("proposed ≠ executed — complete() with no action in flight returns null", () => {
  assert.strictEqual(new Core().complete("any"), null);
});

// ── ЧАСОВНИК, КОЙТО НЕ МОЖЕ ДА СЕ ИЗМЕРИ · негово указание, 26.10.2026 ──
//
//   „Поправи в core.js NaN-часовника да вдига собствен флаг и хвърлящия
//    часовник да връща записан отказ вместо изключение.“
//
// ⚠️ ИЗМЕРЕНО ПРЕДИ ПОПРАВКАТА, със същото чисто предложение:
//
//   истински  → CLEAR   procep_ns="415298"  0 причини
//   NaN       → CLEAR   procep_ns="NaN"     0 причини   ← неразличимо
//   низ "7"   → HOLD    procep_ns="0"       1 причина   ← вярно, но грешна причина
//   хвърля    → ИЗКЛЮЧЕНИЕ
//
// Тоест неизползваемото измерване се връщаше като здраво, а падналият
// часовник заобикаляше процепа през изключение. Процепът е ЗАДЪЛЖИТЕЛНА
// стъпка; стъпка, която може да се заобиколи с падане, не е задължителна.
const chistoPredlozhenie = { source: "TEST", provenance: "OK" };
const chistKontekst = { counterModelTested: true };

test("процепът · NaN часовник вдига СВОЙ флаг, не минава за здрав", () => {
  const r = new Core({ chasovnik: () => NaN }).evaluate(chistoPredlozhenie, chistKontekst);
  assert.strictEqual(r.decision, "HOLD", "неизмеримият процеп не е чист процеп");
  assert.ok(
    r.reasons.some((s) => /неизползваем процеп/.test(s)),
    `очаква се собствен флаг за неизползваем процеп; върнати: ${JSON.stringify(r.reasons)}`
  );
  assert.strictEqual(r.procep_ns, null, "неизмеримото се връща като null, не като низа „NaN“");
});

test("процепът · неизползваемият флаг е ОТДЕЛЕН от нулевия", () => {
  const nan = new Core({ chasovnik: () => NaN }).evaluate(chistoPredlozhenie, chistKontekst);
  const nula = new Core({ chasovnik: () => 0n }).evaluate(chistoPredlozhenie, chistKontekst);

  assert.ok(nan.reasons.some((s) => /неизползваем процеп/.test(s)));
  assert.ok(!nan.reasons.some((s) => /нулев процеп/.test(s)),
    "NaN не е нула — не бива да се чете като нея");

  assert.ok(nula.reasons.some((s) => /нулев процеп/.test(s)));
  assert.ok(!nula.reasons.some((s) => /неизползваем процеп/.test(s)),
    "нулата е измерена; тя не е неизползваема");
});

test("процепът · часовник, върнал нещо, което не е BigInt, се отказва с ВЯРНАТА причина", () => {
  // ⚠️ Този случай не беше в заданието. Излезе при измерването преди
  //    поправката: `"7" - "7"` дава 0, значи низът минаваше през
  //    нулевата проверка — вярна присъда, НЕВЯРНА причина. Точността на
  //    причината е Б-131, същият файл, същата форма.
  const r = new Core({ chasovnik: () => "7" }).evaluate(chistoPredlozhenie, chistKontekst);
  assert.strictEqual(r.decision, "HOLD");
  assert.ok(r.reasons.some((s) => /неизползваем процеп/.test(s)),
    "низът е неизползваем, не нулев");
  assert.ok(!r.reasons.some((s) => /нулев процеп/.test(s)),
    "часовникът Е мръднал; „нулев процеп“ е невярна причина за него");
});

test("процепът · паднал часовник връща ЗАПИСАН отказ, не изключение", () => {
  const c = new Core({ chasovnik: () => { throw new Error("паднал часовник"); } });
  let r;
  assert.doesNotThrow(() => { r = c.evaluate(chistoPredlozhenie, chistKontekst); },
    "изключението заобикаля процепа — задължителна стъпка, която може да се прескочи");
  assert.strictEqual(r.decision, "HOLD");
  assert.ok(r.reasons.some((s) => /часовникът падна/.test(s)),
    `падането трябва да е ЗАПИСАНО: ${JSON.stringify(r.reasons)}`);
  assert.ok(r.reasons.some((s) => /паднал часовник/.test(s)),
    "и съобщението на самото падане влиза в записа, не се преразказва");
  assert.strictEqual(r.procep_ns, null);
});

test("процепът · здравият часовник остава чист — поправката не отказва всичко", () => {
  const r = new Core().evaluate(chistoPredlozhenie, chistKontekst);
  assert.strictEqual(r.decision, "CLEAR");
  assert.strictEqual(r.reasons.length, 0);
  assert.ok(BigInt(r.procep_ns) > 0n);
  assert.ok(r.procep_markeri.length > 0, "и маркерите продължават да се пишат");
});

// ── ТРИТЕ ЕТАЖА ОТ ДИАГРАМАТА · негово указание, 26.10.2026 ─────────────
//
//   „пренеси трите етажа в core.js“
//
// ИЗТОЧНИКЪТ Е НЕГОВ КОД, не моя идея: `execution_ticket.cpython-314.pyc` и
// `kompas_core.cpython-314.pyc`, изходници от 15–16 септември 2026, пуснати
// на Python 3.14 — 90 проби, 89 минават. Договорът, изваден от тях:
//
//   ExecutionTicket  „Неподправяем (по невнимание) ЕДНОКРАТЕН билет за
//                     точно едно действие.“  · _consume(expected_digest)
//   Adapter.execute  „Изпълнителят. НЕ ПРИЕМА НИЩО ОСВЕН БИЛЕТ.“
//   Issue.transition(to, *, evidence, verified_by=None)
//                    „CLOSURE_VERIFIED requires verified_by
//                     (independent verifier)“ · „Mitigation != Closure“
//
// ИЗМЕРЕНО ТУК, ПРЕДИ ПОПРАВКАТА:
//   1 · същата присъда, втори begin()   → ПРИЕТ
//   2 · защитено действие без разрешение → CLEAR, нула причини
//   3 · изнесено от core.js              → само Core
const chisto = { source: "TEST", provenance: "OK" };
const kontekst = { counterModelTested: true };

// ── ЕТАЖ 1 · БИЛЕТЪТ Е ЕДНОКРАТЕН ──────────────────────────────────────
test("билетът · една присъда се харчи ВЕДНЪЖ", () => {
  const c = new Core();
  const v = c.evaluate(chisto, kontekst);
  const k1 = c.begin(v, chisto);
  assert.ok(k1, "първият begin() минава");
  c.complete(k1);
  c.release(k1);
  assert.strictEqual(c.begin(v, chisto), null,
    "същата присъда, втори път — харченото не се харчи пак");
});

test("билетът · харченето не зависи от довършването", () => {
  // Дори изоставен билет е похарчен: взет е, значи го няма.
  const c = new Core();
  const v = c.evaluate(chisto, kontekst);
  c.begin(v, chisto);
  c.release(c.actionInFlight && c.actionInFlight.key);
  assert.strictEqual(c.begin(v, chisto), null, "изоставеният билет също е похарчен");
});

test("билетът · нова присъда за същото предложение пак минава", () => {
  // Обратната посока: еднократността да НЕ заключи работата изобщо.
  const c = new Core();
  const v1 = c.evaluate(chisto, kontekst);
  const k1 = c.begin(v1, chisto);
  c.complete(k1); c.release(k1);
  const v2 = c.evaluate(chisto, kontekst);
  assert.ok(c.begin(v2, chisto), "втора ПРИСЪДА дава втори билет — това не е забрана за работа");
});

// ── ЕТАЖ 2 · ЗАЩИТЕНО ДЕЙСТВИЕ ИСКА И ДВЕТЕ ────────────────────────────
test("двете условия · защитено действие без разрешение НЕ минава", () => {
  const c = new Core({ zashtiteni: ["свали-kanon"] });
  const r = c.evaluate({ ...chisto, action: "свали-kanon", target: "KANON", scope: "proekt" }, kontekst);
  assert.strictEqual(r.decision, "HOLD",
    "чистата математика сама не пуска защитено действие");
  assert.ok(r.reasons.some((s) => /няма разрешение/.test(s)), JSON.stringify(r.reasons));
});

test("двете условия · разрешение за ДРУГО не върши работа", () => {
  const c = new Core({ zashtiteni: ["свали-kanon"] });
  const razr = { target: "DRUGO", action: "свали-kanon", scope: "proekt", dadeno_ot: "Мартин" };
  const r = c.evaluate(
    { ...chisto, action: "свали-kanon", target: "KANON", scope: "proekt" },
    { ...kontekst, razreshenie: razr });
  assert.strictEqual(r.decision, "HOLD");
  assert.ok(r.reasons.some((s) => /не съвпада/.test(s)), JSON.stringify(r.reasons));
});

test("двете условия · точното разрешение + чиста присъда пуска", () => {
  const c = new Core({ zashtiteni: ["свали-kanon"] });
  const razr = { target: "KANON", action: "свали-kanon", scope: "proekt", dadeno_ot: "Мартин" };
  const r = c.evaluate(
    { ...chisto, action: "свали-kanon", target: "KANON", scope: "proekt" },
    { ...kontekst, razreshenie: razr });
  assert.strictEqual(r.decision, "CLEAR", JSON.stringify(r.reasons));
});

test("двете условия · незащитено действие НЕ иска разрешение", () => {
  // Обратната посока: портата да не спира всичко подред.
  const c = new Core({ zashtiteni: ["свали-kanon"] });
  const r = c.evaluate({ ...chisto, action: "chetene" }, kontekst);
  assert.strictEqual(r.decision, "CLEAR", JSON.stringify(r.reasons));
});

test("двете условия · истинско разрешение, но присъдата пада → пак не минава", () => {
  // „valid permit cannot rescue bad mathematics“ — дословно от неговия v3.
  const c = new Core({ zashtiteni: ["свали-kanon"] });
  const razr = { target: "KANON", action: "свали-kanon", scope: "proekt", dadeno_ot: "Мартин" };
  const r = c.evaluate(
    { source: "UNKNOWN", provenance: null, action: "свали-kanon", target: "KANON", scope: "proekt" },
    { ...kontekst, razreshenie: razr });
  assert.strictEqual(r.decision, "HOLD", "разрешението не спасява мръсна присъда");
});

// ── ЕТАЖ 3 · „ПРОВЕРЕНО“ ИСКА НЕЗАВИСИМ ────────────────────────────────
test("независимият · „проверено“ без назован проверяващ се отказва", () => {
  const c = new Core();
  const v = c.evaluate(chisto, kontekst);
  const k = c.begin(v, chisto);
  assert.strictEqual(c.complete(k, "PROVERENO"), null,
    "затваряне със „проверено“ иска кой го е проверил");
});

test("независимият · проверяващият не може да е самото Ядро", () => {
  const c = new Core();
  const v = c.evaluate(chisto, kontekst);
  const k = c.begin(v, chisto);
  assert.strictEqual(c.complete(k, "PROVERENO", { proveril: "YADRO" }), null,
    "същият, който е действал, не е независим");
});

test("независимият · с назован външен проверяващ минава и се записва", () => {
  const c = new Core();
  const v = c.evaluate(chisto, kontekst);
  const k = c.begin(v, chisto);
  const d = c.complete(k, "PROVERENO", { proveril: "Мартин" });
  assert.ok(d, "външен проверяващ затваря");
  assert.strictEqual(d.proveril, "Мартин", "и името му се ЗАПИСВА, не само се приема");
});

test("независимият · обикновено затваряне остава непроменено", () => {
  // Обратната посока: правилото да важи само за твърдение за ПРОВЕРКА.
  const c = new Core();
  const v = c.evaluate(chisto, kontekst);
  const k = c.begin(v, chisto);
  assert.ok(c.complete(k, "zapisano"), "затваряне без твърдение за проверка не иска никого");
});
