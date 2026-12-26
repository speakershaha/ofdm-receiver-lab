"""Paired synthetic checks. Run without -O so every regression is active."""
import argparse
import base64
import csv
import json
from pathlib import Path
import struct
import subprocess
import sys

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import model
import rtl

BITS = 3360
VARIANTS = {'weak', 'weak_spike', 'clean', 'cut', 'main_7500_24', 'hold_1', 'gain8', 'silence'}
REPEATS = {'clean', 'main_-1700_0'}
GROUPS = ('main', 'edge', 'clean', 'hold', 'medium')


def pairs(a):
    return list(zip(a[::2], a[1::2], strict=True))


def distance(a, b):
    return sum(x != y for x, y in zip(a, b, strict=True))


def score(t, method, result, reference):
    bits = result['bits']
    ok = result['accepted']
    assert len(t['truth']) == BITS and ok == (bits is not None)
    if ok:
        assert len(bits) == BITS and set(bits) <= {'0', '1'}
    wrong = ok and (t['start'] != result['start'] or abs(t['hz'] - result['hz']) > 100)
    # No payload on the artificial bus patterns or silence.
    message = t['group'] != 'diagnostic' and t['name'] != 'silence'
    errors = (distance(t['truth'], bits) if ok else 0) if message else None
    return dict(case=t['name'], group=t['group'], method=method, seed=t['seed'],
                db=t['db'], n0=t['n0'], true_start=t['start'] if message else None,
                true_hz=t['hz'] if message else None, start=result['start'], hz=result['hz'],
                accepted=int(ok), wrong_lock=int(wrong) if message else None, errors=errors,
                erased=BITS*int(not ok) if message else None,
                failed=int(not ok or errors > 0) if message else None,
                diff_fixed16=distance(bits, reference) if ok and reference else None)


def save(path, rows):
    with path.open('w', encoding='utf8', newline='') as f:
        writer = csv.DictWriter(f, fieldnames=rows[0], lineterminator='\n')
        writer.writeheader()
        writer.writerows(rows)


def check(rows):
    keys = ('accepted', 'wrong_lock', 'errors', 'erased', 'failed')
    totals = {}
    print('group    method      frames    accepted   wrong_lock    errors    erased    failed')
    for group in GROUPS:
        for method in ('phase', 'branch', 'dense', 'grid_float', 'adc_grid', 'fixed16'):
            subset = [r for r in rows if r['group'] == group and r['method'] == method]
            values = tuple(sum(r[k] for r in subset) for k in keys)
            totals[group, method] = values
            assert values[3] == BITS * (len(subset) - values[0])
            print(f'{group:8} {method:11} {len(subset):6} {values[0]:11} {values[1]:12} '
                  f'{values[2]:9} {values[3]:9} {values[4]:9}')
            if group == 'main':
                errors, diff = {'phase': (26926, 26466), 'branch': (1450, 56),
                                'dense': (1450, 56), 'grid_float': (1454, 56),
                                'adc_grid': (1453, 55), 'fixed16': (1454, 0)}[method]
                assert values == (24, 16 if method == 'phase' else 0, errors, 0, 24)
                assert sum(r['diff_fixed16'] for r in subset) == diff
    assert totals['edge', 'branch'] == (0, 0, 0, 20160, 6)
    assert totals['edge', 'dense'] == (3, 0, 194, 10080, 6)
    assert totals['edge', 'fixed16'] == (6, 0, 394, 0, 6)
    for group, n, errors, failures, baseline in [('clean', 4, 0, 0, 0),
                                                 ('hold', 4, 20, 4, 18),
                                                 ('medium', 8, 14, 6, 12)]:
        assert totals[group, 'fixed16'] == (n, 0, errors, 0, failures)
        for method in ('branch', 'dense'):
            assert totals[group, method][:4] == (n, 0, baseline, 0)

    lookup = {(r['case'], r['method']): r for r in rows}
    assert len(lookup) == len(rows)
    for name, errors in [('cut', 1643), ('weak', 0), ('weak_spike', 0), ('weak_tail', 1643),
                         ('gain8', 57), ('echo', 33), ('cp_short', 171), ('medium_6', 1)]:
        r = lookup[name, 'fixed16']
        assert r['accepted'] and r['errors'] == errors, name
    for hz in (-8501, 8501):
        name = f'limit_{hz}'
        r = lookup[name, 'fixed16']
        assert r['accepted'] and r['errors'] == 0 and r['hz'] == (8500 if hz > 0 else -8500)
        assert all(not lookup[name, m]['accepted'] for m in ('branch', 'dense'))
    assert all(lookup['medium_6', m]['errors'] == 0 for m in ('grid_float', 'adc_grid'))
    assert lookup['weak', 'no_gain']['errors'] == 1643 and lookup['weak', 'adc8']['erased'] == BITS
    assert lookup['outside', 'fixed16']['erased'] == BITS
    assert lookup['echo', 'fixed16']['start'] == 10
    assert not lookup['silence', 'fixed16']['accepted']
    print('Main: 80,640 bits. Fixed vs branch: 56 decisions differ, 4 extra errors.')
    print('Limits: both +/-8501 Hz accepted. Cut payload: 1643 errors. Weak tail: 1643 errors.')


def spike_probe(directory, table, weak, truth, template, bins):
    # Repeat one capture, changing only I. Never add these runs to BER.
    cases, rows = [], []
    for index, expected in [(15, 0), (16, None), (2900, 1651), (2901, 1643),
                            (2902, 1643), (2903, 1643), (2904, 0), (2935, 0)]:
        x = weak.copy()
        x[index] = 7*4096, x[index][1]
        rx = model.fixed(x, template, bins)
        errors = distance(rx['bits'], truth) if rx['accepted'] else None
        assert errors == expected, index
        cases.append((index, x, 1, 0, rx))
        rows.append(dict(index=index, shift=rx['gain'], accepted=int(rx['accepted']),
                         errors=errors, erased=0 if rx['accepted'] else BITS))
    if table:
        rtl.verify(directory / 'positions', table, cases)
    if directory:
        save(directory / 'positions.csv', rows)
    print('Spike probe: I=7 at 2903 gives 1643 errors, at 2904 gives zero. Index 16 rejected.')


def run(directory, with_rtl):
    raw = subprocess.check_output(['node', '--single-threaded', str(HERE / 'vectors.cjs')],
                                  timeout=60)
    data = json.loads(raw)
    template, bins = pairs(data['time']), pairs(data['bins'])
    assert len(template) == len(bins) == 64 and len(data['cases']) == 60
    rows, batch, details = [], [], []
    adc_changes = 0
    for i, t in enumerate(data['cases']):
        name = t['name']
        x = pairs(struct.unpack('<5872d', base64.b64decode(t['iq'], validate=True)))
        inputs, hits = model.adc(x, 16)
        baseline = model.fixed(inputs, template, bins)
        refs = t['rx']
        refs['grid_float'] = model.floating(x, template, bins)
        refs['adc_grid'] = model.floating([(a/4096, b/4096) for a, b in inputs], template, bins)
        for method, result in refs.items():
            rows.append(score(t, method, result, baseline['bits']))
        if t['group'] == 'main':
            adc_changes += distance(refs['grid_float']['bits'], refs['adc_grid']['bits'])
        if name == 'clean':
            clean, truth = inputs, t['truth']
        if name == 'weak':
            weak, weak_truth = inputs, t['truth']
        if name == 'gain8':
            assert (hits, baseline['clips']) == (936, 1181)
        if name in ('weak', 'weak_spike', 'weak_tail'):
            assert baseline['gain'] == (0 if name == 'weak_tail' else 8)
        configs = [('fixed16', inputs, hits, 1, i % 2)]
        if name in VARIANTS:
            coarse, clipped = model.adc(x, 8)
            configs.extend([('no_gain', inputs, hits, 0, 0), ('adc8', coarse, clipped, 1, 1)])
        if name in REPEATS:
            configs.append(('repeat', inputs, hits, 1, 1-i % 2))
        for method, samples, clipped, norm, stall in configs:
            result = baseline if method in ('fixed16', 'repeat') else model.fixed(
                samples, template, bins, norm)
            row = score(t, method, result, baseline['bits'])
            rows.append(row)
            batch.append((name, samples, norm, stall, result))
            details.append(dict(run=len(details), **row, normalize=norm, stall=stall,
                                adc_clips=clipped, shift=result['gain'], pair_clips=result['clips'],
                                residue=result['residue'], bin=result['bin'],
                                score=result['score'], power=result['power']))
    assert adc_changes == 1 and len(batch) == 78
    if directory:
        save(directory / 'scores.csv', rows)
        save(directory / 'integer.csv', details)
    check(rows)
    table = model.rom(template, bins) if with_rtl else None
    spike_probe(directory, table, weak, weak_truth, template, bins)
    if with_rtl:
        observed = rtl.verify(directory / 'rtl', table, batch, clean)
        accepted = sum(r['accepted'] for r in observed)
        stalls = sum(r['stalls'] for r in observed)
        assert (len(observed), accepted, stalls) == (78, 69, 15643)
        print(f'RTL matched {len(observed)} runs, {accepted} accepted, {BITS*accepted} bits, '
              f'{stalls} output stalls. Both reset checks passed.')
        for row, r in zip(details, observed, strict=True):
            row.update(cycles=r['cycles'], bubbles=r['bubbles'], stalls=r['stalls'],
                       ideal=r['cycles'] - r['bubbles'] - r['stalls'])
        save(directory / 'rtl.csv', details)
        rtl.negative_control(directory, table, clean, truth)
    else:
        print('RTL skipped. Add --rtl --out NEW_DIRECTORY to compile and compare the hardware model.')


if __name__ == '__main__':
    if not __debug__:
        sys.exit('Run without -O. Regression checks require assertions.')
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--rtl', action='store_true', help='also run Icarus and the fault control')
    parser.add_argument('--out', type=Path, help='keep evidence in a new directory')
    args = parser.parse_args()
    if args.rtl and not args.out:
        parser.error('--rtl needs --out NEW_DIRECTORY for Icarus build artifacts')
    if args.out:
        args.out.mkdir(parents=True, exist_ok=False)
    run(args.out.resolve() if args.out else None, args.rtl)
