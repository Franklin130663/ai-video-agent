#!/usr/bin/env node
/**
 * hf-run.mjs — 经 hyperframes/plugin-cli.mjs 的 `--script` 通道调用本地 HyperFrames CLI。
 *
 * 为什么要它：本机没有 npm / npx-cli.js，直接 `node .agents/skills/hyperframes/scripts/plugin-cli.mjs check`
 * 会在 plugin-cli 查找 npx-cli.js 时失败；而 `plugin-cli.mjs --script <本文件> <args...>` 是 plugin-cli
 * 官方提供的免 npx 通道。本脚本只做三件事：定位本地已安装的 CLI、补齐 ffmpeg/ffprobe 兜底环境变量、
 * 以继承 stdio 的方式转交所有参数和退出码。它不访问网络、不读取任何密钥。
 *
 * 用法（在 HyperFrames 工程目录下，例如 E:\AI-system\video67）：
 *   node ..\.agents\skills\hyperframes\scripts\plugin-cli.mjs ^
 *        --script ..\.agents\skills\short-video-production\scripts\hf-run.mjs check --json
 *
 * 等价直跑（plugin 的 --script 通道不可用时的兜底，仍然不经过 npx）：
 *   node E:\AI-system\node_modules\hyperframes\bin\hyperframes.mjs check --json
 *
 * 可选环境变量：
 *   SHORTVIDEO_HYPERFRAMES_CLI  显式指定 hyperframes.mjs 的绝对路径
 *   HYPERFRAMES_ROOT            覆盖工作区根（默认按本文件位置向上 4 级推导）
 */
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, isAbsolute, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = process.env.HYPERFRAMES_ROOT
  ? resolve(process.env.HYPERFRAMES_ROOT)
  : resolve(here, "..", "..", "..", ".."); // .agents/skills/short-video-production/scripts -> 工作区根

const candidates = [
  process.env.SHORTVIDEO_HYPERFRAMES_CLI,
  resolve(root, "node_modules", "hyperframes", "bin", "hyperframes.mjs"),
].filter(Boolean);

const cli = candidates.find((p) => existsSync(p));
if (!cli) {
  console.error(
    "[hf-run] 找不到本地 HyperFrames CLI。已查找：\n  " +
      candidates.join("\n  ") +
      "\n请确认工作区已安装 hyperframes（本机：E:\\AI-system\\node_modules\\hyperframes），" +
      "或设置 SHORTVIDEO_HYPERFRAMES_CLI 指向 bin/hyperframes.mjs。",
  );
  process.exit(127);
}

const env = { ...process.env };
const binDir = resolve(root, "bin");
const ffmpeg = resolve(binDir, "ffmpeg.exe");
const ffprobe = resolve(binDir, "ffprobe.exe");
if (!env.HYPERFRAMES_FFMPEG_PATH && existsSync(ffmpeg)) env.HYPERFRAMES_FFMPEG_PATH = ffmpeg;
if (!env.HYPERFRAMES_FFPROBE_PATH && existsSync(ffprobe)) env.HYPERFRAMES_FFPROBE_PATH = ffprobe;
if (existsSync(binDir)) {
  const pathKey = Object.keys(env).find((k) => k.toLowerCase() === "path") || "Path";
  const current = env[pathKey] || "";
  if (!current.toLowerCase().split(";").includes(binDir.toLowerCase())) {
    env[pathKey] = current ? `${current};${binDir}` : binDir;
  }
}

const cliArgs = process.argv.slice(2);
if (cliArgs.length === 0) {
  console.error("[hf-run] 未提供 CLI 参数，例如：check --json / snapshot --at 1,3 / render -o out.mp4 --quality delivery");
  process.exit(2);
}

const result = spawnSync(process.execPath, [isAbsolute(cli) ? cli : resolve(cli), ...cliArgs], {
  cwd: process.cwd(),
  env,
  stdio: "inherit",
  windowsHide: true,
});

if (result.error) {
  console.error(`[hf-run] 启动失败：${result.error.message}`);
  process.exit(1);
}
process.exit(result.status ?? 1);
