'use strict';
const assert = require('node:assert/strict');
const {BITS, TRAIN, L, transmit, channel, energy, simulate} = require('./waveform.cjs');
const {decode} = require('./receiver.cjs');

function errors(bits, truth) {
  assert.equal(bits.length, truth.length);
  let n = 0;
  for (let j = 0; j < bits.length; j++) n += Number(bits[j] !== truth[j]);
  return n;
}

function batch(offsets, edge = false) {
  const methods = edge ? ['dense', 'branch'] : ['phase', 'dense', 'branch'];
  const totals = Object.fromEntries(methods.map(name => [name, {
    frames: 0, wrongLocks: 0, rejects: 0, bitErrors: 0, erasures: 0, frameErrors: 0, trials: 0
  }]));
  for (const hz of offsets) {
    for (let i = 0; i < (edge ? 16 : 32); i++) {
      const seed = edge ? 811011 + i : 740001 + i;
      const start = edge ? 21 : i % 25;
      const {samples, truth} = simulate({seed, start, hz});
      assert.equal(truth.length, 3360);
      let dense;
      for (const method of methods) {
        const rx = decode(samples, method), s = totals[method];
        if (method === 'dense') dense = rx.bits;
        if (!edge && method === 'branch') {
          assert.deepEqual(rx.bits, dense, 'paired decisions at ' + hz + ' Hz, seed ' + seed);
        }
        s.frames++;
        s.trials += rx.trials;
        if (!rx.accepted) {
          assert.equal(rx.bits, null);
          s.rejects++;
          s.frameErrors++;
          s.erasures += BITS;
          continue;
        }
        s.wrongLocks += Number(rx.start !== start || Math.abs(hz - rx.hz) > 100);
        const e = errors(rx.bits, truth);
        s.bitErrors += e;
        s.frameErrors += Number(e > 0);
      }
    }
  }
  for (const s of Object.values(totals)) {
    s.accepted = s.frames - s.rejects;
    s.bits = BITS * s.frames;
    s.berBounds = [s.bitErrors / s.bits, (s.bitErrors + s.erasures) / s.bits];
  }
  return totals;
}

function checkTail(fault) {
  const o = {seed: 811011, hz: 4321, start: 21, lag: 5, echo: 0.68};
  const {tx} = transmit(o.seed), x = channel(tx, o, 0);
  const first = 2*o.start + tx.length;
  if (fault) x.fill(0, first);
  const measured = energy(x.subarray(first));
  const expected = energy(tx.subarray(-2 * o.lag)) * o.echo**2 / (1 + o.echo**2);
  assert.ok(Math.abs(measured - expected) < 1e-11 && Math.abs(measured - 1.05827461571) < 1e-10,
    'linear convolution tail mismatch: ' + measured + ' vs ' + expected);
  return measured;
}

function payloadTest() {
  const start = 21, cutAt = start + TRAIN * L;
  const {samples, truth} = simulate({seed: 811011, start, hz: 4321, db: Infinity});
  const cut = samples.slice();
  cut.fill(0, 2 * cutAt);
  assert.equal(cutAt, 661);
  const records = {};
  for (const method of ['dense', 'branch']) {
    const intact = decode(samples, method), erased = decode(cut, method);
    assert.ok(intact.accepted && erased.accepted);
    assert.equal(intact.score, erased.score);
    assert.deepEqual(intact.bits, truth);
    assert.ok(erased.bits.every(bit => bit === 0));
    const diff = errors(erased.bits, truth);
    assert.equal(diff, 1643);
    records[method] = {score: intact.score, bothAccepted: true,
      intactErrors: errors(intact.bits, truth), cutErrors: diff, total: truth.length};
  }
  assert.ok(Math.abs(records.branch.score - 0.6838074) < 1e-7);
  return records;
}

function check(s, frames, wrongLocks, rejects, bitErrors, frameErrors, trials) {
  assert.deepEqual(
    [s.frames, s.wrongLocks, s.rejects, s.bitErrors, s.frameErrors, s.trials, s.erasures],
    [frames, wrongLocks, rejects, bitErrors, frameErrors, trials, rejects * 3360]
  );
}

function run(fault = false) {
  const tailEnergy = checkTail(fault);
  const payload = payloadTest();
  const frequencies = [1700, 3900, 4000, 4100, 4600, 7500];
  const main = batch([...frequencies.map(f => -f), ...frequencies]);
  check(main.phase, 384, 256, 0, 420042, 384, 9600);
  check(main.dense, 384, 0, 0, 24851, 384, 662400);
  check(main.branch, 384, 0, 0, 24851, 384, 20200);
  const plus = batch([8499], true), minus = batch([-8499], true);
  check(plus.dense, 16, 0, 6, 657, 16, 27600);
  check(plus.branch, 16, 0, 10, 411, 16, 975);
  check(minus.dense, 16, 0, 4, 798, 16, 27600);
  check(minus.branch, 16, 0, 8, 532, 16, 1025);
  return {main, plus, minus, payload, tailEnergy};
}

module.exports = {run, batch};
