import fs from "node:fs";
import path from "node:path";
import { appPath } from "./paths.mjs";
import { runCommand, tail } from "./exec.mjs";
import { ensureDir, writeJson, readJson } from "./utils.mjs";
import { buildChildEnv } from "./config.mjs";
import { requestJson, downloadFile, HttpError } from "./http.mjs";
import { AppError, ProviderError } from "./errors.mjs";

export const LOCAL_VOICES = [
  { id: "zf_xiaobei", label: "小北 · 女声（默认）" },
  { id: "zf_xiaoni", label: "小妮 · 女声" },
  { id: "zf_xiaoxiao", label: "晓晓 · 女声" },
  { id: "zf_xiaoyi", label: "小艺 · 女声" },
  { id: "zm_yunjian", label: "云健 · 男声" },
  { id: "zm_yunxi", label: "云希 · 男声" },
  { id: "zm_yunxia", label: "云夏 · 男声" },
  { id: "zm_yunyang", label: "云扬 · 男声" },
];
export const LOCAL_VOICE_IDS = new Set(LOCAL_VOICES.map((v) => v.id));

export const BAILIAN_VOICES = [
  { id: "Cherry", label: "Cherry · 女声（默认）" },
  { id: "Serena", label: "Serena · 女声" },
  { id: "Ethan", label: "Ethan · 男声" },
  { id: "Chelsie", label: "Chelsie · 女声" },
];

export const DEFAULT_BAILIAN_TTS_URL = "https://dashscope.aliyuncs.com/api/v1/services/aigc/multimodal-generation/generation";
export const DEFAULT_BAILIAN_TTS_MODEL = "qwen3-tts-flash";

export function ttsInfo(env = process.env) {
  return {
    defaultProvider: "auto",
    providers: {
      local: { available: true, engine: "kokoro-onnx", needsKey: false, voices: LOCAL_VOICES },
      bailian: {
        available: Boolean(String(env.DASHSCOPE_API_KEY || "").trim()),
        engine: "qwen3-tts-flash",
        needsKey: true,
        envNames: ["DASHSCOPE_API_KEY"],
        voices: BAILIAN_VOICES,
      },
    },
  };
}

/** ffprobe an audio file. */
export async function probeAudio(file, runtime, { timeoutMs = 30000 } = {}) {
  if (!fs.existsSync(file)) throw new AppError(`audio file not found: ${path.basename(file)}`, { code: "AUDIO_NOT_FOUND", stage: "tts" });
  const res = await runCommand({
    cmd: runtime.ffprobe,
    args: ["-v", "error", "-print_format", "json", "-show_entries", "format=duration,size,format_name,bit_rate:stream=codec_name,sample_rate,channels,channel_layout", file],
    cwd: path.dirname(file),
    env: process.env,
    label: "ffprobe",
    timeoutMs,
  });
  if (res.code !== 0) {
    throw new AppError(`ffprobe could not read ${path.basename(file)}: ${tail(res.stderr || res.stdout, 300)}`, { code: "AUDIO_PROBE_FAILED", stage: "tts" });
  }
  let parsed;
  try {
    parsed = JSON.parse(res.stdout);
  } catch {
    throw new AppError(`ffprobe returned unreadable output for ${path.basename(file)}`, { code: "AUDIO_PROBE_FAILED", stage: "tts" });
  }
  const stream = Array.isArray(parsed.streams) ? parsed.streams[0] || {} : {};
  const format = parsed.format || {};
  const duration = Number(format.duration);
  const sampleRate = Number(stream.sample_rate) || 0;
  return {
    durationSeconds: Number.isFinite(duration) && duration > 0 ? Math.round(duration * 10000) / 10000 : 0,
    sampleRate,
    channels: Number(stream.channels) || 0,
    channelLayout: stream.channel_layout || "",
    codec: stream.codec_name || "",
    formatName: format.format_name || "",
    bitRate: Number(format.bit_rate) || 0,
    bytes: Number(format.size) || fs.statSync(file).size,
  };
}

function audioExtensionFromBuffer(buffer, contentType = "", url = "") {
  const head = buffer.subarray(0, 12);
  if (head.subarray(0, 4).toString("ascii") === "RIFF" && head.subarray(8, 12).toString("ascii") === "WAVE") return ".wav";
  if (head.subarray(0, 4).toString("ascii") === "OggS") return ".ogg";
  if (head.subarray(4, 8).toString("ascii") === "ftyp") return ".m4a";
  if (head.subarray(0, 3).toString("ascii") === "ID3" || (head[0] === 0xff && (head[1] & 0xe0) === 0xe0)) return ".mp3";
  if (/wav/i.test(contentType)) return ".wav";
  if (/mpeg|mp3/i.test(contentType)) return ".mp3";
  if (/ogg/i.test(contentType)) return ".ogg";
  try {
    const ext = path.extname(new URL(url).pathname).toLowerCase();
    if ([".wav", ".mp3", ".ogg", ".m4a", ".flac"].includes(ext)) return ext;
  } catch {}
  return ".mp3";
}

function stageProviderError(error, { provider, model, voice, label }) {
  if (error instanceof ProviderError) return error;
  const status = Number(error?.status) || 0;
  let code = error?.code || "PROVIDER_ERROR";
  if (status === 401 || status === 403) code = "AUTH_ERROR";
  else if (status === 429) code = "RATE_LIMIT";
  else if (status >= 500) code = "UPSTREAM_5XX";
  const hint =
    status === 401 || status === 403
      ? "（请检查 DASHSCOPE_API_KEY 是否有效，以及百炼工作空间是否开通 qwen3-tts-flash 的调用权限）"
      : status === 429
        ? "（请求过于频繁或额度不足）"
        : "";
  return new ProviderError(`${label}: ${error?.message || String(error)}${hint}`, {
    provider,
    code,
    status,
    retryable: Boolean(error?.retryable),
    details: { model, voice },
    cause: error,
  });
}

/** Local Kokoro synthesis. No network and no API key needed. */
export async function synthesizeLocal({ storyboard, outDir, runtime, env = process.env, voice = "zf_xiaobei", speed = 1.02, logger, redactor, timeoutMs = 20 * 60 * 1000 } = {}) {
  const beats = storyboard?.beats || [];
  if (!beats.length) throw new AppError("没有可配音的镜头", { code: "STORYBOARD_INVALID", stage: "tts" });
  if (!runtime?.python || !runtime?.model || !runtime?.voices) {
    throw new ProviderError(`本地语音环境不完整：${runtime?.missing?.join(", ") || "缺少 Python 或 Kokoro 模型"}。请在项目目录安装依赖并下载模型（见 README）。`, {
      provider: "kokoro-local",
      code: "LOCAL_TTS_NOT_READY",
    });
  }
  ensureDir(outDir);
  const pad2 = (n) => String(n).padStart(2, "0");
  const jobs = beats.map((beat, i) => ({ id: `beat-${pad2(i + 1)}`, text: beat.narration }));
  const inputPath = path.join(outDir, "kokoro-input.json");
  const manifestPath = path.join(outDir, "kokoro-manifest.json");
  writeJson(inputPath, { voice, speed, segments: jobs });
  const childEnv = buildChildEnv(runtime, env);
  childEnv.PYTHONUTF8 = "1";
  childEnv.PYTHONIOENCODING = "utf-8";
  logger?.step?.(`本地配音：Kokoro ${voice}，${beats.length} 个镜头…`);
  const res = await runCommand({
    cmd: runtime.python,
    args: [
      appPath("python", "tts_kokoro.py"),
      "--jobs",
      inputPath,
      "--out-dir",
      outDir,
      "--manifest",
      manifestPath,
      "--model",
      runtime.model,
      "--voices",
      runtime.voices,
      "--voice",
      voice,
      "--speed",
      String(speed),
    ],
    cwd: runtime.appRoot || path.dirname(appPath("src")),
    env: childEnv,
    redactor,
    logFile: path.join(outDir, "tts-local.log"),
    label: "tts-local",
    timeoutMs,
  });
  if (res.code !== 0) {
    const detail = tail(redactor ? redactor(res.stderr || res.stdout || "") : res.stderr || res.stdout || "", 900);
    const hint =
      /DLL load failed|onnxruntime/i.test(detail)
        ? "（onnxruntime 需要 VC 运行库，见 README 的 Windows 注意事项）"
        : /No module named|ModuleNotFoundError/i.test(detail)
          ? "（请运行 README 中的本地语音依赖安装命令）"
          : /model|voices/i.test(detail) && /not found|missing|No such file/i.test(detail)
            ? "（请检查 models/kokoro 下的模型与音色文件）"
            : "";
    throw new ProviderError(`本地 Kokoro 配音失败（退出码 ${res.code ?? "?"}）${hint}：${detail}`, {
      provider: "kokoro-local",
      code: "LOCAL_TTS_FAILED",
      details: { exitCode: res.code, voice, speed },
    });
  }
  if (!fs.existsSync(manifestPath)) {
    throw new ProviderError("本地 Kokoro 配音结束，但没有找到 tts 清单（kokoro-manifest.json）", { provider: "kokoro-local", code: "LOCAL_TTS_NO_MANIFEST" });
  }
  const manifest = readJson(manifestPath);
  const records = manifest.segments || [];
  if (records.length !== beats.length) {
    throw new ProviderError(`本地配音返回 ${records.length} 段音频，与 ${beats.length} 个镜头不一致`, { provider: "kokoro-local", code: "TTS_SEGMENT_MISMATCH" });
  }
  const segments = [];
  for (let i = 0; i < beats.length; i += 1) {
    const record = records[i];
    const filePath = path.join(outDir, record.file);
    if (!fs.existsSync(filePath) || fs.statSync(filePath).size <= 0) {
      throw new ProviderError(`配音文件缺失或为空：${record.file}`, { provider: "kokoro-local", code: "TTS_FILE_MISSING" });
    }
    const duration = Number(record.durationSeconds) || 0;
    if (!duration) throw new ProviderError(`配音文件时长无效：${record.file}`, { provider: "kokoro-local", code: "TTS_DURATION_INVALID" });
    segments.push({
      index: i + 1,
      id: `beat-${pad2(i + 1)}`,
      text: beats[i].narration,
      file: record.file,
      durationSeconds: Math.round(duration * 10000) / 10000,
      samples: Number(record.samples) || 0,
      sampleRate: Number(record.sampleRate) || 0,
      provider: "kokoro-local",
      voice: record.voice || voice,
      speed: Number(record.speed) || Number(speed),
      charCount: [...String(beats[i].narration)].length,
    });
    logger?.info?.(`配音 ${i + 1}/${beats.length}：${record.durationSeconds}s · ${record.file}`);
  }
  const result = {
    provider: "kokoro-local",
    engine: "kokoro-onnx",
    voice,
    model: "kokoro-v1.0",
    speed: Number(speed),
    sampleRate: Number(manifest.sampleRate) || 0,
    totalSeconds: Math.round(segments.reduce((sum, s) => sum + s.durationSeconds, 0) * 10000) / 10000,
    segments,
    warnings: [],
    generatedAt: new Date().toISOString(),
  };
  writeJson(path.join(outDir, "tts-manifest.json"), result);
  logger?.info?.(`本地配音完成：${segments.length} 段，共 ${result.totalSeconds}s`);
  return result;
}

/** Aliyun Bailian Qwen TTS synthesis. Requires DASHSCOPE_API_KEY in the environment. */
export async function synthesizeBailian({ storyboard, outDir, runtime, env = process.env, voice = "Cherry", model = DEFAULT_BAILIAN_TTS_MODEL, baseUrl = "", timeoutMs = 90000, retries = 2, logger } = {}) {
  const beats = storyboard?.beats || [];
  if (!beats.length) throw new AppError("没有可配音的镜头", { code: "STORYBOARD_INVALID", stage: "tts" });
  const apiKey = String(env.DASHSCOPE_API_KEY || "").trim();
  if (!apiKey) {
    throw new ProviderError("百炼语音需要 DASHSCOPE_API_KEY。请在 .env 中设置，或使用 --tts local 走本地 Kokoro。", {
      provider: "bailian",
      code: "MISSING_API_KEY",
      details: { envNames: ["DASHSCOPE_API_KEY"] },
    });
  }
  const url = String(baseUrl || env.DASHSCOPE_TTS_URL || DEFAULT_BAILIAN_TTS_URL).trim();
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "https:") throw new Error("must use https");
  } catch {
    throw new ProviderError("百炼 TTS 地址无效（DASHSCOPE_TTS_URL 必须是 https 地址）", { provider: "bailian", code: "BAD_ENDPOINT" });
  }
  ensureDir(outDir);
  const pad2 = (n) => String(n).padStart(2, "0");
  const segments = [];
  logger?.step?.(`百炼配音：${model} · ${voice} · ${beats.length} 个镜头…`);

  for (let i = 0; i < beats.length; i += 1) {
    const id = `beat-${pad2(i + 1)}`;
    const text = beats[i].narration;
    let response;
    try {
      response = await requestJson(url, {
        method: "POST",
        headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
        body: { model, input: { text, voice, language_type: "Chinese" } },
        timeoutMs,
        retries,
        logger,
        label: `tts-bailian[${id}]`,
      });
    } catch (error) {
      throw stageProviderError(error, { provider: "bailian", model, voice, label: `百炼语音合成第 ${i + 1} 镜失败` });
    }
    const data = response.data;
    const audio = data?.output?.audio || {};
    let audioBuffer = null;
    let candidateUrl = "";
    if (typeof audio.url === "string" && /^https?:\/\//i.test(audio.url)) {
      candidateUrl = audio.url;
      try {
        const tmpPath = path.join(outDir, `${id}.download`);
        const downloaded = await downloadFile(candidateUrl, tmpPath, { headers: {}, timeoutMs, retries, label: `tts-audio[${id}]` });
        audioBuffer = fs.readFileSync(tmpPath);
        fs.rmSync(tmpPath, { force: true });
        const ext = audioExtensionFromBuffer(audioBuffer, downloaded.contentType, candidateUrl);
        fs.writeFileSync(path.join(outDir, `${id}${ext}`), audioBuffer);
      } catch (error) {
        throw stageProviderError(error, { provider: "bailian", model, voice, label: `百炼语音音频下载第 ${i + 1} 镜失败` });
      }
    } else if (typeof audio.data === "string" && audio.data.length > 0) {
      audioBuffer = Buffer.from(audio.data, "base64");
      const ext = audioExtensionFromBuffer(audioBuffer);
      fs.writeFileSync(path.join(outDir, `${id}${ext}`), audioBuffer);
    }
    if (!audioBuffer || !audioBuffer.length) {
      throw new ProviderError(`百炼语音第 ${i + 1} 镜没有返回音频（缺少 output.audio.url/data）`, {
        provider: "bailian",
        code: "EMPTY_AUDIO_RESPONSE",
        details: { requestId: response.requestId || "", keys: Object.keys(data?.output || {}) },
      });
    }
    // Find the file just written for this beat (extension may be .wav/.mp3/...).
    const file = fs
      .readdirSync(outDir)
      .find((name) => name.startsWith(`${id}.`) && [".wav", ".mp3", ".ogg", ".m4a", ".flac"].includes(path.extname(name).toLowerCase()) && !name.endsWith(".part"));
    if (!file) throw new ProviderError(`百炼语音第 ${i + 1} 镜音频保存失败`, { provider: "bailian", code: "AUDIO_SAVE_FAILED" });
    if (!runtime?.ffprobe) {
      throw new ProviderError("缺少 ffprobe，无法检查百炼返回的音频时长", { provider: "bailian", code: "FFPROBE_MISSING" });
    }
    const probed = await probeAudio(path.join(outDir, file), runtime);
    const duration = probed.durationSeconds;
    if (!duration) throw new ProviderError(`百炼语音第 ${i + 1} 镜音频时长无效`, { provider: "bailian", code: "TTS_DURATION_INVALID" });
    segments.push({
      index: i + 1,
      id,
      text,
      file,
      durationSeconds: duration,
      samples: probed.sampleRate ? Math.round(duration * probed.sampleRate) : 0,
      sampleRate: probed.sampleRate,
      channels: probed.channels,
      codec: probed.codec,
      provider: "bailian",
      voice,
      model,
      speed: 1,
      requestId: response.requestId || "",
      charCount: [...String(text)].length,
    });
    logger?.info?.(`配音 ${i + 1}/${beats.length}：${duration}s · ${file}`);
  }
  const result = {
    provider: "bailian",
    engine: "qwen-tts",
    voice,
    model,
    speed: 1,
    totalSeconds: Math.round(segments.reduce((sum, s) => sum + s.durationSeconds, 0) * 10000) / 10000,
    segments,
    warnings: [],
    generatedAt: new Date().toISOString(),
  };
  writeJson(path.join(outDir, "tts-manifest.json"), result);
  logger?.info?.(`百炼配音完成：${segments.length} 段，共 ${result.totalSeconds}s`);
  return result;
}

/**
 * High-level TTS entry. `provider`: auto | local | bailian.
 * auto = use Bailian when DASHSCOPE_API_KEY is present, falling back to local
 * Kokoro if the remote call fails; without a key it goes straight to local.
 */
export async function synthesizeSpeech({ storyboard, outDir, runtime, provider = "auto", voice = "", speed = 1.02, model = "", env = process.env, logger, redactor, timeoutMs = 90000, retries = 2 } = {}) {
  const wanted = String(provider || "auto").toLowerCase();
  if (!["auto", "local", "bailian"].includes(wanted)) {
    throw new AppError(`未知的 TTS 提供方 "${provider}"，可选 auto / local / bailian`, { code: "BAD_TTS_PROVIDER", stage: "tts" });
  }
  const hasKey = Boolean(String(env.DASHSCOPE_API_KEY || "").trim());
  const chosen = wanted === "auto" ? (hasKey ? "bailian" : "local") : wanted;
  const warnings = [];
  if (chosen === "bailian") {
    try {
      const result = await synthesizeBailian({
        storyboard,
        outDir,
        runtime,
        env,
        voice: voice || "Cherry",
        model: model || DEFAULT_BAILIAN_TTS_MODEL,
        timeoutMs,
        retries,
        logger,
      });
      writeJson(path.join(outDir, "tts-manifest.json"), result);
      return result;
    } catch (error) {
      if (wanted === "bailian") throw error;
      const note = `百炼语音不可用，已自动回退本地 Kokoro：${error?.message || String(error)}`;
      warnings.push(note);
      logger?.warn(note);
    }
  }
  const localVoice = LOCAL_VOICE_IDS.has(voice) ? voice : "zf_xiaobei";
  let result;
  try {
    result = await synthesizeLocal({ storyboard, outDir, runtime, env, voice: localVoice, speed, logger, redactor });
  } catch (error) {
    if (warnings.length) {
      if (error instanceof ProviderError) error.message = `${warnings[0]}；本地回退也失败：${error.message}`;
    }
    throw error;
  }
  result.warnings = [...warnings, ...(result.warnings || [])];
  writeJson(path.join(outDir, "tts-manifest.json"), result);
  return result;
}

export function isRetryableHttp(error) {
  return error instanceof HttpError && error.retryable;
}
