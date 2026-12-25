#!/usr/bin/env node
/**
 * auto-video 本地工作台（零依赖 Node HTTP 服务）
 *   输入素材 / 文案要求 / 时长 / 音色 / API 配置 → 启动同一条确定性管线
 *   → 实时进度与日志 → 成片预览、下载、交付说明与验收清单。
 *
 * 只监听本机回环地址；API Key 只在本次子进程环境中传递，不写磁盘、不打印。
 */
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { loadDotEnv, getSecret } from "./src/env.mjs";
import { createRedactor, redactObject } from "./src/redact.mjs";
import { resolveRuntime, runtimeReport, missingRuntime } from "./src/config.mjs";
import { LOCAL_VOICES, BAILIAN_VOICES } from "./src/tts.mjs";
import { readJson, writeJson, ensureDir } from "./src/utils.mjs";

const APP_ROOT = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(APP_ROOT, "public");
const PROJECTS_DIR = path.join(APP_ROOT, "projects");
const UPLOADS_DIR = path.join(APP_ROOT, "uploads");
const RUNNER = path.join(APP_ROOT, "run-pipeline.mjs");
const VERSION = "0.1.0";
const MAX_BODY = 512 * 1024;
const QUALITIES = new Set(["draft", "delivery", "looks", "standard", "high"]);
const LLM_MODES = new Set(["auto", "local", "bailian"]);
const TTS_MODES = new Set(["auto", "local", "bailian"]);
const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".svg": "image/svg+xml",
  ".mp4": "video/mp4",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
  ".srt": "text/plain; charset=utf-8",
  ".md": "text/plain; charset=utf-8",
  ".json": "application/json; charset=utf-8",
};

let activeRun = null;
const driverLogs = new Map();

function stampSlug(date = new Date()) {
  const p = (n) => String(n).padStart(2, "0");
  return `${date.getFullYear()}${p(date.getMonth() + 1)}${p(date.getDate())}-${p(date.getHours())}${p(date.getMinutes())}${p(date.getSeconds())}`;
}

function slugify(value, fallback = "video") {
  const slug = String(value || "")
    .replace(/[^A-Za-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
  return slug || fallback;
}

function jsonRes(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", "Content-Length": Buffer.byteLength(body) });
  res.end(body);
}

function readBody(req, max = MAX_BODY) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > max) {
        reject(Object.assign(new Error("请求体过大"), { status: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      try {
        const text = Buffer.concat(chunks).toString("utf8");
        resolve(text ? JSON.parse(text) : {});
      } catch {
        reject(Object.assign(new Error("请求体不是合法 JSON"), { status: 400 }));
      }
    });
    req.on("error", reject);
  });
}

function safeId(id) {
  return typeof id === "string" && /^[A-Za-z0-9_-]{1,100}$/.test(id);
}

function projectDir(id) {
  if (!safeId(id)) return null;
  const p = path.join(PROJECTS_DIR, id);
  const resolved = path.resolve(p);
  if (!resolved.startsWith(path.resolve(PROJECTS_DIR) + path.sep)) return null;
  return resolved;
}

function readRun(id) {
  const dir = projectDir(id);
  if (!dir) return null;
  try {
    return readJson(path.join(dir, "run.json"));
  } catch {
    return null;
  }
}

function listTasks() {
  let entries = [];
  try {
    entries = fs.readdirSync(PROJECTS_DIR, { withFileTypes: true });
  } catch {
    return [];
  }
  const tasks = [];
  for (const entry of entries) {
    if (!entry.isDirectory() || !safeId(entry.name)) continue;
    const run = readRun(entry.name);
    if (!run) continue;
    tasks.push({
      id: entry.name,
      name: run.settings?.name || entry.name,
      title: run.storyboard?.title || run.settings?.title || entry.name,
      status: run.status,
      currentStep: run.currentStep || null,
      startedAt: run.startedAt || null,
      finishedAt: run.finishedAt || null,
      durationSeconds: run.render?.durationSeconds || run.project?.totalDuration || null,
      targetDuration: run.settings?.targetDuration || 45,
      tts: run.tts?.provider || null,
      video: run.artifacts?.video || null,
      cover: run.artifacts?.cover || null,
      contactSheet: run.artifacts?.contactSheet || null,
      error: run.error?.message || null,
    });
  }
  tasks.sort((a, b) => String(b.startedAt || "").localeCompare(String(a.startedAt || "")));
  return tasks;
}

function readText(file, max = 400000) {
  try {
    const stat = fs.statSync(file);
    if (!stat.isFile()) return null;
    const fd = fs.openSync(file, "r");
    const len = Math.min(stat.size, max);
    const buf = Buffer.alloc(len);
    fs.readSync(fd, buf, 0, len, 0);
    fs.closeSync(fd);
    return buf.toString("utf8");
  } catch {
    return null;
  }
}

function readLogs(id) {
  const dir = projectDir(id);
  if (!dir) return [];
  const raw = readText(path.join(dir, "logs", "run.log"));
  const out = [];
  if (raw) {
    for (const line of raw.split(/\r?\n/).filter(Boolean).slice(-160)) {
      try {
        const item = JSON.parse(line);
        if (item.message) out.push({ ts: item.ts, type: item.type || "info", message: item.message });
      } catch {
        out.push({ ts: null, type: "info", message: line.slice(0, 500) });
      }
    }
  }
  if (out.length === 0) {
    const driver = driverLogs.get(id) || [];
    for (const line of driver.slice(-80)) out.push({ ts: null, type: "info", message: line });
  }
  return out.slice(-120);
}

function taskDetail(id) {
  const dir = projectDir(id);
  const run = readRun(id);
  if (!dir || !run) return null;
  const read = (rel) => readText(path.join(dir, rel));
  return {
    id,
    run,
    logs: readLogs(id),
    docs: {
      deliveryNotes: read("final/delivery-notes.md"),
      checklist: read("final/acceptance-checklist.md"),
      subtitles: read("final/subtitles.srt"),
      acceptance: read("final/acceptance.json"),
      manifest: read("final/manifest.json"),
    },
  };
}

function statusPayload() {
  loadDotEnv(path.join(APP_ROOT, ".env"));
  const rt = resolveRuntime();
  const report = runtimeReport(rt);
  const key = getSecret("DASHSCOPE_API_KEY");
  return {
    ok: true,
    version: VERSION,
    appRoot: APP_ROOT,
    runtime: report,
    missing: missingRuntime(rt),
    keyConfigured: key.configured,
    active: activeRun ? { id: activeRun.id, startedAt: activeRun.startedAt } : null,
    capabilities: {
      portrait: "1080×1920 @ 30fps",
      durationRange: [10, 180],
      llmModes: [...LLM_MODES],
      ttsModes: [...TTS_MODES],
      qualities: [...QUALITIES],
      localVoices: LOCAL_VOICES.map((v) => ({ id: v.id, label: v.label })),
      bailianVoices: BAILIAN_VOICES.map((v) => ({ id: v.id, label: v.label })),
    },
  };
}

function serveStatic(req, res, pathname) {
  const allowed = new Set(["/", "/index.html", "/app.js", "/styles.css", "/favicon.svg"]);
  if (!allowed.has(pathname)) return false;
  const name = pathname === "/" ? "index.html" : pathname.slice(1);
  const file = path.join(PUBLIC_DIR, name);
  if (!fs.existsSync(file)) return false;
  const body = fs.readFileSync(file);
  res.writeHead(200, { "Content-Type": MIME[path.extname(file)] || "application/octet-stream", "Content-Length": body.length, "Cache-Control": "no-store" });
  res.end(body);
  return true;
}

function serveMedia(req, res, pathname) {
  const url = new URL(pathname, "http://localhost");
  const parts = url.pathname.split("/").filter(Boolean).map((p) => decodeURIComponent(p));
  if (parts[0] !== "media" || parts.length < 3) return false;
  const id = parts[1];
  const rel = parts.slice(2).join("/");
  const dir = projectDir(id);
  if (!dir) return false;
  const resolved = path.resolve(dir, rel);
  if (!resolved.toLowerCase().startsWith(path.resolve(dir).toLowerCase() + path.sep)) return false;
  const relPosix = path.relative(dir, resolved).replaceAll("\\", "/");
  if (!/^(final|snapshots)\/[A-Za-z0-9._/-]+$/.test(relPosix) || relPosix.includes("..")) return false;
  const ext = path.extname(resolved).toLowerCase();
  if (![".mp4", ".jpg", ".jpeg", ".png", ".webp", ".srt", ".md", ".json"].includes(ext)) return false;
  let stat;
  try {
    stat = fs.statSync(resolved);
  } catch {
    return false;
  }
  if (!stat.isFile()) return false;
  const headers = {
    "Content-Type": MIME[ext] || "application/octet-stream",
    "Accept-Ranges": "bytes",
    "Cache-Control": "no-store",
  };
  const dl = url.searchParams.get("download") === "1";
  if (dl) headers["Content-Disposition"] = `attachment; filename*=UTF-8''${encodeURIComponent(path.basename(resolved))}`;
  const range = req.headers.range;
  if (range && /^bytes=\d*-\d*$/.test(range)) {
    const [s, e] = range.replace("bytes=", "").split("-");
    let start = s === "" ? null : Number(s);
    let end = e === "" ? null : Number(e);
    if (start === null && end !== null) {
      start = Math.max(0, stat.size - end);
      end = stat.size - 1;
    } else {
      start = Math.max(0, start ?? 0);
      end = end === null ? stat.size - 1 : Math.min(stat.size - 1, end);
    }
    if (start > end || start >= stat.size) {
      res.writeHead(416, { "Content-Range": `bytes */${stat.size}` });
      res.end();
      return true;
    }
    headers["Content-Range"] = `bytes ${start}-${end}/${stat.size}`;
    headers["Content-Length"] = end - start + 1;
    res.writeHead(206, headers);
    fs.createReadStream(resolved, { start, end }).pipe(res);
    return true;
  }
  headers["Content-Length"] = stat.size;
  res.writeHead(200, headers);
  fs.createReadStream(resolved).pipe(res);
  return true;
}

function validateTask(body) {
  const out = {};
  const text = typeof body.text === "string" ? body.text.trim() : "";
  if (text.length > 30000) return { error: "素材文本不能超过 30000 字" };
  const title = typeof body.title === "string" ? body.title.trim() : "";
  if (title.length > 40) return { error: "标题不能超过 40 字" };
  if (!text && !title) return { error: "请粘贴/上传素材，或至少填写标题" };
  const requirements = typeof body.requirements === "string" ? body.requirements.trim() : "";
  if (requirements.length > 800) return { error: "文案要求不能超过 800 字" };
  const keywords = typeof body.keywords === "string" ? body.keywords.trim() : "";
  if (keywords.length > 80) return { error: "关键词不能超过 80 字" };
  const series = typeof body.series === "string" ? body.series.trim() : "";
  if (series.length > 20) return { error: "栏目名不能超过 20 字" };
  const episode = typeof body.episode === "string" ? body.episode.trim() : "";
  if (episode.length > 12) return { error: "期号不能超过 12 字" };
  const duration = Number(body.duration ?? 45);
  if (!Number.isFinite(duration) || duration < 10 || duration > 180) return { error: "目标时长需在 10–180 秒之间" };
  const llm = String(body.llm || "local").toLowerCase();
  if (!LLM_MODES.has(llm)) return { error: "分镜模式只能是 auto / local / bailian" };
  const tts = String(body.tts || "local").toLowerCase();
  if (!TTS_MODES.has(tts)) return { error: "配音模式只能是 auto / local / bailian" };
  const voice = typeof body.voice === "string" ? body.voice.trim() : "";
  if (voice && !/^[A-Za-z0-9_.-]{1,40}$/.test(voice)) return { error: "音色 ID 不合法" };
  const speed = Number(body.speed ?? 1.02);
  if (!Number.isFinite(speed) || speed < 0.6 || speed > 1.6) return { error: "语速需在 0.6–1.6 之间" };
  const quality = String(body.quality || "delivery").toLowerCase();
  if (!QUALITIES.has(quality)) return { error: "渲染质量只能是 draft / delivery / looks / standard / high" };
  const name = body.name ? slugify(body.name, "video") : "video";
  const apiKey = typeof body.apiKey === "string" ? body.apiKey.trim() : "";
  if (apiKey && (apiKey.length < 8 || apiKey.length > 512 || /\s/.test(apiKey))) return { error: "API Key 格式不合法" };
  out.text = text;
  out.title = title;
  out.requirements = requirements;
  out.keywords = keywords;
  out.series = series;
  out.episode = episode;
  out.duration = Math.round(duration * 100) / 100;
  out.llm = llm;
  out.tts = tts;
  out.voice = voice;
  out.speed = Math.round(speed * 100) / 100;
  out.quality = quality;
  out.name = name;
  out.render = body.render !== false;
  out.apiKey = apiKey;
  return { value: out };
}

async function startTask(req, res) {
  let body;
  try {
    body = await readBody(req);
  } catch (error) {
    return jsonRes(res, error.status || 400, { ok: false, error: error.message });
  }
  const checked = validateTask(body || {});
  if (checked.error) return jsonRes(res, 400, { ok: false, error: checked.error });
  if (activeRun) return jsonRes(res, 409, { ok: false, error: "已有一个任务在运行。请等它完成，或先取消。", activeId: activeRun.id });
  const v = checked.value;
  ensureDir(PROJECTS_DIR);
  ensureDir(UPLOADS_DIR);
  const now = new Date();
  let id = `${v.name}-${stampSlug(now)}`;
  for (let n = 2; fs.existsSync(path.join(PROJECTS_DIR, id)); n += 1) id = `${v.name}-${stampSlug(now)}-${n}`;
  const outDir = path.join(PROJECTS_DIR, id);
  const materialFile = path.join(UPLOADS_DIR, `${id}.md`);
  // Keep the user's material verbatim so the structured-brief parser sees its
  // headings unchanged. Only an empty material with a title gets a heading.
  fs.writeFileSync(materialFile, v.text || `# ${v.title}\n`, "utf8");
  const args = [RUNNER, "--materials", materialFile, "--out", outDir, "--name", v.name, "--duration", String(v.duration), "--llm", v.llm, "--tts", v.tts, "--speed", String(v.speed), "--quality", v.quality, "--force"];
  if (v.title) args.push("--title", v.title);
  if (v.keywords) args.push("--keywords", v.keywords);
  if (v.series) args.push("--series", v.series);
  if (v.episode) args.push("--episode", v.episode);
  if (v.requirements) args.push("--requirements", v.requirements);
  if (v.voice) args.push("--voice", v.voice);
  if (!v.render) args.push("--no-render");
  const env = { ...process.env };
  if (v.apiKey) env.DASHSCOPE_API_KEY = v.apiKey;
  const redactor = createRedactor([v.apiKey, process.env.DASHSCOPE_API_KEY]);
  const childEnv = { ...env };
  if (!childEnv.DASHSCOPE_API_KEY) delete childEnv.DASHSCOPE_API_KEY;
  const safeLine = (chunk) => {
    for (const raw of String(chunk).split(/\r?\n/)) {
      const line = redactor(raw).trim();
      if (!line) continue;
      const list = driverLogs.get(id) || [];
      list.push(line.slice(0, 600));
      if (list.length > 200) list.splice(0, list.length - 200);
      driverLogs.set(id, list);
    }
  };
  let child;
  try {
    child = spawn(process.execPath, args, { cwd: APP_ROOT, env: childEnv, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
  } catch (error) {
    return jsonRes(res, 500, { ok: false, error: `无法启动管线：${error.message}` });
  }
  activeRun = { id, outDir, child, startedAt: now.toISOString(), cancelled: false };
  child.stdout.on("data", safeLine);
  child.stderr.on("data", safeLine);
  child.on("error", (error) => {
    const list = driverLogs.get(id) || [];
    list.push(`管线进程错误：${redactor(String(error.message || error))}`);
    driverLogs.set(id, list);
  });
  child.on("close", (code, signal) => {
    if (activeRun && activeRun.id === id) {
      const wasCancelled = activeRun.cancelled;
      activeRun = null;
      if (wasCancelled) {
        try {
          const run = readRun(id);
          if (run && !["completed", "failed", "built"].includes(run.status)) {
            run.status = "cancelled";
            run.finishedAt = new Date().toISOString();
            run.currentStep = null;
            run.error = { code: "CANCELLED", stage: "user", message: "用户取消了本次运行", hint: "可以重新提交任务。" };
            run.review = undefined;
            writeJson(path.join(PROJECTS_DIR, id, "run.json"), redactObject(run, redactor));
          }
        } catch {
          /* best effort */
        }
      } else if (code !== 0) {
        const list = driverLogs.get(id) || [];
        list.push(`管线进程退出码 ${code}${signal ? `（signal ${signal}）` : ""}`);
        driverLogs.set(id, list);
      }
    }
  });
  return jsonRes(res, 202, { ok: true, id, name: v.name, outDir, startedAt: activeRun.startedAt, provider: { llm: v.llm, tts: v.tts, usedRequestKey: Boolean(v.apiKey) } });
}

async function cancelTask(req, res, id) {
  if (!activeRun || activeRun.id !== id) return jsonRes(res, 409, { ok: false, error: "该任务当前不在运行，无法取消" });
  activeRun.cancelled = true;
  const pid = activeRun.child.pid;
  try {
    if (process.platform === "win32") {
      const killer = spawn("taskkill", ["/pid", String(pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" });
      killer.on("error", () => {
        try {
          activeRun?.child.kill();
        } catch {}
      });
    } else {
      activeRun.child.kill("SIGTERM");
    }
  } catch (error) {
    return jsonRes(res, 500, { ok: false, error: `取消请求失败：${error.message}` });
  }
  return jsonRes(res, 200, { ok: true, id, cancelling: true });
}

export function createAppServer() {
  return http.createServer(async (req, res) => {
    try {
      const u = new URL(req.url || "/", "http://localhost");
      const pathname = u.pathname;
      if (req.method === "GET" && serveStatic(req, res, pathname)) return;
      if (req.method === "GET" && serveMedia(req, res, req.url || "")) return;

      if (req.method === "GET" && pathname === "/api/status") return jsonRes(res, 200, statusPayload());
      if (req.method === "GET" && pathname === "/api/voices") {
        return jsonRes(res, 200, {
          local: LOCAL_VOICES.map((v) => ({ id: v.id, label: v.label, provider: "kokoro-local" })),
          bailian: BAILIAN_VOICES.map((v) => ({ id: v.id, label: v.label, provider: "bailian" })),
        });
      }
      if (req.method === "GET" && pathname === "/api/sample") {
        const text = readText(path.join(APP_ROOT, "samples", "minimal", "materials", "brief.md"), 50000) || "";
        return jsonRes(res, 200, { ok: true, name: "minimal-sample", text });
      }
      if (req.method === "GET" && pathname === "/api/tasks") {
        return jsonRes(res, 200, { ok: true, tasks: listTasks(), active: activeRun ? { id: activeRun.id, startedAt: activeRun.startedAt } : null });
      }
      if (req.method === "POST" && pathname === "/api/tasks") return await startTask(req, res);
      const taskMatch = pathname.match(/^\/api\/tasks\/([^/]+)$/);
      if (taskMatch && req.method === "GET") {
        const data = taskDetail(decodeURIComponent(taskMatch[1]));
        if (!data) return jsonRes(res, 404, { ok: false, error: "找不到该任务" });
        return jsonRes(res, 200, { ok: true, active: activeRun ? activeRun.id === data.id : false, ...data });
      }
      const cancelMatch = pathname.match(/^\/api\/tasks\/([^/]+)\/cancel$/);
      if (cancelMatch && req.method === "POST") return await cancelTask(req, res, decodeURIComponent(cancelMatch[1]));
      return jsonRes(res, 404, { ok: false, error: "Not found" });
    } catch (error) {
      const status = error?.status || 500;
      const message = status >= 500 ? "服务器内部错误（详情见服务端控制台）" : String(error?.message || error);
      if (status >= 500) {
        // Never echo request data or secrets here.
        const safe = createRedactor([process.env.DASHSCOPE_API_KEY]) (String(error?.stack || error));
        console.error(`[auto-video-web] ${safe}`);
      }
      if (!res.headersSent) return jsonRes(res, status, { ok: false, error: message });
      try {
        res.end();
      } catch {}
    }
  });
}

export function startServer({ port = 4310, host = "127.0.0.1" } = {}) {
  return new Promise((resolve, reject) => {
    const server = createAppServer();
    server.once("error", reject);
    server.listen(port, host, () => {
      const address = server.address();
      const actualPort = typeof address === "object" && address ? address.port : port;
      const url = `http://${host}:${actualPort}`;
      resolve({ server, port: actualPort, host, url, close: () => new Promise((done) => server.close(() => done())) });
    });
  });
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  loadDotEnv(path.join(APP_ROOT, ".env"));
  const port = Number(process.env.AUTO_VIDEO_PORT || 4310);
  const host = process.env.AUTO_VIDEO_HOST || "127.0.0.1";
  startServer({ port, host })
    .then(({ url }) => {
      loggerSafe(`auto-video 工作台已启动：${url}`);
      console.log(`  auto-video ${VERSION} · ${url}`);
      console.log("  仅监听本机回环地址；Ctrl+C 停止。API Key 不会写入项目目录。");
    })
    .catch((error) => {
      console.error(`[auto-video-web] 启动失败：${error.code === "EADDRINUSE" ? `端口 ${port} 已被占用，请设置 AUTO_VIDEO_PORT` : error.message}`);
      process.exitCode = 1;
    });
}

function loggerSafe(message) {
  // No request data here; just a tiny helper so no stray object ends up in logs.
  const safe = createRedactor([process.env.DASHSCOPE_API_KEY])(message);
  console.log(safe);
}
