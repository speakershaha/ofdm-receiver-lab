# A fixed-point OFDM burst receiver

Can the receiver lock at the right time and still lose the whole payload? Set the samples from index 661 onward to zero. The RTL accepts the burst, reports start 21 and returns 3,360 zero bits. **1,643 of those decisions are wrong.** The test keeps the original transmitted bits for scoring.

## Replay from the repository root

Use Python 3.12 and Node.js 24 with their standard libraries. Only the second command needs Icarus Verilog (`iverilog` and `vvp`, tested with 13.0) on PATH. Run on a CPU with Python assertions enabled.

```sh
python -B experiments/fixed/run.py
python -B experiments/fixed/run.py --rtl --out ../ofdm-evidence
```

The first command runs entirely in memory. The second repeats it, generates the ROM and IQ words, builds the RTL, drives the handshake tests and runs a fault control. Choose a **new** directory each time. An existing destination, disabled assertions or a regression mismatch fail the run. No downloads, hardware or captured samples are needed.

- [vectors.cjs](vectors.cjs) calls the repository's [waveform](../../src/waveform.cjs) and [floating receivers](../../src/receiver.cjs). The scorer alone uses the intended bits and true start and frequency.
- [model.py](model.py) implements the integer receiver and a floating reference using a direct DFT. [run.py](run.py) scores them and checks the expected counts. Add `--out NEW_DIRECTORY` to keep `scores.csv`, `integer.csv` and `positions.csv` even without RTL.
- [rtl.py](rtl.py) compares [burst_rx.sv](burst_rx.sv) with the integer decisions, metadata and cycle model. With `--rtl`, `rtl.csv` adds timing to the matched integer rows. The run index links to `BITS` and `END` in `rtl/rtl.log`. Inspect `rtl/vectors.hex` and `rtl/tables.vh` for the actual stimulus and ROM. The `positions` and `fault` directories hold separate controls. The fault changes a generated copy only.

## Which frames count?

The [original benchmark](../../README.md) has 384 frames at 12 dB, 32 per offset. Branch and dense each have 24,851 wrong bits out of 1,290,240. **This experiment reuses 24 of those frames. Never add the two denominators.** For each of ±1,700, ±3,900, ±4,000, ±4,100, ±4,600 and ±7,500 Hz, take indices 0 and 24, seeds 740001 and 740025, with starts 0 and 24 respectively. Draws repeat across offsets. These are paired regression cases.

At 640 ksample/s each 2,936-pair capture contains space for 36 blocks of 80 samples and padding for delay and echo. Each block has a 16-sample cyclic prefix and 64 useful samples. Eight training blocks precede 28 payload blocks with four pilots each. The remaining tones carry 28 × 60 × 2 = 3,360 uncoded QPSK bits. The normalized channel has taps 1 and 0.68j five samples apart, with the full convolution tail.

For the main set, the generator checks every noisy component against a noiseless copy and a Box–Muller draw, including padding. It computes transmit energy independently as 36 × 64 plus the sum of squared prefix magnitudes. This includes training and pilots. Complex noise power is `N0 = Etx / (3360 × 10^(dB/10))`. Each real component has variance `N0/2`. Noise uses the same indexed draws as the baseline, seeded by the payload seed XOR 0xf138ca. The check uses a component tolerance of 1e−12.

| Main method | Wrong locks | Bit errors / 80,640 | Decisions differing from fixed16 |
|---|---:|---:|---:|
| Phase only | 16 | 26,926 | 26,466 |
| Branch | 0 | 1,450 | 56 |
| Dense | 0 | 1,450 | 56 |
| One-block grid, floating input | 0 | 1,454 | 56 |
| One-block grid, Q12 input | 0 | 1,453 | 55 |
| fixed16, also checked in RTL | 0 | 1,454 | 0 |

All six methods accept 24/24 and all 24 frames have errors. A wrong lock requires acceptance with an incorrect start or absolute frequency error above 100 Hz. **Four extra errors** versus branch and **56 differing decisions** answer different questions. Even the two rows with 1,454 errors disagree on 56 bits. Quantizing just the input changes one decision between the two floating grid rows. The integer path changes the search and arithmetic relative to branch, so the full difference cannot be attributed to the ADC.

| Additional cases | Frames | Branch errors | Dense errors | fixed16 errors | fixed16 failed frames |
|---|---:|---:|---:|---:|---:|
| Clean, no noise | 4 | 0 | 0 | 0 | 0 |
| Hold, 18 dB | 4 | 18 | 18 | 20 | 4 |
| Medium, 20 dB | 8 | 12 | 12 | 14 | 6 |

All three methods accept every frame in this second table. At 4,123 Hz (`medium_6`), both floating grid paths are perfect and fixed16 makes one error. The named sets are deterministic checks with known results, with no statistical or hardware accuracy claim.

### Failures worth replaying

- **Rejection matters.** On just the first three edge seeds per sign at ±8,499 Hz, fixed16 accepts 6/6 with 394 wrong bits. Branch rejects all six, erasing 20,160 bits. Dense accepts three with 194 errors and erases 10,080 bits. A rejection contributes a failed frame and 3,360 erasures, zero output errors. A frame also fails if any decided bit is wrong. Blank decision distances mean at least one side had no output. Silence and bus patterns have no payload score.
- **Frequency limits.** At noiseless ±8,501 Hz the grid snaps to ±8,500 Hz and accepts both with zero errors. Branch and dense reject both. The integer path rejects +9,300 Hz. Its estimated bin cannot certify an input frequency bound.
- **Gain and overload.** With signal amplitude divided by 256, a left shift of eight gives zero errors. Disabling gain gives 1,643 errors. An 8-bit ADC emulation rejects that burst. At eight times normal amplitude, the 16-bit input clips 936 real components and the receiver records 1,181 internal complex-pair clamps, with 57 wrong bits. These are separate counters.
- **Single-sample sensitivity.** For the weak burst at start 21, change only I to 7.0 at one index. Positions 15, 2904 and 2935 give zero errors. Position 16 causes rejection. Position 2900 gives 1,651 wrong bits and 2901–2903 each give 1,643. The last useful sample is 2900, yet the gain window covers all possible starts through 2903. These eight probes reuse one burst.
- **Channel stress.** An echo of 1.75j moves the estimated start from 5 to 10 and gives 33 errors. Separately, an echo delay of 23 samples exceeds the prefix and gives 171 errors.
- **Negative control.** Reversing FFT twiddles in a copy of the RTL preserves clean acquisition at start 21 and bin 138 but corrupts 1,626 bits. The test requires this failure signature.

## Integer path and interface

Signed 16-bit components use 12 fractional bits. Round to nearest with half ties toward positive infinity, then clamp. The 8-bit control rounds at four fractional bits, clamps to signed 8-bit and shifts left eight into the same port. With normalization enabled, find the absolute component peak `p` over indices 16–2903. For 0 < p < 4096, shift by `min(8, 14 − bit_length(p))`. Otherwise shift by zero. Selected internal narrowing points saturate symmetrically at ±131071.

A lag-80 correlation over indices 64–559 sets a phase residue in bins −128…127. Test the residue and translations by ±256 bins inside ±272, with 31.25 Hz per bin. Derotation uses a 20-bit accumulator and a 256-entry oscillator. Score one 64-sample training window at starts 0–24. Keep the first maximum squared correlation and require nonzero power and `25 × score >= 3 × power` in the integer scaling. Branch and dense use eight training blocks and refine the frequency. The integer receiver uses all eight for channel estimation, a radix-2 FFT with three scaling shifts and four pilots for common phase.

[The testbench](tb.sv) uses rising-edge valid/ready transfers. Synchronous active-high reset cancels work and suppresses transfers. The first transfer latches `normalize`. Supply exactly 2,936 I/Q pairs and respect `in_ready`. Accepted frames emit 1,680 symbols in block and bin order, skipping pilots 7, 21, 43 and 57. `sym_bits[1:0]` holds the I and Q sign bits while stalled. A rejected frame emits none. Read metadata at `done`, with start and frequency on rejection reporting only the best candidate. There is no frame detector, CRC or continuous input buffer.

The main RTL batch includes **60 inputs, 16 variant runs and 2 stall-pattern repeats**. Across 78 runs, 69 accept and 9 reject. All 231,840 emitted bits match the integer model. This count includes repeats and stress tests. It measures model agreement only. The test also checks 15,643 blocked output cycles, input bubbles, turnover, reset after 71 input transfers and reset after nine blocked cycles. The eight spike positions and faulty FFT run separately.

From the first load slot to visible `done`, subtract bubbles and output stalls to obtain `3697 + 3354 × candidate_frequencies + accepted × (13916 + start)`. Accepted bursts need 24,321–27,699 cycles plus one for turnover. The core cannot receive a new burst during computation.

### Device boundary

The RTL describes four 18 × 18 real products per complex product. Data arrays total 102,944 logical bits (2936 × 32 + 104 × 36 + 64 × 36 + 64 × 46), plus 15,214 table bits. An earlier Yosys 0.66 diagnostic on this design stopped at RAM selection with `synth_ice40 -top burst_rx -device u -dsp -spram -run begin:map_ffram`. It reported 12 SB_MAC16 and four SB_RAM40_4K blocks. The 93,952-bit frame store was headed for flip-flops. This mapping already exceeds the eight DSPs of the [iCE40 UP5K](https://www.latticesemi.com/-/media/LatticeSemi/Documents/DataSheets/iCE/FPGA-DS-02008-1-9-iCE40-UltraPlus-Family-Data-Sheet.ashx?document_id=51968#page=9). The replay runs simulation only. No final area, placement, timing, device fit or sustained throughput has been established.

All inputs are synthetic. AI produced the code, tests and documentation and ran the CPU simulations. The integer model and RTL share generated tables, so agreement cannot rule out common errors. See [input provenance](../../INPUTS.md) for the indexed generator. This experiment bundles no simulator, external HDL, recorded IQ or generated vectors. The repository has no selected project license.
