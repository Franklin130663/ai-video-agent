#!/usr/bin/env python3
"""Local Kokoro-82M voiceover synthesis for auto-video.

Loads the model once, synthesizes every narration beat from a JSON job file and
writes 24 kHz mono PCM16 WAV files plus a machine-readable manifest.

Usage:
  python tts_kokoro.py --jobs <jobs.json> --out-dir <dir> [--manifest <file>]
  python tts_kokoro.py --text "你好" --out-dir <dir> [--voice zf_xiaobei]

jobs.json may be {"segments":[{id,text,voice?,speed?,lang?}, ...]} or a bare list.
The last stdout line is `AUTO_VIDEO_TTS_RESULT=<json>`; progress goes to stderr.
"""
import argparse
import inspect
import json
import os
import re
import shutil
import sys
import tempfile
import time
from pathlib import Path


def eprint(message):
    print(str(message), file=sys.stderr, flush=True)


def parse_args():
    parser = argparse.ArgumentParser(description="Kokoro-82M local TTS for auto-video")
    parser.add_argument("--model", default=None)
    parser.add_argument("--voices", default=None)
    parser.add_argument("--jobs", default=None, help="JSON file with narration segments")
    parser.add_argument("--text", default=None, help="Single line of text (for quick probes)")
    parser.add_argument("--out-dir", required=True)
    parser.add_argument("--manifest", default=None)
    parser.add_argument("--voice", default="zf_xiaobei")
    parser.add_argument("--speed", type=float, default=1.0)
    parser.add_argument("--lang", default="cmn")
    parser.add_argument("--sentence-pause", type=float, default=0.22)
    parser.add_argument("--clause-pause", type=float, default=0.08)
    return parser.parse_args()


def safe_id(value, index):
    cleaned = re.sub(r"[^A-Za-z0-9_-]", "-", str(value or "")).strip("-")
    return cleaned or f"seg-{index + 1:02d}"


def split_near_middle(value):
    midpoint = len(value) // 2
    boundaries = [
        i + 1
        for i, ch in enumerate(value)
        if (ch in "，。！？；：、,.!?;:\n " or ch.isspace()) and 0 < i < len(value) - 1
    ]
    split_at = min(boundaries, key=lambda i: abs(i - midpoint)) if boundaries else midpoint
    return value[:split_at], value[split_at:]


def main():
    args = parse_args()
    app_dir = Path(__file__).resolve().parent
    if str(app_dir) not in sys.path:
        sys.path.insert(0, str(app_dir))
    # Loads the bundled VC runtime through auto-video/python/sitecustomize.py.
    try:
        import sitecustomize  # noqa: F401
    except Exception as exc:  # pragma: no cover - best effort only
        eprint(f"[warn] sitecustomize: {exc}")

    default_model = app_dir.parent / "models" / "kokoro" / "kokoro-v1.0.onnx"
    default_voices = app_dir.parent / "models" / "kokoro" / "voices-v1.0.bin"
    model_path = Path(args.model).resolve() if args.model else default_model
    voices_path = Path(args.voices).resolve() if args.voices else default_voices
    out_dir = Path(args.out_dir).resolve()
    out_dir.mkdir(parents=True, exist_ok=True)
    manifest_path = Path(args.manifest).resolve() if args.manifest else out_dir / "tts-manifest.json"

    if not model_path.is_file():
        eprint(f"[tts] missing Kokoro model: {model_path}")
        return 3
    if not voices_path.is_file():
        eprint(f"[tts] missing Kokoro voices: {voices_path}")
        return 3

    try:
        jobs = []
        input_payload = None
        if args.jobs:
            input_payload = json.loads(Path(args.jobs).read_text(encoding="utf-8-sig"))
            if isinstance(input_payload, dict):
                jobs = input_payload.get("segments") or input_payload.get("jobs") or []
            elif isinstance(input_payload, list):
                jobs = input_payload
        elif args.text:
            jobs = [{"id": "seg-01", "text": args.text}]
        else:
            eprint("[tts] provide --jobs <file> or --text <string>")
            return 2
        if not jobs:
            eprint("[tts] no narration segments to synthesize")
            return 2
    except Exception as exc:
        eprint(f"[tts] cannot read jobs: {exc}")
        return 2

    try:
        import kokoro_onnx
        import soundfile as sf
    except Exception as exc:
        eprint(f"[tts] cannot import kokoro_onnx/soundfile: {exc}")
        return 3

    # espeak-ng uses narrow-char Win32 calls; copy its data to a short temp path
    # when the site-packages path is long or contains non-ASCII characters.
    espeak_kwargs = {}
    try:
        import espeakng_loader
        from kokoro_onnx.config import EspeakConfig

        source = str(espeakng_loader.get_data_path())
        needs_short = len(source) >= 180 or not source.isascii()
        if needs_short:
            target = os.path.join(tempfile.gettempdir(), "auto-video-espeak-ng-data")
            if not os.path.isdir(target):
                staging = f"{target}.{os.getpid()}"
                shutil.copytree(source, staging)
                try:
                    os.rename(staging, target)
                except OSError:
                    shutil.rmtree(staging, ignore_errors=True)
            if os.path.isdir(target):
                espeak_kwargs["espeak_config"] = EspeakConfig(data_path=target)
    except Exception as exc:
        eprint(f"[tts] espeak config note: {exc}")

    started = time.time()
    eprint(f"[tts] loading Kokoro model ({model_path.stat().st_size / 1048576:.0f} MB)...")
    try:
        model = kokoro_onnx.Kokoro(
            str(model_path),
            str(voices_path),
            **espeak_kwargs,
        )
    except Exception as exc:
        eprint(f"[tts] model load failed: {exc}")
        return 4
    eprint(f"[tts] model ready in {time.time() - started:.1f}s")

    available = set(model.get_voices()) if hasattr(model, "get_voices") else set(model.voices.keys())
    supports_lang = "lang" in inspect.signature(model.create).parameters
    token_limit_error = re.compile(r"index \d+ is out of bounds for axis 0 with size \d+", re.I)
    max_chars = 180  # keep each request well within the model's 510-token window

    def synthesize_text(value, kwargs, depth=0):
        if len(value) > max_chars and depth < 8:
            left, right = split_near_middle(value)
            a, rate = synthesize_text(left, kwargs, depth + 1)
            b, rate2 = synthesize_text(right, kwargs, depth + 1)
            if rate != rate2:
                raise RuntimeError("Kokoro returned inconsistent sample rates")
            return list(a) + list(b), rate
        try:
            return model.create(value, **kwargs)
        except IndexError as exc:
            if not token_limit_error.search(str(exc)) or len(value) < 2 or depth > 8:
                raise
            left, right = split_near_middle(value)
            a, rate = synthesize_text(left, kwargs, depth + 1)
            b, rate2 = synthesize_text(right, kwargs, depth + 1)
            if rate != rate2:
                raise RuntimeError("Kokoro returned inconsistent sample rates")
            return list(a) + list(b), rate

    records = []
    for index, raw_job in enumerate(jobs):
        if not isinstance(raw_job, dict):
            eprint(f"[tts] segment {index + 1} is not an object")
            return 2
        seg_id = safe_id(raw_job.get("id"), index)
        text = str(raw_job.get("text") or "").strip()
        if not text:
            eprint(f"[tts] segment {seg_id} has no text")
            return 2
        voice = str(raw_job.get("voice") or args.voice)
        if voice not in available:
            eprint(f"[tts] voice '{voice}' not found. Available: {', '.join(sorted(available))}")
            return 2
        speed = float(raw_job.get("speed") or args.speed)
        speed = min(2.0, max(0.5, speed))
        lang = str(raw_job.get("lang") or args.lang)
        if lang == "zh":
            lang = "cmn"
        kwargs = {
            "voice": voice,
            "speed": speed,
            "trim": True,
            "sentence_pause": args.sentence_pause,
            "clause_pause": args.clause_pause,
        }
        if supports_lang:
            kwargs["lang"] = lang

        t0 = time.time()
        eprint(f"[tts] {seg_id}: {len(text)} chars, voice={voice}, speed={speed}")
        try:
            samples, sample_rate = synthesize_text(text, kwargs)
        except Exception as exc:
            eprint(f"[tts] synthesis failed for {seg_id}: {exc}")
            return 5
        audio = list(map(float, samples))
        if not audio:
            eprint(f"[tts] synthesis returned empty audio for {seg_id}")
            return 5
        out_path = out_dir / f"{seg_id}.wav"
        try:
            sf.write(str(out_path), audio, int(sample_rate), subtype="PCM_16")
        except Exception as exc:
            eprint(f"[tts] cannot write {out_path}: {exc}")
            return 5
        duration = len(audio) / float(sample_rate)
        records.append(
            {
                "id": seg_id,
                "file": out_path.name,
                "textLength": len(text),
                "voice": voice,
                "speed": speed,
                "lang": lang,
                "sampleRate": int(sample_rate),
                "samples": len(audio),
                "durationSeconds": round(duration, 4),
                "synthSeconds": round(time.time() - t0, 2),
            }
        )
        eprint(f"[tts] {seg_id}: {duration:.2f}s audio written in {time.time() - t0:.1f}s")

    manifest = {
        "engine": "kokoro-onnx",
        "version": getattr(kokoro_onnx, "__version__", "0.6.1"),
        "voiceDefault": args.voice,
        "sampleRate": records[0]["sampleRate"],
        "totalDurationSeconds": round(sum(r["durationSeconds"] for r in records), 4),
        "segments": records,
    }
    tmp = manifest_path.with_suffix(manifest_path.suffix + ".tmp")
    tmp.write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    os.replace(tmp, manifest_path)
    result = {
        "ok": True,
        "engine": "kokoro-onnx",
        "sampleRate": manifest["sampleRate"],
        "totalDurationSeconds": manifest["totalDurationSeconds"],
        "manifest": str(manifest_path),
        "segments": [
            {"id": r["id"], "file": str(out_dir / r["file"]), "durationSeconds": r["durationSeconds"]}
            for r in records
        ],
    }
    print("AUTO_VIDEO_TTS_RESULT=" + json.dumps(result, ensure_ascii=False), flush=True)
    return 0


if __name__ == "__main__":
    sys.exit(main())
