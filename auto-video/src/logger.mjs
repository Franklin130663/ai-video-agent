import fs from "node:fs";
import path from "node:path";
import { redactObject } from "./redact.mjs";

/** JSONL event log + concise console logger. Every string is redacted first. */
export function createLogger({ file, redactor, quiet = false }) {
  const events = [];
  if (file) fs.mkdirSync(path.dirname(file), { recursive: true });

  function event(type, data = {}) {
    const safe = redactObject(data, redactor);
    const entry = { ts: new Date().toISOString(), type, ...safe };
    events.push(entry);
    if (file) fs.appendFileSync(file, `${JSON.stringify(entry)}\n`, "utf8");
    return entry;
  }

  function print(level, message) {
    if (quiet) return;
    const text = redactor(String(message));
    const stream = level === "error" ? process.stderr : process.stdout;
    stream.write(`[auto-video] ${text}\n`);
  }

  return {
    events,
    event,
    info(message) {
      event("info", { message: redactor(String(message)) });
      print("info", message);
    },
    warn(message) {
      event("warn", { message: redactor(String(message)) });
      print("warn", message);
    },
    error(message) {
      event("error", { message: redactor(String(message)) });
      print("error", message);
    },
    step(message) {
      event("step", { message: redactor(String(message)) });
      print("info", `▸ ${message}`);
    },
  };
}
