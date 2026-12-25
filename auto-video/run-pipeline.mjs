#!/usr/bin/env node
/**
 * auto-video — 素材进，成片出。
 * 方案二：确定性生产管线；方案一（AI 自主创作）通过开源的 llm 适配预留接入。
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { runPipeline } from "./src/pipeline.mjs";
import { parseArgs, flagString, flagBool } from "./src/utils.mjs";
import { AppError, errorInfo } from "./src/errors.mjs";
import { createRedactor } from "./src/redact.mjs";
import { loadDotEnv, getSecret } from "./src/env.mjs";
import { resolveRuntime, runtimeReport } from "./src/config.mjs";
import { ttsInfo, LOCAL_VOICES, BAILIAN_VOICES } from "./src/tts.mjs";
import { redactObject } from "./src/redact.mjs";

const APP_ROOT = path.dirname(fileURLToPath(import.meta.url));
const VERSION = "0.1.0";

const HELP = `auto-video ${VERSION} — 把素材变成可直接发布的竖屏讲解短视频

用法
  node run-pipeline.mjs --materials <文件或目录> [选项]
  node run-pipeline.mjs --storyboard <分镜 JSON> [选项]
  node run-pipeline.mjs --materialsText "口播文案……" [选项]
  node run-pipeline.mjs --doctor
  node run-pipeline.mjs --list-voices

输入（至少一种；--materials 可与另两项叠加）
  --materials <路径>       素材文件或目录（支持 .md .txt .json .srt .vtt .csv；
                           图片/视频/PDF 只会被列出，不做识别）
  --materialsText <文本>   直接提供素材正文
  --title <标题>           覆盖生成的分集标题
  --keywords <词1,词2,词3> 指定 3 个关键词（用来压住核心概念）
  --series <栏目名>        默认“一分钟讲明白”
  --episode <期号>         如 EP.01
  --requirements <要求>    额外创作要求（给 LLM 规划器）
  --storyboard <路径>      跳过分镜生成，用你自己的分镜 JSON
  --duration <秒>          目标时长，默认 45（30–45 为默认成片目标区间）
  --name <slug>            成片文件名（ASCII 字母数字下划线连字符），默认 video
  --out <目录>             输出目录；默认 auto-video/projects/run-<时间戳>
  --force                  允许覆盖本工具之前生成过的输出目录（含 run.json 才可覆盖）

分镜与配音
  --llm <auto|local|bailian>    分镜规划器，默认 auto（有 DASHSCOPE_API_KEY 用百炼 qwen-plus，否则本地规则）
  --llmModel <模型>             默认 qwen-plus
  --llmTimeoutMs <毫秒>         默认 90000
  --tts <auto|local|bailian>    配音，默认 auto（有 key 先百炼 qwen3-tts-flash，失败回退本地 Kokoro）
  --ttsModel <模型>             默认 qwen3-tts-flash
  --voice <音色>                本地默认 zf_xiaobei；百炼默认 Cherry
  --speed <0.6–1.6>             本地语速倍率，默认 1.02
  --ttsTimeoutMs <毫秒>         默认 90000

渲染
  --quality <draft|looks|delivery|standard|high>  默认 delivery
  --no-render              只生成分镜、配音、HyperFrames 工程并通过 check（不调用浏览器渲染）
  --quiet                  不打印过程日志（错误与最终摘要仍打印）
  --json                   机器可读：stdout 只输出一个 JSON 结果对象
  --doctor                 检查 ffmpeg/ffprobe/HyperFrames/Python/Kokoro/密钥（不打印密钥）
  --list-voices            列出本地与百炼可用音色
  --version                版本号
  --help                   本帮助

环境变量
  DASHSCOPE_API_KEY        百炼（通义千问 / Qwen TTS）密钥；仅从环境或 auto-video/.env 读取，绝不写入输出
  AUTO_VIDEO_FFMPEG / AUTO_VIDEO_FFPROBE / AUTO_VIDEO_HYPERFRAMES_CLI / AUTO_VIDEO_PYTHON
  AUTO_VIDEO_KOKORO_MODEL / AUTO_VIDEO_KOKORO_VOICES
  AUTO_VIDEO_LLM_BASE_URL / AUTO_VIDEO_LLM_MODEL / AUTO_VIDEO_TTS_BASE_URL / AUTO_VIDEO_TTS_MODEL

输出（<out>/）
  final/<name>.mp4        成片（1080×1920 / 30fps / H.264 + AAC）
  final/cover.jpg         封面（首镜中点）
  final/contact-sheet.jpg 六宫格预览（每镜中点，从成片抽帧）
  final/subtitles.srt     字幕（基于实际口播时间轴）
  final/storyboard.json   本集分镜
  final/manifest.json     交付清单
  run.json / logs / audio / checks / snapshots / project / inputs

示例
  node run-pipeline.mjs --materials samples/minimal/materials/brief.md --out projects/demo --name minimal-sample
  node run-pipeline.mjs --materials samples/minimal/materials/brief.md --no-render --out projects/preview
`;

function printVoices(json) {
  const local = LOCAL_VOICES.map((v) => ({ id: v.id, label: v.label, provider: "kokoro-local" }));
  const bailian = BAILIAN_VOICES.map((v) => ({ id: v.id, label: v.label, provider: "bailian" }));
  if (json) {
    process.stdout.write(`${JSON.stringify({ local, bailian }, null, 2)}\n`);
    return;
  }
  console.log("本地 Kokoro 音色：");
  for (const v of LOCAL_VOICES) console.log(`  ${v.id.padEnd(12)} ${v.label}`);
  console.log("\n百炼 Qwen TTS 音色：");
  for (const v of BAILIAN_VOICES) console.log(`  ${v.id.padEnd(12)} ${v.label}`);
}

function printDoctor(json) {
  const rt = resolveRuntime();
  const info = redactObject(
    {
      version: VERSION,
      node: process.version,
      platform: process.platform,
      arch: process.arch,
      runtime: runtimeReport(rt),
      providerState: {
        dashscope: getSecret("DASHSCOPE_API_KEY").configured ? "已配置（值不显示）" : "未配置（使用本地 Kokoro 与本地分镜）",
      },
      llm: {
        model: process.env.AUTO_VIDEO_LLM_MODEL || "qwen-plus",
        baseUrl: process.env.AUTO_VIDEO_LLM_BASE_URL || "https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions",
      },
      tts: ttsInfo(process.env),
    },
    createRedactor([process.env.DASHSCOPE_API_KEY]),
  );
  if (json) {
    process.stdout.write(`${JSON.stringify(info, null, 2)}\n`);
  } else {
    console.log(`auto-video ${VERSION} 环境自检`);
    console.log(`  Node        ${process.version} (${process.platform}/${process.arch})`);
    console.log(`  ffmpeg      ${rt.ffmpeg || "未找到"}${rt.hasFfmpeg ? "" : "  ← 缺失"}`);
    console.log(`  ffprobe     ${rt.ffprobe || "未找到"}${rt.hasFfprobe ? "" : "  ← 缺失"}`);
    console.log(`  HyperFrames ${rt.hyperframes || "未找到"}${rt.hasHyperframes ? "" : "  ← 缺失"}`);
    console.log(`  浏览器      ${rt.browser || "未找到"}${rt.hasBrowser ? "" : "  ← 缺失（HyperFrames 渲染需要 Chrome/Edge）"}`);
    console.log(`  Python      ${rt.python || "未找到"}${rt.hasPython ? "" : "  ← 缺失（本地 Kokoro 配音不可用）"}`);
    console.log(`  Kokoro 模型 ${rt.model || "未找到"}${rt.hasModel ? ` (${(fs.statSync(rt.model).size / 1048576).toFixed(1)} MB)` : "  ← 缺失"}`);
    console.log(`  音色表      ${rt.voices || "未找到"}${rt.hasVoices ? ` (${(fs.statSync(rt.voices).size / 1048576).toFixed(1)} MB)` : "  ← 缺失"}`);
    console.log(`  百炼密钥    ${info.providerState.dashscope}`);
    console.log(`  分镜模型    ${info.llm.model}`);
    console.log(`  TTS 模型    ${info.tts.providers.bailian.engine}（可用=${info.tts.providers.bailian.available}）/ 本地 ${info.tts.providers.local.engine}（可用=${info.tts.providers.local.available}）`);
  }
  return rt;
}

async function main() {
  loadDotEnv(path.join(APP_ROOT, ".env"));
  const rawArgs = process.argv.slice(2);
  const { flags, positional } = parseArgs(rawArgs);
  const json = flagBool(flags, "json", false);
  const quiet = flagBool(flags, "quiet", false) || json;

  if (flagBool(flags, "version", false)) {
    console.log(VERSION);
    return 0;
  }
  if (flagBool(flags, "help", false) || rawArgs.length === 0) {
    console.log(HELP);
    return rawArgs.length === 0 ? 2 : 0;
  }
  if (flagBool(flags, "list-voices", false)) {
    printVoices(json);
    return 0;
  }
  if (flagBool(flags, "doctor", false)) {
    const rt = printDoctor(json);
    const missing = [];
    if (!rt.hasFfmpeg) missing.push("ffmpeg");
    if (!rt.hasFfprobe) missing.push("ffprobe");
    if (!rt.hasHyperframes) missing.push("HyperFrames CLI");
    if (!rt.hasBrowser) missing.push("Chrome/Edge（渲染浏览器）");
    return missing.length ? 2 : 0;
  }
  if (positional.length) {
    throw new AppError(`无法识别的参数：${positional.join(" ")}。使用 --help 查看用法。`, { code: "BAD_ARGS", stage: "cli" });
  }

  const allowed = new Set([
    "materials", "materialsText", "title", "keywords", "series", "episode", "requirements", "storyboard",
    "duration", "name", "out", "force", "llm", "llmModel", "llmTimeoutMs", "tts", "ttsModel", "voice", "speed",
    "ttsTimeoutMs", "quality", "no-render", "render", "quiet", "json",
  ]);
  const unknown = Object.keys(flags).filter((key) => !allowed.has(key));
  if (unknown.length) {
    throw new AppError(`未知选项：${unknown.map((k) => `--${k}`).join(", ")}。使用 --help 查看用法。`, { code: "BAD_ARGS", stage: "cli" });
  }
  const out = flagString(flags, "out", "");
  if (out === "" && flags.out !== undefined) throw new AppError("--out 需要一个目录路径", { code: "BAD_ARGS", stage: "cli" });

  const options = {
    materials: flagString(flags, "materials", ""),
    materialsText: flagString(flags, "materialsText", ""),
    title: flagString(flags, "title", ""),
    keywords: flagString(flags, "keywords", ""),
    series: flagString(flags, "series", ""),
    episode: flagString(flags, "episode", ""),
    requirements: flagString(flags, "requirements", ""),
    storyboard: flagString(flags, "storyboard", ""),
    duration: flagString(flags, "duration", "45"),
    name: flagString(flags, "name", ""),
    out,
    force: flagBool(flags, "force", false),
    llm: flagString(flags, "llm", "auto"),
    llmModel: flagString(flags, "llmModel", ""),
    llmTimeoutMs: flagString(flags, "llmTimeoutMs", ""),
    tts: flagString(flags, "tts", "auto"),
    ttsModel: flagString(flags, "ttsModel", ""),
    voice: flagString(flags, "voice", ""),
    speed: flagString(flags, "speed", "1.02"),
    ttsTimeoutMs: flagString(flags, "ttsTimeoutMs", ""),
    quality: flagString(flags, "quality", "delivery"),
    noRender: flagBool(flags, "no-render", false) || !flagBool(flags, "render", true),
    quiet,
  };

  if (!options.materials && !options.materialsText && !options.storyboard && !options.title) {
    console.error("缺少输入：请用 --materials、--materialsText、--storyboard 或 --title 至少提供一种。");
    console.error("运行 node run-pipeline.mjs --help 查看完整用法。");
    return 2;
  }

  const result = await runPipeline(options);
  if (json) {
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  } else {
    const lines = [];
    lines.push("");
    if (result.status === "built") {
      lines.push("━━ 构建完成（未渲染）━━");
    } else {
      lines.push("━━ 成片已生成 ━━");
    }
    lines.push(`  标题       ${result.title}`);
    lines.push(`  时长       ${result.durationSeconds}s  ·  ${result.width}×${result.height} @ ${result.fps}fps`);
    lines.push(`  运行目录   ${result.runDir}`);
    for (const [key, value] of Object.entries(result.artifacts)) {
      if (!value || value.endsWith("/")) continue;
      lines.push(`  ${key.padEnd(10)} ${value}`);
    }
    if (result.warnings?.length) {
      lines.push(`  提示 ${result.warnings.length} 条：`);
      for (const w of result.warnings) lines.push(`    · ${w}`);
    }
    lines.push("");
    console.log(lines.join("\n"));
  }
  return 0;
}

main()
  .then((code) => {
    process.exitCode = code;
  })
  .catch((error) => {
    const info = errorInfo(error, createRedactor([process.env.DASHSCOPE_API_KEY]));
    const json = process.argv.includes("--json");
    if (json) {
      process.stdout.write(`${JSON.stringify({ ok: false, error: info }, null, 2)}\n`);
    } else {
      console.error(`\n✗ 运行失败${info.stage ? ` [${info.stage}]` : ""}：${info.message}`);
      if (info.hint) console.error(`  提示：${info.hint}`);
      if (info.code) console.error(`  错误码：${info.code}`);
      if (error?.cause?.message && !String(info.message).includes(String(error.cause.message))) {
        console.error(`  底层原因：${error.cause.message}`);
      }
      if (error?.details?.runDir) console.error(`  运行目录：${error.details.runDir}`);
    }
    process.exitCode = 1;
  });
