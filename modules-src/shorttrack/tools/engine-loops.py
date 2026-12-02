"""Cuts Short Track Showdown's engine loops out of an in-car recording of a V8 stock car lapping an oval.

    python3 modules-src/shorttrack/tools/engine-loops.py <recording> [--wav <folder>]

Needs ffmpeg, numpy and scipy. Writes `public/modules/shorttrack-engine.mp3` (every loop in one file) and
`modules-src/shorttrack/render-three/engine-loops.js` (where each loop sits in the file and the rpm it was cut at),
which `render-three/engine-sample.js` plays. `--wav` also writes each loop and a check lap as WAV files.

How it works:
1. The pitch. Every partial of a four-stroke V8 is a multiple of the engine cycle (two crank turns, rpm / 120 Hz).
   A comb on the partials the recording shows (the firing rate is the 8th, a strong one sits on the 5th and 6th)
   scores each candidate pitch per frame, and a Viterbi pass picks the smooth path through them.
2. The loops. `LOOPS` names rpm windows on the throttle (pitch rising or held) and off it (pitch falling). Every
   pass through a window is resampled at a varying rate so its pitch stands still at the window's centre. Passes
   are joined by short crossfades placed where the two waveforms match best, and the last pass is joined back to
   the first the same way, so the loop has no seam. Slow swells in level are evened out, because a swell would
   pulse once per loop.
3. The file. Each loop is written with the end of the loop before it and the start after it, so a player that
   loops from `start` for `length` seconds never touches an edge, whatever delay the MP3 decoder adds.

`AVOID` lists moments of this recording that are not clean engine (bumps, tire scrub, a burst on one partial); edit
it, `LOOPS` and `LIMIT` (where the engine stops pulling at the end of the straight) for another recording.
"""
import subprocess
import sys
from pathlib import Path

import numpy as np
from scipy.io import wavfile
from scipy.signal import butter, correlate, resample_poly, savgol_filter, sosfiltfilt, stft

SR = 44100
ROOT = Path(__file__).resolve().parents[3]
OUT_AUDIO = ROOT / 'public/modules/shorttrack-engine.mp3'
OUT_TABLE = ROOT / 'modules-src/shorttrack/render-three/engine-loops.js'

LOOPS = [
    {'name': 'on1', 'load': 'on', 'rpm': (4620, 5000)},
    {'name': 'on2', 'load': 'on', 'rpm': (5000, 5650)},
    {'name': 'on3', 'load': 'on', 'rpm': (5650, 6350)},
    {'name': 'on4', 'load': 'on', 'rpm': (6350, 6950)},
    {'name': 'off1', 'load': 'off', 'rpm': (5000, 5950)},
    {'name': 'off2', 'load': 'off', 'rpm': (5950, 6950)},
]
LIMIT = 7080
AVOID = [(6.6, 7.55), (16.3, 18.55), (26.2, 26.85), (29.55, 29.95), (30.25, 31.2), (35.4, 36.0), (38.35, 38.85)]
PASSES = 4
MIN_PASS = 0.55
FADE = 0.07
SEARCH = 0.15
MARGIN = 0.2
LEVEL = 0.16
BITRATE = '112k'


def decode(path):
    raw = subprocess.run(['ffmpeg', '-v', 'error', '-i', str(path), '-vn', '-ac', '1', '-ar', str(SR), '-f', 'f32le', '-'],
                         check=True, capture_output=True).stdout
    x = np.frombuffer(raw, dtype='<f4').astype(np.float64)
    return sosfiltfilt(butter(2, 32, 'highpass', fs=SR, output='sos'), x)


def track_pitch(x):
    """Engine cycle frequency (rpm / 120) per frame: returns frame times and Hz."""
    n, hop = 8192, 512
    _, t, z = stft(x, SR, nperseg=n, noverlap=n - hop, window='hann', padded=True)
    level = np.log(np.abs(z) + 1e-6)
    partial = np.array([2, 3, 4, 5, 6, 8, 9, 10, 11, 13, 16])
    weight = np.array([.3, .3, .5, 1.5, .5, 1.5, .5, .4, .5, .5, .4])
    cands = np.arange(36.0, 66.0, 0.05)
    bins = cands[:, None] * partial[None, :] * n / SR
    k = np.floor(bins).astype(int)
    frac = bins - k
    score = np.zeros((len(cands), level.shape[1]))
    for m in range(len(partial)):
        score += weight[m] * (level[k[:, m]] * (1 - frac[:, m:m + 1]) + level[k[:, m] + 1] * frac[:, m:m + 1])
    count, frames = score.shape
    best = np.full((count, frames), -1e18)
    back = np.zeros((count, frames), dtype=int)
    best[:, 0] = score[:, 0]
    index = np.arange(count)
    for j in range(1, frames):
        top = np.full(count, -1e18)
        arg = np.zeros(count, dtype=int)
        for step in range(-12, 13):
            src = np.clip(index - step, 0, count - 1)
            v = best[src, j - 1] - 0.02 * abs(step)
            better = v > top
            top[better] = v[better]
            arg[better] = src[better]
        best[:, j] = top + score[:, j]
        back[:, j] = arg
    path = np.zeros(frames, dtype=int)
    path[-1] = best[:, -1].argmax()
    for j in range(frames - 1, 0, -1):
        path[j - 1] = back[path[j], j]
    return t, savgol_filter(cands[path], 25, 2)


def passes(t, rpm, load, lo, hi):
    """Stretches of the recording inside an rpm window, on or off the throttle, clear of `AVOID` and the limiter."""
    slope = savgol_filter(np.gradient(rpm, t), 31, 1)
    ok = (rpm >= lo) & (rpm < hi) & (rpm < LIMIT)
    ok &= (slope > -40) if load == 'on' else (slope < -350)
    for a, b in AVOID:
        ok &= (t < a) | (t > b)
    ok[:8] = False
    ok[-8:] = False
    out, start = [], None
    for i, flag in enumerate(ok):
        if flag and start is None:
            start = i
        if start is not None and (not flag or i == len(ok) - 1):
            if t[i - 1] - t[start] >= MIN_PASS:
                out.append((t[start], t[i - 1]))
            start = None
    return out


def flatten(x4, t, hz, t0, t1, centre):
    """The recording from t0 to t1 with its pitch held at `centre` Hz (x4 is the recording at four times the rate)."""
    fine = np.arange(t0, t1, 1 / (SR * 2))
    warped = np.concatenate([[0], np.cumsum(np.interp(fine, t, hz)[:-1] / centre) / (SR * 2)])
    at = np.interp(np.arange(0, warped[-1], 1 / SR), warped, fine) * SR * 4
    k = np.floor(at).astype(int)
    f = at - k
    return x4[k] * (1 - f) + x4[k + 1] * f


def even(x):
    """Evens out swells slower than a few engine cycles, within 6 dB."""
    win = int(0.18 * SR) | 1
    power = np.convolve(np.pad(x * x, win // 2, mode='reflect'), np.hanning(win) / np.hanning(win).sum(), mode='valid')
    env = np.sqrt(power)
    return x * np.clip(np.sqrt(np.mean(x * x)) / np.maximum(env, 1e-9), 0.5, 2.0)


def seam(a, b):
    """Where to leave a and enter b: the end of a (within `SEARCH` s of its end) and the start in b (within `SEARCH` s
    of its start) whose `FADE` s of waveform match best. Returns both sample positions and the correlation."""
    n, reach = int(FADE * SR), int(SEARCH * SR)
    head = b[:reach + n]
    energy = np.sqrt(np.maximum(np.convolve(head * head, np.ones(n), mode='valid'), 1e-18))
    best = (-2.0, len(a), 0)
    for end in range(len(a) - reach, len(a) + 1, 48):
        tail = a[end - n:end]
        corr = correlate(head, tail, mode='valid', method='fft') / (energy * np.linalg.norm(tail) + 1e-12)
        lag = int(corr.argmax())
        if corr[lag] > best[0]:
            best = (float(corr[lag]), end, lag)
    return best[1], best[2], max(0.0, best[0])


def blend(tail, head, rho):
    """Crossfade of two equally long pieces that keeps the level for waveforms correlated by rho."""
    w = np.linspace(0, 1, len(tail))
    return (tail * (1 - w) + head * w) / np.sqrt((1 - w) ** 2 + w ** 2 + 2 * rho * w * (1 - w))


def build(x4, t, hz):
    rpm = hz * 120
    n = int(FADE * SR)
    table, audio, report = [], [], []
    at = 0
    for spec in LOOPS:
        lo, hi = spec['rpm']
        centre = float(np.sqrt(lo * hi))
        found = sorted(sorted(passes(t, rpm, spec['load'], lo, hi), key=lambda p: p[0] - p[1])[:PASSES])
        if not found:
            raise SystemExit(f"{spec['name']}: no pass through {lo}-{hi} rpm")
        loop, seams = None, []
        for t0, t1 in found:
            part = even(flatten(x4, t, hz, t0, t1, centre / 120))
            if loop is None:
                loop = part
                continue
            end, start, rho = seam(loop, part)
            loop = np.concatenate([loop[:end - n], blend(loop[end - n:end], part[start:start + n], rho), part[start + n:]])
            seams.append(rho)
        end, start, rho = seam(loop, loop)
        seams.append(rho)
        loop = np.concatenate([blend(loop[end - n:end], loop[start:start + n], rho), loop[start + n:end - n]])
        loop = even(np.tile(loop, 3))[len(loop):2 * len(loop)]
        loop *= LEVEL / np.sqrt(np.mean(loop * loop))
        m = int(MARGIN * SR)
        audio.append(np.concatenate([loop[-m:], loop, loop[:m]]))
        table.append({'name': spec['name'], 'load': spec['load'], 'rpm': round(centre), 'start': round((at + m) / SR, 6), 'length': round(len(loop) / SR, 6)})
        report.append((spec['name'], centre, found, len(loop) / SR, seams, float(np.abs(loop).max())))
        at += len(loop) + 2 * m
    return table, np.concatenate(audio), report


def main():
    args = sys.argv[1:]
    wav_dir = None
    if '--wav' in args:
        i = args.index('--wav')
        wav_dir = Path(args[i + 1])
        del args[i:i + 2]
    if len(args) != 1:
        raise SystemExit(__doc__)
    x = decode(args[0])
    t, hz = track_pitch(x)
    x4 = np.concatenate([resample_poly(x, 4, 1), np.zeros(8)])
    table, audio, report = build(x4, t, hz)
    for name, centre, found, length, seams, peak in report:
        spans = ' '.join(f'{a:.2f}-{b:.2f}' for a, b in found)
        print(f'{name}: {centre:.0f} rpm, {length:.2f} s from {spans}; seams {" ".join(f"{s:.2f}" for s in seams)}; peak {peak:.2f}')
    pcm = (np.clip(audio, -1, 1) * 32767).astype('<i2').tobytes()
    subprocess.run(['ffmpeg', '-v', 'error', '-y', '-f', 's16le', '-ar', str(SR), '-ac', '1', '-i', '-', '-c:a', 'libmp3lame', '-b:a', BITRATE,
                    '-map_metadata', '-1', '-id3v2_version', '0', '-write_xing', '0', str(OUT_AUDIO)], input=pcm, check=True)
    rows = ',\n'.join(f"  {{name: '{r['name']}', load: '{r['load']}', rpm: {r['rpm']}, start: {r['start']}, length: {r['length']}}}" for r in table)
    OUT_TABLE.write_text(
        '// Written by tools/engine-loops.py: the loops inside public/modules/' + OUT_AUDIO.name + ' (start and length in seconds,\n'
        '// rpm the engine speed each loop was cut at, load whether it was on or off the throttle).\n'
        f"export const ENGINE_LOOPS_FILE='{OUT_AUDIO.name}';\nexport const ENGINE_LOOPS=[\n{rows}\n];\n")
    print(f'{OUT_AUDIO.relative_to(ROOT)}: {len(audio) / SR:.1f} s, {OUT_AUDIO.stat().st_size / 1024:.0f} KB')
    if wav_dir:
        wav_dir.mkdir(parents=True, exist_ok=True)
        np.save(wav_dir / 'pitch.npy', np.stack([t, hz]))
        for row in table:
            a, n = int(row['start'] * SR), int(row['length'] * SR)
            wavfile.write(wav_dir / f"{row['name']}.wav", SR, (np.tile(audio[a:a + n], 3) * 32767).astype('<i2'))


if __name__ == '__main__':
    main()
