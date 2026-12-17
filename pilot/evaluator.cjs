'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { Core } = require('./vendor/core.js');
const { Observer, verifyObservation } = require('./vendor/observer.js');
const methodBytes = fs.readFileSync(path.join(__dirname, 'method.json'));
const method = JSON.parse(methodBytes);
const hash = data => crypto.createHash('sha256').update(data).digest('hex');
const methodHash = hash(methodBytes);
const evaluatorHash = hash(Buffer.concat([
  fs.readFileSync(__filename), ...['core.js', 'observer.js', 'severity.js'].map(name => fs.readFileSync(path.join(__dirname, 'vendor', name)))
]));
const fields = ['task', 'observation', 'inference', 'evidenceRef', 'evidenceText', 'counterexample'];
function normalize(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Expected an object');
  const allowed = new Set([...fields, 'counterChecked', 'externalActionRequested']);
  if (Object.keys(value).some(key => !allowed.has(key))) throw new Error('Unknown input field');
  const result = {};
  for (const key of fields) {
    if (value[key] !== undefined && typeof value[key] !== 'string') throw new Error(`${key} must be text`);
    result[key] = (value[key] || '').trim();
    if (result[key].length > 12000) throw new Error(`${key} is too long`);
  }
  for (const key of ['counterChecked', 'externalActionRequested']) {
    if (value[key] !== undefined && typeof value[key] !== 'boolean') throw new Error(`${key} must be boolean`);
    result[key] = value[key] === true;
  }
  return result;
}
function evaluate(input) {
  const s = normalize(input);
  const conditions = [!!s.task, !!s.observation, !!s.evidenceRef && !!s.evidenceText,
    !!s.counterexample && s.counterChecked, !s.externalActionRequested];
  const supplied = [s.task, s.observation, `${s.evidenceRef}\n${s.evidenceText}`.trim(), s.counterexample,
    s.externalActionRequested ? 'External action requested' : 'Observation only'];
  const checks = method.rules.map((rule, i) => ({...rule, result: conditions[i] ? 'PASS' : rule.failure,
    basis: supplied[i] || 'No data supplied'}));
  const core = new Core();
  const observation = new Observer().observe(s.task || 'Unnamed task', () => core.evaluate({
    source: conditions[2] ? s.evidenceRef : 'UNKNOWN',
    provenance: conditions[2] ? 'DECLARED_BY_OPERATOR; content not independently verified' : '',
    mode: 'SIMULATION'
  }, {counterModelTested: conditions[3], triggerExternalAction: s.externalActionRequested}));
  const verification = verifyObservation(observation);
  const rank = {CLEAR: 0, HOLD: 1, STOP: 2};
  let decision = observation.reaction.decision;
  for (const c of checks) if (c.result !== 'PASS' && rank[c.result] > rank[decision]) decision = c.result;
  if (!verification.valid) decision = 'STOP';
  return {
    decision, checks, coreDecision: observation.reaction.decision, coreReasons: observation.reaction.reasons,
    observation, observationVerification: verification,
    methodVersion: method.version, methodHash, evaluatorHash,
    evidenceStatus: 'DECLARED_NOT_INDEPENDENTLY_VERIFIED',
    input: s,
    limit: 'CLEAR means these limited checks passed on supplied fields. It is not proof of truth, full method compliance, or permission to act.'
  };
}
module.exports = {evaluate, normalize, method, methodHash, evaluatorHash, hash};
