import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";

const MAX_CAPTURE = 24 * 1024 * 1024;

/**
 * Run a child process without a shell. Captures and redacts output; optionally
 * tees it to a log file and/or the console. Never throws on a non-zero code —
 * callers decide how to handle failures (useful for optional provider probes).
 */
export function runCommand({
  cmd,
  args = [],
  cwd,
  env,
  redactor = (value) => String(value),
  logFile,
  label = cmd,
  echo = false,
  timeoutMs = 0,
}) {
  return new Promise((resolve, reject) => {
    const startedAt = Date.now();
    let child;
    try {
      child = spawn(cmd, args, { cwd, env, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
    } catch (error) {
      reject(new Error(`${label}: failed to start: ${error.message}`));
      return;
    }
    let stdout = "";
    let stderr = "";
    let killedByTimeout = false;
    let timer = null;
    if (timeoutMs > 0) {
      timer = setTimeout(() => {
        killedByTimeout = true;
        try {
          child.kill();
        } catch {
          /* ignore */
        }
      }, timeoutMs);
      timer.unref?.();
    }

    const onChunk = (which, chunk) => {
      const raw = chunk.toString("utf8");
      if (which === "stdout") {
        if (stdout.length < MAX_CAPTURE) stdout += raw;
      } else if (stderr.length < MAX_CAPTURE) {
        stderr += raw;
      }
      const safe = redactor(raw);
      if (logFile) {
        try {
          fs.mkdirSync(path.dirname(logFile), { recursive: true });
          fs.appendFileSync(logFile, safe, "utf8");
        } catch {
          /* logging must never break the pipeline */
        }
      }
      if (echo) (which === "stdout" ? process.stdout : process.stderr).write(safe);
    };

    child.stdout.on("data", (chunk) => onChunk("stdout", chunk));
    child.stderr.on("data", (chunk) => onChunk("stderr", chunk));
    child.on("error", (error) => {
      if (timer) clearTimeout(timer);
      reject(new Error(`${label}: failed to start: ${error.message}`));
    });
    child.on("close", (code, signal) => {
      if (timer) clearTimeout(timer);
      const durationMs = Date.now() - startedAt;
      if (killedByTimeout) {
        resolve({ code: code ?? 1, signal, timedOut: true, stdout, stderr, durationMs, label });
        return;
      }
      resolve({ code: code ?? (signal ? 1 : 0), signal: signal || null, timedOut: false, stdout, stderr, durationMs, label });
    });
  });
}

export function tail(text, maxChars = 4000) {
  const s = String(text ?? "").trim();
  return s.length <= maxChars ? s : `…${s.slice(-maxChars)}`;
}
