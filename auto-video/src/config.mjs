import fs from "node:fs";
import path from "node:path";
import { APP_ROOT, appPath, workspacePath } from "./paths.mjs";
import { findFirstExisting } from "./utils.mjs";

/**
 * Resolve tools and paths. The app was built inside E:\AI-system next to the
 * installed HyperFrames CLI and the local ffmpeg/ffprobe pair, so those are the
 * preferred defaults. Every important path can be overridden by environment
 * variable.
 *
 * Verified local fallback paths (used only when the matching env override is
 * absent; no PATH-wide scanning is performed):
 *   ffmpeg   E:\AI-system\bin\ffmpeg.exe
 *   ffprobe  E:\AI-system\bin\ffprobe.exe
 *   browser  C:\Program Files\Google\Chrome\Application\chrome.exe
 *            (then Edge under "C:\Program Files (x86)\Microsoft\Edge\Application")
 * Configure another machine with AUTO_VIDEO_FFMPEG, AUTO_VIDEO_FFPROBE and
 * AUTO_VIDEO_BROWSER (or the HYPERFRAMES_* equivalents) instead of editing this
 * function.
 */
export function resolveRuntime() {
  const ffmpegCandidates = [
    process.env.AUTO_VIDEO_FFMPEG,
    process.env.HYPERFRAMES_FFMPEG_PATH,
    workspacePath("bin", "ffmpeg.exe"),
    "ffmpeg",
  ];
  const ffprobeCandidates = [
    process.env.AUTO_VIDEO_FFPROBE,
    process.env.HYPERFRAMES_FFPROBE_PATH,
    workspacePath("bin", "ffprobe.exe"),
    "ffprobe",
  ];
  const hyperframesCandidates = [
    process.env.AUTO_VIDEO_HYPERFRAMES_CLI,
    process.env.HYPERFRAMES_CLI,
    workspacePath("node_modules", "hyperframes", "bin", "hyperframes.mjs"),
  ];
  const pythonCandidates = [
    process.env.AUTO_VIDEO_PYTHON,
    appPath(".venv", "Scripts", "python.exe"),
    appPath(".venv", "bin", "python"),
    "python",
  ];
  const modelCandidates = [
    process.env.AUTO_VIDEO_KOKORO_MODEL,
    appPath("models", "kokoro", "kokoro-v1.0.onnx"),
  ];
  const voicesCandidates = [
    process.env.AUTO_VIDEO_KOKORO_VOICES,
    appPath("models", "kokoro", "voices-v1.0.bin"),
  ];
  // HyperFrames renders with a real Chrome/Chromium build. Prefer an explicit
  // override, then the usual Windows install locations for Chrome/Edge. These
  // are static fallback paths only; the app does not launch a browser search.
  const browserCandidates = [
    process.env.AUTO_VIDEO_BROWSER,
    process.env.HYPERFRAMES_BROWSER_PATH,
    process.env.CHROME_PATH,
    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
    process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, "Google", "Chrome", "Application", "chrome.exe") : null,
    "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
    "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
  ];

  const ffmpeg = findFirstExisting(ffmpegCandidates, null);
  const ffprobe = findFirstExisting(ffprobeCandidates, null);
  const hyperframes = findFirstExisting(hyperframesCandidates, null);
  const python = findFirstExisting(pythonCandidates, null);
  const model = findFirstExisting(modelCandidates, null);
  const voices = findFirstExisting(voicesCandidates, null);
  const browser = findFirstExisting(browserCandidates, null);

  return {
    appRoot: APP_ROOT,
    ffmpeg,
    ffprobe,
    hyperframes,
    python,
    model,
    voices,
    browser,
    pythonPathDir: appPath("python"),
    hasFfmpeg: Boolean(ffmpeg),
    hasFfprobe: Boolean(ffprobe),
    hasHyperframes: Boolean(hyperframes),
    hasPython: Boolean(python),
    hasModel: Boolean(model),
    hasVoices: Boolean(voices),
    hasBrowser: Boolean(browser),
  };
}

/** Build the environment for child processes without mutating process.env. */
export function buildChildEnv(runtime, base = process.env) {
  const env = { ...base };
  const pathKey = Object.keys(env).find((key) => key.toLowerCase() === "path") || "Path";
  const extraPath = [];
  for (const file of [runtime.ffmpeg, runtime.ffprobe, runtime.python]) {
    if (file && path.isAbsolute(file)) extraPath.push(path.dirname(file));
  }
  extraPath.push(path.dirname(process.execPath), workspacePath("bin"));
  const existing = env[pathKey] || "";
  const seen = new Set(existing.split(";").map((part) => part.toLowerCase()));
  const additions = extraPath.filter((dir) => dir && !seen.has(dir.toLowerCase()));
  env[pathKey] = [...additions, existing].filter(Boolean).join(";");

  if (runtime.ffmpeg && path.isAbsolute(runtime.ffmpeg)) env.HYPERFRAMES_FFMPEG_PATH = runtime.ffmpeg;
  if (runtime.ffprobe && path.isAbsolute(runtime.ffprobe)) env.HYPERFRAMES_FFPROBE_PATH = runtime.ffprobe;
  if (runtime.python) env.HYPERFRAMES_PYTHON = runtime.python;
  if (runtime.browser && path.isAbsolute(runtime.browser)) env.HYPERFRAMES_BROWSER_PATH = runtime.browser;

  env.PYTHONPATH = [runtime.pythonPathDir, existingPythonPath(env)].filter(Boolean).join(path.delimiter);
  env.PYTHONIOENCODING = "utf-8";
  env.PYTHONUTF8 = "1";
  env.HF_HUB_DISABLE_TELEMETRY = "1";
  return env;
}

function existingPythonPath(env) {
  const key = Object.keys(env).find((name) => name.toUpperCase() === "PYTHONPATH");
  return key ? env[key] : "";
}

export function missingRuntime(runtime) {
  const missing = [];
  if (!runtime.hasFfmpeg) missing.push("ffmpeg");
  if (!runtime.hasFfprobe) missing.push("ffprobe");
  if (!runtime.hasHyperframes) missing.push("HyperFrames CLI");
  if (!runtime.hasBrowser) missing.push("Chrome/Edge（渲染浏览器）");
  return missing;
}

export function runtimeReport(runtime) {
  return {
    appRoot: runtime.appRoot,
    ffmpeg: runtime.ffmpeg,
    ffprobe: runtime.ffprobe,
    hyperframes: runtime.hyperframes,
    python: runtime.python,
    browser: runtime.browser,
    kokoroModel: runtime.model,
    kokoroVoices: runtime.voices,
    checks: {
      ffmpeg: runtime.hasFfmpeg,
      ffprobe: runtime.hasFfprobe,
      hyperframes: runtime.hasHyperframes,
      python: runtime.hasPython,
      kokoroModel: runtime.hasModel,
      kokoroVoices: runtime.hasVoices,
      browser: runtime.hasBrowser,
      modelBytes: runtime.hasModel ? fs.statSync(runtime.model).size : 0,
      voicesBytes: runtime.hasVoices ? fs.statSync(runtime.voices).size : 0,
    },
  };
}
