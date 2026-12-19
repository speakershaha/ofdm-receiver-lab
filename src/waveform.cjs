'use strict';

const {wordAt} = require('./draws.cjs');

// Interleaved [I0,Q0,...] doubles throughout. Offsets and delays count complex samples.
const N = 64, CP = 16, L = N + CP, FS = 640000;
const TRAIN = 8, DATA = 28, MAX_START = 24, MAX_LAG = 32;
const PILOTS = Object.freeze([7, 21, 43, 57]);
const BITS = 2 * DATA * (N - PILOTS.length);
const TAU = 2 * Math.PI;
const iq = n => new Float64Array(2 * n);
const energy = x => x.reduce((sum, v) => sum + v * v, 0);

function bits(n, seed) {
  return Uint8Array.from({length: n}, (_, i) => wordAt(seed, i) >= 2 ** 31);
}

// Unitary radix-2 FFT for exactly 64 complex samples.
function fft(x, inverse = false) {
  if (x.length !== 2 * N) throw new RangeError('expected 64 complex samples');
  const a = iq(N);
  for (let k = 0; k < N; k++) {
    let j = 0;
    for (let b = 0; b < 6; b++) j = 2 * j + ((k >> b) & 1);
    a[2*j] = x[2*k];
    a[2*j+1] = x[2*k+1];
  }
  for (let size = 2; size <= N; size *= 2) {
    for (let j = 0; j < size / 2; j++) {
      const phase = (inverse ? 1 : -1) * TAU * j / size;
      const c = Math.cos(phase), s = Math.sin(phase);
      for (let i = 2*j; i < 2*N; i += 2*size) {
        const k = i + size;
        const re = c*a[k] - s*a[k+1], im = s*a[k] + c*a[k+1];
        a[k] = a[i] - re;
        a[k+1] = a[i+1] - im;
        a[i] += re;
        a[i+1] += im;
      }
    }
  }
  return a.map(v => v / 8);
}

function block(bins) {
  const samples = fft(bins, true), out = iq(L);
  out.set(samples.subarray(2 * (N - CP)));
  out.set(samples, 2 * CP);
  return out;
}

const level = bit => (1 - 2 * bit) * (1 / Math.sqrt(2));
const trainingBins = Float64Array.from(bits(2 * N, 73001), level);
const training = block(trainingBins);

function transmit(seed) {
  const truth = bits(BITS, seed), tx = iq((TRAIN + DATA) * L);
  for (let t = 0; t < TRAIN; t++) tx.set(training, 2 * t * L);
  let i = 0;
  for (let t = TRAIN; t < TRAIN + DATA; t++) {
    const bins = iq(N);
    for (let k = 0; k < N; k++) {
      if (PILOTS.includes(k)) {
        bins[2*k] = 1;
      } else {
        bins[2*k] = level(truth[i++]);
        bins[2*k+1] = level(truth[i++]);
      }
    }
    tx.set(block(bins), 2 * t * L);
  }
  return {tx, truth};
}

// Full two-tap linear convolution followed by carrier rotation and complex AWGN.
function channel(tx, {start, hz, lag, echo, seed}, n0) {
  if (!Number.isInteger(start) || start < 0 || start > MAX_START ||
      !Number.isInteger(lag) || lag < 1 || lag > MAX_LAG ||
      ![hz, echo, n0].every(Number.isFinite) || n0 < 0) throw new RangeError('invalid channel');
  const x = iq(tx.length / 2 + MAX_START + MAX_LAG);
  const gain = 1 / Math.hypot(1, echo);
  // For the last lag samples the direct term is zero, but the echo is still present.
  for (let i = 0; i < tx.length + 2 * lag; i += 2) {
    const j = i - 2 * lag, k = i + 2 * start;
    const re = gain * ((tx[i] ?? 0) - (j >= 0 ? echo * tx[j+1] : 0));
    const im = gain * ((tx[i+1] ?? 0) + (j >= 0 ? echo * tx[j] : 0));
    const angle = TAU * (hz / (FS/N)) * k / (2*N);
    x[k] = re * Math.cos(angle) - im * Math.sin(angle);
    x[k+1] = re * Math.sin(angle) + im * Math.cos(angle);
  }
  // One pair of indexed words per complex sample, including padding.
  const noiseSeed = (seed ^ 0xf138ca) >>> 0;
  for (let i = 0; i < x.length; i += 2) {
    const radius = Math.sqrt(-n0 * Math.log(1 - wordAt(noiseSeed, i) / 2 ** 32));
    const phase = TAU * (wordAt(noiseSeed, i+1) / 2 ** 32);
    x[i] += radius * Math.cos(phase);
    x[i+1] += radius * Math.sin(phase);
  }
  return x;
}

function simulate({seed, hz, start, db = 12, lag = 5, echo = 0.68}) {
  if (!Number.isInteger(seed) || seed < 0 || seed > 0xffffffff) throw new RangeError('invalid seed');
  const {tx, truth} = transmit(seed);
  const n0 = energy(tx) / BITS / 10 ** (db / 10);
  const samples = channel(tx, {seed, hz, start, lag, echo}, n0);
  return {samples, truth};
}

module.exports = {N, CP, L, FS, TRAIN, DATA, MAX_START, MAX_LAG, PILOTS, BITS, TAU,
  iq, energy, fft, trainingBins, training, transmit, channel, simulate};
