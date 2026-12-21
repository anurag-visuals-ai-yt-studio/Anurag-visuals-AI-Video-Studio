"""Hindi Voiceover Engine for ANURAG VISUALS - Bhakti AI Studio.

Supports:
- Real Edge-TTS neural Hindi voice (configurable voice, rate, pitch)
- Pronunciation correction dictionary
- Exact word-level timing JSON + SRT generation
- Syncing to USER-UPLOADED custom voiceover audio (--custom-audio)
"""
import argparse
import asyncio
import json
import os
import re
import subprocess
import sys
import edge_tts


def sanitize_for_tts(text: str) -> str:
    """Remove emojis/pictographs and stray symbols that cause edge-tts NoAudioReceived."""
    # Strip astral emojis, dingbats, variation selectors, and box-drawing chars
    s = re.sub(r"[\U00010000-\U0010ffff\u2600-\u27BF\uFE0E\uFE0F\u200D]", " ", text or "")
    s = s.replace("—", ", ").replace("–", ", ").replace("•", " ")
    s = re.sub(r"\s+", " ", s).strip()
    return s


def has_speakable_chars(text: str) -> bool:
    return bool(re.search(r"[\w\u0900-\u097F]", text or ""))


def get_duration(path: str) -> float:
    r = subprocess.run(
        ["ffprobe", "-v", "error", "-show_entries", "format=duration",
         "-of", "default=noprint_wrappers=1:nokey=1", path],
        capture_output=True, text=True, check=True,
    )
    return float(r.stdout.strip())


def format_srt_time(sec: float) -> str:
    h = int(sec // 3600)
    m = int((sec % 3600) // 60)
    s = int(sec % 60)
    ms = int(round((sec - int(sec)) * 1000))
    if ms >= 1000:
        ms -= 1000
        s += 1
    return f"{h:02d}:{m:02d}:{s:02d},{ms:03d}"


def apply_pronunciation(text: str, fixes: dict) -> str:
    out = text
    for k, v in (fixes or {}).items():
        if k and v:
            out = out.replace(k, v)
    return out


def estimate_words(text: str, start: float, duration: float):
    tokens = text.split()
    total_c = sum(len(t) for t in tokens) or 1
    cur = start
    out = []
    for tok in tokens:
        wd = duration * (len(tok) / total_c)
        out.append({"text": tok, "start": round(cur, 3), "end": round(cur + wd, 3)})
        cur += wd
    return out


def write_srt(segments_timing, srt_path: str):
    lines = []
    idx = 1
    for seg in segments_timing:
        words = seg.get("words") or []
        for i in range(0, len(words), 8):
            ch = words[i:i + 8]
            if not ch:
                continue
            cs = ch[0]["start"]
            ce = max(cs + 0.55, ch[-1]["end"] + 0.08)
            txts = [w["text"] for w in ch]
            if len(txts) > 4:
                mid = (len(txts) + 1) // 2
                body = " ".join(txts[:mid]) + "\n" + " ".join(txts[mid:])
            else:
                body = " ".join(txts)
            lines.append(f"{idx}\n{format_srt_time(cs)} --> {format_srt_time(ce)}\n{body}\n")
            idx += 1
    with open(srt_path, "w", encoding="utf-8") as f:
        f.write("\n".join(lines))


async def synth_one(text: str, out_mp3: str, voice: str, rate: str, pitch: str):
    last_err = None
    for attempt in range(3):
        try:
            comm = edge_tts.Communicate(text, voice, rate=rate, pitch=pitch)
            events = []
            with open(out_mp3, "wb") as f:
                async for chunk in comm.stream():
                    if chunk["type"] == "audio":
                        f.write(chunk["data"])
                    elif chunk["type"] == "WordBoundary":
                        events.append({
                            "text": chunk["text"],
                            "offset": chunk["offset"] / 10_000_000.0,
                            "duration": chunk["duration"] / 10_000_000.0,
                        })
            if os.path.exists(out_mp3) and os.path.getsize(out_mp3) > 100:
                return events
        except Exception as e:
            last_err = e
            await asyncio.sleep(0.8 * (attempt + 1))
    raise RuntimeError(f"TTS failed after 3 attempts for '{text[:40]}': {last_err}")


async def run_tts(cfg: dict):
    out_dir = cfg["out_dir"]
    os.makedirs(out_dir, exist_ok=True)
    voice = cfg.get("voice_id") or "hi-IN-MadhurNeural"
    rate = cfg.get("voice_rate") or "+6%"
    pitch = cfg.get("voice_pitch") or "+0Hz"
    pron = cfg.get("pronunciation") or {}
    segments = cfg["segments"]
    custom_audio = cfg.get("custom_audio")

    vo_wav = os.path.join(out_dir, "voiceover.wav")
    vo_mp3 = os.path.join(out_dir, "voiceover.mp3")
    timing_json = os.path.join(out_dir, "narration_timing.json")
    srt_path = os.path.join(out_dir, "subtitles.srt")

    # Mode A: User uploaded their own voiceover -> synchronize all scenes proportionally!
    if custom_audio and os.path.exists(custom_audio):
        subprocess.run(
            ["ffmpeg", "-y", "-i", custom_audio, "-ar", "48000", "-ac", "2", vo_wav],
            check=True, capture_output=True,
        )
        total_dur = get_duration(vo_wav)
        total_words = sum(max(1, len(s["text"].split())) for s in segments) or 1
        cursor = 0.0
        timing = []
        for s in segments:
            wc = max(1, len(s["text"].split()))
            dur = (wc / total_words) * total_dur
            timing.append({
                "id": s["id"],
                "start": round(cursor, 3),
                "end": round(cursor + dur, 3),
                "duration": round(dur, 3),
                "text": s["text"],
                "words": estimate_words(s["text"], cursor, dur),
            })
            cursor += dur
        subprocess.run(["ffmpeg", "-y", "-i", vo_wav, "-b:a", "160k", vo_mp3], check=True, capture_output=True)
        write_srt(timing, srt_path)
        obj = {"voice": "user-uploaded", "total_duration": round(total_dur, 2), "segments": timing}
        with open(timing_json, "w", encoding="utf-8") as f:
            json.dump(obj, f, ensure_ascii=False, indent=2)
        print(json.dumps({"ok": True, "duration": obj["total_duration"], "mode": "custom"}))
        return

    # Mode B: Edge-TTS neural Hindi voice synthesis for every segment (ZERO lines skipped!)
    seg_wavs = []
    timing = []
    inputs = []
    filters = []
    cursor = 0.12
    gap = 0.24

    for idx, seg in enumerate(segments):
        spoken = sanitize_for_tts(apply_pronunciation(seg["text"], pron))
        raw_mp3 = os.path.join(out_dir, f"_seg_{idx}.mp3")
        trim_wav = os.path.join(out_dir, f"_seg_{idx}.wav")
        if not has_speakable_chars(spoken):
            # Generate 0.6s clean silence so emoji/symbol-only segments never crash TTS
            subprocess.run([
                "ffmpeg", "-y", "-f", "lavfi", "-i", "anullsrc=r=48000:cl=stereo",
                "-t", "0.6", trim_wav
            ], check=True, capture_output=True)
            events = []
        else:
            events = await synth_one(spoken, raw_mp3, voice, rate, pitch)
            subprocess.run([
                "ffmpeg", "-y", "-i", raw_mp3,
                "-af", "silenceremove=start_periods=1:start_duration=0.02:start_threshold=-45dB,areverse,silenceremove=start_periods=1:start_duration=0.03:start_threshold=-45dB,areverse",
                "-ar", "48000", "-ac", "2", trim_wav
            ], check=True, capture_output=True)
        dur = max(0.35, get_duration(trim_wav))
        start = round(cursor, 3)
        end = round(cursor + dur, 3)

        if events:
            last_e = max(e["offset"] + e["duration"] for e in events) or dur
            scale = dur / max(0.01, last_e)
            norm_words = [
                {"text": e["text"], "start": round(start + e["offset"] * scale, 3),
                 "end": round(start + (e["offset"] + e["duration"]) * scale, 3)}
                for e in events
            ]
        else:
            norm_words = estimate_words(seg["text"], start, dur)

        timing.append({
            "id": seg["id"], "start": start, "end": end, "duration": round(dur, 3),
            "text": seg["text"], "words": norm_words,
        })
        inputs.extend(["-i", trim_wav])
        ms = int(round(start * 1000))
        filters.append(f"[{idx}:a]adelay={ms}|{ms}[a{idx}]")
        seg_wavs.extend([raw_mp3, trim_wav])
        cursor = end + gap

    total_dur = round(max(cfg.get("min_duration", 0), cursor + 0.85), 2)
    labels = "".join(f"[a{i}]" for i in range(len(segments)))
    fc = (
        ";".join(filters)
        + f";{labels}amix=inputs={len(segments)}:duration=longest:normalize=0,"
        + f"apad=whole_dur={total_dur},atrim=0:{total_dur},"
        + "highpass=f=85,acompressor=threshold=-18dB:ratio=3:attack=8:release=120:makeup=2,alimiter=limit=0.95[out]"
    )
    subprocess.run(["ffmpeg", "-y"] + inputs + ["-filter_complex", fc, "-map", "[out]", "-ar", "48000", "-ac", "2", vo_wav],
                   check=True, capture_output=True)
    subprocess.run(["ffmpeg", "-y", "-i", vo_wav, "-b:a", "160k", vo_mp3], check=True, capture_output=True)

    for p in seg_wavs:
        try:
            os.remove(p)
        except OSError:
            pass

    write_srt(timing, srt_path)
    obj = {"voice": voice, "rate": rate, "pitch": pitch, "total_duration": total_dur, "segments": timing}
    with open(timing_json, "w", encoding="utf-8") as f:
        json.dump(obj, f, ensure_ascii=False, indent=2)
    print(json.dumps({"ok": True, "duration": total_dur, "segments": len(timing)}))


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--config", required=True)
    args = parser.parse_args()
    with open(args.config, "r", encoding="utf-8") as f:
        cfg = json.load(f)
    asyncio.run(run_tts(cfg))


if __name__ == "__main__":
    main()
