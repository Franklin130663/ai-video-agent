#!/usr/bin/env python3
"""contact_sheet.py — 从成片抽帧并拼成审核总览图（可复用）。

依赖：Python 3.9+、Pillow、ffmpeg（默认取工作区 `bin/ffmpeg.exe`，可用 --ffmpeg 或环境变量 FFMPEG 覆盖）。
只读成片，只写 --outdir / --sheet 指定的位置。

用法（在 E:\\AI-system 下）：
  python .agents/skills/short-video-production/scripts/contact_sheet.py ^
    --video output/67_final.mp4 --outdir .tmp/67_skill_frames --sheet .tmp/67_skill_sheet.jpg ^
    --times 1,4,5.5,7.5,10,11.8,13.4,15,16.2,18,20.2,22.2,24,26,28,29.5,31.2,33,34.8,36.3,37.5 ^
    --title "《网络流行语指南：67》成片抽帧 · 38.0s · 1080×1920@30fps"

不传 --times 时按 --count（默认 21）在 [0.8, duration-0.6] 内均匀取点。
"""
from __future__ import annotations

import argparse
import json
import math
import os
import shutil
import subprocess
import sys
from pathlib import Path

try:
    from PIL import Image, ImageDraw, ImageFont
except Exception as exc:  # pragma: no cover
    sys.exit(f"需要 Pillow：{exc}。请使用 DSH 自带 Python 或 pip install pillow")


def probe(ffprobe: str, video: Path) -> dict:
    r = subprocess.run(
        [ffprobe, "-v", "error", "-print_format", "json", "-show_format", "-show_streams", str(video)],
        capture_output=True, text=True, timeout=60,
    )
    if r.returncode != 0:
        raise RuntimeError(f"ffprobe 失败：{r.stderr.strip()[:300]}")
    return json.loads(r.stdout)


def pick_font(size: int):
    candidates = [
        Path(os.environ.get("WINDIR", r"C:\Windows")) / "Fonts" / "msyh.ttc",
        Path(os.environ.get("WINDIR", r"C:\Windows")) / "Fonts" / "msyhbd.ttc",
        Path(os.environ.get("WINDIR", r"C:\Windows")) / "Fonts" / "simhei.ttf",
        Path("/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc"),
        Path("/System/Library/Fonts/PingFang.ttc"),
    ]
    for p in candidates:
        if p.exists():
            try:
                return ImageFont.truetype(str(p), size)
            except OSError:
                continue
    return ImageFont.load_default()


def parse_times(text: str) -> list[float]:
    out = []
    for part in text.replace("，", ",").split(","):
        part = part.strip()
        if part:
            out.append(float(part))
    return sorted(out)


def main() -> int:
    ap = argparse.ArgumentParser(description="抽帧 + 审核总览图")
    ap.add_argument("--video", required=True)
    ap.add_argument("--outdir", required=True, help="单帧 JPG 输出目录（t01.00.jpg ...）")
    ap.add_argument("--sheet", required=True, help="总览图输出 JPG/PNG")
    ap.add_argument("--times", default="", help="逗号分隔的抽帧秒数；省略时均匀取 --count 帧")
    ap.add_argument("--count", type=int, default=21)
    ap.add_argument("--cols", type=int, default=4)
    ap.add_argument("--cell-width", type=int, default=360)
    ap.add_argument("--cell-height", type=int, default=640)
    ap.add_argument("--title", default="")
    ap.add_argument("--ffmpeg", default=os.environ.get("FFMPEG", ""))
    ap.add_argument("--ffprobe", default=os.environ.get("FFPROBE", ""))
    ap.add_argument("--skip-extract", action="store_true", help="已有单帧，不重新抽取")
    args = ap.parse_args()

    video = Path(args.video).resolve()
    if not video.exists():
        print(f"成片不存在：{video}", file=sys.stderr)
        return 2
    outdir = Path(args.outdir).resolve()
    sheet_path = Path(args.sheet).resolve()
    outdir.mkdir(parents=True, exist_ok=True)
    sheet_path.parent.mkdir(parents=True, exist_ok=True)

    workspace = Path(__file__).resolve().parents[4]
    ffmpeg = args.ffmpeg or str(workspace / "bin" / "ffmpeg.exe")
    ffprobe = args.ffprobe or str(workspace / "bin" / "ffprobe.exe")
    if not Path(ffmpeg).exists():
        ffmpeg = shutil.which("ffmpeg") or ""
    if not Path(ffprobe).exists():
        ffprobe = shutil.which("ffprobe") or ""
    if not ffmpeg or not ffprobe:
        print("找不到 ffmpeg / ffprobe；用 --ffmpeg/--ffprobe 指定", file=sys.stderr)
        return 2

    info = probe(ffprobe, video)
    v = next((s for s in info.get("streams", []) if s.get("codec_type") == "video"), None)
    if v is None:
        print("ffprobe 没有找到视频流", file=sys.stderr)
        return 2
    duration = float(info.get("format", {}).get("duration") or v.get("duration") or 0)
    num, den = (v.get("avg_frame_rate") or "30/1").split("/")
    fps = float(num) / float(den) if float(den) else 30.0
    width, height = int(v["width"]), int(v["height"])

    if args.times.strip():
        times = parse_times(args.times)
    else:
        n = max(1, args.count)
        lo, hi = 0.8, max(0.9, duration - 0.6)
        times = [round(lo + (hi - lo) * i / (n - 1), 2) if n > 1 else round(duration / 2, 2) for i in range(n)]

    for t in times:
        if t < 0 or t > duration:
            print(f"抽帧时间 {t}s 超出成片时长 {duration:.3f}s", file=sys.stderr)
            return 2
        still = outdir / f"t{t:05.2f}.jpg"
        if args.skip_extract and still.exists():
            continue
        r = subprocess.run(
            [ffmpeg, "-hide_banner", "-loglevel", "error", "-y", "-ss", f"{t:.2f}", "-i", str(video),
             "-frames:v", "1", "-q:v", "2", str(still)],
            capture_output=True, text=True, timeout=120,
        )
        if r.returncode != 0 or not still.exists():
            print(f"抽帧失败 {t}s：{r.stderr.strip()[:300]}", file=sys.stderr)
            return 1

    cols = max(1, args.cols)
    rows = max(1, math.ceil(len(times) / cols))
    cell_w, cell_h = args.cell_width, args.cell_height
    pad, label_h, header_h = 14, 34, 64
    sheet_w = cols * cell_w + (cols + 1) * pad
    sheet_h = header_h + rows * (cell_h + label_h + pad) + pad
    base = Image.new("RGB", (sheet_w, sheet_h), "#101116")
    draw = ImageDraw.Draw(base)
    title = args.title or f"{video.name}  ·  {duration:.1f}s  ·  {width}×{height}@{fps:g}fps"
    draw.text((pad + 4, 14), title, fill="#f4f4f5", font=pick_font(26))
    for i, t in enumerate(times):
        col, row = i % cols, i // cols
        x = pad + col * (cell_w + pad)
        y = header_h + row * (cell_h + label_h + pad)
        still = outdir / f"t{t:05.2f}.jpg"
        with Image.open(still) as im:
            im = im.convert("RGB")
            im.thumbnail((cell_w, cell_h), Image.Resampling.LANCZOS)
            ox = x + (cell_w - im.width) // 2
            oy = y + (cell_h - im.height) // 2
            base.paste(im, (ox, oy))
        draw.rectangle([x, y, x + cell_w - 1, y + cell_h - 1], outline="#3f3f46", width=1)
        draw.text((x + 4, y + cell_h + 6), f"{t:05.2f}s", fill="#fbbf24", font=pick_font(22))
    base.save(sheet_path, quality=90, optimize=True)
    print(f"sheet={sheet_path} size={sheet_w}x{sheet_h} frames={len(times)} source={width}x{height}@{fps:g}fps {duration:.3f}s")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
