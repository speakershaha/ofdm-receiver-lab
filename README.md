# OFDM receiver lab

[中文快速上手](QUICKSTART.zh-CN.md) · [Fixed-point model and RTL replay](experiments/fixed/README.md)

How much search can an OFDM receiver skip before it starts missing frames? On 384 paired synthetic bursts, a branch search matched every bit decision of a dense search with **20,200 vs 662,400 candidates**. At +8,499 Hz it accepted only 6 of 16 bursts. Dense search accepted 10.

```sh
node run.cjs
```

![Measured search counts, acceptance at both frequency limits, and a noiseless missing-payload example](results.svg)

**A receiver can lock on an empty payload.** With a noiseless +4,321 Hz burst, zero every received sample from index 661 onward. Branch search still accepts the training sequence with the same score, 0.6838074. The demodulator returns 3,360 zeros. Errors rise from 0 to 1,643. The experiment retains the intended bits for scoring.

## Reproduce

Use Node.js 24 for the simulation and Python 3.12 for the independent checks. Both use standard libraries only. Run from this directory on a CPU. No install, network, radio or recorded IQ is required. Use `python3` in place of `python` where appropriate.

```sh
node test/verify.cjs
python test/reference.py
node run.cjs --check-figure
node run.cjs --hz 4321
```

The first three commands check the signal model, failure paths, all fixed counts and the committed figure. The last adds 16 noisy frames at an integer offset in [−8500, 8500] Hz. At +4,321 Hz both methods accept 16/16 with 1,033 bit errors each. This noisy sweep is separate from the noiseless fault above.

- `node run.cjs --json` prints the recomputed counters and BER bounds. The simulation regenerates all bits and samples on every run.
- `node run.cjs --figure` rebuilds [results.svg](results.svg) from the measured counters. `--check-figure` compares it without writing.
- `node run.cjs --fault` deliberately removes the echo tail. Expect exit **1** and `linear convolution tail mismatch`. Invalid arguments and regression failures also return 1. A successful run exits 0.

### Optional fixed-point receiver

Run `python -B experiments/fixed/run.py` for a CPU comparison. The [fixed-point experiment](experiments/fixed/README.md) also includes a SystemVerilog receiver, an Icarus replay and a deliberately faulty FFT. On a **24-frame subset** of the 384 above, the integer model and RTL agree on every decision. They make 1,454 bit errors versus 1,450 for branch search. Keep these overlapping sample sets separate. The original commands and figure use the full floating-point benchmark.

### Compare missing data across receivers

- [Streaming DSP RTL](https://github.com/speakershaha/streaming-dsp-rtl) drops an input at a four-word FIFO. A source index exposes a shifted decimation phase even when the filter keeps producing outputs. Here, the original transmitted bits expose errors after a successful lock.
- [Lock-in measurement lab](https://github.com/speakershaha/lockin-measurement-lab) compares the same I/Q result with and without a recorded gap. Its [walkthrough](https://speakershaha.github.io/lockin/) shows why an independent record of accepted samples matters at the display.

## Read the counters

Each method receives the same IQ array. A wrong lock means acceptance with an incorrect start sample or an absolute frequency error over 100 Hz. A frame fails on rejection or any wrong bit. Each rejection erases all 3,360 bits. Only the scorer sees the true delay, frequency and transmitted bits.

| Main grid | Wrong locks | Rejected | Bit errors / 1,290,240 | Failed frames | Candidates |
|---|---:|---:|---:|---:|---:|
| Phase only | 256 | 0 | 420,042 | 384 / 384 | 9,600 |
| Dense | 0 | 0 | 24,851 | 384 / 384 | 662,400 |
| Branch | 0 | 0 | 24,851 | 384 / 384 | 20,200 |

All 384 frames contain errors even when acquisition is correct. A candidate is one timing and frequency hypothesis. Processing cost per hypothesis differs across methods. These counts do not estimate wall-clock speedup.

| Edge, 16 frames each | Accepted | Rejected | Wrong bits on output | Erased bits | Candidates |
|---|---:|---:|---:|---:|---:|
| +8,499 Hz · dense | 10 | 6 | 657 | 20,160 | 27,600 |
| +8,499 Hz · branch | 6 | 10 | 411 | 33,600 | 975 |
| −8,499 Hz · dense | 12 | 4 | 798 | 13,440 | 27,600 |
| −8,499 Hz · branch | 8 | 8 | 532 | 26,880 | 1,025 |

Every edge group has 16 failed frames and zero wrong locks among accepted frames. Counting fewer output errors can hide higher rejection. For E known errors, U erased bits and B attempted bits, the full-denominator BER lies in [E/B, (E+U)/B]. At +8,499 Hz this gives 0.76–63.26% for branch and 1.22–38.72% for dense. These are erasure bounds, not confidence intervals.

## Signal path and assumptions

1. [Waveform](src/waveform.cjs) generates uncoded QPSK, 640 ksample/s, 64-point unitary FFT, 16-sample cyclic prefix. Eight repeated training blocks precede 28 data blocks. Four pilots occupy bins 7, 21, 43 and 57. The 60 other bins carry 120 bits per block.
2. The normalized channel has taps 1 and 0.68j, five samples apart. Linear convolution includes all five trailing samples. Carrier rotation uses absolute sample time. Noise power is total transmit energy divided by 3,360 and by linear Eb/N₀. Each real component gets half that variance. Training, pilots and prefixes count toward energy.
3. [Acquisition](src/receiver.cjs) searches starts 0–24. The repeated interval is 80 samples, so phase alone repeats every 8 kHz. Phase-only timing uses one training block and always accepts. Branch search tries the phase residue and adjacent ±8 kHz translations inside ±8,500 Hz. Dense search uses 69 frequencies, spaced 250 Hz apart. Both score eight training blocks, fit phase slope around the winning frequency and require normalized squared correlation ≥0.12 and a refined estimate within the search limits. Near a limit, noise can remove a branch before scoring or push the final estimate out of range.
4. The receiver estimates each tone from training, tracks common phase with pilots and makes QPSK sign decisions after equalization. There is no payload presence test, CRC, error correction or continuous stream acquisition.
5. [Experiment](src/experiment.cjs) uses 12 dB and offsets ±1,700, ±3,900, ±4,000, ±4,100, ±4,600 and ±7,500 Hz. Seeds 740001–740032 repeat at each frequency. Start is the zero-based frame index modulo 25. The edge sweep uses seeds 811011–811026 and start 21. The noiseless pair uses seed 811011 at start 21. Training seed is 73001. Noise uses the payload seed XOR 0xf138ca. These fixed paired regressions reuse random draws across offsets.

### Minimal API

```js
const {simulate} = require('./src/waveform.cjs');
const {decode} = require('./src/receiver.cjs');
const {samples} = simulate({seed: 811011, start: 21, hz: 4321, db: Infinity});
const rx = decode(samples, 'branch'); // also 'dense' or 'phase'
console.log(rx.accepted, rx.bits?.length); // true 3360
```

Input is one interleaved Float64Array in I,Q order. The generator emits 2,936 complex samples. The receiver needs at least 2,904 for a full timing scan. On rejection, bits is null and the estimated start and frequency are diagnostic only.

### Numerical checks and provenance

- [Node tests](test/verify.cjs) check 72 full convolution cases against a separate scatter-add implementation, an impulse FFT, malformed arrays and empty reception.
- [Python checks](test/reference.py) regenerate the final five echo samples by direct inverse DFT at both search edges. They separately compare 14 Gaussian integrals with `math.erfc` for the ideal QPSK reference with and without prefix overhead. Both absolute tolerances are 1e−11. This analytical check excludes multipath, training and pilots.
- [Input provenance and derivation](INPUTS.md) documents Tommy Ettinger's 2017 Mulberry32 C source, its CC0 1.0 dedication and its distribution limitations. The indexed JavaScript and Python implementations agree on all 443,264 words used by the fixed seed sets. The original dedication applies to the cited C work.
- [MathWorks, M-PSK equations for M = 4](https://www.mathworks.com/help/comm/ug/analytical-expressions-used-in-berawgn-function-and-bit-error-rate-analysis-app.html) supplies the analytical QPSK reference. The numerical checks run without MATLAB.

AI generated the implementation, tests, documentation and figure code and ran the simulations locally on CPU. Independent numerical checks use separate algorithms. The project owner has yet to reproduce the results independently. All inputs are synthetic. No field capture or hardware measurement was performed.

No project license has been selected.
