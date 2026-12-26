'use strict';

// Internal bridge. Only the scorer gets the transmitted bits and channel labels.
const assert = require('node:assert/strict');
const {wordAt} = require('../../src/draws.cjs');
const {simulate, transmit, training, trainingBins, BITS, FS, L, TRAIN} =
  require('../../src/waveform.cjs');
const {decode} = require('../../src/receiver.cjs');

assert.deepEqual([BITS, FS, L, TRAIN], [3360, 640000, 80, 8]);
const cases = [];
function add(name, group, seed, start, hz, db = 12, extra = {}) {
  cases.push({name, group, seed, start, hz, db, lag: 5, echo: 0.68, gain: 1, ...extra});
}

// Frames i = 0 and 24 of the original 32 per offset. Do not pool the two runs.
for (const hz of [-1700, -3900, -4000, -4100, -4600, -7500, 1700, 3900, 4000, 4100, 4600, 7500]) {
  for (const i of [0, 24]) add('main_' + hz + '_' + i, 'main', 740001 + i, i, hz);
}
for (const hz of [-8499, 8499]) {
  for (const i of [0, 1, 2]) add('edge_' + hz + '_' + i, 'edge', 811011 + i, 21, hz);
}
for (const [name, hz, start] of [['clean', 4321, 21], ['minus', -7500, 0], ['zeroHz', 0, 24], ['wrap', 4000, 12]]) {
  add(name, 'clean', 811011, start, hz, Infinity);
}
for (const [i, hz] of [-6234, 103, 3987, 7022].entries()) {
  add('hold_' + i, 'hold', 951121 + i, 3 + 6 * i, hz, 18);
}
add('cut', 'stress', 811011, 21, 4321, Infinity);
add('silence', 'stress', 811011, 21, 4321, Infinity);
add('echo', 'stress', 811011, 5, 1700, Infinity, {echo: 1.75});
add('cp_short', 'stress', 811011, 21, 1700, Infinity, {lag: 23});
add('outside', 'stress', 811011, 21, 9300, Infinity);
add('gain8', 'stress', 811011, 21, 4321, Infinity, {gain: 8});
for (const name of ['weak', 'weak_spike']) {
  add(name, 'stress', 811011, 21, 4321, Infinity, {gain: 1 / 256});
}
for (const name of ['impulse', 'rails', 'alternate']) {
  add(name, 'diagnostic', 811011, 21, 0, Infinity);
}
add('weak_tail', 'probe', 811011, 21, 4321, Infinity, {gain: 1 / 256});
for (const hz of [-8501, 8501]) add('limit_' + hz, 'probe', 811011, 21, hz, Infinity);
for (const [i, hz] of [-7500, -4099, -3999, -230, 310, 3999, 4123, 7500].entries()) {
  add('medium_' + i, 'medium', 952100 + i, 2 + 3 * i, hz, 20);
}

function frame(t) {
  const {samples, truth} = simulate(t);
  assert.equal(samples.length, 2 * 2936);
  assert.equal(truth.length, BITS);
  const {tx} = transmit(t.seed);
  // Each of 36 unitary 64-point transforms has 64 unit-energy tones.
  // Count prefix energy separately from the waveform's energy() routine.
  assert.equal(tx.length, 2 * 36 * 80);
  let txEnergy = 36 * 64;
  for (let b = 0; b < 36; b++) {
    for (let k = 0; k < 32; k++) txEnergy += tx[2*b*80+k] ** 2;
  }
  const n0 = txEnergy / BITS / 10 ** (t.db / 10);
  // Check the noise convention against the noiseless channel, including padding.
  // Use a unit-variance Box-Muller pair scaled by sqrt(N0/2) per component.
  if (t.group === 'main') {
    const clean = simulate({...t, db: Infinity}).samples;
    const seed = (t.seed ^ 0xf138ca) >>> 0;
    const sigma = Math.sqrt(n0 / 2);
    for (let i = 0; i < samples.length; i += 2) {
      const r = Math.sqrt(-2 * Math.log1p(-wordAt(seed, i) / 2 ** 32));
      const angle = 2 * Math.PI * wordAt(seed, i+1) / 2 ** 32;
      assert.ok(Math.abs(samples[i] - clean[i] - sigma * r * Math.cos(angle)) < 1e-12);
      assert.ok(Math.abs(samples[i+1] - clean[i+1] - sigma * r * Math.sin(angle)) < 1e-12);
    }
  }
  if (t.name === 'cut') samples.fill(0, 2 * (t.start + TRAIN * L));
  if (t.name === 'silence' || t.name === 'impulse') samples.fill(0);
  if (t.name === 'impulse') samples[32] = 1;
  if (t.name === 'rails' || t.name === 'alternate') {
    samples.forEach((_, i) => {
      samples[i] = (t.name === 'alternate' ? i % 4 < 2 : i % 2 === 0) ? -8 : 32767 / 4096;
    });
  }
  samples.forEach((v, i) => { samples[i] = v * t.gain; });
  if (t.name === 'weak_spike') samples[2 * 2935] = 7;
  if (t.name === 'weak_tail') samples[2 * 2903] = 7;
  const rx = {};
  for (const method of ['phase', 'branch', 'dense']) {
    const {start, hz, accepted, bits} = decode(samples.slice(), method);
    rx[method] = {start, hz, accepted, bits: bits?.join('') ?? null};
  }
  const iq = Buffer.alloc(8 * samples.length);
  samples.forEach((v, i) => iq.writeDoubleLE(v, i * 8));
  return {...t, db: String(t.db), n0, truth: truth.join(''), rx, iq: iq.toString('base64')};
}

process.stdout.write(JSON.stringify({
  time: Array.from(training.slice(32)), bins: Array.from(trainingBins), cases: cases.map(frame)
}));
