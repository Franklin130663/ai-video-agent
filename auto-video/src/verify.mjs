/**
 * Technical verification for a finished auto-video project. No network, no
 * paid API calls; uses ffprobe/ffmpeg locally and scans for the configured
 * DASHSCOPE_API_KEY by exact value (never logs the value).
 */
import fs from "node:fs";
import path from "node:path";
import { runCommand } from "./exec.mjs";
import { AppError } from "./errors.mjs";
import { writeJson, readJson } from "./utils.mjs";

const TEXT_EXT = new Set([".json", ".jsonl", ".log", ".md", ".txt", ".srt", ".html", ".htm", ".css", ".mjs", ".js", ".cjs", ".yml", ".yaml"]);
const TEXT_LIMIT = 2 * 1024 * 1024;

function round(n, digits = 3) {
  const p = 10 ** digits;
  return Math.round(n * p) / p;
}

function walkTextFiles(dir, out = [], root = dir) {
  let entries = [];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (["node_modules", ".venv", "vendor", "models"].includes(entry.name)) continue;
      walkTextFiles(full, out, root);
    } else if (entry.isFile() && TEXT_EXT.has(path.extname(entry.name).toLowerCase())) {
      try {
        if (fs.statSync(full).size <= TEXT_LIMIT) out.push(full);
      } catch {
        /* ignore */
      }
    }
  }
  return out;
}

export async function verifyDelivery({ outDir, runtime, childEnv, redactor, logger, writeReport = true }) {
  const checks = [];
  const errors = [];
  const check = (id, label, ok, detail = "") => {
    checks.push({ id, label, ok: Boolean(ok), detail });
    if (!ok) errors.push(`${label}${detail ? `：${detail}` : ""}`);
    return Boolean(ok);
  };
  const runPath = path.join(outDir, "run.json");
  if (!fs.existsSync(runPath)) throw new AppError(`找不到 ${runPath}`, { code: "VERIFY_NO_RUN", stage: "verify" });
  const run = readJson(runPath);
  check("run.completed", "管线状态为 completed", run.status === "completed", `status=${run.status}`);
  const relVideo = run.artifacts?.video || "";
  const video = path.resolve(outDir, relVideo);
  const inside = video.toLowerCase().startsWith(path.resolve(outDir).toLowerCase() + path.sep);
  const videoExists = inside && fs.existsSync(video);
  check("video.exists", "成片 MP4 存在", videoExists, videoExists ? `${(fs.statSync(video).size / 1048576).toFixed(2)} MB` : relVideo);
  if (!videoExists) {
    const report = { ok: false, checkedAt: new Date().toISOString(), checks, errors, video: relVideo };
    if (writeReport) writeJson(path.join(outDir, "final", "acceptance.json"), report);
    return report;
  }

  let probe = null;
  try {
    const pr = await runCommand({
      cmd: runtime.ffprobe,
      args: ["-v", "error", "-print_format", "json", "-show_format", "-show_streams", video],
      cwd: outDir,
      env: childEnv,
      redactor,
      timeoutMs: 60000,
      label: "verify-ffprobe",
    });
    if (pr.code === 0) probe = JSON.parse(pr.stdout);
  } catch {
    probe = null;
  }
  const streams = probe?.streams || [];
  const v = streams.find((s) => s.codec_type === "video") || {};
  const a = streams.find((s) => s.codec_type === "audio") || {};
  const [num, den] = String(v.avg_frame_rate || "0/1").split("/").map(Number);
  const fps = den ? num / den : 0;
  const duration = Number(probe?.format?.duration) || 0;
  const target = Number(run.settings?.targetDuration) || 45;
  // Same policy as pipeline.mjs durationRange(): 30–45s is the default target
  // window; for an explicit target the allowed band is 0.85×–1.12×.
  const low = target >= 30 && target <= 45 ? Math.max(30, target * 0.85) : target * 0.85;
  const high = target >= 30 && target <= 45 ? Math.min(45, target * 1.12) : target * 1.12;
  check("spec.video", "视频流 H.264 / 1080×1920", v.codec_name === "h264" && v.width === 1080 && v.height === 1920, `${v.codec_name || "?"} ${v.width || "?"}×${v.height || "?"}`);
  check("spec.audio", "音频流 AAC", a.codec_name === "aac", `${a.codec_name || "无"}`);
  check("spec.fps", "帧率 30fps", Math.abs(fps - 30) <= 0.05, `${round(fps, 2)}fps`);
  check("spec.duration", `时长在目标区间 ${low}–${high}s`, duration >= low - 0.05 && duration <= high + 0.05, `${round(duration, 2)}s（目标 ${target}s）`);

  // Full decode of both streams catches truncated/corrupt renders.
  let decodeOk = false;
  let decodeNote = "";
  try {
    const dr = await runCommand({
      cmd: runtime.ffmpeg,
      args: ["-v", "error", "-i", video, "-f", "null", "-"],
      cwd: outDir,
      env: childEnv,
      redactor,
      label: "verify-decode",
      logFile: path.join(outDir, "logs", "verify-decode.log"),
      timeoutMs: 300000,
    });
    decodeOk = dr.code === 0 && !dr.timedOut && !String(dr.stderr || "").trim();
    decodeNote = dr.timedOut ? "解码超时" : decodeOk ? "全片解码无错误" : `退出码 ${dr.code}，stderr ${String(dr.stderr || "").trim().length} 字符`;
  } catch (error) {
    decodeNote = redactor(String(error?.message || error)).slice(0, 160);
  }
  check("video.decode", "全片解码无错误", decodeOk, decodeNote);

  const expected = [
    ["final/cover.jpg", "封面"],
    ["final/contact-sheet.jpg", "六宫格预览"],
    ["final/subtitles.srt", "SRT 字幕"],
    ["final/storyboard.json", "分镜 JSON"],
    ["final/manifest.json", "交付清单"],
    ["project/index.html", "HyperFrames 工程入口"],
    ["checks/check.json", "check 报告"],
  ];
  for (const [rel, label] of expected) {
    const f = path.join(outDir, rel);
    check(`artifact.${rel}`, `${label}存在且非空`, fs.existsSync(f) && fs.statSync(f).size > 0, rel);
  }
  let srt = "";
  try {
    srt = fs.readFileSync(path.join(outDir, "final", "subtitles.srt"), "utf8");
  } catch {
    srt = "";
  }
  check("subtitles.nonempty", "字幕含时间轴与文本", /-->/.test(srt) && srt.replace(/-->/g, "").trim().length > 10, `${srt.split(/\n\n/).filter((x) => x.trim()).length} 条`);

  let checkReport = null;
  try {
    checkReport = readJson(path.join(outDir, "checks", "check.json"));
  } catch {
    checkReport = null;
  }
  const checkSections = checkReport?.sections || checkReport || {};
  const sumSection = (field) =>
    Object.values(checkSections).reduce((n, section) => n + (Number(section?.[field]) || 0), 0);
  const hfOk = checkReport ? Boolean(checkReport.ok) : false;
  const hfErrorsCount = sumSection("errorCount");
  const hfWarningsCount = sumSection("warningCount");
  check("hyperframes.check", "HyperFrames check 无 errors", Boolean(checkReport) && hfOk && hfErrorsCount === 0, checkReport ? `errors=${hfErrorsCount}, warnings=${hfWarningsCount}` : "缺少 check.json");

  // Exact-value secret scan for the one configured credential. Never logs it.
  const secretValues = [childEnv?.DASHSCOPE_API_KEY, process.env.DASHSCOPE_API_KEY].filter((x) => typeof x === "string" && x.length >= 8);
  const uniqueSecrets = [...new Set(secretValues)];
  const textFiles = walkTextFiles(outDir);
  const hits = [];
  for (const file of textFiles) {
    let text = "";
    try {
      text = fs.readFileSync(file, "utf8");
    } catch {
      continue;
    }
    for (const secret of uniqueSecrets) {
      if (text.includes(secret)) {
        hits.push(path.relative(outDir, file).replaceAll("\\", "/"));
        break;
      }
    }
  }
  check("secrets.scan", "输出目录未出现已配置的完整密钥值", hits.length === 0, uniqueSecrets.length ? `扫描 ${textFiles.length} 个文本文件，命中 ${hits.length} 个` : `未配置远程密钥；扫描 ${textFiles.length} 个文本文件，无完整 key 可扫描`);
  if (hits.length) errors.push(`密钥扫描命中：${hits.join(", ")}`);

  const report = {
    ok: errors.length === 0,
    checkedAt: new Date().toISOString(),
    targetDuration: target,
    durationRange: { low: round(low, 2), high: round(high, 2) },
    video: { file: relVideo.replaceAll("\\", "/"), durationSeconds: round(duration), width: v.width || null, height: v.height || null, fps: round(fps) },
    hyperframes: { warnings: hfWarningsCount, errors: hfErrorsCount },
    secretScan: { scannedFiles: textFiles.length, configuredSecrets: uniqueSecrets.length, hits },
    checks,
    errors,
  };
  if (writeReport) writeJson(path.join(outDir, "final", "acceptance.json"), report);
  if (logger) logger.info(`验收自检：${report.ok ? "通过" : "未通过"}（${checks.filter((c) => c.ok).length}/${checks.length} 项）`);
  return report;
}
