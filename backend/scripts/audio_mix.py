"""Copyright-safe procedural Indian devotional BGM & SFX mixer (NumPy + FFmpeg)."""
import argparse
import json
import os
import subprocess
import wave
import numpy as np

SR = 48000


def read_wav(path: str):
    with wave.open(path, "rb") as wf:
        nch = wf.getnchannels()
        raw = wf.readframes(wf.getnframes())
    arr = np.frombuffer(raw, dtype=np.int16).astype(np.float32) / 32768.0
    if nch == 2:
        return arr.reshape(-1, 2)
    return np.stack([arr, arr], axis=1)


def write_wav(path: str, stereo: np.ndarray):
    stereo = np.clip(stereo, -1.0, 1.0)
    with wave.open(path, "wb") as wf:
        wf.setnchannels(2)
        wf.setsampwidth(2)
        wf.setframerate(SR)
        wf.writeframes((stereo * 32767.0).astype(np.int16).tobytes())


def add_stereo(buf, sig, t_start, gain=1.0, pan=0.0):
    i0 = int(round(t_start * SR))
    if i0 < 0 or i0 >= len(buf):
        return
    i1 = min(len(buf), i0 + len(sig))
    gl = gain * np.sqrt(0.5 * (1.0 - pan))
    gr = gain * np.sqrt(0.5 * (1.0 + pan))
    buf[i0:i1, 0] += sig[: i1 - i0] * gl
    buf[i0:i1, 1] += sig[: i1 - i0] * gr


def synth_tanpura(duration: float, root: float = 146.83):
    n = int(duration * SR)
    buf = np.zeros((n, 2), dtype=np.float32)
    notes = [root * 1.498, root * 2.0, root * 2.0, root]
    t = 0.0
    step = 0
    while t < duration - 0.5:
        freq = notes[step % 4]
        plen = min(4.2, duration - t)
        pt = np.linspace(0, plen, int(plen * SR), endpoint=False)
        env = np.minimum(pt / 0.05, 1.0) * np.exp(-pt * 0.65)
        sig = 0.55 * env * np.sin(2 * np.pi * freq * pt) + 0.30 * env * np.sin(4 * np.pi * freq * pt) + 0.14 * env * np.sin(6 * np.pi * freq * pt)
        add_stereo(buf, sig * 0.24, t, pan=(-0.22 if step % 2 == 0 else 0.22))
        t += 1.12
        step += 1
    return buf


def synth_bell(dur=3.5, hz=528.0, gain=0.25):
    t = np.linspace(0, dur, int(dur * SR), endpoint=False)
    sig = (
        0.55 * np.exp(-t * 0.95) * np.sin(2 * np.pi * hz * t)
        + 0.26 * np.exp(-t * 1.6) * np.sin(2 * np.pi * hz * 2.0 * t)
        + 0.18 * np.exp(-t * 2.2) * np.sin(2 * np.pi * hz * 2.41 * t)
    )
    return sig * np.minimum(t / 0.005, 1.0) * gain


def synth_flute_melody(duration: float, root: float = 146.83, amp=0.18):
    n = int(duration * SR)
    buf = np.zeros((n, 2), dtype=np.float32)
    scale = [1.0, 9 / 8, 5 / 4, 3 / 2, 5 / 3, 2.0]
    f0 = root * 2.0
    t = 2.0
    i = 0
    pattern = [0, 1, 2, 3, 4, 3, 2, 1, 0, 2, 3, 5, 4, 3]
    while t < duration - 2.0:
        hz = f0 * scale[pattern[i % len(pattern)]]
        nd = min(1.85, duration - t)
        pt = np.linspace(0, nd, int(nd * SR), endpoint=False)
        env = np.minimum(pt / 0.18, 1.0) * np.minimum((nd - pt) / 0.32, 1.0)
        vib = 1.0 + 0.005 * np.sin(2 * np.pi * 5.0 * pt)
        ph = 2 * np.pi * np.cumsum(hz * vib) / SR
        sig = (0.82 * np.sin(ph) + 0.14 * np.sin(2 * ph)) * env * amp
        add_stereo(buf, sig, t, pan=(0.18 if i % 2 == 0 else -0.18))
        t += nd + (1.4 if i % 5 == 4 else 0.18)
        i += 1
    return buf


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--vo-wav", required=True)
    p.add_argument("--out-wav", required=True)
    p.add_argument("--out-mp3", required=True)
    p.add_argument("--music-style", default="devotional")
    p.add_argument("--vo-vol", type=float, default=1.0)
    p.add_argument("--bgm-vol", type=float, default=0.26)
    p.add_argument("--scene-starts", default="[]")
    args = p.parse_args()

    vo = read_wav(args.vo_wav)
    duration = len(vo) / SR
    style_roots = {
        "devotional": (146.83, 0.17),
        "meditative": (130.81, 0.12),
        "epic": (164.81, 0.21),
        "cinematic": (110.00, 0.20),
        "suspense": (98.00, 0.14),
        "documentary": (123.47, 0.15),
        "emotional": (138.59, 0.19),
    }
    root, f_amp = style_roots.get(args.music_style, (146.83, 0.17))
    bgm = synth_tanpura(duration, root) + synth_flute_melody(duration, root, amp=f_amp)

    # Subtle bronze temple bells at start, scene transitions & end
    add_stereo(bgm, synth_bell(3.8, 528.0, 0.24), 0.1)
    try:
        starts = json.loads(args.scene_starts)
    except Exception:
        starts = []
    for s_t in starts[1:]:
        if 1.5 < float(s_t) < duration - 2.0:
            add_stereo(bgm, synth_bell(2.6, 587.33, 0.09), float(s_t))
    if duration > 3.5:
        add_stereo(bgm, synth_bell(3.8, 528.0, 0.26), max(0.0, duration - 3.2))

    # Duck BGM smoothly under voiceover
    mono = np.abs(vo).mean(axis=1)
    win = int(0.2 * SR)
    env = np.convolve(mono, np.ones(win, dtype=np.float32) / win, mode="same")
    duck = (1.0 - 0.42 * np.clip((env - 0.01) / 0.04, 0.0, 1.0))[:, None]

    fade_out = min(len(bgm), int(1.8 * SR))
    bgm[-fade_out:] *= np.linspace(1.0, 0.0, fade_out)[:, None]

    n = min(len(vo), len(bgm), len(duck))
    mix = vo[:n] * args.vo_vol + bgm[:n] * args.bgm_vol * duck[:n]
    mix = np.tanh(mix * 1.08) / np.tanh(1.08)
    peak = float(np.max(np.abs(mix))) or 1.0
    mix *= 0.92 / peak

    os.makedirs(os.path.dirname(args.out_wav), exist_ok=True)
    write_wav(args.out_wav, mix)
    subprocess.run(["ffmpeg", "-y", "-i", args.out_wav, "-b:a", "192k", args.out_mp3], check=True, capture_output=True)
    print(json.dumps({"ok": True, "duration": round(duration, 2)}))


if __name__ == "__main__":
    main()
