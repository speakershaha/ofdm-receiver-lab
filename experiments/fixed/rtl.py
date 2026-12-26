"""Icarus runner. Only integer samples, gain mode and stall controls enter the DUT."""
from pathlib import Path
import subprocess

from model import branches

HERE = Path(__file__).resolve().parent


def write_frame(f, samples):
    assert len(samples) == 2936
    for i, q in samples:
        f.write(f'{i & 65535:04x}{q & 65535:04x}\n')


def simulate(directory, source, table, cases, reset_frame=None):
    directory.mkdir()
    (directory / 'tables.vh').write_text(table, encoding='ascii')
    (directory / 'burst_rx.sv').write_text(source, encoding='ascii')
    (directory / 'tb.sv').write_bytes((HERE / 'tb.sv').read_bytes())
    with (directory / 'vectors.hex').open('w', encoding='ascii', newline='\n') as f:
        f.write(f'{len(cases)} {int(reset_frame is not None)}\n')
        if reset_frame is not None:
            write_frame(f, reset_frame)
        for samples, norm, stall in cases:
            f.write(f'{norm} {stall}\n')
            write_frame(f, samples)

    subprocess.run(['iverilog', '-g2012', '-Wall', '-s', 'tb', '-o', 'rx.vvp',
                    'burst_rx.sv', 'tb.sv'], cwd=directory, check=True, timeout=60)
    log = directory / 'rtl.log'
    with log.open('wb') as f:
        subprocess.run(['vvp', 'rx.vvp'], cwd=directory, stdout=f, check=True, timeout=300)
    lines = iter(log.read_text(encoding='utf8').splitlines())
    if reset_frame is not None:
        assert next(lines) == 'ABORT partial=71 blocked=9 PASS'
    results = []
    for j, (_, _, stall) in enumerate(cases):
        prefix = f'BITS {j} '
        line = next(lines)
        assert line.startswith(prefix)
        bits = line[len(prefix):]
        row = next(lines).split()
        assert row[:2] == ['END', str(j)]
        (start, index, res, ok, score, power, gain, clips, cycles,
         pauses, bubbles, symbols, first) = map(int, row[2:])
        assert ok in (0, 1) and len(bits) == 3360*ok and symbols == 1680*ok
        assert (0 < first < cycles) if ok else first == -1
        assert (bubbles > 0) == bool(stall) and (pauses > 0) == bool(stall and ok)
        ideal = 3697 + 3354*len(branches(res)) + ok*(13916 + start)
        assert cycles - bubbles - pauses == ideal
        results.append(dict(start=start, bin=index, residue=res, accepted=bool(ok),
                            score=score, power=power, gain=gain, clips=clips,
                            bits=bits or None, cycles=cycles, stalls=pauses, bubbles=bubbles))
    assert next(lines) == f'COMPLETE {len(cases)}'
    return results


def verify(directory, table, batch, clean=None):
    source = (HERE / 'burst_rx.sv').read_text(encoding='ascii')
    cases = [(x, norm, stall) for _, x, norm, stall, _ in batch]
    results = simulate(directory, source, table, cases, clean)
    for j, ((name, _, _, _, expected), observed) in enumerate(zip(batch, results, strict=True)):
        for key in ('start', 'bin', 'residue', 'accepted', 'score', 'power', 'gain', 'clips', 'bits'):
            if observed[key] != expected[key]:
                raise AssertionError(f'RTL mismatch on run {j}, {name}: {key}')
    return results


def negative_control(directory, table, samples, truth):
    # Reverse FFT twiddles only in a temporary copy. Acquisition still succeeds.
    source = (HERE / 'burst_rx.sv').read_text(encoding='ascii')
    original = "tw={1'b0,off}<<(7-stage)"
    assert source.count(original) == 1
    fault = source.replace(original, "tw=-({1'b0,off}<<(7-stage))")
    result, = simulate(directory / 'fault', fault, table, [(samples, 1, 0)])
    assert result['accepted'] and (result['start'], result['bin']) == (21, 138)
    errors = sum(a != b for a, b in zip(result['bits'], truth, strict=True))
    assert errors == 1626
    print(f'Negative control: reversed FFT twiddles, start 21, bin 138, {errors} wrong bits.')
