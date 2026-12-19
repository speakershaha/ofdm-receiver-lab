'use strict';

const {N, CP, L, FS, TRAIN, DATA, MAX_START, PILOTS, BITS, TAU,
  iq, fft, trainingBins, training} = require('./waveform.cjs');
const PERIOD = FS / L, LIMIT = 8500, GATE = 0.12;
const GRID = Array.from({length: 69}, (_, i) => i * 250 - LIMIT);

function dot(a, i, b, j, count) {
  let re = 0, im = 0;
  for (let n = 0; n < count; n++, i++, j++) {
    re += a[2*i]*b[2*j] + a[2*i+1]*b[2*j+1];
    im += a[2*i]*b[2*j+1] - a[2*i+1]*b[2*j];
  }
  return [re, im];
}

// Estimate a slope across all eight repetitions. Pick each phase wrap nearest the
// candidate frequency. A zero center reproduces the unassisted phase estimate.
function refine(x, start, center) {
  let phase = 0, numerator = 0, denominator = 0;
  for (let t = 0; t < TRAIN; t++) {
    const j = start + t * L + CP;
    if (t) {
      const [re, im] = dot(x, j-L, x, j, N);
      const angle = Math.atan2(im, re);
      phase += angle + TAU * Math.round(center / PERIOD - angle / TAU);
    }
    const u = t - (TRAIN - 1) / 2;
    numerator += u * phase;
    denominator += u * u;
  }
  return numerator / denominator * PERIOD / TAU;
}

function branches(x) {
  // Sample 64 is past the latest possible start + path delay (24 + 32).
  const [a, b] = dot(x, N, x, N + L, TRAIN * L - N - L);
  const residue = Math.atan2(b, a) * PERIOD / TAU;
  return [residue-PERIOD, residue, residue+PERIOD].filter(f => Math.abs(f) <= LIMIT);
}

function foldTraining(x, hz) {
  // Reuse the same sum across all 25 timing hypotheses for this frequency.
  const z = iq(N + MAX_START);
  const step = TAU * hz / FS, cs = Math.cos(step), sn = Math.sin(step);
  for (let t = 0; t < TRAIN; t++) {
    const j = CP + t * L;
    let c = Math.cos(step * j), s = Math.sin(step * j);
    for (let k = 0; k < N + MAX_START; k++) {
      const i = 2 * (j + k);
      z[2*k] += x[i]*c + x[i+1]*s;
      z[2*k+1] += x[i+1]*c - x[i]*s;
      const tmp = c*cs - s*sn;
      s = s*cs + c*sn;
      c = tmp;
    }
  }
  return z;
}

function acquire(x, method) {
  let start = 0, center = 0, score = -1;
  if (method === 'phase') {
    for (let d = 0; d <= MAX_START; d++) {
      const [a, b] = dot(training, CP, x, d+CP, N);
      const power = a*a + b*b;
      if (power > score) { score = power; start = d; }
    }
    return {start, hz: refine(x, start, 0), accepted: true, score: null, trials: MAX_START + 1};
  }
  if (method !== 'dense' && method !== 'branch') throw new RangeError('unknown search method');
  const frequencies = method === 'dense' ? GRID : branches(x);
  const power = new Float64Array(MAX_START + 1);
  for (let d = 0; d <= MAX_START; d++) {
    for (let t = 0; t < TRAIN; t++) {
      const j = CP + d + t*L;
      power[d] += dot(x, j, x, j, N)[0];
    }
  }
  for (const f of frequencies) {
    const z = foldTraining(x, f);
    for (let d = 0; d <= MAX_START; d++) {
      const [a, b] = dot(training, CP, z, d, N);
      const p = power[d] ? (a*a + b*b) / (power[d] * TRAIN * N) : 0;
      if (p > score) { score = p; start = d; center = f; }
    }
  }
  const hz = refine(x, start, center);
  const accepted = score >= GATE && Math.abs(hz) <= LIMIT;
  return {start, hz, accepted, score, trials: frequencies.length * (MAX_START + 1)};
}

function demodulate(x, {start, hz}) {
  const y = iq(x.length / 2), h = iq(N), bits = new Uint8Array(BITS);
  for (let i = 0; i < x.length; i += 2) {
    const angle = -TAU * (hz / (FS/N)) * i / (2*N);
    const c = Math.cos(angle), s = Math.sin(angle);
    y[i] = c*x[i] - s*x[i+1];
    y[i+1] = s*x[i] + c*x[i+1];
  }
  function bins(t) {
    const i = 2 * (start + t * L + CP);
    return fft(y.subarray(i, i + 2*N));
  }
  // Least squares on unit-modulus training tones.
  for (let t = 0; t < TRAIN; t++) {
    const f = bins(t);
    for (let i = 0; i < 2*N; i += 2) {
      h[i] += (f[i]*trainingBins[i] + f[i+1]*trainingBins[i+1]) / TRAIN;
      h[i+1] += (f[i+1]*trainingBins[i] - f[i]*trainingBins[i+1]) / TRAIN;
    }
  }
  let j = 0;
  for (let t = TRAIN; t < TRAIN + DATA; t++) {
    const f = bins(t);
    let re = 0, im = 0;
    for (const k of PILOTS) {
      const i = 2*k;
      re += f[i]*h[i] + f[i+1]*h[i+1];
      im += f[i+1]*h[i] - f[i]*h[i+1];
    }
    const angle = -Math.atan2(im, re), c = Math.cos(angle), s = Math.sin(angle);
    for (let k = 0; k < N; k++) {
      if (PILOTS.includes(k)) continue;
      const i = 2*k, a = f[i]*c - f[i+1]*s, b = f[i]*s + f[i+1]*c;
      // Positive ZF denominator does not affect QPSK sign decisions.
      bits[j++] = a*h[i] + b*h[i+1] < 0;
      bits[j++] = b*h[i] - a*h[i+1] < 0;
    }
  }
  return bits;
}

function decode(x, method = 'branch') {
  if (!(x instanceof Float64Array) || x.length % 2 ||
      x.length < 2 * ((TRAIN + DATA)*L + MAX_START) || !x.every(Number.isFinite)) {
    throw new TypeError('expected a complete finite interleaved Float64Array');
  }
  const lock = acquire(x, method);
  return {...lock, bits: lock.accepted ? demodulate(x, lock) : null};
}

module.exports = {decode};
