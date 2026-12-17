'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { evaluate, normalize, hash } = require('./evaluator.cjs');
class Store {
  constructor(dir, clock = () => new Date()) {
    fs.mkdirSync(dir, {recursive: true});
    this.file = path.join(dir, 'journal.jsonl');
    this.clock = clock;
    this.entries = [];
    this.diskHash = hash('');
    this.snapshot = {revision: 0, submittedAt: null, input: normalize({})};
    this.last = null;
    if (fs.existsSync(this.file)) {
      const raw = fs.readFileSync(this.file, 'utf8');
      this.diskHash = hash(raw);
      if (raw && !raw.endsWith('\n')) throw new Error('Journal is incomplete. Preserve it and recover explicitly; not overwriting.');
      for (const line of raw.split('\n').filter(Boolean)) {
        const entry = JSON.parse(line);
        const {checksum, ...body} = entry;
        if (hash(JSON.stringify(body)) !== checksum || body.previous !== (this.entries.at(-1)?.checksum || null)) {
          throw new Error('Journal verification failed. Refusing to continue.');
        }
        this.entries.push(entry);
        if (entry.type === 'snapshot') this.snapshot = entry.snapshot;
        if (entry.type === 'review') this.last = entry;
      }
    }
  }
  append(body) {
    // Shared by every Store writer to this journal. A stale snapshot must be reloaded,
    // never silently rebased because its decision may rely on obsolete state.
    const lock = this.file + '.lock';
    const lockFd = fs.openSync(lock, 'wx');
    try {
      const current = fs.existsSync(this.file) ? fs.readFileSync(this.file, 'utf8') : '';
      if (hash(current) !== this.diskHash) {
        const error = new Error('Journal changed since load. Reload and reconcile before retry.');
        error.code = 'STALE_JOURNAL'; throw error;
      }
      const record = {...body, id: randomUUID(), at: this.clock().toISOString(), previous: this.entries.at(-1)?.checksum || null};
      const entry = {...record, checksum: hash(JSON.stringify(record))};
      const line = JSON.stringify(entry) + '\n';
      const fd = fs.openSync(this.file, 'a');
      try { fs.writeFileSync(fd, line, 'utf8'); fs.fsyncSync(fd); }
      finally { fs.closeSync(fd); }
      this.diskHash = hash(current + line);
      this.entries.push(entry);
      return entry;
    } finally { fs.closeSync(lockFd); fs.unlinkSync(lock); }
  }
  submit(input) {
    const snapshot = {revision: this.snapshot.revision + 1, submittedAt: this.clock().toISOString(), input: normalize(input)};
    this.append({type: 'snapshot', snapshot});
    this.snapshot = snapshot;
    return snapshot;
  }
  review(trigger = 'manual') {
    const previous = this.last;
    const now = this.clock();
    const submissions = this.entries.filter(e => e.type === 'snapshot' &&
      (!previous || this.entries.indexOf(e) > this.entries.indexOf(previous))).map(e => e.snapshot.revision);
    const result = evaluate(this.snapshot.input);
    this.last = this.append({type: 'review', trigger, revision: this.snapshot.revision,
      submittedAt: this.snapshot.submittedAt,
      inputAgeSeconds: this.snapshot.submittedAt ? Math.max(0, Math.floor((now - new Date(this.snapshot.submittedAt)) / 1000)) : null,
      sincePreviousReview: {from: previous?.at || null, to: now.toISOString(), submittedRevisions: submissions},
      result});
    return this.last;
  }
  state() { return {snapshot: this.snapshot, lastReview: this.last, reviews: this.entries.filter(e => e.type === 'review').slice(-30).reverse()}; }
}
module.exports = {Store};
