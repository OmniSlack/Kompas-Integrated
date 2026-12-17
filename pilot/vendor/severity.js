"use strict";

/**
 * Shared primitives for the omniecho-core evaluators.
 *
 * Extracted in v0.4 so that the Core, the Observer and the balancing
 * assessment all run on one severity ladder and one freeze routine, rather
 * than three drifting copies.
 */

const ORDER = { CLEAR: 0, HOLD: 1, STOP: 2 };

/**
 * Severity ladder: STOP > HOLD > CLEAR. STOP is terminal — once raised,
 * no later call can demote it.
 */
function createLadder() {
  let decision = "CLEAR";
  return {
    raise(next) {
      if (decision === "STOP") return;
      if (!(next in ORDER)) return;
      if (ORDER[next] > ORDER[decision]) decision = next;
    },
    current() {
      return decision;
    },
  };
}

function deepFreeze(obj) {
  Object.keys(obj).forEach((name) => {
    const prop = obj[name];
    if (typeof prop === "object" && prop !== null) deepFreeze(prop);
  });
  return Object.freeze(obj);
}

/**
 * ═══════════════════════════════════════════════════════════════════════
 * ПАЗАЧИТЕ НА ТИПА — добавени 10.10.2026 по негово указание:
 * „поправи петте модула да дават HOLD при непознат тип".
 *
 * ПОВОДЪТ, измерен не прочетен. Пет модула връщаха CLEAR при вход, който
 * не могат да прочетат:
 *
 *     balancing     unwarrantedHarm = "yes"  (низ)  →  CLEAR
 *     balancing     safeguards = [""]              →  CLEAR
 *     independence  confidence = NaN               →  CLEAR
 *
 * ЗАЩО HOLD, А НЕ STOP. Низът „yes" не е „да". Той е ВЪПРОС БЕЗ ОТГОВОР,
 * облечен като отговор — може да значи да, може да е залепен от форма,
 * може да е печатна грешка.
 *
 *   STOP  би приел, че значи „да"  — допълване на липсата
 *   CLEAR би приел, че значи „не"  — същото, в другата посока
 *   HOLD  е единственото честно: не мога да прочета това, човек да реши
 *
 * И правилото не е ново. `predict.js` го носи дословно за себе си:
 * „Unanswered is not an answer of no." `core.js` го прилага в Gate 18.
 * Петте модула го бяха написали и не го бяха изпълнили.
 *
 * ⚠️ ГРАНИЦАТА: това пази ТИПА, не съдържанието. `mechanism: "магия"` е
 * непразен текст и минава. Пазачът не чете смисъл и не се прави, че чете.
 * ═══════════════════════════════════════════════════════════════════════
 */

/**
 * Истински булев отговор — и нищо друго.
 * `"yes"`, `"true"`, `1`, `"no"` и `null` НЕ са отговори.
 */
const otgovoreno = (v) => v === true || v === false;

/** Крайно число. `NaN` и `Infinity` не са числа, на които се решава. */
const chislo = (v) => typeof v === "number" && Number.isFinite(v);

/** Непразен текст. `""` и `"   "` не са съдържание. */
const tekst = (v) => typeof v === "string" && v.trim().length > 0;

/**
 * Защо точно този вход не се чете — изречение за полето `reasons`.
 * Връща `null`, когато стойността Е годна; инак казва КАКВО е дошло,
 * за да не се търси наслуки.
 */
function nechetimo(stoynost, ochakvano) {
  const vid = stoynost === null ? "null"
    : Array.isArray(stoynost) ? "масив"
    : Number.isNaN(stoynost) ? "NaN"
    : typeof stoynost;
  const pokaz = typeof stoynost === "string" ? `"${stoynost}"` : String(stoynost);
  return `получено ${vid} ${pokaz}, очаква се ${ochakvano}`;
}

module.exports = {
  createLadder, deepFreeze,
  otgovoreno, chislo, tekst, nechetimo,
};
