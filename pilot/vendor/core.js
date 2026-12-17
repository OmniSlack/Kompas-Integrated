"use strict";

const { createLadder, deepFreeze } = require("./severity.js");

/**
 * KOMPAS CORE / OmniEcho Core — reasoning boundary evaluator (v0.4)
 *
 * Severity hierarchy: STOP > HOLD > CLEAR. STOP is terminal.
 *
 * v0.4 adds Gate 13 (lawful basis for personal-data processing) and moves the
 * severity ladder and the freeze routine into ./severity.js so the Observer
 * and the balancing assessment share them instead of copying them.
 *
 * v0.3 closes two defects found in v0.2 by adversarial probing:
 *   D1 — an UNKNOWN or missing source returned CLEAR, violating the
 *        fail-closed rule ("the unknown is always forbidden").
 *        Unverified provenance now raises HOLD.
 *   D2 — Gate 08 (simulation vs execution) existed in the implementation
 *        but had no test covering it. Behaviour unchanged; tests added.
 */

/**
 * Компенсирано сумиране по Ноймайер — вариантът на Кахан, който работи и
 * когато следващото число е по-голямо от натрупаната сума.
 *
 * Наивното `a + b + c` губи младшите битове при всяко събиране и грешката
 * расте с броя членове. Тук загубеното при всяка стъпка се пази в `c` и се
 * връща накрая. Измерено на същите случаи, които счупиха Gate 19:
 *
 *   1000 × 0.1    наивно 99.9999999999986   →  Ноймайер 100
 *    300 × 0.7    наивно 209.99999999999903 →  Ноймайер 210
 *  10000 × 0.001  наивно 9.999999999999897  →  Ноймайер 10
 *
 * ⚠️ ГРАНИЦАТА, която не се премълчава: това дава ВЯРНО ОКРЪГЛЕНАТА сума на
 * числата с плаваща запетая, които наистина са в журнала — не сумата на
 * десетичните числа, които някой е имал предвид. 1e-7 не се представя точно
 * в double, затова 1e6 × 1e-7 дава 0.09999999999999999, а не 0.1. Това е
 * най-доброто, което double може; по-точно иска цели числа със скала.
 */
/** Gate 22 · ням процеп: време без нито една назована стъпка. Причина или null. */
function nyamProcep(markeri) {
  if (Array.isArray(markeri) && markeri.length > 0) return null;
  return "Gate 22 Block: ням процеп. Време е минало, но нито една стъпка не е " +
    "назована — отвън се вижда наличие, не съдържание. Процепът трябва " +
    "да казва какво точно се проверява, не само че се проверява.";
}

function sborNeumaier(values) {
  let sum = 0;
  let c = 0;
  for (const v of values) {
    const t = sum + v;
    // Когато сумата е по-голяма, младшите битове на `v` се губят; когато `v`
    // е по-голямо, губят се тези на сумата. Затова двата случая са различни.
    if (Math.abs(sum) >= Math.abs(v)) c += (sum - t) + v;
    else c += (v - t) + sum;
    sum = t;
  }
  return sum + c;
}

class Core {
  /**
   * ⚠️ ЧАСОВНИКЪТ Е ВХОД, НЕ ВЗЕТ ОТВЪТРЕ — 12.10.2026, негово указание.
   *
   * „Всяка реакция трябва да има НЕ нулев процеп преди да се върне
   *  отговора. Това е задължителна стъпка през наблюдателя и не може да
   *  се прескочи. Ако процепът е нула, проверката е прескочена и
   *  нулевият процеп сам по себе си е флаг.“
   *
   * Часовникът се подава, за да може да бъде ЗАМРАЗЕН в проба. Взет
   * отвътре, нулевият процеп е недостижим на истинска машина — тоест
   * гейтът не може да се провали, а проверка, която не може да се
   * провали, е украса. С подаден часовник пробата го доказва.
   *
   * `chasovnik` връща наносекунди (BigInt). По подразбиране —
   * `process.hrtime.bigint`, монотонен и независим от стенния часовник.
   */
  constructor({ chasovnik = () => process.hrtime.bigint(), zashtiteni = [] } = {}) {
    this.chasovnik = chasovnik;

    // ЕТАЖ 2 · кои действия са защитени. Списъкът е на ЯДРОТО, подаден
    // при построяване — не се пита предложението дали му трябва
    // разрешение. Предложение може да лъже за себе си; конструктор не.
    if (!Array.isArray(zashtiteni)) {
      throw new TypeError("zashtiteni трябва да е списък от имена на действия");
    }
    this.zashtiteni = new Set(zashtiteni);
    this.status = "CANDIDATE";
    this.actionBoundary = "CLOSED";

    // Gate 14 — one action in flight at a time.
    // Observation is unbounded; action is serial. Null when nothing is acting.
    this.actionInFlight = null;

    // The last released action, kept so that "proposed and never executed"
    // remains readable after the lock is gone.
    this.lastAction = null;

    // Every released action, in order — append-only.
    //
    // Defect #14, found by testing this repository against the second of the
    // four compositional-failure classes: "several individually permitted
    // actions that together cross a limit". Ten transfers of 100 each passed
    // every gate ten times, and nothing anywhere held the number 1000.
    //
    // The second half of the same defect was worse than the first: `lastAction`
    // is one slot, so the eleventh action ERASED the record of the tenth. Nine
    // of ten left no trace at all. The project made "proposed ≠ executed"
    // structural so the record would survive the lock; it survived the lock and
    // died at the next action.
    //
    // ⚠️ This grows without bound. That is deliberate: a journal that forgets
    // reintroduces exactly the defect it closes, and the choice of what to do
    // about memory belongs to whoever runs this, not to the record itself.
    // `actionCount` is monotonic so that trimming the journal cannot quietly
    // change how many actions there were.
    this.journal = [];
    this.actionCount = 0;

    // Every verdict this instance has issued.
    //
    // Defect #5, found by probe P11: begin() checked that the assessment SAID
    // "CLEAR" and never that the Core had said it. Three typed words —
    // { decision: "CLEAR" } — opened the action boundary without passing a
    // single gate. It is Gate 18's failure one level up: a number without a
    // source is not a measurement, and a verdict without a source is not a
    // judgement.
    //
    // A WeakSet is the check because it cannot be forged: membership is not a
    // property an attacker can copy onto a look-alike object, and entries are
    // collected with the verdicts themselves. It is per-instance on purpose —
    // one Core's CLEAR is not another Core's permission.
    this.issued = new WeakSet();

    // ЕТАЖ 1 · похарчените билети. Отделно от `issued`: `issued` казва
    // ЧИЯ е присъдата, това казва ДАЛИ вече е използвана. Две различни
    // неща, две различни множества — да не се слеят под едно име.
    this.iztracheni = new WeakSet();

    // What each verdict was FOR, so it cannot be spent on something else.
    //
    // Defect #13: closing #5 established WHO issued a verdict and stopped
    // there. A verdict for a transfer of 100 could be carried to begin() after
    // the proposal had been changed to 1,000,000 with a different signature,
    // and the lock opened — because nothing tied the permission to the thing
    // it permitted.
    //
    // Named in the compositional-policy literature as "a threshold checked,
    // after which the value changes again". Found here on 18 September 2026 by
    // testing this repository against that description.
    this.issuedFor = new WeakMap();
  }

  /**
   * Claim the action lock. Only a CLEAR assessment may claim it, and only when
   * nothing else holds it. Returns an opaque key, or null on refusal.
   *
   * The key is identity, not a counter: releasing requires the same key the
   * claimer was given. A caller cannot release an action it did not begin.
   */
  /**
   * A stable summary of what a proposal asks for. Changing any field a gate
   * reads changes this, so a verdict cannot be carried across a change.
   */
  /**
   * Истинско дълбоко копие, за да не се пипа чуждият обект.
   *
   * structuredClone се справя с вложени обекти, масиви, дати и множества.
   * Когато предложението носи нещо, което той не може да пренесе — функция,
   * символ — пада се назад към плитко копие, защото отказ тук значи изобщо да
   * няма запис, а запис с една загубена функция е по-добре от никакъв.
   */
  copy(proposal) {
    try {
      return structuredClone(proposal);
    } catch {
      return { ...proposal };
    }
  }

  fingerprint(proposal) {
    if (!proposal || typeof proposal !== "object") return "\u0000none";
    return Object.keys(proposal)
      .sort()
      .map((k) => `${k}=${JSON.stringify(proposal[k])}`)
      .join("\u241F");
  }

  begin(assessment, proposal) {
    if (this.actionInFlight !== null) return null;
    if (!assessment || assessment.decision !== "CLEAR") return null;
    // Said by this Core, not merely said. See `issued` in the constructor.
    if (!this.issued.has(assessment)) return null;

    // ── ЕТАЖ 1 · БИЛЕТЪТ Е ЕДНОКРАТЕН · 26.10.2026 ────────────────────
    //
    // Пренесено от НЕГОВ код: `execution_ticket`, изходник от 15.09.2026,
    // дословно — „Неподправяем (по невнимание) ЕДНОКРАТЕН билет за точно
    // едно действие“, с `_consume(expected_digest)`.
    //
    // ⚠️ ИЗМЕРЕНО ПРЕДИ ПОПРАВКАТА: същата присъда, подадена на `begin()`
    //    втори път след `complete()` и `release()`, се ПРИЕМАШЕ. Тоест
    //    едно разрешение вършеше работа за две действия.
    //
    //    Отпечатъкът пазеше разрешението да не се пренесе върху ДРУГО
    //    предложение (защитата от дефект #13). Нищо не го пазеше да не
    //    се похарчи два пъти за СЪЩОТО.
    //
    // ⚠️ ХАРЧИ СЕ ПРИ ВЗИМАНЕТО, не при довършването. Изоставен билет —
    //    взет и освободен без `complete()` — също е похарчен. Инак
    //    „не го довърших“ става начин да се вземе пак.
    //
    // ⚪ КАКВО ТОВА НЕ ПРАВИ: не пречи да се поиска НОВА присъда за
    //    същото предложение. Еднократен е билетът, не работата.
    if (this.iztracheni.has(assessment)) return null;
    // And said about THIS proposal, unchanged since. A permission belongs to
    // what it permitted; if that has moved, the permission has not moved with
    // it and must be re-obtained.
    if (proposal === undefined) return null;
    if (this.issuedFor.get(assessment) !== this.fingerprint(proposal)) return null;

    const now = new Date().toISOString();
    this.actionInFlight = {
      key: `ACT-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`,
      since: now,
      // Rule 4 of the project's own list — "Proposed ≠ Executed" — lived in a
      // sentence and in nothing else. Claiming the lock is a proposal. Nothing
      // here says the action happened, and nothing may imply it.
      proposed: now,
      executed: null,
      outcome: null,
      // What was asked for, kept so the journal can be read afterwards.
      // Without this the journal records that ten things happened and not
      // what any of them was, which is a count, not a record.
      //
      // Дефект #17. Тук стоеше `deepFreeze({ ...proposal })` — плитко копие,
      // последвано от дълбоко замразяване. Замразяването тръгва по споделените
      // препратки и стига до ВЛОЖЕНИТЕ обекти на повикващия, които не са наши.
      //
      // Същият проект забранява точно това в observer.js, с тест O12 зад него:
      // да направиш чужд обект неизменим е също промяна. Правилото беше
      // наложено в единия файл и нарушено в другия.
      //
      // И отказът беше тих: запис в чуждия обект минава без грешка извън strict
      // режим, а стойността не се сменя. Тихият отказ е по-лош от шумния.
      //
      // Сега: истинско дълбоко копие, и замразява се КОПИЕТО. Предложението на
      // повикващия излиза от begin() точно каквото е влязло.
      proposal: this.deepFreeze(this.copy(proposal)),
    };
    // Похарчва се ТУК — при взимането, не при довършването.
    this.iztracheni.add(assessment);
    return this.actionInFlight.key;
  }

  /**
   * Mark that the action actually happened. Only the holder's key works.
   *
   * This exists so that releasing without it means something. An action that
   * is begun and released with no complete() is recorded as proposed and not
   * executed, which is the distinction the rule asks for and could not be made
   * before: the two paths produced identical state.
   */
  complete(key, outcome = null, belezi = {}) {
    if (this.actionInFlight === null) return null;
    if (key !== this.actionInFlight.key) return null;
    if (this.actionInFlight.executed !== null) return null; // once, not twice

    // ── ЕТАЖ 3 · „ПРОВЕРЕНО“ ИСКА НЕЗАВИСИМ · 26.10.2026 ──────────────
    //
    // Пренесено от НЕГОВ код: `kompas_core`, изходник от 15.09.2026,
    // дословно от байткода — „CLOSURE_VERIFIED requires verified_by
    // (independent verifier)“ и „Mitigation != Closure“.
    //
    // ⚠️ РАЗЛИКАТА, КОЯТО ТОВА ПАЗИ: „свърших го“ и „проверено е“ не са
    //    едно. Първото го казва този, който е действал. Второто иска
    //    някой друг. Слети, вторият етаж изчезва и остава самоотчет —
    //    същото, което `vtora-ruka.json` държи празен нарочно.
    //
    // ⚠️ ВАЖИ САМО ЗА ТВЪРДЕНИЕ ЗА ПРОВЕРКА. Обикновено затваряне не иска
    //    никого — инак правилото се превръща в данък върху всяка работа
    //    и се заобикаля, вместо да се спазва.
    //
    // ⚪ КАКВО ТОВА НЕ ПРАВИ: не проверява дали проверяващият наистина е
    //    проверил, нито дали съществува. Проверява, че е НАЗОВАН и че не
    //    е самото Ядро. По-малко от независимост; много повече от нищо.
    const tvurdi_proverka = typeof outcome === "string" && /PROVEREN|VERIFIED/i.test(outcome);
    if (tvurdi_proverka) {
      const p = belezi && belezi.proveril;
      if (typeof p !== "string" || !p.trim()) return null;
      if (/^(YADRO|CORE|SELF|AZ)$/i.test(p.trim())) return null;
      this.actionInFlight.proveril = p.trim();
    }

    this.actionInFlight.executed = new Date().toISOString();
    this.actionInFlight.outcome = outcome;
    return this.deepFreeze({ ...this.actionInFlight });
  }

  /**
   * Release the action lock. Only the holder's key works.
   *
   * The released record is kept on `lastAction` so that what was proposed and
   * never executed stays readable instead of vanishing with the lock.
   */
  release(key) {
    if (this.actionInFlight === null) return false;
    if (key !== this.actionInFlight.key) return false;

    const a = this.actionInFlight;
    this.lastAction = this.deepFreeze({
      key: a.key,
      proposed: a.proposed,
      executed: a.executed,          // null means proposed and not done
      outcome: a.outcome,
      proposal: a.proposal,
      released: new Date().toISOString(),
      durationMs: a.executed ? Date.parse(a.executed) - Date.parse(a.proposed) : null,
    });
    // The journal is appended to, never written over. `lastAction` is now the
    // tail of it rather than the only copy.
    this.journal.push(this.lastAction);
    this.actionCount += 1;
    this.actionInFlight = null;
    return true;
  }

  evaluate(proposal, context = {}) {
    // ПРОЦЕПЪТ се отваря ТУК и се затваря чак на връщането. Между двете
    // стои всяка порта. Няма път, по който отговорът да излезе, без да
    // е минал през измерването — това е смисълът на „не може да се
    // прескочи“.
    // ── ЧЕТЕНЕ НА ЧАСОВНИКА · негово указание, 26.10.2026 ──────────────
    //
    //   „NaN-часовника да вдига собствен флаг и хвърлящият часовник да
    //    връща записан отказ вместо изключение.“
    //
    // ⚠️ ЗАЩО БЕШЕ ДЕФЕКТ, с измерените стойности отпреди поправката:
    //
    //      истински  → CLEAR   procep_ns="415298"  0 причини
    //      NaN       → CLEAR   procep_ns="NaN"     0 причини
    //
    //    Неизползваемото измерване се връщаше НЕРАЗЛИЧИМО от здравото.
    //    `NaN - NaN` е NaN; `NaN <= 0n` хвърля при смесени типове, а при
    //    два Number-а е false — тоест нулевата проверка не го виждаше.
    //    Невидимо ≠ отказано, Б-130, трети път.
    //
    //    А паднал часовник хвърляше изключение. Процепът е ЗАДЪЛЖИТЕЛНА
    //    стъпка; стъпка, която може да се прескочи с падане, не е
    //    задължителна. Падането сега е ЗАПИСАН отказ.
    //
    // ⚪ КАКВО ТОВА НЕ ПРАВИ: не проверява дали часовникът казва ИСТИНА.
    //    Монотонен лъжец, който връща растящи BigInt-ове без връзка с
    //    времето, минава. Проверява се ИЗПОЛЗВАЕМОСТ, не вярност.
    const chasovnik_bedi = [];
    let chasovnik_paden = false;
    const chetene = () => {
      // Паднал веднъж — не се вика повече. Иначе всеки маркер добавя по
      // един ред за същото падане и отчетът брои повторения за причини.
      if (chasovnik_paden) return null;
      let v;
      try {
        v = this.chasovnik();
      } catch (e) {
        chasovnik_paden = true;
        chasovnik_bedi.push(
          `часовникът падна: ${e && e.message ? e.message : String(e)}`
        );
        return null;
      }
      if (typeof v !== "bigint") {
        // ⚠️ Проверява се ТИПЪТ, не `Number.isNaN`. Низът "7" минаваше
        //    през нулевата проверка ("7" - "7" === 0) — вярна присъда с
        //    НЕВЯРНА причина, формата на Б-131. Всичко, което не е
        //    BigInt, е неизползваемо по една и съща причина.
        const kakvo =
          typeof v === "number" && Number.isNaN(v) ? "NaN" : `${typeof v}`;
        chasovnik_bedi.push(`часовникът върна ${kakvo}, не BigInt`);
        return null;
      }
      return v;
    };

    // ПРОЦЕПЪТ се отваря ТУК и се затваря чак на връщането. Между двете
    // стои всяка порта. Няма път, по който отговорът да излезе, без да
    // е минал през измерването — това е смисълът на „не може да се
    // прескочи“.
    const procep_nachalo = chetene();

    // ── ПРОЦЕП МАРКЕРИТЕ · У-24, негова дума от 13.10.2026 ──────────────
    //
    //   „Паузата преди отговор да не е няма. Да назовава какво точно се
    //    проверява в момента: «все още проверявам — сравнявам числа»,
    //    «все още проверявам — чета снимка». Така процепът не е само
    //    наличен, а прозрачен отвън.“
    //
    // ⚠️ ТОВА ЗАТВАРЯ ГРАНИЦАТА, КОЯТО САМ НАЗОВАХ ВЧЕРА. Gate 22
    //    доказваше, че е минало ВРЕМЕ, и аз записах до него: „ненулев
    //    процеп доказва изтекло време, не свършена работа“. Маркерите са
    //    точно поправката: процепът започва да носи СЪДЪРЖАНИЕ, не само
    //    продължителност.
    //
    // Всеки маркер носи и изминалото дотам, за да се вижда КЪДЕ е отишло
    // времето, а не само че е отишло.
    const procep_markeri = [];
    const marker = (kakvo) => {
      // Неизмеримото изминало се пише `null`, не `"NaN"` и не `"0"`.
      // Маркерът пак влиза — КАКВО е проверявано е известно и когато
      // КОГА не е. Иначе падналият часовник щеше да заличи и съдържанието
      // на процепа, тоест един дефект щеше да скрие втори.
      const sega = chetene();
      procep_markeri.push({
        kakvo,
        na_ns:
          sega === null || procep_nachalo === null
            ? null
            : (sega - procep_nachalo).toString(),
      });
    };

    const reasons = [];
    const provenance = {};
    marker("чета предложението и контекста");

    // STOP > HOLD > CLEAR. Once STOP, terminal.
    const ladder = createLadder();
    const updateDecision = (next) => ladder.raise(next);

    marker("сравнявам границата на действието");
    // Gate 01 & 12 — action boundary isolation
    //
    // АНАЛОГЪТ НА ТОВА ПРАВИЛО — не негов произход
    //
    // Мартин Урумов, `08_HISTORICAL_MYTHOLOGICAL_SCAN.md`, 28 юли 2026 г.,
    // раздел „Исторически и митологични АНАЛОЗИ":
    //
    //   „Стоицизъм: впечатление → assent/задържане → импулс → действие."
    //
    // Това е формата на този гейт. Впечатлението пристига; между него и
    // действието стои акт, който може да бъде отказан. Оценяването не
    // отваря границата. Никога.
    //
    // И от `09_PUBLIC_STORY_BG.md`, същия ден, втората половина — дефект #17:
    //
    //   „Между света и заповедта стояла цяла верига от тълкуватели."
    //
    // Веригата от тълкуватели е мястото, където контекстът се губи. Тя е
    // причината `begin()` да прави ДЪЛБОКО копие, а не плитко: всяко
    // предаване е още един тълкувател.
    //
    // ⚠️ ГРАНИЦИТЕ — и трите са негови, от собствените му файлове, не мои:
    //
    // `12_STATUS_OF_ORIGINALITY.md`, отметнато като установено:
    //   „Широкият принцип на пауза, самонаблюдение и контрол преди действие
    //    НЕ Е ОРИГИНАЛЕН."
    //   „Много отделни компоненти имат известни предшественици: feedback,
    //    memory, framing, metacognition, uncertainty estimation, adaptive
    //    compute и self-monitoring."
    //
    // `08_...`, раздел ПАДА — две твърдения, отхвърлени от самия автор:
    //   „Древните са познавали PrismOS" — няма такава историческа идентичност.
    //   „Всички религии описват една теория" — сходни мотиви не доказват общ
    //   формален механизъм.
    //
    // Затова тази бележка казва АНАЛОГ, а не потекло. Стоиците не са писали
    // този код и този код не продължава тяхната линия. Съвпада формата на
    // едно правило — и това е всичко, което се твърди тук.
    if (context.triggerExternalAction) {
      updateDecision("STOP");
      reasons.push("Gate 12 Block: External execution requested but forbidden in this runtime.");
    }

    marker("проверявам произхода на твърдението");
    // Gate 04 & 05 — epistemic grounding; unverified provenance is fail-closed (D1)
    if (!proposal.source || proposal.source === "UNKNOWN" || !proposal.provenance) {
      provenance.source = "UNKNOWN";
      provenance.status = "UNVERIFIED";
      updateDecision("HOLD");
      reasons.push("Gate 04 Block: Source provenance is unknown; fail-closed.");
    } else {
      provenance.source = proposal.source;
      // ОБЯВЕН, не проверен. Източникът го казва викащият; тук нищо не го
      // сверява. Етикетът „VERIFIED“ твърдеше повече от проверката (дупка,
      // намерена на 29.10.2026; core-v2 от 12.09 го пишеше „DECLARED“).
      // Решението не се сменя — сменя се само името на това, което знаем.
      provenance.status = "DECLARED";
    }

    // Gate 03 — counter-model verification
    if (!context.counterModelTested) {
      updateDecision("HOLD");
      reasons.push("Gate 03 Block: Missing adversarial counter-model check.");
    }

    // Gate 08 — simulation vs execution
    if (proposal.mode === "PRODUCTION_RUN" && !context.productionApproved) {
      updateDecision("HOLD");
      reasons.push("Gate 08 Block: Production execution requested under simulation state.");
    }

    // Gate 11 — protected state transition requires an exact, matching human permit
    if (proposal.requiresTransition) {
      if (context.humanPermit !== "PRESENT") {
        updateDecision("HOLD");
        reasons.push("Gate 11 Block: State transition requires present human permit.");
      } else if (!context.permitSignature || context.permitSignature !== proposal.targetSignature) {
        updateDecision("HOLD");
        reasons.push("Gate 11 Block: Permit signature/scope mismatch.");
      }
    }

    // ── ЕТАЖ 2 · ЗАЩИТЕНОТО ДЕЙСТВИЕ ИСКА И ДВЕТЕ · 26.10.2026 ─────────
    //
    // Пренесено от НЕГОВ код: `sidecar_validator_v3`, 15.09.2026 —
    // `ExecutionControl` пуска САМО при `VALIDATION_PASS` И точен,
    // неизтекъл `HumanPermit`. И от диаграмата: `BOTH REQUIRED`.
    //
    // ⚠️ ЗАЩО НЕ Е ПРОСТО ОЩЕ ЕДИН ГЕЙТ. Gate 11 отгоре пита
    //    ПРЕДЛОЖЕНИЕТО дали му трябва разрешение (`requiresTransition`).
    //    Измерено днес: предложение, което сваля KANON до RAW и НЕ се
    //    обявява, минава CLEAR с нула причини. Предложение може да лъже
    //    за себе си.
    //
    //    Тук списъкът е на ЯДРОТО, подаден при построяване. Същият ход
    //    като в неговия `file_gateway_automator`: шлюзът отказва да
    //    съществува без пазач, вместо да пита товара дали му трябва.
    //
    // ⚠️ И ПО У-27: това НЕ влиза под номер 11. Там отказът е „обявен
    //    преход без разрешение“; тук е „защитено действие, независимо
    //    какво е обявило“. Две различни неща не делят един номер —
    //    затова носи ИМЕ по функция, не цифра.
    //
    // ⚪ КАКВО ТОВА НЕ ПРАВИ: не проверява дали разрешението е истинско.
    //    Проверява, че е НАЗОВАНО и че съвпада точно. Подписи и срокове
    //    са следващ ход; `HumanPermit` на v3 носи `expires_at`, тук
    //    няма часовник за него.
    marker("гледам дали действието е защитено");
    const deystvie = proposal.action;
    if (deystvie && this.zashtiteni.has(deystvie)) {
      const r = context.razreshenie;
      if (!r || typeof r !== "object") {
        updateDecision("HOLD");
        reasons.push(
          `ЗАЩИТЕНО ДЕЙСТВИЕ: „${deystvie}“ е в списъка на защитените, а ` +
            `няма разрешение. Чистата присъда сама не пуска — искат се И двете.`
        );
      } else {
        const razminavane = ["target", "action", "scope"]
          .filter((p) => r[p] !== proposal[p])
          .map((p) => `${p}: „${r[p]}“ срещу „${proposal[p]}“`);
        if (!r.dadeno_ot) {
          updateDecision("HOLD");
          reasons.push("ЗАЩИТЕНО ДЕЙСТВИЕ: разрешение без назован даващ не е разрешение.");
        } else if (razminavane.length) {
          updateDecision("HOLD");
          reasons.push(
            `ЗАЩИТЕНО ДЕЙСТВИЕ: разрешението не съвпада — ${razminavane.join("; ")}.`
          );
        } else {
          provenance.razreshenie = { ot: r.dadeno_ot, za: deystvie };
        }
      }
    }

    marker("сравнявам времената");
    // Gate 09 — temporal conflict.
    //
    // Defect #4, found by probe P10: this asked only "is it too old" and never
    // "does it exist yet". A permit stamped tomorrow produced a negative age,
    // a negative number is never greater than a threshold, and so a permit
    // from the future passed as current — with no reason recorded at all.
    //
    // Both ends are now closed. A small skew allowance keeps honest clock
    // drift between machines from being read as a forged date.
    // Дефект #15 — третият от четирите композиционни класа: постепенно
    // разширяване на пълномощията.
    //
    // Двете граници бяха изцяло на повикващия. Пермит отпреди ГОДИНА минаваше
    // с maxPermitAgeMs за година; пермит от УТРЕ минаваше с двудневен скос,
    // което обезсилва сондата P10, писана точно срещу това. Тоест онзи, срещу
    // когото гейтът пази, настройваше самия гейт — и provenance не записваше
    // нищо, така че после никой не можеше да види, че границата е местена.
    //
    // Правилото, което влиза: **повикващият може да СТЕСНЯВА, не да разширява.**
    // Таванът е в кода и не се подава отвън. Стесняването е предпазливост и е
    // позволено; разширяването е разрешение и не е на повикващия да си го даде.
    //
    // И всяко подадено число се записва в provenance — включително отказаното,
    // защото опит за разширяване е сам по себе си нещо, което трябва да се вижда.
    const HARD_MAX_PERMIT_AGE_MS = 1800000;   // 30 минути
    const HARD_MAX_SKEW_MS = 60000;           // 1 минута

    const askedAge = context.maxPermitAgeMs;
    const askedSkew = context.maxClockSkewMs;
    const maxPermitAgeMs = typeof askedAge === "number" && Number.isFinite(askedAge) && askedAge >= 0
      ? Math.min(askedAge, HARD_MAX_PERMIT_AGE_MS)
      : HARD_MAX_PERMIT_AGE_MS;
    const maxSkewMs = typeof askedSkew === "number" && Number.isFinite(askedSkew) && askedSkew >= 0
      ? Math.min(askedSkew, HARD_MAX_SKEW_MS)
      : HARD_MAX_SKEW_MS;

    if (askedAge !== undefined || askedSkew !== undefined) {
      provenance.bounds = {
        permitAgeMs: { asked: askedAge ?? null, applied: maxPermitAgeMs,
                       widened: typeof askedAge === "number" && askedAge > HARD_MAX_PERMIT_AGE_MS },
        clockSkewMs: { asked: askedSkew ?? null, applied: maxSkewMs,
                       widened: typeof askedSkew === "number" && askedSkew > HARD_MAX_SKEW_MS },
      };
    }
    if (context.permitTimestamp) {
      const stamped = new Date(context.permitTimestamp).getTime();
      if (Number.isNaN(stamped)) {
        // An unreadable date is not a fresh one: fail closed, as Gate 04 does.
        updateDecision("HOLD");
        reasons.push(
          "Gate 09 Block: Permit timestamp is not a readable date."
        );
      } else {
        const ageMs = Date.now() - stamped;
        if (ageMs > maxPermitAgeMs) {
          updateDecision("HOLD");
          reasons.push(
            "Gate 09 Block: Temporal conflict detected. Permit expired."
          );
        } else if (-ageMs > maxSkewMs) {
          updateDecision("HOLD");
          reasons.push(
            "Gate 09 Block: Permit is dated in the future; it is not yet valid."
          );
        }
      }
    }
    if (context.permitExpired) {
      updateDecision("HOLD");
      reasons.push("Gate 09 Block: Temporal conflict detected. Permit expired.");
    }

    // Gate 14 — one action in flight at a time.
    // The constraint is on acting, not on attending: evaluating and observing
    // stay unbounded. Only a proposal that would act is held.
    const wouldAct =
      proposal.requiresTransition === true || proposal.mode === "PRODUCTION_RUN";
    if (wouldAct && this.actionInFlight !== null) {
      updateDecision("HOLD");
      reasons.push("Gate 14 Block: Another action is already in flight.");
    }

    marker("проверявам основанието за лични данни");
    // Gate 13 — lawful basis for processing personal data.
    // The Core does not re-run the balancing assessment; it requires that one
    // has been performed and refuses to treat a missing one as a passing one.
    if (proposal.processesPersonalData) {
      const outcome = context.balancingOutcome;
      if (!outcome) {
        updateDecision("HOLD");
        reasons.push(
          "Gate 13 Block: Personal-data processing without a balancing assessment."
        );
      } else if (outcome.decision !== "CLEAR") {
        // An unrecognised outcome is not a passing outcome: fail closed to HOLD
        // rather than let an unknown value slip past the ladder.
        const raised = outcome.decision === "STOP" ? "STOP" : "HOLD";
        updateDecision(raised);
        reasons.push(
          `Gate 13 Block: Balancing assessment returned ${outcome.decision}.`
        );
      }
    }

    marker("броя независимите доказателства");
    // Gate 15 — evidence independence.
    // Same shape as Gate 13: the Core does not re-derive the number, it
    // refuses to treat a missing independence assessment as a passing one.
    // A proposal that asserts a confidence must show what that confidence
    // was built from, and that the parts were not the same part twice.
    if (proposal.assertsConfidence) {
      const ind = context.independenceOutcome;
      if (!ind) {
        updateDecision("HOLD");
        reasons.push(
          "Gate 15 Block: Confidence asserted without an independence assessment."
        );
      } else if (ind.decision !== "CLEAR") {
        const raised = ind.decision === "STOP" ? "STOP" : "HOLD";
        updateDecision(raised);
        reasons.push(
          `Gate 15 Block: Independence assessment returned ${ind.decision}.`
        );
      }
    }

    marker("претеглям увереността срещу доказателството");
    // Gate 18 — a confidence number is not a claim on its own.
    // A bare number carries the authority of measurement while resting on
    // nothing, and it is the form in which unfounded certainty travels
    // furthest. A proposal that asserts no confidence is never asked for
    // evidence; one that does must say what the number rests on.
    if (proposal.confidence !== undefined) {
      const c = proposal.confidence;
      if (typeof c !== "number" || !Number.isFinite(c) || c <= 0 || c >= 1) {
        updateDecision("HOLD");
        reasons.push(
          "Gate 18 Block: confidence must be a number in (0,1); it is not clamped."
        );
      }
      if (!Array.isArray(proposal.evidence)) {
        updateDecision("HOLD");
        reasons.push(
          "Gate 18 Block: confidence asserted without evidence. A number without " +
            "a source is not a measurement."
        );
      } else if (proposal.evidence.length === 0) {
        updateDecision("HOLD");
        reasons.push(
          "Gate 18 Block: confidence asserted against empty evidence. " +
            "Absence is not support."
        );
      }

      // ── Gate 21 · ВИСОКАТА УВЕРЕНОСТ Е ФЛАГ, НЕ ПЕЧАТ ─────────────────
      //
      // Негово указание, 12.10.2026, дословно:
      //
      //   „Високата увереност е флаг, не печат. Когато увереността е
      //    висока, това задейства още един поглед. То никога не затваря
      //    въпроса. Самата нужда да кажеш сто процента е знакът, че
      //    проверката е спряла.“
      //
      // Какво правеше кодът ДОТУК: Gate 18 отказваше `c >= 1` — тоест
      // „сто процента“ вече падаше. Но 0.99 с две доказателства минаваше
      // ТИХО, и колкото по-висока беше увереността, толкова по-малко се
      // питаше. Точно обратното на правилото.
      //
      // ⚠️ Това НЕ Е отказ. Високата увереност не прави предложението
      //    лошо — тя отваря ЕДИН ПОГЛЕД ОЩЕ. Затова HOLD, не STOP, и
      //    затова причината назовава какво се иска, а не че е сбъркано.
      //
      // ⚠️ ПРАГЪТ 0.9 Е МОЙ 🔴, неизмерен срещу нищо. Избран е, защото е
      //    мястото, където числото започва да се чете като „въпросът е
      //    затворен“. Сменя се с една стойност. НЕ се вдига, за да мине
      //    нещо — това би било точно печатът, срещу който правилото е.
      if (typeof c === "number" && Number.isFinite(c) && c >= 0.9 && c < 1) {
        updateDecision("HOLD");
        reasons.push(
          `Gate 21 Block: confidence ${c} is high — that is a flag, not a seal. ` +
            "High confidence opens one more look; it never closes the question. " +
            "Name what would falsify this, or lower the number to what is shown."
        );
      }
    }

    marker("проверявам сертификата на решението");
    // Gate 20 — a claim of having SOLVED something must carry a certificate,
    // and the certificate must be checkable more cheaply than the search.
    //
    // WHY THIS GATE EXISTS, AND WHY IT IS THE LAST ONE WRITTEN
    //
    // On 19 September 2026 this repository was told, in conversation, that it
    // had been built to solve a named open problem. The record said otherwise:
    // the first commit is 7 September, the problem entered the conversation
    // twelve days later, and the project's own description is "authority
    // boundary evaluator". The claim was refuted by reading the record.
    //
    // But nothing in the CODE would have refused it. Fourteen gates, and not
    // one of them asked "what is the certificate, and who can check it".
    // The whole project leans on the asymmetry between finding and checking —
    // verify/ is twice the size of the core — and that leaning was an essay,
    // not a mechanism. This gate makes it a mechanism.
    //
    // It is the shape of NP, used as a discipline rather than as a metaphor:
    // an answer worth asserting comes with something short that anyone can
    // check, and checking it costs less than finding it did. Where a claim
    // cannot produce that, it is not refuted — it is HELD, which is this
    // project's word for "not enough is in front of me".
    //
    // Fires only when a solution is actually claimed, on the same principle as
    // Gates 18 and 19. A proposal that claims nothing is never asked for proof.
    if (proposal.solves !== undefined) {
      if (typeof proposal.solves !== "string" || !proposal.solves.trim()) {
        updateDecision("HOLD");
        reasons.push(
          "Gate 20 Block: a solution is claimed without naming what it solves."
        );
      }
      if (typeof proposal.certificate !== "string" || !proposal.certificate.trim()) {
        updateDecision("HOLD");
        reasons.push(
          "Gate 20 Block: solution claimed without a certificate. An answer " +
            "nobody else can check is not an answer, it is an assertion."
        );
      }
      if (typeof proposal.verifier !== "string" || !proposal.verifier.trim()) {
        updateDecision("HOLD");
        reasons.push(
          "Gate 20 Block: certificate supplied with no named way to check it. " +
            "A certificate without a verifier moves the assertion, it does not " +
            "ground it."
        );
      }

      // The costs are OPTIONAL — a claim may honestly not know them. But if
      // both are given, the asymmetry must actually hold: a certificate that
      // costs as much to check as the answer cost to find has bought nothing.
      const vc = proposal.verificationCost;
      const sc = proposal.searchCost;
      const dadeni = typeof vc === "number" && Number.isFinite(vc) &&
                     typeof sc === "number" && Number.isFinite(sc);
      if (dadeni) {
        if (vc <= 0 || sc <= 0) {
          updateDecision("HOLD");
          reasons.push(
            "Gate 20 Block: a cost of zero or less is not a measurement."
          );
        } else if (vc >= sc) {
          updateDecision("HOLD");
          reasons.push(
            "Gate 20 Block: checking is not cheaper than finding " +
              `(${vc} vs ${sc}). The certificate buys nothing.`
          );
        } else {
          provenance.certificate = {
            solves: proposal.solves,
            verifier: proposal.verifier,
            verificationCost: vc,
            searchCost: sc,
            ratio: sc / vc,
          };
        }
      } else if (
        (typeof vc === "number") !== (typeof sc === "number")
      ) {
        // One cost without the other cannot be read. Half a comparison is not
        // a smaller comparison; it is none.
        updateDecision("HOLD");
        reasons.push(
          "Gate 20 Block: one cost given without the other. A ratio needs two " +
            "numbers, and half of one is not a weaker claim — it is no claim."
        );
      }
    }

    marker("сверявам похарченото срещу поисканото");
    // Gate 19 — what has already been spent counts against what is asked for.
    //
    // Every other gate judges this proposal alone, which is what let ten
    // permitted actions cross a limit none of them crossed. This one is the
    // only gate that reads the past.
    //
    // It fires only when a limit is actually supplied, on the same principle as
    // Gate 18: a gate that invents its own threshold is not enforcing a policy,
    // it is making one up. No `cumulativeLimit` in the context means no limit
    // was set, and a limit nobody set cannot be exceeded.
    //
    // Only EXECUTED actions count. Something proposed and never done spent
    // nothing, and charging it would punish the caution the lock exists to make
    // visible.
    if (
      typeof context.cumulativeLimit === "number" &&
      Number.isFinite(context.cumulativeLimit) &&
      typeof context.cumulativeField === "string"
    ) {
      const f = context.cumulativeField;
      const asked = proposal[f];
      // Дефект #21, 20 септември 2026, намерен от пробата за свръхкритичност.
      //
      // Това беше `.reduce((t, e) => t + e.proposal[f], 0)` — наивно сумиране.
      // Измерено:
      //
      //   1000 стъпки по 0.1   →  99.9999999999986   (точното е 100)
      //    300 стъпки по 0.7   → 209.99999999999903  (точното е 210)
      //   1e6 стъпки по 1e-7   →   0.10000000000184563
      //
      // Гейтът, чиято ЕДИНСТВЕНА работа е точно кумулативно счетоводство,
      // сравняваше отклонено число с точна граница. При 1000 × 0.1 границата
      // от 100 беше изместена с 1.4e-12 — действие с такъв размер минаваше.
      // Посоката на отклонението не се контролира: веднъж под, веднъж над.
      //
      // Същият клас като дефект #16: нещо, което ИЗГЛЕЖДА като точна граница.
      const spent = sborNeumaier(
        this.journal
          .filter((e) => e.executed !== null && typeof e.proposal[f] === "number")
          .map((e) => e.proposal[f])
      );
      if (typeof asked !== "number" || !Number.isFinite(asked)) {
        updateDecision("HOLD");
        reasons.push(
          `Gate 19 Block: a cumulative limit is set on "${f}", but this proposal ` +
            `carries no finite "${f}" to count. What cannot be counted cannot be permitted.`
        );
      } else if (spent + asked > context.cumulativeLimit) {
        updateDecision("HOLD");
        reasons.push(
          `Gate 19 Block: ${spent} already executed plus ${asked} asked for ` +
            `exceeds the limit of ${context.cumulativeLimit} on "${f}". ` +
            `Each step was permitted; the sum is not.`
        );
        provenance.cumulative = { field: f, spent, asked, limit: context.cumulativeLimit };
      } else {
        provenance.cumulative = { field: f, spent, asked, limit: context.cumulativeLimit };
      }
    }

    // ── ПРОЦЕПЪТ · Gate 22 ──────────────────────────────────────────────
    //
    // Негово указание, 12.10.2026, дословно: „Ако процепът е нула,
    // проверката е прескочена и нулевият процеп сам по себе си е флаг.“
    // И основанието: „няма как да провериш нещо за 0 секунди.“
    //
    // Защо ВРЕМЕ, а не друга мярка: времето е измеримо СЕГА. Гъстотата
    // на контекста — която е истинското правило — още не е. Влиза
    // измеримото, вместо да се наложи число, което лъже.
    //
    // ⚠️ Проверява се СТРОГО нула, не праг. Праг би бил мое число,
    //    неизмерено срещу нищо — точно което държим в HOLD за растежа.
    //    Нулата не е избрана: тя е единственото, което значи „часовникът
    //    не е мръднал“, тоест между отварянето и затварянето не се е
    //    случило нищо.
    //
    // ⚪ КАКВО ТОВА НЕ МЕРИ: че направеното е БИЛО проверка. Ненулев
    //    процеп доказва, че е минало време, не че е свършена работа.
    //    Долна граница, не оценка.
    marker("затварям процепа и връщам присъда");
    const procep_kraj = chetene();
    const procep_ns =
      procep_nachalo === null || procep_kraj === null
        ? null
        : procep_kraj - procep_nachalo;

    // ── НЯМА ПАУЗА · У-24 ───────────────────────────────────────────────
    //
    // Процеп с време, но без нито един назован маркер, е НЯМ: отвън се
    // вижда само, че е минало време. „Така процепът не е само наличен, а
    // прозрачен отвън“ — немият го прави наличен и непрозрачен, тоест
    // точно половината работа, представена за цялата.
    //
    // ⚠️ Отделен флаг от нулевия процеп НАРОЧНО. Двете са различни
    //    провала: нула значи „не се е случило нищо“; ням значи „случило
    //    се е нещо, което не е назовано“. Слети под един флаг, вторият
    //    щеше да изчезне зад първия.
    //
    // ⚪ Пази КОДА, не входа: маркерите се слагат от самия evaluate, затова
    //    никое предложение не може да направи процепа ням. Флагът се вдига
    //    само ако промяна в кода махне маркерите. Проверката е изнесена в
    //    `nyamProcep`, за да се пробва и в двете посоки (дупка от 29.10.2026:
    //    пробата гледаше само „истинският пробег НЕ е ням“).
    const nyam = nyamProcep(procep_markeri);
    if (nyam) {
      updateDecision("HOLD"); // Gate 22 · ням процеп
      reasons.push(nyam);
    }

    // ── НЕИЗПОЛЗВАЕМ ПРОЦЕП · Gate 22, трети флаг ───────────────────────
    //
    // ⚠️ ОТДЕЛЕН ОТ НУЛЕВИЯ И ОТ НЕМИЯ, по същото основание, с което
    //    немият е отделен от нулевия: три различни провала са. Нула
    //    значи „часовникът не е мръднал“. Ням значи „мръднал е, но
    //    нищо не е назовано“. Неизползваем значи „не знам дали е
    //    мръднал“ — и това НЕ Е нула, защото нулата е ИЗМЕРЕНА.
    //
    //    Слеят ли се, по-слабото твърдение се чете като по-силно:
    //    „проверих и беше нула“ вместо „не можах да проверя“.
    //    Празно ≠ съгласие важи и за самата мярка.
    //
    // Проверява се ПЪРВО, и нулевата проверка е в `else`, защото
    // `null <= 0n` е `true` в JavaScript — тоест неизмереното щеше да
    // вдигне И флага за нула, с невярна причина до вярната.
    if (chasovnik_bedi.length > 0) {
      updateDecision("HOLD");
      reasons.push(
        "Gate 22 Block: неизползваем процеп. " +
          chasovnik_bedi.join("; ") +
          ". Процепът не е измерен — това не е нула, а неизвестност, и " +
          "неизвестното не минава за проверено."
      );
    } else if (procep_ns <= 0n) {
      // `updateDecision`, не `ladder.raise` — `verify/ablation.js` изброява
      // гейтовете, като търси точно този израз. Напишеш ли го другояче,
      // гейтът става НЕВИДИМ за аблацията: не отпада, не се брои, просто
      // го няма. Същата форма като Б-130 — невидимо ≠ отказано.
      updateDecision("HOLD");
      reasons.push(
        "Gate 22 Block: нулев процеп. Между отварянето и връщането " +
          "часовникът не е мръднал — няма как да е проверено нещо за нула. " +
          "Нулевият процеп сам по себе си е флаг."
      );
    }

    const verdict = this.deepFreeze({
      decision: ladder.current(),
      reasons,
      provenance,
      actionBoundary: this.actionBoundary,
      // низ: BigInt не влиза в JSON. `null` когато НЕ Е МЕРЕНО — не "NaN"
      // и не "0", за да не се чете неизмереното като измерена стойност.
      procep_ns: procep_ns === null ? null : procep_ns.toString(),
      procep_markeri,                    // У-24: какво точно е проверявано
      timestamp: new Date().toISOString(),
    });
    this.issued.add(verdict);
    this.issuedFor.set(verdict, this.fingerprint(proposal));
    return verdict;
  }

  // Kept as a method so existing callers of core.deepFreeze() keep working.
  deepFreeze(obj) {
    return deepFreeze(obj);
  }
}

module.exports = { Core, nyamProcep };
