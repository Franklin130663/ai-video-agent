import fs from "node:fs";
import path from "node:path";
import { appPath, workspacePath } from "./paths.mjs";
import { resolveRuntime, missingRuntime, buildChildEnv } from "./config.mjs";
import { loadDotEnv } from "./env.mjs";
import { createRedactor, redactObject } from "./redact.mjs";
import { createLogger } from "./logger.mjs";
import { runCommand, tail } from "./exec.mjs";
import { readMaterials } from "./materials.mjs";
import { normalizeStoryboard, clipText } from "./storyboard.mjs";
import { planStoryboard } from "./llm.mjs";
import { synthesizeSpeech } from "./tts.mjs";
import { buildComposition, WIDTH, HEIGHT, FPS, AUDIO_LEAD, AUDIO_TAIL, MIN_BEAT } from "./composition.mjs";
import { verifyDelivery } from "./verify.mjs";
import { buildDeliveryNotes, buildAcceptanceChecklist } from "./docs.mjs";
import { ensureDir, readJson, writeJson, timestampSlug } from "./utils.mjs";
import { AppError, errorInfo } from "./errors.mjs";

const FONT_FILES = ["simhei.ttf", "msyhbd.ttc", "impact.ttf", "arialbd.ttf"];
const QUALITIES = new Set(["draft", "delivery", "looks", "standard", "high"]);

export function durationRange(target) {
  const t = Number(target) || 45;
  let low;
  let high;
  if (t >= 30 && t <= 45) {
    low = Math.max(30, t * 0.85);
    high = Math.min(45, t * 1.12);
  } else {
    low = t * 0.85;
    high = t * 1.12;
  }
  return { low: Math.round(low * 100) / 100, high: Math.round(high * 100) / 100 };
}

/** Estimate the rendered timeline length from TTS durations (same formula as composition.mjs). */
export function estimateTimeline(tts) {
  const segments = tts?.segments || [];
  return Math.round(segments.reduce((sum, seg) => sum + Math.max(MIN_BEAT, AUDIO_LEAD + (Number(seg.durationSeconds) || 0) + AUDIO_TAIL), 0) * 1000) / 1000;
}

export function makeSlug(value, fallback = "video") {
  const slug = String(value || "")
    .replace(/[^A-Za-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
  return slug || fallback;
}

function round(n, digits = 3) {
  const f = 10 ** digits;
  return Math.round(Number(n) * f) / f;
}

function resolveExisting(value) {
  if (!value) return null;
  const candidates = [path.resolve(process.cwd(), value), appPath(value), workspacePath(value)];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate;
  }
  return null;
}

function parseJsonLoose(text) {
  let raw = String(text || "").replace(/\x1b\[[0-9;]*m/g, "").trim();
  if (!raw) return null;
  for (const candidate of [raw, raw.slice(raw.indexOf("{"), raw.lastIndexOf("}") + 1)]) {
    if (!candidate) continue;
    try {
      const parsed = JSON.parse(candidate);
      if (parsed && typeof parsed === "object") return parsed;
    } catch {}
  }
  return null;
}

function prepareOutDir(out, { force = false } = {}) {
  const absolute = path.resolve(out);
  const root = path.parse(absolute).root;
  if (absolute === root || absolute.length <= root.length + 3) {
    throw new AppError(`输出目录不合法：${absolute}`, { code: "BAD_OUTPUT_DIR", stage: "setup" });
  }
  if (fs.existsSync(absolute)) {
    const stat = fs.statSync(absolute);
    if (!stat.isDirectory()) throw new AppError(`输出路径不是目录：${absolute}`, { code: "BAD_OUTPUT_DIR", stage: "setup" });
    const entries = fs.readdirSync(absolute);
    if (entries.length > 0) {
      if (!force) {
        throw new AppError(`输出目录已存在且非空：${absolute}。请换一个新目录，或加 --force 覆盖上一次由本工具生成的结果。`, {
          code: "OUTPUT_EXISTS",
          stage: "setup",
        });
      }
      if (!fs.existsSync(path.join(absolute, "run.json"))) {
        throw new AppError(`为安全起见，--force 只会清空由本工具生成过的目录（缺少 run.json）：${absolute}`, { code: "FORCE_REFUSED", stage: "setup" });
      }
      fs.rmSync(absolute, { recursive: true, force: true });
    }
  }
  fs.mkdirSync(absolute, { recursive: true });
  return absolute;
}

function summarizeCheck(report) {
  if (!report || typeof report !== "object") return { ok: false, sections: {}, errors: 0, warnings: 0, errorSamples: [] };
  const sections = ["lint", "runtime", "layout", "motion", "contrast", "craft", "audio"];
  const out = { ok: Boolean(report.ok), sections: {}, errors: 0, warnings: 0, errorSamples: [] };
  for (const name of sections) {
    const part = report[name];
    if (!part || typeof part !== "object") continue;
    const e = Number(part.errorCount) || 0;
    const w = Number(part.warningCount) || 0;
    out.sections[name] = { ok: part.ok !== false, errors: e, warnings: w };
    out.errors += e;
    out.warnings += w;
    if (e > 0 && Array.isArray(part.findings)) {
      for (const finding of part.findings) {
        if (out.errorSamples.length >= 8) break;
        const severity = finding?.severity || finding?.level || finding?.type || "";
        if (severity && !/error|fatal/i.test(String(severity))) continue;
        const text = finding?.message || finding?.title || finding?.code || finding?.rule || finding?.id || JSON.stringify(finding);
        out.errorSamples.push(clipText(`${name}: ${String(text).replace(/\s+/g, " ")}`, 220));
      }
    }
  }
  return out;
}

function formatSrtTime(seconds) {
  const total = Math.max(0, Math.round(Number(seconds) * 1000));
  const ms = total % 1000;
  const s = Math.floor(total / 1000);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const p = (n, len = 2) => String(n).padStart(len, "0");
  return `${p(h)}:${p(m)}:${p(sec)},${p(ms, 3)}`;
}

export function buildSrt(project) {
  const cues = [];
  for (const scene of project?.scenes || []) {
    for (const caption of scene.captions || []) {
      const text = String(caption.text || "").trim();
      if (!text) continue;
      cues.push({ start: Number(caption.start), end: Number(caption.end), text });
    }
  }
  cues.sort((a, b) => a.start - b.start);
  return `${cues.map((cue, i) => `${i + 1}\n${formatSrtTime(cue.start)} --> ${formatSrtTime(Math.max(cue.end, cue.start + 0.2))}\n${cue.text}\n`).join("\n")}`;
}

/**
 * Full deterministic pipeline: materials → storyboard → TTS → HyperFrames project
 * → check → snapshot → render → verify → delivery artifacts.
 */
export async function runPipeline(options = {}) {
  loadDotEnv(appPath(".env"));
  const env = process.env;
  const redactor = createRedactor([env.DASHSCOPE_API_KEY]);
  const quiet = Boolean(options.quiet ?? false);
  const force = Boolean(options.force ?? false);
  const outDir = prepareOutDir(options.out || appPath("projects", `run-${timestampSlug()}`), { force });
  const logsDir = path.join(outDir, "logs");
  ensureDir(logsDir);
  const logger = createLogger({ file: path.join(logsDir, "run.log"), redactor, quiet });
  const startedAt = new Date().toISOString();
  const runId = `${timestampSlug()}-${Math.random().toString(36).slice(2, 6)}`;
  const targetDuration = Number(options.duration ?? 45);
  if (!Number.isFinite(targetDuration) || targetDuration < 10 || targetDuration > 180) {
    throw new AppError(`时长目标必须在 10–180 秒之间（收到 ${options.duration}）`, { code: "BAD_DURATION", stage: "setup" });
  }
  const quality = String(options.quality || "delivery").toLowerCase();
  if (!QUALITIES.has(quality)) {
    throw new AppError(`未知的渲染质量 "${quality}"，可选 delivery / looks / draft`, { code: "BAD_QUALITY", stage: "setup" });
  }
  const renderEnabled = options.render !== false && options.noRender !== true;
  const speed = Math.max(0.6, Math.min(1.6, Number(options.speed) || 1.02));
  const chosenName = makeSlug(options.name || "video");
  const llmMode = String(options.llm || "auto").toLowerCase();
  const ttsMode = String(options.tts || "auto").toLowerCase();
  const stepList = [];
  const warnings = [];
  const addWarning = (message) => {
    const clean = redactor(String(message || ""));
    if (clean && !warnings.includes(clean)) warnings.push(clean);
  };

  const initialSettings = {
    materials: options.materials || "",
    materialsInline: Boolean(options.materialsText),
    title: options.title || "",
    keywords: options.keywords || "",
    series: options.series || "",
    episode: options.episode || "",
    requirements: options.requirements || "",
    targetDuration,
    llm: llmMode,
    tts: ttsMode,
    voice: options.voice || "",
    speed,
    quality,
    render: renderEnabled,
    name: chosenName,
  };
  const runInfo = {
    schemaVersion: 1,
    id: runId,
    status: "running",
    outDir,
    startedAt,
    updatedAt: startedAt,
    finishedAt: null,
    settings: initialSettings,
    runtime: null,
    steps: stepList,
    warnings,
    error: null,
    artifacts: {},
  };

  const saveState = () => {
    runInfo.updatedAt = new Date().toISOString();
    try {
      writeJson(path.join(outDir, "run.json"), redactObject(runInfo, redactor));
    } catch (error) {
      logger.warn(`写入 run.json 失败：${error.message}`);
    }
  };

  async function runStep(name, label, fn) {
    logger.step(label);
    runInfo.currentStep = name;
    saveState();
    const t0 = Date.now();
    try {
      const value = await fn();
      stepList.push({ name, label, status: "ok", durationMs: Date.now() - t0 });
      runInfo.currentStep = null;
      saveState();
      return value;
    } catch (error) {
      stepList.push({ name, label, status: "failed", durationMs: Date.now() - t0, error: errorInfo(error, redactor) });
      throw error;
    }
  }

  try {
    // ── 0. Runtime readiness ────────────────────────────────────────────────
    const runtime = resolveRuntime();
    runInfo.runtime = {
      ffmpeg: runtime.hasFfmpeg,
      ffprobe: runtime.hasFfprobe,
      hyperframes: runtime.hasHyperframes,
      python: runtime.hasPython,
      kokoroModel: runtime.hasModel,
      kokoroVoices: runtime.hasVoices,
      browser: runtime.hasBrowser,
    };
    const missing = missingRuntime(runtime);
    if (missing.length) {
      throw new AppError(`缺少运行依赖：${missing.join(", ")}。请检查 README 的环境准备部分。`, {
        code: "RUNTIME_MISSING",
        stage: "setup",
        details: { missing },
      });
    }
    const childEnv = buildChildEnv(runtime, env);
    for (const dir of ["inputs", "audio", "checks", "snapshots", "final"]) ensureDir(path.join(outDir, dir));
    const projectDir = path.join(outDir, "project");
    ensureDir(projectDir);
    saveState();

    // ── 1. Materials ────────────────────────────────────────────────────────
    const materialResult = await runStep("materials", "1/8 读取素材与要求", async () => {
      let materialText = String(options.materialsText || "");
      const sources = [];
      const materialWarnings = [];
      if (options.materials) {
        const sourcePath = resolveExisting(options.materials);
        if (!sourcePath) {
          throw new AppError(`找不到素材路径：${options.materials}（可用相对当前目录、auto-video 目录或工作区根目录的路径）`, {
            code: "MATERIALS_NOT_FOUND",
            stage: "materials",
          });
        }
        const isDir = fs.statSync(sourcePath).isDirectory();
        const read = isDir ? readMaterials({ dir: sourcePath }) : readMaterials({ file: sourcePath });
        if (materialText.trim() && read.text.trim()) materialText = `${materialText.trim()}\n\n${read.text}`;
        else if (read.text.trim()) materialText = read.text;
        sources.push(...(read.sources || []));
        materialWarnings.push(...(read.warnings || []));
        if (!read.text.trim()) addWarning(`素材路径中没有读到可用文本：${options.materials}`);
      }
      if (typeof options.materialsText === "string" && options.materialsText.trim() && sources.length === 0) {
        sources.push({ label: "inline-materials", chars: [...options.materialsText].length });
      }
      const text = materialText.trim();
      const hasTitle = Boolean(String(options.title || "").trim());
      if (!text && !hasTitle && !options.storyboard) {
        throw new AppError("素材为空，也没有提供标题。请给出 --materials（目录或文件）、--materialsText 或 --title。", {
          code: "NO_MATERIALS",
          stage: "materials",
        });
      }
      for (const warning of materialWarnings) addWarning(warning);
      const record = { text, chars: [...text].length, sources, warnings: materialWarnings };
      writeJson(path.join(outDir, "inputs", "materials.json"), redactObject(record, redactor));
      writeJson(path.join(outDir, "inputs", "settings.json"), redactObject(initialSettings, redactor));
      logger.info(`素材 ${record.chars} 字，来源 ${sources.length} 个${materialWarnings.length ? `，提示 ${materialWarnings.length} 条` : ""}`);
      return record;
    });

    // ── 2. Storyboard ───────────────────────────────────────────────────────
    const plan = await runStep("storyboard", "2/8 生成结构化分镜", async () => {
      if (options.storyboard) {
        const file = resolveExisting(options.storyboard);
        if (!file) throw new AppError(`找不到分镜文件：${options.storyboard}`, { code: "STORYBOARD_FILE_NOT_FOUND", stage: "storyboard" });
        const raw = readJson(file);
        const storyboard = normalizeStoryboard(raw, { source: "用户分镜文件" });
        logger.info(`使用用户分镜：${storyboard.beats.length} 个镜头`);
        return { storyboard, provider: "user-storyboard", model: "", requestId: "", usage: null, warnings: [], source: "file" };
      }
      const planned = await planStoryboard({
        materialsText: materialResult.text,
        title: options.title || "",
        keywords: options.keywords || "",
        series: options.series || "",
        episode: options.episode || "",
        requirements: options.requirements || "",
        duration: targetDuration,
        llm: llmMode,
        model: options.llmModel || "",
        env,
        logger,
        timeoutMs: Number(options.llmTimeoutMs) || 90000,
      });
      if (options.title) planned.storyboard.title = clipText(String(options.title).trim(), 30);
      if (options.series) planned.storyboard.series = clipText(String(options.series).trim(), 14);
      if (options.episode) planned.storyboard.episode = clipText(String(options.episode).trim(), 8);
      if (options.keywords) {
        // explicit keywords are already preferred by the planner; nothing to do here
      }
      for (const warning of planned.warnings || []) addWarning(warning);
      writeJson(path.join(outDir, "storyboard.json"), planned.storyboard);
      writeJson(path.join(outDir, "inputs", "plan.json"), {
        provider: planned.provider,
        model: planned.model || "",
        requestId: planned.requestId || "",
        source: planned.source || "llm",
        fallbackReason: planned.fallbackReason ? redactor(planned.fallbackReason) : undefined,
        usage: planned.usage || undefined,
        warnings: (planned.warnings || []).map((w) => redactor(w)),
      });
      logger.info(`分镜完成：${planned.provider} · ${planned.storyboard.beats.length} 个镜头 · 标题《${planned.storyboard.title}》`);
      return planned;
    });
    const storyboard = plan.storyboard;
    writeJson(path.join(outDir, "storyboard.json"), storyboard);
    runInfo.plan = { provider: plan.provider, model: plan.model || "", source: plan.source || "llm", requestId: plan.requestId || "" };
    runInfo.storyboard = {
      title: storyboard.title,
      series: storyboard.series,
      episode: storyboard.episode,
      keywords: storyboard.keywords,
      beats: storyboard.beats.map((beat) => ({ id: beat.id, kicker: beat.kicker, title: beat.title, narration: beat.narration })),
    };
    runInfo.artifacts.storyboard = "storyboard.json";
    saveState();

    // ── 3. TTS (+ one pace adjustment pass when possible) ───────────────────
    const audioDir = path.join(outDir, "audio");
    const ttsResult = await runStep("tts", "3/8 生成配音", async () => {
      let tts = await synthesizeSpeech({
        storyboard,
        outDir: audioDir,
        runtime,
        provider: ttsMode,
        voice: options.voice || "",
        speed,
        model: options.ttsModel || "",
        env,
        logger,
        redactor,
        timeoutMs: Number(options.ttsTimeoutMs) || 90000,
      });
      for (const warning of tts.warnings || []) addWarning(warning);
      const range = durationRange(targetDuration);
      const before = estimateTimeline(tts);
      tts.estimatedTotalSeconds = before;
      let adjustment = null;
      let attempt = 0;
      let currentSpeed = Number(tts.speed) || speed;
      let currentEstimate = before;
      // Kokoro speech duration does not scale exactly with 1/speed: short pauses
      // inside the model stay roughly constant. Empirically exponent ~1.8 on
      // (speech / targetSpeech) lands inside the range in one retry; allow a
      // second retry in case a voice/device drifts.
      while ((currentEstimate < range.low || currentEstimate > range.high) && tts.provider === "kokoro-local" && attempt < 2) {
        const speechSeconds = Math.max(0.5, Number(tts.totalSeconds) || currentEstimate);
        const fixedPadding = Math.max(0, currentEstimate - speechSeconds);
        const targetSpeech =
          currentEstimate > range.high ? Math.max(1, range.high - fixedPadding) * 0.985 : Math.max(1, range.low - fixedPadding) * 1.02;
        const required = speechSeconds / targetSpeech;
        const nextRaw = currentSpeed * Math.pow(required, 1.8);
        const next = Math.round(Math.max(0.8, Math.min(1.5, nextRaw)) * 100) / 100;
        if (Math.abs(next - currentSpeed) < 0.02) break;
        logger.info(`预估成片 ${currentEstimate.toFixed(1)}s 不在目标范围 ${range.low}–${range.high}s，自动调节语速 ${currentSpeed} → ${next} 并重新配音`);
        const previousSpeed = currentSpeed;
        const retried = await synthesizeSpeech({
          storyboard,
          outDir: audioDir,
          runtime,
          provider: "local",
          voice: tts.voice,
          speed: next,
          env,
          logger,
          redactor,
          timeoutMs: Number(options.ttsTimeoutMs) || 90000,
        });
        attempt += 1;
        const after = estimateTimeline(retried);
        retried.estimatedTotalSeconds = after;
        retried.paceAdjustment = {
          originalSpeed: Number(speed),
          fromSpeed: previousSpeed,
          toSpeed: next,
          estimatedBefore: before,
          estimatedAfter: after,
          range,
          attempts: attempt,
        };
        for (const warning of retried.warnings || []) addWarning(warning);
        tts = retried;
        adjustment = retried.paceAdjustment;
        currentSpeed = next;
        currentEstimate = after;
        writeJson(path.join(audioDir, "tts-manifest.json"), tts);
      }
      const finalEstimate = estimateTimeline(tts);
      tts.estimatedTotalSeconds = finalEstimate;
      if (finalEstimate < range.low || finalEstimate > range.high) {
        const note = `预估成片 ${finalEstimate.toFixed(1)}s 超出目标范围 ${range.low}–${range.high}s（目标 ${targetDuration}s）${tts.provider === "bailian" ? "；百炼 TTS 不支持语速参数，可调整 --duration 或文案长度" : ""}`;
        addWarning(note);
        logger.warn(note);
      }
      tts.warnings = [...(tts.warnings || [])];
      writeJson(path.join(audioDir, "tts-manifest.json"), tts);
      return { tts, adjustment };
    });
    const tts = ttsResult.tts;
    const estimatedTotal = tts.estimatedTotalSeconds;
    runInfo.tts = {
      provider: tts.provider,
      engine: tts.engine || "",
      voice: tts.voice,
      model: tts.model || "",
      speed: tts.speed,
      audioSeconds: tts.totalSeconds,
      estimatedTotalSeconds: estimatedTotal,
      segments: tts.segments.map((seg) => ({
        index: seg.index,
        id: seg.id,
        file: seg.file,
        durationSeconds: seg.durationSeconds,
        voice: seg.voice,
        provider: seg.provider,
        charCount: seg.charCount,
      })),
      paceAdjustment: tts.paceAdjustment || null,
    };
    runInfo.artifacts.audio = "audio/tts-manifest.json";
    saveState();

    // ── 4. Build HyperFrames project ────────────────────────────────────────
    const built = await runStep("build", "4/8 构建 HyperFrames 分镜工程", async () => {
      const fontsDir = path.join(projectDir, "assets", "fonts");
      const vendorDir = path.join(projectDir, "assets", "vendor");
      const projectAudioDir = path.join(projectDir, "assets", "audio");
      for (const dir of [fontsDir, vendorDir, projectAudioDir]) ensureDir(dir);
      for (const font of FONT_FILES) {
        const source = appPath("assets", "fonts", font);
        if (!fs.existsSync(source)) throw new AppError(`缺少模板字体：${font}（应为 auto-video/assets/fonts/${font}）`, { code: "ASSET_MISSING", stage: "build" });
        fs.copyFileSync(source, path.join(fontsDir, font));
      }
      const gsapSource = appPath("templates", "vendor", "gsap.min.js");
      if (!fs.existsSync(gsapSource)) throw new AppError("缺少模板 GSAP 脚本（templates/vendor/gsap.min.js）", { code: "ASSET_MISSING", stage: "build" });
      fs.copyFileSync(gsapSource, path.join(vendorDir, "gsap.min.js"));
      for (const seg of tts.segments) {
        const source = path.join(audioDir, seg.file);
        if (!fs.existsSync(source)) throw new AppError(`缺少配音文件：${seg.file}`, { code: "AUDIO_MISSING", stage: "build" });
        fs.copyFileSync(source, path.join(projectAudioDir, seg.file));
      }
      let composition;
      try {
        composition = buildComposition({ storyboard, tts });
      } catch (error) {
        throw new AppError(`构建分镜工程失败：${error.message}`, { code: "BUILD_FAILED", stage: "build" });
      }
      fs.writeFileSync(path.join(projectDir, "index.html"), composition.html, "utf8");
      writeJson(path.join(projectDir, "project.json"), redactObject(composition.project, redactor));
      logger.info(`工程已生成：${storyboard.beats.length} 镜，总时长 ${composition.project.totalDuration}s，${WIDTH}×${HEIGHT}@${FPS}`);
      return composition;
    });
    const project = built.project;
    runInfo.artifacts.project = "project/index.html";
    runInfo.project = {
      dir: "project",
      totalDuration: project.totalDuration,
      width: project.width,
      height: project.height,
      fps: project.fps,
      scenes: project.scenes.map((scene) => ({ index: scene.index, layout: scene.layout, start: scene.start, end: scene.end, title: scene.title })),
    };
    saveState();

    // ── 5. HyperFrames check ────────────────────────────────────────────────
    const checkResult = await runStep("check", "5/8 HyperFrames 静态检查与布局采样", async () => {
      const reportFile = path.join(outDir, "checks", "check.json");
      const res = await runCommand({
        cmd: process.execPath,
        args: [runtime.hyperframes, "check", projectDir, "--json", "--samples=5"],
        cwd: runtime.appRoot,
        env: childEnv,
        redactor,
        logFile: path.join(logsDir, "check.log"),
        label: "hyperframes-check",
        timeoutMs: 360000,
      });
      const report = parseJsonLoose(res.stdout);
      if (report) writeJson(reportFile, report);
      const summary = summarizeCheck(report);
      summary.exitCode = res.code;
      if (res.code !== 0 || !report || report.ok === false) {
        if (!report) summary.errorSamples.push(clipText(redactor(tail(res.stderr || res.stdout || "无输出", 500)), 500));
        throw new AppError(
          `HyperFrames check 未通过（退出码 ${res.code ?? "?"}）：${summary.errorSamples.slice(0, 3).join("；") || "详见 checks/check.log"}`,
          { code: "CHECK_FAILED", stage: "check", details: { summary } },
        );
      }
      if (summary.warnings > 0) logger.warn(`check 通过，但有 ${summary.warnings} 条提示（非阻塞）`);
      logger.info(`check 通过：errors=0，warnings=${summary.warnings}${summary.errors ? `，errors=${summary.errors}` : ""}`);
      return summary;
    });
    runInfo.check = checkResult;
    runInfo.artifacts.check = "checks/check.json";
    saveState();

    // ── 6. Snapshot preview ─────────────────────────────────────────────────
    const sceneMids = project.scenes.map((scene) => round((scene.start + scene.end) / 2, 3));
    const snapResult = await runStep("snapshot", "6/8 抽取预览关键帧", async () => {
      const snapDir = path.join(outDir, "snapshots");
      const res = await runCommand({
        cmd: process.execPath,
        args: [runtime.hyperframes, "snapshot", projectDir, "--out", snapDir, "--at", sceneMids.join(","), "--no-end", "--json"],
        cwd: runtime.appRoot,
        env: childEnv,
        redactor,
        logFile: path.join(logsDir, "snapshot.log"),
        label: "hyperframes-snapshot",
        timeoutMs: 600000,
      });
      const parsed = parseJsonLoose(res.stdout);
      if (parsed) writeJson(path.join(outDir, "checks", "snapshot.json"), parsed);
      if (res.code !== 0) {
        addWarning(`预览抽帧失败（不影响成片渲染）：${clipText(redactor(tail(res.stderr || res.stdout || "", 400)), 300)}`);
        logger.warn(warnings[warnings.length - 1]);
        return { ok: false, at: sceneMids, files: [] };
      }
      const files = fs.readdirSync(snapDir).filter((name) => /\.(png|jpe?g|webp)$/i.test(name));
      logger.info(`预览关键帧 ${files.length} 张已保存到 snapshots/`);
      return { ok: true, at: sceneMids, files };
    });
    runInfo.snapshot = { ok: snapResult.ok, at: snapResult.at, count: snapResult.files.length };
    runInfo.artifacts.snapshots = "snapshots/";
    saveState();

    if (!renderEnabled) {
      runInfo.status = "built";
      runInfo.finishedAt = new Date().toISOString();
      runInfo.currentStep = null;
      saveState();
      logger.step("已完成构建阶段（未渲染：--no-render）");
      return {
        ok: true,
        status: "built",
        runDir: outDir,
        title: storyboard.title,
        durationSeconds: project.totalDuration,
        width: WIDTH,
        height: HEIGHT,
        fps: FPS,
        artifacts: { project: path.join(projectDir, "index.html"), storyboard: path.join(outDir, "storyboard.json"), snapshots: path.join(outDir, "snapshots") },
        warnings,
        steps: stepList,
      };
    }

    // ── 7. Render + spec verification ───────────────────────────────────────
    const finalDir = path.join(outDir, "final");
    ensureDir(finalDir);
    const videoPath = path.join(finalDir, `${chosenName}.mp4`);
    const renderResult = await runStep("render", "7/8 HyperFrames 正式渲染（H.264/AAC MP4）", async () => {
      const t0 = Date.now();
      const res = await runCommand({
        cmd: process.execPath,
        args: [
          runtime.hyperframes,
          "render",
          projectDir,
          "-o",
          videoPath,
          "--format",
          "mp4",
          "--fps",
          "30",
          "--quality",
          quality,
          "--workers",
          "2",
        ],
        cwd: runtime.appRoot,
        env: childEnv,
        redactor,
        logFile: path.join(logsDir, "render.log"),
        label: "hyperframes-render",
        timeoutMs: 60 * 60 * 1000,
      });
      let actualVideo = videoPath;
      if (!fs.existsSync(actualVideo)) {
        const candidates = fs.readdirSync(finalDir).filter((name) => /\.mp4$/i.test(name)).map((name) => path.join(finalDir, name));
        if (candidates.length === 1) actualVideo = candidates[0];
      }
      if (res.code !== 0 || !fs.existsSync(actualVideo) || fs.statSync(actualVideo).size < 50 * 1024) {
        const detail = clipText(redactor(tail(res.stderr || res.stdout || res.error || "无输出", 1200)), 900);
        throw new AppError(`HyperFrames 渲染失败（退出码 ${res.code ?? "?"}）：${detail}`, {
          code: "RENDER_FAILED",
          stage: "render",
          details: { exitCode: res.code, log: "logs/render.log" },
        });
      }
      // ffprobe verification
      const probeRes = await runCommand({
        cmd: runtime.ffprobe,
        args: ["-v", "error", "-print_format", "json", "-show_format", "-show_streams", actualVideo],
        cwd: finalDir,
        env: childEnv,
        redactor,
        logFile: path.join(logsDir, "ffprobe-final.log"),
        label: "ffprobe-final",
        timeoutMs: 60000,
      });
      const probe = parseJsonLoose(probeRes.stdout);
      if (probeRes.code !== 0 || !probe) throw new AppError("无法用 ffprobe 校验成片", { code: "PROBE_FAILED", stage: "render" });
      writeJson(path.join(finalDir, "probe.json"), probe);
      const streams = probe.streams || [];
      const video = streams.find((stream) => stream.codec_type === "video") || {};
      const audio = streams.find((stream) => stream.codec_type === "audio") || {};
      const rateText = String(video.avg_frame_rate || video.r_frame_rate || "0/1");
      const [num, den] = rateText.split("/").map(Number);
      const actualFps = den ? num / den : Number(rateText) || 0;
      const duration = Number(probe.format?.duration) || 0;
      const issues = [];
      if (!video.codec_name) issues.push("缺少视频流");
      if (!audio.codec_name) issues.push("缺少音频流");
      if (video.width !== WIDTH || video.height !== HEIGHT) issues.push(`分辨率 ${video.width}×${video.height}，期望 ${WIDTH}×${HEIGHT}`);
      if (video.codec_name && video.codec_name !== "h264") issues.push(`视频编码 ${video.codec_name}，期望 h264`);
      if (audio.codec_name && audio.codec_name !== "aac") issues.push(`音频编码 ${audio.codec_name}，期望 aac`);
      if (Math.abs(actualFps - FPS) > 0.05) issues.push(`帧率 ${actualFps.toFixed(2)}，期望 ${FPS}`);
      if (!(duration > 0)) issues.push("成片时长无效");
      if (Math.abs(duration - project.totalDuration) > 0.6) issues.push(`成片时长 ${duration.toFixed(2)}s 与分镜时间线 ${project.totalDuration}s 不一致`);
      if (issues.length) {
        throw new AppError(`成片规格校验未通过：${issues.join("；")}`, { code: "RENDER_SPEC_MISMATCH", stage: "render", details: { issues } });
      }
      logger.info(`成片完成：${(fs.statSync(actualVideo).size / 1048576).toFixed(1)} MB · ${duration.toFixed(2)}s · ${video.width}×${video.height} · ${video.codec_name}/${audio.codec_name} · ${actualFps.toFixed(2)}fps · 用时 ${((Date.now() - t0) / 1000).toFixed(0)}s`);
      return {
        quality,
        file: actualVideo,
        bytes: fs.statSync(actualVideo).size,
        durationSeconds: round(duration, 3),
        width: video.width,
        height: video.height,
        fps: round(actualFps, 3),
        videoCodec: video.codec_name,
        audioCodec: audio.codec_name,
        videoBitrate: video.bit_rate || null,
        sampleRate: audio.sample_rate || null,
        channels: audio.channels || null,
        renderSeconds: round((Date.now() - t0) / 1000, 1),
      };
    });
    runInfo.render = renderResult;
    runInfo.artifacts.video = `final/${path.basename(renderResult.file)}`;
    saveState();

    // ── 8. Delivery artifacts (cover, contact sheet, SRT, manifest) ─────────
    const delivery = await runStep("finalize", "8/8 生成封面、六宫格预览与字幕清单", async () => {
      const video = renderResult.file;
      const coverPath = path.join(finalDir, "cover.jpg");
      const hero = project.scenes[0];
      const heroMid = round((hero.start + hero.end) / 2, 3);
      let res = await runCommand({
        cmd: runtime.ffmpeg,
        args: ["-y", "-v", "error", "-ss", String(heroMid), "-i", video, "-frames:v", "1", "-q:v", "2", "-update", "1", coverPath],
        cwd: finalDir,
        env: childEnv,
        redactor,
        logFile: path.join(logsDir, "cover.log"),
        label: "ffmpeg-cover",
        timeoutMs: 120000,
      });
      if (res.code !== 0 || !fs.existsSync(coverPath)) throw new AppError(`封面抽帧失败：${clipText(redactor(tail(res.stderr || "", 400)), 300)}`, { code: "COVER_FAILED", stage: "finalize" });
      const coverOk = fs.existsSync(coverPath) && fs.statSync(coverPath).size > 0;

      // Final frames at every scene midpoint (from the rendered MP4).
      const framePaths = [];
      for (let i = 0; i < project.scenes.length; i += 1) {
        const scene = project.scenes[i];
        const mid = round((scene.start + scene.end) / 2, 3);
        const framePath = path.join(outDir, "snapshots", `final-frame-${String(i + 1).padStart(2, "0")}.jpg`);
        const fr = await runCommand({
          cmd: runtime.ffmpeg,
          args: ["-y", "-v", "error", "-ss", String(mid), "-i", video, "-frames:v", "1", "-q:v", "2", "-update", "1", framePath],
          cwd: finalDir,
          env: childEnv,
          redactor,
          logFile: path.join(logsDir, "final-frames.log"),
          label: "ffmpeg-frame",
          timeoutMs: 120000,
        });
        if (fr.code !== 0 || !fs.existsSync(framePath)) throw new AppError(`成片抽帧失败（第 ${i + 1} 镜）：${clipText(redactor(tail(fr.stderr || "", 300)), 240)}`, { code: "FRAME_FAILED", stage: "finalize" });
        framePaths.push(framePath);
      }
      // Contact sheet: 3 columns, 360×640 per cell.
      const cols = Math.min(3, framePaths.length);
      const rows = Math.ceil(framePaths.length / cols);
      const cellW = 360;
      const cellH = 640;
      const inputs = framePaths.flatMap((file) => ["-i", file]);
      const filterParts = framePaths.map(
        (_, i) => `[${i}:v]scale=${cellW}:${cellH}:force_original_aspect_ratio=decrease,pad=${cellW}:${cellH}:(ow-iw)/2:(oh-ih)/2:color=0x14110F,setsar=1[s${i}]`,
      );
      const positions = framePaths.map((_, i) => `${(i % cols) * cellW}_${Math.floor(i / cols) * cellH}`).join("|");
      // This ffmpeg build's xstack has no `fill` option; every cell is fully
      // padded to cellW×cellH, so the grid itself is already opaque.
      const stack = framePaths.length === 1 ? "" : `;${framePaths.map((_, i) => `[s${i}]`).join("")}xstack=inputs=${framePaths.length}:layout=${positions}[out]`;
      const contactSheet = path.join(finalDir, "contact-sheet.jpg");
      const sheetRes = await runCommand({
        cmd: runtime.ffmpeg,
        args: ["-y", "-v", "error", ...inputs, "-filter_complex", `${filterParts.join(";")}${stack}`, "-map", framePaths.length === 1 ? "[s0]" : "[out]", "-frames:v", "1", "-q:v", "3", "-update", "1", contactSheet],
        cwd: finalDir,
        env: childEnv,
        redactor,
        logFile: path.join(logsDir, "contact-sheet.log"),
        label: "ffmpeg-contact-sheet",
        timeoutMs: 180000,
      });
      if (sheetRes.code !== 0 || !fs.existsSync(contactSheet)) throw new AppError(`六宫格预览生成失败：${clipText(redactor(tail(sheetRes.stderr || "", 400)), 300)}`, { code: "CONTACT_SHEET_FAILED", stage: "finalize" });

      // Subtitles from the caption timeline.
      const srtPath = path.join(finalDir, "subtitles.srt");
      fs.writeFileSync(srtPath, buildSrt(project), "utf8");
      // Copy storyboard next to the deliverables.
      fs.copyFileSync(path.join(outDir, "storyboard.json"), path.join(finalDir, "storyboard.json"));
      const manifest = {
        schemaVersion: 1,
        title: storyboard.title,
        series: storyboard.series,
        episode: storyboard.episode,
        createdAt: new Date().toISOString(),
        durationSeconds: renderResult.durationSeconds,
        width: renderResult.width,
        height: renderResult.height,
        fps: renderResult.fps,
        video: {
          file: path.basename(video),
          bytes: renderResult.bytes,
          videoCodec: renderResult.videoCodec,
          audioCodec: renderResult.audioCodec,
          quality: renderResult.quality,
        },
        cover: { file: "cover.jpg", timeSeconds: heroMid },
        contactSheet: { file: "contact-sheet.jpg", cells: framePaths.length, columns: cols, rows },
        subtitles: { file: "subtitles.srt", cues: buildSrt(project).split(/\n\n/).filter(Boolean).length },
        storyboard: { file: "storyboard.json", provider: plan.provider, model: plan.model || "", source: plan.source || "llm", beats: storyboard.beats.length },
        tts: {
          provider: tts.provider,
          engine: tts.engine || "",
          voice: tts.voice,
          model: tts.model || "",
          speed: tts.speed,
          audioSeconds: tts.totalSeconds,
          estimatedTotalSeconds: estimatedTotal,
          paceAdjustment: tts.paceAdjustment || null,
        },
        sources: materialResult.sources,
        warnings,
        files: {
          video: path.basename(video),
          cover: coverOk ? "cover.jpg" : null,
          contactSheet: "contact-sheet.jpg",
          subtitles: "subtitles.srt",
          storyboard: "storyboard.json",
          probe: "probe.json",
        },
        renderSeconds: renderResult.renderSeconds,
      };
      writeJson(path.join(finalDir, "manifest.json"), redactObject(manifest, redactor));

      // Technical acceptance against the real files, then human-readable docs.
      const verification = await verifyDelivery({ outDir, runtime, childEnv, redactor, logger });
      const allowedRange = durationRange(targetDuration);
      const materialsHint = options.materials || options.storyboard || "<粘贴的素材文本>";
      const docsInput = { storyboard, plan, tts, renderResult, verification, manifest, allowedRange, targetDuration, outDir, materialsHint };
      const notesPath = path.join(finalDir, "delivery-notes.md");
      const checklistPath = path.join(finalDir, "acceptance-checklist.md");
      fs.writeFileSync(notesPath, redactor(buildDeliveryNotes(docsInput)), "utf8");
      fs.writeFileSync(checklistPath, redactor(buildAcceptanceChecklist(docsInput)), "utf8");
      runInfo.acceptance = {
        ok: verification.ok,
        checkedAt: verification.checkedAt,
        passed: verification.checks.filter((item) => item.ok).length,
        total: verification.checks.length,
        errors: verification.errors,
        report: "final/acceptance.json",
      };
      if (!verification.ok) {
        throw new AppError(`技术验收未通过：${verification.errors.join("；")}`, {
          code: "ACCEPTANCE_FAILED",
          stage: "finalize",
          details: { report: "final/acceptance.json" },
        });
      }
      logger.info("交付物已齐全：成片、封面、六宫格预览、SRT 字幕、storyboard、manifest、交付说明与验收清单");
      return {
        video,
        cover: coverPath,
        contactSheet,
        subtitles: srtPath,
        manifest: path.join(finalDir, "manifest.json"),
        deliveryNotes: notesPath,
        acceptanceChecklist: checklistPath,
        acceptance: path.join(finalDir, "acceptance.json"),
        frames: framePaths,
        manifestData: manifest,
        verification,
      };
    });

    runInfo.status = "completed";
    runInfo.finishedAt = new Date().toISOString();
    runInfo.currentStep = null;
    runInfo.artifacts = {
      ...runInfo.artifacts,
      video: `final/${path.basename(delivery.video)}`,
      cover: "final/cover.jpg",
      contactSheet: "final/contact-sheet.jpg",
      subtitles: "final/subtitles.srt",
      manifest: "final/manifest.json",
      acceptance: "final/acceptance.json",
      deliveryNotes: "final/delivery-notes.md",
      acceptanceChecklist: "final/acceptance-checklist.md",
    };
    saveState();
    logger.step(`全部完成：${runInfo.artifacts.video}（${renderResult.durationSeconds}s）`);
    return {
      ok: true,
      status: "completed",
      runDir: outDir,
      title: storyboard.title,
      durationSeconds: renderResult.durationSeconds,
      width: renderResult.width,
      height: renderResult.height,
      fps: renderResult.fps,
      artifacts: {
        video: delivery.video,
        cover: delivery.cover,
        contactSheet: delivery.contactSheet,
        subtitles: delivery.subtitles,
        manifest: delivery.manifest,
        acceptance: delivery.acceptance,
        deliveryNotes: delivery.deliveryNotes,
        acceptanceChecklist: delivery.acceptanceChecklist,
        storyboard: path.join(outDir, "storyboard.json"),
        audio: path.join(outDir, "audio", "tts-manifest.json"),
        project: path.join(projectDir, "index.html"),
        check: path.join(outDir, "checks", "check.json"),
        snapshots: path.join(outDir, "snapshots"),
      },
      tts: { provider: tts.provider, voice: tts.voice, model: tts.model || "", totalSeconds: tts.totalSeconds, estimatedTotalSeconds: estimatedTotal, paceAdjustment: tts.paceAdjustment || null },
      plan: runInfo.plan,
      check: runInfo.check,
      acceptance: runInfo.acceptance,
      render: { quality: renderResult.quality, bytes: renderResult.bytes, renderSeconds: renderResult.renderSeconds, videoCodec: renderResult.videoCodec, audioCodec: renderResult.audioCodec },
      warnings,
      steps: stepList,
    };
  } catch (error) {
    runInfo.status = "failed";
    runInfo.finishedAt = new Date().toISOString();
    runInfo.currentStep = null;
    runInfo.error = errorInfo(error, redactor);
    saveState();
    logger.error(`运行失败（${runInfo.error.code}）：${runInfo.error.message}`);
    throw error;
  }
}
