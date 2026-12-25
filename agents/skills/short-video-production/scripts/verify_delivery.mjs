#!/usr/bin/env node
/**
 * verify_delivery.mjs — 短视频成片验收（可复用）。
 *
 * 做的事（全部只读，除 --json-out 外不写任何文件）：
 *   1) 文件存在性；ffprobe 规格（分辨率 / 帧率 / 时长 / 帧数 / 编码 / 音频）；ffmpeg 全片解码。
 *   2) 最新一次 HyperFrames check 报告汇总：errors / warnings / 各规则计数（以 .hyperframes/artifacts/checks 的 JSON 为准）。
 *   3) 密钥泄漏扫描：内部读取 .env / .env.txt 的 DASHSCOPE_API_KEY（绝不打印、绝不写入输出），
 *      在 skill / scripts / 工程 / 输出文档 / 日志中按“完整值”匹配；命中时只打印文件路径。
 *
 * 用法（在任意目录）：
 *   node .agents/skills/short-video-production/scripts/verify_delivery.mjs ^
 *     --project video67 --final output/67_final.mp4 --preview output/67_preview.mp4 ^
 *     --sheet output/67_preview_sheet.jpg --poster output/67_preview_poster.jpg ^
 *     --expect-size 1080x1920 --expect-fps 30 --expect-duration 38 --expect-frames 1140 ^
 *     --json-out output/67_skill_acceptance.json
 *
 * 退出码：0 = 所有硬性检查通过（warning 不阻断）；1 = 有失败项；2 = 参数/环境错误。
 */
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, extname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const skillDir = resolve(here, "..");
const workspace = resolve(here, "..", "..", "..", "..");

function usage() {
  console.log(
    [
      "verify_delivery.mjs — 短视频成片验收",
      "",
      "必填：",
      "  --project <dir>           HyperFrames 工程目录（用于找 check 报告）",
      "  --final <file>            成片 MP4",
      "可选：",
      "  --preview <file>          预览 MP4（540x960 等）",
      "  --sheet <file>            抽帧总览图 JPG/PNG",
      "  --poster <file>           封面图 JPG/PNG",
      "  --check-report <file>     指定 check 报告（默认取 <project>/.hyperframes/artifacts/checks 最新 .json）",
      "  --expect-size <WxH>       期望分辨率，如 1080x1920",
      "  --expect-fps <n>          期望帧率，如 30",
      "  --expect-duration <sec>   期望时长（容差 0.05s），如 38",
      "  --expect-frames <n>       期望帧数，如 1140",
      "  --expect-preview-size <WxH>  可选：预览分辨率，如 540x960",
      "  --no-audio                成片不要求音轨（默认要求）",
      "  --scan <path>             追加密钥扫描路径（可重复）",
      "  --no-scan                 跳过密钥扫描（不推荐）",
      "  --json-out <file>         写机器可读结果 JSON",
      "  --help",
    ].join("\n"),
  );
}

function parseArgs(argv) {
  const a = {
    project: "",
    final: "",
    preview: "",
    sheet: "",
    poster: "",
    checkReport: "",
    expectSize: "",
    expectFps: null,
    expectDuration: null,
    expectFrames: null,
    expectPreviewSize: "",
    requireAudio: true,
    scan: [],
    noScan: false,
    jsonOut: "",
    help: false,
  };
  const need = (i, key) => {
    if (i + 1 >= argv.length) throw new Error(`--${key} 缺少参数值`);
    return argv[i + 1];
  };
  for (let i = 0; i < argv.length; i++) {
    const raw = argv[i];
    const [flag, inline] = raw.includes("=") ? [raw.slice(0, raw.indexOf("=")), raw.slice(raw.indexOf("=") + 1)] : [raw, null];
    const val = () => (inline !== null ? inline : need(i++, flag.replace(/^--/, "")));
    switch (flag) {
      case "--project": a.project = val(); break;
      case "--final": a.final = val(); break;
      case "--preview": a.preview = val(); break;
      case "--sheet": a.sheet = val(); break;
      case "--poster": a.poster = val(); break;
      case "--check-report": a.checkReport = val(); break;
      case "--expect-size": a.expectSize = val(); break;
      case "--expect-fps": a.expectFps = Number(val()); break;
      case "--expect-duration": a.expectDuration = Number(val()); break;
      case "--expect-frames": a.expectFrames = Number(val()); break;
      case "--expect-preview-size": a.expectPreviewSize = val(); break;
      case "--no-audio": a.requireAudio = false; break;
      case "--scan": a.scan.push(val()); break;
      case "--no-scan": a.noScan = true; break;
      case "--json-out": a.jsonOut = val(); break;
      case "--help": case "-h": a.help = true; break;
      default: throw new Error(`未知参数：${raw}`);
    }
  }
  return a;
}

let args;
try {
  args = parseArgs(process.argv.slice(2));
} catch (e) {
  console.error(String(e.message || e));
  process.exit(2);
}
if (args.help) { usage(); process.exit(0); }
if (!args.project || !args.final) { usage(); console.error("\n缺少 --project 或 --final"); process.exit(2); }

const projectDir = resolve(args.project);
const finalPath = resolve(args.final);
const previewPath = args.preview ? resolve(args.preview) : "";
const sheetPath = args.sheet ? resolve(args.sheet) : "";
const posterPath = args.poster ? resolve(args.poster) : "";

function findTool(name) {
  const envCandidates = [
    process.env[`HYPERFRAMES_${name.toUpperCase()}_PATH`],
    process.env[`${name.toUpperCase()}_PATH`],
    join(workspace, "bin", `${name}.exe`),
    join(workspace, "bin", name),
  ].filter(Boolean);
  for (const p of envCandidates) if (existsSync(p)) return p;
  const r = spawnSync(name, ["-version"], { encoding: "utf8" });
  if (r.status === 0 || r.status === 1) return name; // 找到但与 -version 无关的退出码也可接受
  return "";
}
const ffmpeg = findTool("ffmpeg");
const ffprobe = findTool("ffprobe");

const checks = [];
function add(id, ok, detail, severity = "error") {
  checks.push({ id, ok: Boolean(ok), severity, detail: String(detail ?? "") });
}
function runTool(cmd, toolArgs) {
  const r = spawnSync(cmd, toolArgs, { encoding: "utf8", maxBuffer: 32 * 1024 * 1024, windowsHide: true });
  return { status: r.status, stdout: r.stdout || "", stderr: r.stderr || "", error: r.error };
}
function fmtBytes(n) {
  if (n >= 1024 * 1024) return `${(n / 1024 / 1024).toFixed(2)} MiB`;
  if (n >= 1024) return `${(n / 1024).toFixed(1)} KiB`;
  return `${n} B`;
}
function ratio(s) {
  if (!s || typeof s !== "string") return null;
  const [a, b] = s.split("/").map(Number);
  if (!Number.isFinite(a) || !Number.isFinite(b) || b === 0) return null;
  return a / b;
}
function probe(path) {
  if (!ffprobe) return null;
  const r = runTool(ffprobe, ["-v", "error", "-print_format", "json", "-show_format", "-show_streams", path]);
  if (r.status !== 0) return { error: (r.stderr || r.error?.message || "ffprobe failed").trim() };
  try { return JSON.parse(r.stdout); } catch (e) { return { error: `ffprobe JSON 解析失败: ${e.message}` }; }
}
function videoSummary(p) {
  const streams = p.streams || [];
  const v = streams.find((s) => s.codec_type === "video");
  const au = streams.find((s) => s.codec_type === "audio");
  if (!v) return null;
  return {
    width: v.width, height: v.height, codec: v.codec_name, profile: v.profile || "", pixFmt: v.pix_fmt || "",
    fps: ratio(v.avg_frame_rate) ?? ratio(v.r_frame_rate),
    frames: Number(v.nb_frames) || null,
    duration: Number(p.format?.duration ?? v.duration) || null,
    bitRate: Number(p.format?.bit_rate) || null,
    audio: au ? { codec: au.codec_name, sampleRate: Number(au.sample_rate), channels: au.channels, duration: Number(au.duration) || null } : null,
    sizeBytes: Number(p.format?.size) || null,
  };
}
function imageSummary(p) {
  const v = (p.streams || []).find((s) => s.codec_type === "video");
  if (!v) return null;
  return { width: v.width, height: v.height, codec: v.codec_name, sizeBytes: Number(p.format?.size) || null };
}
function decodeCheck(path) {
  const r = runTool(ffmpeg, ["-v", "error", "-nostdin", "-i", path, "-f", "null", "-"]);
  const noisy = r.stderr.trim();
  return { ok: r.status === 0 && noisy === "", status: r.status, stderr: noisy };
}

// ---------------------------------------------------------------- 1) files + probes
const result = {
  generatedAt: new Date().toISOString(),
  workspace,
  skillDir,
  project: projectDir,
  deliverable: {
    final: { path: finalPath },
    preview: previewPath ? { path: previewPath } : null,
    sheet: sheetPath ? { path: sheetPath } : null,
    poster: posterPath ? { path: posterPath } : null,
  },
  checks,
  checkReport: null,
  secretScan: null,
  summary: null,
};

if (!ffmpeg || !ffprobe) {
  console.error(`[verify] 找不到 ffmpeg/ffprobe（ffmpeg=${ffmpeg || "无"}，ffprobe=${ffprobe || "无"}）。`);
  console.error("[verify] 请安装或设置 HYPERFRAMES_FFMPEG_PATH / HYPERFRAMES_FFPROBE_PATH 指向 E:\\AI-system\\bin 下的可执行文件。");
  process.exit(2);
}

const finalExists = existsSync(finalPath) && statSync(finalPath).isFile();
add("deliverable.final.exists", finalExists, finalExists ? `${finalPath} (${fmtBytes(statSync(finalPath).size)})` : `缺少成片：${finalPath}`);
let finalInfo = null;
if (finalExists) {
  const fs = statSync(finalPath);
  result.deliverable.final.sizeBytes = fs.size;
  result.deliverable.final.sha256 = runTool(process.execPath, ["-e", `const c=require("node:crypto"),f=require("node:fs");process.stdout.write(c.createHash("sha256").update(f.readFileSync(process.argv[1])).digest("hex"))`, finalPath]).stdout.trim();
  const p = probe(finalPath);
  finalInfo = p && !p.error ? videoSummary(p) : null;
  add("final.probe", Boolean(finalInfo), finalInfo ? JSON.stringify({ ...finalInfo, audio: finalInfo.audio }) : `ffprobe 失败：${p?.error || "无输出"}`);
  if (finalInfo) {
    result.deliverable.final.probe = finalInfo;
    if (args.expectSize) {
      const m = /^(\d+)\s*[xX×]\s*(\d+)$/.exec(args.expectSize);
      add("final.size", m && finalInfo.width === Number(m[1]) && finalInfo.height === Number(m[2]), `${finalInfo.width}x${finalInfo.height}（期望 ${args.expectSize}）`);
    }
    if (args.expectFps != null) add("final.fps", Number.isFinite(args.expectFps) && Math.abs(finalInfo.fps - args.expectFps) < 0.01, `${finalInfo.fps?.toFixed(3)} fps（期望 ${args.expectFps}）`);
    if (args.expectDuration != null) add("final.duration", Number.isFinite(args.expectDuration) && Math.abs(finalInfo.duration - args.expectDuration) <= 0.05, `${finalInfo.duration?.toFixed(3)} s（期望 ${args.expectDuration} ±0.05）`);
    if (args.expectFrames != null) add("final.frames", finalInfo.frames === args.expectFrames, `${finalInfo.frames ?? "未知"} 帧（期望 ${args.expectFrames}）`);
    if (args.requireAudio) add("final.hasAudio", Boolean(finalInfo.audio), finalInfo.audio ? `${finalInfo.audio.codec} ${finalInfo.audio.sampleRate}Hz ${finalInfo.audio.channels}ch ${finalInfo.audio.duration?.toFixed(3)}s` : "没有音频流");
    const dec = decodeCheck(finalPath);
    add("final.fullDecode", dec.ok, dec.ok ? "ffmpeg -f null - 退出码 0，stderr 为空" : `status=${dec.status} stderr=${dec.stderr.slice(0, 500)}`);
    result.deliverable.final.decode = dec;
  }
}

if (previewPath) {
  const ok = existsSync(previewPath);
  add("deliverable.preview.exists", ok, ok ? `${previewPath} (${fmtBytes(statSync(previewPath).size)})` : `缺少预览：${previewPath}`);
  if (ok) {
    const p = probe(previewPath);
    const info = p && !p.error ? videoSummary(p) : null;
    result.deliverable.preview.sizeBytes = statSync(previewPath).size;
    result.deliverable.preview.probe = info;
    add("preview.probe", Boolean(info), info ? `${info.width}x${info.height} ${info.codec} ${info.fps?.toFixed(3)}fps ${info.duration?.toFixed(3)}s ${info.frames ?? "?"}帧 audio=${info.audio ? info.audio.codec : "无"}` : `ffprobe 失败`);
    if (info && args.expectPreviewSize) {
      const m = /^(\d+)\s*[xX×]\s*(\d+)$/.exec(args.expectPreviewSize);
      add("preview.size", m && info.width === Number(m[1]) && info.height === Number(m[2]), `${info.width}x${info.height}（期望 ${args.expectPreviewSize}）`);
    }
    if (info && args.expectFps != null) add("preview.fps", Math.abs(info.fps - args.expectFps) < 0.01, `${info.fps?.toFixed(3)} fps（期望 ${args.expectFps}）`);
    if (info) { const dec = decodeCheck(previewPath); add("preview.fullDecode", dec.ok, dec.ok ? "ffmpeg -f null - 退出码 0，stderr 为空" : `status=${dec.status} stderr=${dec.stderr.slice(0, 500)}`); }
  }
}
for (const [key, pth, label] of [["sheet", sheetPath, "抽帧总览图"], ["poster", posterPath, "封面图"]]) {
  if (!pth) continue;
  const ok = existsSync(pth);
  add(`deliverable.${key}.exists`, ok, ok ? `${pth} (${fmtBytes(statSync(pth).size)})` : `缺少${label}：${pth}`);
  if (ok) {
    const p = probe(pth);
    const info = p && !p.error ? imageSummary(p) : null;
    result.deliverable[key].sizeBytes = statSync(pth).size;
    result.deliverable[key].probe = info;
    add(`${key}.probe`, Boolean(info), info ? `${info.width}x${info.height} ${info.codec}` : "ffprobe 失败");
  }
}

// ---------------------------------------------------------------- 2) check report
const checksDir = join(projectDir, ".hyperframes", "artifacts", "checks");
let reportPath = args.checkReport ? resolve(args.checkReport) : "";
if (!reportPath && existsSync(checksDir)) {
  const files = readdirSync(checksDir).filter((f) => f.toLowerCase().endsWith(".json")).map((f) => {
    const full = join(checksDir, f);
    return { full, mtimeMs: statSync(full).mtimeMs };
  }).sort((a, b) => b.mtimeMs - a.mtimeMs);
  if (files.length) reportPath = files[0].full;
}
if (!reportPath || !existsSync(reportPath)) {
  add("check.report.exists", false, `找不到 check 报告（${reportPath || checksDir + " 为空"}）；请先运行 check --json`);
} else {
  let report;
  try {
    report = JSON.parse(readFileSync(reportPath, "utf8").replace(/^\uFEFF/, ""));
  } catch (e) {
    add("check.report.parse", false, `check 报告不是合法 JSON：${e.message}`);
    report = null;
  }
  if (report) {
    const sections = {};
    let totalErrors = 0;
    let totalWarnings = 0;
    for (const key of ["lint", "runtime", "layout", "motion", "contrast", "craft", "audio", "hdr"]) {
      const s = report[key];
      if (!s) continue;
      const findings = Array.isArray(s.findings) ? s.findings : [];
      const errors = Number.isFinite(s.errorCount) ? s.errorCount : findings.filter((f) => (f.severity || "warning") === "error").length;
      const warnings = Number.isFinite(s.warningCount) ? s.warningCount : Math.max(0, findings.length - errors);
      const codes = {};
      for (const f of findings) {
        const c = f.code || f.rule || "unknown";
        codes[c] = (codes[c] || 0) + 1;
      }
      sections[key] = { ok: s.ok, errors, warnings, findings: findings.length, codes };
      totalErrors += errors;
      totalWarnings += warnings;
    }
    const reportStat = statSync(reportPath);
    const reportInfo = {
      path: reportPath,
      mtime: reportStat.mtime.toISOString(),
      ok: report.ok === true,
      strict: report.strict === true,
      browserSkipped: report.browserSkipped === true,
      revision: report.revision || report.meta?.revision || null,
      totalErrors,
      totalWarnings,
      sections,
    };
    result.checkReport = reportInfo;
    add("check.report.ok", report.ok === true, `ok=${report.ok} browserSkipped=${report.browserSkipped}`);
    add("check.report.zeroErrors", totalErrors === 0, `errors=${totalErrors}，warnings=${totalWarnings}（${Object.entries(sections).map(([k, v]) => `${k}:${v.errors}/${v.warnings}`).join(" ")}）`);
    add("check.report.warnings", totalWarnings === 0, totalWarnings === 0 ? "无 warning" : `仍有 ${totalWarnings} 条 warning（不阻断，需在验收清单中逐类说明/接受）`, "warning");
    if (finalExists) {
      const finalMs = statSync(finalPath).mtimeMs;
      add("check.report.newerThanFinal", reportStat.mtimeMs >= finalMs, `check ${reportStat.mtime.toISOString()} vs final ${new Date(finalMs).toISOString()}${reportStat.mtimeMs >= finalMs ? "" : "（check 早于成片，需重跑）"}`, "warning");
    }
    console.log("\n[check sections]");
    for (const [k, v] of Object.entries(sections)) console.log(`  ${k.padEnd(9)} ok=${v.ok} errors=${v.errors} warnings=${v.warnings} ${JSON.stringify(v.codes)}`);
  }
}

// ---------------------------------------------------------------- 3) secret scan
function parseEnvFile(file) {
  const out = [];
  if (!existsSync(file)) return out;
  const txt = readFileSync(file, "utf8").replace(/^\uFEFF/, "");
  for (const line of txt.split(/\r?\n/)) {
    const m = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/.exec(line);
    if (!m) continue;
    let v = m[2].trim();
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
    out.push({ name: m[1], value: v });
  }
  return out;
}
const secretNames = ["DASHSCOPE_API_KEY"];
const secretValues = new Map();
for (const f of [join(workspace, ".env"), join(workspace, ".env.txt"), join(projectDir, ".env"), join(projectDir, ".env.txt"), join(process.cwd(), ".env")]) {
  for (const { name, value } of parseEnvFile(f)) {
    if (secretNames.includes(name) && value.length >= 8) secretValues.set(value, name);
  }
}
for (const name of secretNames) {
  const v = (process.env[name] || "").trim();
  if (v.length >= 8) secretValues.set(v, name);
}

const BIN_EXT = new Set([".mp4", ".mov", ".webm", ".mkv", ".mp3", ".wav", ".aac", ".m4a", ".flac", ".ogg", ".jpg", ".jpeg", ".png", ".webp", ".gif", ".bmp", ".ico", ".pdf", ".zip", ".7z", ".rar", ".gz", ".exe", ".dll", ".node", ".onnx", ".bin", ".woff", ".woff2", ".ttf", ".otf", ".psd"]);
const SKIP_DIRS = new Set(["node_modules", ".git", "preview_frames", "audio67", ".hyperframes", "happywan", "assets", "smoke-test", ".cache", "dist"]);
const MAX_SCAN_BYTES = 4 * 1024 * 1024;

function walk(root, acc) {
  if (!existsSync(root)) return;
  let st;
  try { st = statSync(root); } catch { return; }
  if (st.isFile()) { acc.push(root); return; }
  if (!st.isDirectory()) return;
  let ents;
  try { ents = readdirSync(root, { withFileTypes: true }); } catch { return; }
  for (const d of ents) {
    if (d.isSymbolicLink()) continue;
    const full = join(root, d.name);
    if (d.isDirectory()) {
      if (SKIP_DIRS.has(d.name)) continue;
      walk(full, acc);
    } else if (d.isFile()) {
      acc.push(full);
    }
  }
}

const scanResult = { enabled: !args.noScan, secretsLoaded: secretValues.size, scannedFiles: 0, scannedBytes: 0, skippedLarge: 0, skippedBinary: 0, hitFiles: [], hits: [] };
if (!args.noScan) {
  const roots = [
    skillDir,
    join(workspace, ".agents"),
    join(workspace, "scripts"),
    projectDir,
    dirname(finalPath),
    join(workspace, ".tmp"),
  ];
  for (const extra of args.scan) roots.push(resolve(extra));
  for (const f of [join(workspace, "HANDOFF-67-流行语视频.md")]) roots.push(f);
  // 去重：若某根已被另一个根包含，则跳过
  const uniq = [];
  for (const r of roots.map((p) => resolve(p))) {
    if (!existsSync(r)) continue;
    const rel = relative(r, r);
    if (!uniq.some((u) => r === u || r.startsWith(u + sep))) uniq.push(r);
  }
  // 单独去掉被包含的更具体根
  const topRoots = uniq.filter((r) => !uniq.some((u) => u !== r && r.startsWith(u + sep)));
  const files = [];
  for (const r of topRoots) walk(r, files);
  const seen = new Set();
  for (const file of files) {
    if (seen.has(file)) continue;
    seen.add(file);
    const base = file.split(sep).pop();
    if (base === ".env" || base === ".env.txt" || base.startsWith(".env.")) continue; // 允许存放密钥的文件本身不扫
    const ext = extname(file).toLowerCase();
    if (BIN_EXT.has(ext)) { scanResult.skippedBinary++; continue; }
    let st;
    try { st = statSync(file); } catch { continue; }
    if (st.size > MAX_SCAN_BYTES) { scanResult.skippedLarge++; continue; }
    let buf;
    try { buf = readFileSync(file); } catch { continue; }
    scanResult.scannedFiles++;
    scanResult.scannedBytes += st.size;
    let hit = false;
    for (const [secret, name] of secretValues) {
      let found = buf.includes(Buffer.from(secret, "utf8"));
      if (!found) found = buf.includes(Buffer.from(secret, "utf16le"));
      if (found) {
        hit = true;
        scanResult.hits.push({ file: relative(workspace, file), variable: name });
        break;
      }
    }
    if (hit) scanResult.hitFiles.push(relative(workspace, file));
  }
  result.secretScan = scanResult;
  add("security.secretsLoaded", secretValues.size > 0, secretValues.size > 0 ? `已从 .env/.env.txt/环境变量加载 ${secretValues.size} 个待检密钥值（不显示）` : "未找到可比较的 DASHSCOPE_API_KEY（无法做泄漏比对）", "warning");
  add("security.noSecretLeak", scanResult.hits.length === 0, scanResult.hits.length === 0 ? `扫描 ${scanResult.scannedFiles} 个文本文件、${fmtBytes(scanResult.scannedBytes)}，未发现完整密钥；跳过二进制 ${scanResult.skippedBinary}、超大 ${scanResult.skippedLarge}` : `发现 ${scanResult.hits.length} 处命中：${scanResult.hitFiles.join(", ")}（值已省略）`);
}

// ---------------------------------------------------------------- summary
const fails = checks.filter((c) => !c.ok && c.severity === "error");
const warns = checks.filter((c) => !c.ok && c.severity === "warning");
result.summary = { total: checks.length, passed: checks.filter((c) => c.ok).length, failed: fails.length, warnings: warns.length, verdict: fails.length === 0 ? "PASS" : "FAIL" };

console.log("\n================ 验收结果 ================");
for (const c of checks) {
  const tag = c.ok ? "PASS" : c.severity === "warning" ? "WARN" : "FAIL";
  console.log(`[${tag}] ${c.id} — ${c.detail}`);
}
console.log(`\n结论：${result.summary.verdict}（${result.summary.passed}/${result.summary.total} 通过，${result.summary.failed} 失败，${result.summary.warnings} 警告）`);

if (args.jsonOut) {
  const out = resolve(args.jsonOut);
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, JSON.stringify(result, null, 2) + "\n", "utf8");
  console.log(`JSON 结果已写入：${out}`);
}
process.exit(fails.length === 0 ? 0 : 1);
