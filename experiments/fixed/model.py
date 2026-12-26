"""One-block search, bit-true integer receiver and floating reference."""
import cmath
import math
from functools import cache

PILOTS = (7, 21, 43, 57)


def near(x):
    return math.floor(x + 0.5)


def shift(x, n):
    return (x + (1 << (n - 1))) >> n if n else x


def mul(a, b):
    return a[0]*b[0] - a[1]*b[1], a[1]*b[0] + a[0]*b[1]


def conj(a):
    return a[0], -a[1]


@cache
def lut(index):
    angle = -math.tau * (index % 256) / 256
    return near(65536 * math.cos(angle)), near(65536 * math.sin(angle))


def stride(index):
    return (1 if index >= 0 else -1) * near(abs(index) * 256 / 5)


def branches(residue):
    return [b for b in (residue - 256, residue, residue + 256) if abs(b) <= 272]


def rom(template, bins):
    def table(name, address, width, values):
        lines = [f'function automatic [{width-1}:0] {name}(input [{address-1}:0] addr);',
                 'begin case(addr)']
        for i, v in enumerate(values):
            lines.append(f" {address}'d{i}: {name}={width}'h{v:0{(width+3)//4}x};")
        lines.extend([f' default: {name}=0;', 'endcase end', 'endfunction', ''])
        return '\n'.join(lines)

    def pack(pair, width):
        return ((pair[0] % (1 << width)) << width) | (pair[1] % (1 << width))

    code = table('osc', 8, 36, [pack(lut(i), 18) for i in range(256)])
    code += table('reference', 6, 32, [pack([near(v*4096) for v in a], 16) for a in template])
    code += table('signs', 6, 2, [pack([int(v < 0) for v in a], 1) for a in bins])
    return code + table('tuning', 9, 14, [stride(j) for j in range(273)])


def adc(samples, width):
    step = 1 << (16 - width)
    full = [near(v * 4096 / step) for pair in samples for v in pair]
    limit = 32768 // step
    values = [min(limit-1, max(-limit, x)) * step for x in full]
    return list(zip(values[::2], values[1::2])), sum(x*step != v for x, v in zip(full, values))


def fixed(samples, template, bins, normalize=True):
    peak = max(abs(v) for pair in samples[16:2904] for v in pair)
    gain = min(8, 14 - peak.bit_length()) if normalize and 0 < peak < 4096 else 0

    # ROT also reads the ignored prefix. A large out-of-window spike can
    # wrap on the 18-bit left shift before reaching the saturation counter.
    def scaled(v):
        return ((v << gain) + 131072) % 262144 - 131072

    x = [(scaled(a), scaled(b)) for a, b in samples]
    clips = 0

    def quant(pair, n=0):
        nonlocal clips
        values = [shift(v, n) for v in pair]
        clips += int(max(map(abs, values)) > 131071)
        return tuple(min(131071, max(-131071, v)) for v in values)

    def dot(left, right):
        products = [mul(a, conj(b)) for a, b in zip(left, right, strict=True)]
        return tuple(map(sum, zip(*products)))

    lag = quant(dot(x[144:640], x[64:560]), 23)
    residue = max(range(-128, 128), key=lambda b: mul(lag, lut(b))[0])

    def rotate(i, b):
        return quant(mul(x[i], lut((i*stride(b) + 2048) >> 12)), 16)

    sync = [tuple(near(v*4096) for v in pair) for pair in template]
    score = -1
    for b in branches(residue):
        y = [rotate(k, b) for k in range(104)]
        for d in range(25):
            window = y[16+d:80+d]
            a, c = quant(dot(window, sync), 15)
            if a*a + c*c > score:
                score = a*a + c*c
                power = sum(r*r + s*s for r, s in window)
                start, winner = d, b
    out = dict(start=start, bin=winner, hz=winner*31.25, score=score, power=power,
               residue=residue, accepted=bool(power and score*25 >= power*3), gain=gain)
    if not out['accepted']:
        return dict(out, bits=None, clips=clips)

    channel = [(0, 0)] * 64
    bits = []
    for block in range(36):
        base = start + block*80 + 16
        z = [rotate(base + int(f'{k:06b}'[::-1], 2), winner) for k in range(64)]
        for stage in range(6):
            half = 1 << stage
            for group in range(0, 64, 2*half):
                for j in range(half):
                    k = group + j
                    u = z[k]
                    v = tuple(shift(a, 16) for a in mul(z[k+half], lut(128*j // half)))
                    z[k] = quant((u[0]+v[0], u[1]+v[1]), stage % 2)
                    z[k+half] = quant((u[0]-v[0], u[1]-v[1]), stage % 2)
        if block < 8:
            for k, a in enumerate(z):
                v = mul(a, conj(tuple(1 if b >= 0 else -1 for b in bins[k])))
                channel[k] = channel[k][0]+v[0], channel[k][1]+v[1]
        else:
            eq = [quant(mul(a, conj(quant(channel[k], 3))), 12) for k, a in enumerate(z)]
            phase = quant([sum(eq[k][j] for k in PILOTS) for j in (0, 1)], 2)
            for k in range(64):
                if k not in PILOTS:
                    bits.extend('1' if v < 0 else '0' for v in mul(eq[k], conj(phase)))
    return dict(out, bits=''.join(bits), clips=clips)


ROOTS = [cmath.exp(-1j*math.tau*i/64)/8 for i in range(64)]


def floating(samples, template, bins):
    """Same search grid with exact rotations and a direct unitary DFT."""
    x = [complex(*a) for a in samples]
    tr, pilots = ([complex(*a) for a in seq] for seq in (template, bins))
    z = sum(x[i].conjugate()*x[i+80] for i in range(64, 560))
    residue = (near(cmath.phase(z)*256/math.tau) + 128) % 256 - 128
    score = -1
    for b in branches(residue):
        y = [x[i]*cmath.exp(-1j*math.tau*i*b/20480) for i in range(104)]
        for d in range(25):
            window = y[d+16:d+80]
            p = abs(sum(v*u.conjugate() for v, u in zip(window, tr)))**2
            if p > score:
                start, winner, score = d, b, p
                power = 64 * sum(abs(v)**2 for v in window)
    out = dict(start=start, hz=winner*31.25, accepted=bool(power and score >= .12*power))
    if not out['accepted']:
        return dict(out, bits=None)
    channel = [0j]*64
    bits = []
    for block in range(36):
        base = start + block*80
        y = [x[i]*cmath.exp(-1j*math.tau*i*winner/20480) for i in range(base+16, base+80)]
        f = [sum(v*ROOTS[(k*i) % 64] for i, v in enumerate(y)) for k in range(64)]
        if block < 8:
            channel = [old + a*b.conjugate()/8 for old, a, b in zip(channel, f, pilots)]
        else:
            eq = [a*b.conjugate() for a, b in zip(f, channel)]
            phase = sum(eq[k] for k in PILOTS)
            for k, a in enumerate(eq):
                if k not in PILOTS:
                    v = a*phase.conjugate()
                    bits.extend(('1' if v.real < 0 else '0', '1' if v.imag < 0 else '0'))
    return dict(out, bits=''.join(bits))
