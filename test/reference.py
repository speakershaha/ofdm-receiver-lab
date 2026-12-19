"""Independent direct IDFT and Gaussian reference. Standard library only."""
import cmath
import json
import math
from pathlib import Path
import struct
import subprocess

# Ask Node only for observed values. Form all following expectations in Python.
PROBE = r"""
const {transmit,channel} = require('./src/waveform.cjs');
const tails = [];
for (const hz of [-8499,8499]) {
  for (let seed=811011; seed<=811026; seed++) {
    const {tx} = transmit(seed);
    const x = channel(tx, {seed, start:21, lag:5, echo:0.68, hz}, 0);
    tails.push([seed, hz, Array.from(x.slice(2*2901, 2*2906))]);
  }
}
// Separate calibration of the analytical Gaussian tail, with and without CP.
const points = [];
for (const overhead of [1,1.25]) {
  for (let db=0; db<=12; db+=2) {
    const a = Math.sqrt(2 * 10**(db/10) / overhead), h = (12-a)/8192;
    let area = 0;
    for (let i=0; i<=8192; i++) {
      area += (i===0 || i===8192 ? 1 : i%2 ? 4 : 2) * Math.exp(-0.5*(a+i*h)**2);
    }
    points.push([db, overhead, area*h/(3*Math.sqrt(2*Math.PI))]);
  }
}
console.log(JSON.stringify({tails,points}));
"""


def word(seed, index):
    """Indexed Mulberry32, after Tommy Ettinger (2017, CC0 1.0). See INPUTS.md."""
    modulus = 2**32
    counter = (seed + (index + 1) * 0x6D2B79F5) % modulus
    odd = 2 * (counter // 2) + 1
    first = ((counter ^ (counter // 2**15)) * odd) % modulus
    factor = (first // 64) * 64 + 61 + (first & 2)
    total = first + factor * (first ^ (first // 128))
    combined = first ^ (total % modulus)
    return combined ^ (combined // 2**14)


def check_draws(root):
    """Compare each word used by the fixed experiments once per stream."""
    streams = [(73001, 128)]
    for seed in [*range(740001, 740033), *range(811011, 811027)]:
        streams.extend([(seed, 3360), (seed ^ 0xF138CA, 5872)])
    probe = """
    const {wordAt} = require('./src/draws.cjs');
    const streams = JSON.parse(process.argv[1]);
    const bytes = Buffer.alloc(4 * streams.reduce((n, pair) => n + pair[1], 0));
    let cursor = 0;
    for (const [seed, size] of streams) {
      for (let j = 0; j < size; j++) cursor = bytes.writeUInt32LE(wordAt(seed, j), cursor);
    }
    process.stdout.write(bytes);
    """
    raw = subprocess.check_output(['node', '-e', probe, json.dumps(streams)], cwd=root)
    offset = 0
    for seed, count in streams:
        for index in range(count):
            if struct.unpack_from('<I', raw, offset)[0] != word(seed, index):
                raise ValueError(f'word mismatch at {seed=} {index=}')
            offset += 4
    if offset != len(raw) or offset // 4 != 443264:
        raise ValueError('unexpected stream lengths')
    print(f'{len(streams)} streams, {offset // 4} indexed words agree exactly.')


def expected_tail(seed, hz):
    signs = (-1 if word(seed, j) >= 2**31 else 1 for j in range(3240, 3360))
    tones = [1 if k in (7, 21, 43, 57) else complex(next(signs), next(signs))/math.sqrt(2)
             for k in range(64)]
    for i in range(5):
        sample = sum(v * cmath.exp(2j*math.pi*k*(59+i)/64)
                     for k, v in enumerate(tones)) / 8
        rotation = cmath.exp(2j * math.pi * hz * (2901+i) / 640000)
        yield sample * 0.68j * rotation / math.sqrt(1 + 0.68**2)


def main():
    root = Path(__file__).resolve().parents[1]
    check_draws(root)
    for args, message in [(['--fault'], 'linear convolution tail mismatch'),
                          (['--hz', '8501'], 'expected --hz'),
                          (['--hz', '0.5'], 'expected --hz')]:
        result = subprocess.run(['node', 'run.cjs', *args], cwd=root,
                                capture_output=True, text=True, timeout=30)
        if result.returncode != 1 or message not in result.stderr:
            raise RuntimeError(f'Unexpected failure behavior for {args}: {result}')
    print('Three expected CLI failures returned exit code 1.')
    observed = json.loads(subprocess.check_output(['node', '-e', PROBE], cwd=root))
    tails, points = observed['tails'], observed['points']
    if len(tails) != 32 or len(points) != 14:
        raise ValueError('incomplete reference inputs')
    peak = 0
    for seed, hz, values in tails:
        z = [complex(a, b) for a, b in zip(values[::2], values[1::2], strict=True)]
        for measured, ref in zip(z, expected_tail(seed, hz), strict=True):
            peak = max(peak, abs(measured-ref))
    error = max(abs(p - 0.5*math.erfc(math.sqrt(10**(db/10)/ratio)))
                for db, ratio, p in points)
    print(f'160 complex echo samples, max error {peak:.3g}. 14 erfc points, max error {error:.3g}.')
    if not (peak < 1e-11 and error < 1e-11):
        raise ValueError('independent reference mismatch')


if __name__ == '__main__':
    main()
