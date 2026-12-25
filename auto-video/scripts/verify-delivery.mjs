#!/usr/bin/env node
/**
 * Re-run technical acceptance for an existing auto-video project without
 * re-rendering. Writes <project>/final/acceptance.json and exits 0/1.
 *
 *   node auto-video/scripts/verify-delivery.mjs --out auto-video/projects/minimal-sample
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs, flagString, flagBool } from "../src/utils.mjs";
import { loadDotEnv } from "../src/env.mjs";
import { resolveRuntime, buildChildEnv } from "../src/config.mjs";
import { createRedactor } from "../src/redact.mjs";
import { createLogger } from "../src/logger.mjs";
import { verifyDelivery } from "../src/verify.mjs";
import { errorInfo } from "../src/errors.mjs";

const APP_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const WORKSPACE_ROOT = path.resolve(APP_ROOT, "..");

function resolveOut(value) {
  if (!value) return "";
  for (const base of [process.cwd(), APP_ROOT, WORKSPACE_ROOT]) {
    const candidate = path.resolve(base, value);
    if (fs.existsSync(candidate)) return candidate;
  }
  return path.resolve(value);
}

async function main() {
  loadDotEnv(path.join(APP_ROOT, ".env"));
  const { flags, positional } = parseArgs(process.argv.slice(2));
  const json = flagBool(flags, "json", false);
  if (flagBool(flags, "help", false) || flagBool(flags, "h", false)) {
    console.log("用法：node scripts/verify-delivery.mjs --out <运行目录> [--json]");
    return 0;
  }
  const outArg = flagString(flags, "out", positional[0] || "");
  if (!outArg) {
    console.error("缺少 --out <运行目录>（例如 auto-video/projects/minimal-sample）");
    return 2;
  }
  const outDir = resolveOut(outArg);
  if (!fs.existsSync(path.join(outDir, "run.json"))) {
    console.error(`找不到 ${path.join(outDir, "run.json")}`);
    return 2;
  }
  const runtime = resolveRuntime();
  const childEnv = buildChildEnv(runtime, process.env);
  const redactor = createRedactor([childEnv.DASHSCOPE_API_KEY]);
  const logger = createLogger({ redactor, quiet: json });
  const report = await verifyDelivery({ outDir, runtime, childEnv, redactor, logger });
  if (json) {
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  } else {
    console.log("");
    console.log(`技术验收：${report.ok ? "PASS" : "FAIL"}（${report.checks.filter((c) => c.ok).length}/${report.checks.length}）`);
    for (const c of report.checks) console.log(`  ${c.ok ? "✓" : "✗"} ${c.label}${c.detail ? ` — ${c.detail}` : ""}`);
    console.log(`报告：${path.join(outDir, "final", "acceptance.json")}`);
  }
  return report.ok ? 0 : 1;
}

main()
  .then((code) => {
    process.exitCode = code;
  })
  .catch((error) => {
    const info = errorInfo(error, createRedactor([process.env.DASHSCOPE_API_KEY]));
    console.error(`验收脚本失败：${info.message}`);
    process.exitCode = 1;
  });
