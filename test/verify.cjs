'use strict';
const assert = require('node:assert/strict');
const {N, FS, L, DATA, TRAIN, MAX_START, MAX_LAG, fft, iq, transmit, channel} =
  require('../src/waveform.cjs');
const {decode} = require('../src/receiver.cjs');

// Scatter the two paths separately, then rotate on the absolute sample clock.
// Unlike channel(), this loop iterates over input samples, including a last impulse.
function scatter(tx, {start, lag, echo, hz}) {
  const out = iq(tx.length / 2 + MAX_START + MAX_LAG);
  for (let i = 0; i < tx.length; i += 2) {
    const j = i + 2*start, k = j + 2*lag;
    out[j] += tx[i];
    out[j+1] += tx[i+1];
    out[k] -= echo * tx[i+1];
    out[k+1] += echo * tx[i];
  }
  for (let i = 0; i < out.length; i += 2) {
    const phase = Math.PI * hz * i / FS;
    const c = Math.cos(phase), s = Math.sin(phase);
    const a = out[i], b = out[i+1], scale = Math.sqrt(1 + echo**2);
    out[i] = (a*c - b*s) / scale;
    out[i+1] = (a*s + b*c) / scale;
  }
  return out;
}

let maximum = 0, count = 0;
const burst = transmit(811011).tx;
for (const start of [0, 21, 24]) {
  for (const lag of [1, 5, 16, 17, 25, 32]) {
    for (const echo of [0, 0.68]) {
      for (const x of [Float64Array.of(0, 0, 1, -2), burst]) {
        const params = {start, lag, echo, hz: -8499, seed: 811011};
        const a = channel(x, params, 0), b = scatter(x, params);
        assert.equal(a.length, b.length);
        for (let i = 0; i < a.length; i++) maximum = Math.max(maximum, Math.abs(a[i]-b[i]));
        count++;
      }
    }
  }
}
assert.equal(count, 72);
assert.ok(maximum < 1e-11);
console.log('72 linear convolution checks, max component error', maximum);

const impulse = iq(N);
impulse[0] = 1;
const spectrum = fft(impulse);
spectrum.forEach((v, i) => assert.equal(v, i % 2 ? 0 : 1/8));
const empty = iq((TRAIN + DATA) * L + MAX_START);
for (const name of ['branch', 'dense']) {
  const rx = decode(empty, name);
  assert.equal(rx.accepted, false);
  assert.equal(rx.bits, null);
}
assert.throws(() => decode(empty.subarray(2)), /complete/);
assert.throws(() => decode(empty, 'typo'), /method/);
empty[0] = NaN;
assert.throws(() => decode(empty), /finite/);

console.log('PASS: input validation, empty reception and FFT scaling');
