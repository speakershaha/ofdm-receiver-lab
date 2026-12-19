# Deterministic input provenance

## Source and scope

The arithmetic specification comes from Tommy Ettinger's [Mulberry32, 2017, file `mulberry32.c`](https://gist.github.com/tommyettinger/46a874533244883189143505d203312c#file-mulberry32-c). The opening comment identifies the author, dedicates the original C work to the public domain under [CC0 1.0 Universal](https://creativecommons.org/publicdomain/zero/1.0/legalcode.en) and disclaims warranty. The 32-bit state and the function `next(void)` define the sequence used here.

The source notice pertains to that C work. It does not establish terms for other ports or for this project. The lab implements the indexed equations below in [JavaScript](src/draws.cjs) and [Python](test/reference.py). It includes no upstream source files, third-party ports or recorded input data.

The author describes gaps in the output distribution in the **10 November 2022** comment on the same page. We retain this sequence to replay a particular paired experiment. The counts do not establish performance across independent random generators or physical channels.

## From a counter to an indexed sample

Let `M = 2^32`, `R(x) = x mod M` and `F_k(x) = x XOR floor(x / 2^k)` on unsigned words. Both OR and XOR operate on bits. The state advances by `D = 0x6D2B79F5` once **before** each output. Only the counter persists between outputs. After `i + 1` additions, the word at zero-based index `i` therefore depends on a single counter value.

| Quantity | Unsigned arithmetic |
|---|---|
| Counter c | `R(seed + (i + 1) × D)` |
| First product p | `R((c OR 1) × F_15(c))` |
| Sum q | `R(p + (p OR 61) × F_7(p))` |
| Output w | `F_14(p XOR q)` |

JavaScript uses exact BigInt products and reduces the counter, product and sum to 32 bits. Python uses integer division and remainders. For the second factor, 61 sets the low six bits except bit 1, so Python reconstructs it as `64 × floor(p / 64) + 61 + (p AND 2)`. This allows the reference transform to read indices 3,240–3,359 directly for the final QPSK block.

## Draw assignment

| Use | Seed | Zero-based indices |
|---|---|---|
| Repeated training | 73001 | 0–127 |
| Payload | 740001–740032 or 811011–811026 | 0–3,359 per seed |
| Noise | Each payload seed XOR 0xF138CA | 0–5,871 per seed |

The high bit of w selects a transmitted bit. For noise sample n, words at 2n and 2n+1 divided by M supply the radial and angular inputs to the Gaussian transform. Padding consumes draws too. The receiver receives only IQ.

Run `python test/reference.py` to compare all 443,264 words across 97 streams with zero tolerance. The two implementations use the same specification. This is a numerical cross-check, not an independent statistical study.
