import fs from "node:fs";
import path from "node:path";

const TEXT_EXTENSIONS = new Set([".md", ".markdown", ".txt", ".json", ".csv", ".tsv", ".srt", ".vtt"]);
const SKIP_DIRS = new Set([".git", "node_modules", ".venv", "output", "runs", "models", "assets", "python", "templates"]);
const MAX_FILES = 40;
const MAX_FILE_BYTES = 512 * 1024;
const MAX_TOTAL_CHARS = 160_000;

function stripBom(text) {
  return text.replace(/^\uFEFF/, "");
}

function listMaterialFiles(dir, warnings) {
  const files = [];
  const stack = [{ dir, depth: 0 }];
  while (stack.length && files.length < MAX_FILES) {
    const { dir: current, depth } = stack.shift();
    let entries = [];
    try {
      entries = fs.readdirSync(current, { withFileTypes: true });
    } catch (error) {
      warnings.push(`cannot read directory ${current}: ${error.code || "ERROR"}`);
      continue;
    }
    entries.sort((a, b) => a.name.localeCompare(b.name, "zh-CN"));
    for (const entry of entries) {
      if (entry.name.startsWith(".")) continue;
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) {
        if (depth < 3 && !SKIP_DIRS.has(entry.name.toLowerCase())) stack.push({ dir: full, depth: depth + 1 });
        continue;
      }
      if (!entry.isFile()) continue;
      if (!TEXT_EXTENSIONS.has(path.extname(entry.name).toLowerCase())) continue;
      files.push(full);
      if (files.length >= MAX_FILES) break;
    }
  }
  return files;
}

/**
 * Read materials from a directory, a single file, and/or inline text.
 * Returns normalised text + a list of sources. Never executes or imports input.
 */
export function readMaterials({ dir = null, file = null, text = "" } = {}) {
  const warnings = [];
  const sources = [];
  const parts = [];
  let totalChars = 0;
  const add = (label, content, bytes = Buffer.byteLength(content)) => {
    const clean = stripBom(String(content ?? "")).replace(/\r\n/g, "\n");
    if (!clean.trim()) return;
    if (totalChars + clean.length > MAX_TOTAL_CHARS) {
      warnings.push(`material truncated at ${MAX_TOTAL_CHARS} characters`);
      const room = Math.max(0, MAX_TOTAL_CHARS - totalChars);
      if (!room) return;
      content = clean.slice(0, room);
    } else {
      content = clean;
    }
    totalChars += content.length;
    parts.push(content);
    sources.push({ label, chars: content.length, bytes });
  };

  if (dir) {
    const roots = [];
    const materialsSub = path.join(dir, "materials");
    if (fs.existsSync(materialsSub) && fs.statSync(materialsSub).isDirectory()) roots.push(materialsSub);
    roots.push(dir);
    const seen = new Set();
    for (const root of roots) {
      for (const full of listMaterialFiles(root, warnings)) {
        const real = path.resolve(full);
        if (seen.has(real)) continue;
        seen.add(real);
        let stat;
        try {
          stat = fs.statSync(full);
        } catch {
          continue;
        }
        if (stat.size > MAX_FILE_BYTES) {
          warnings.push(`${path.basename(full)} skipped (${stat.size} bytes > ${MAX_FILE_BYTES})`);
          continue;
        }
        const content = stripBom(fs.readFileSync(full, "utf8"));
        const ext = path.extname(full).toLowerCase();
        // JSON storyboard files are handled by loadStoryboard rather than flattened as prose.
        if (ext === ".json" && /"beats"\s*:/.test(content)) continue;
        add(path.relative(dir, full) || path.basename(full), content, stat.size);
      }
    }
    if (!sources.length) warnings.push(`no readable material files under ${dir}`);
  }
  if (file) {
    if (!fs.existsSync(file)) {
      warnings.push(`material file not found: ${file}`);
    } else {
      const stat = fs.statSync(file);
      if (stat.isFile()) {
        if (stat.size > MAX_FILE_BYTES) warnings.push(`${path.basename(file)} skipped (${stat.size} bytes > ${MAX_FILE_BYTES})`);
        else add(path.basename(file), fs.readFileSync(file, "utf8"), stat.size);
      }
    }
  }
  if (text && String(text).trim()) add("inline", String(text));

  return {
    text: parts.join("\n\n").trim(),
    sources,
    warnings,
    chars: totalChars,
  };
}

/** Find an explicit storyboard JSON in a materials directory (materials/storyboard.json or storyboard.json). */
export function findStoryboardFile(dir) {
  if (!dir) return null;
  for (const candidate of [path.join(dir, "storyboard.json"), path.join(dir, "materials", "storyboard.json")]) {
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) return candidate;
  }
  return null;
}

/** If inline text is itself a JSON storyboard, return the parsed object; otherwise null. */
export function tryParseInlineStoryboard(text) {
  const clean = stripBom(String(text || "")).trim();
  if (!clean.startsWith("{")) return null;
  try {
    const parsed = JSON.parse(clean);
    if (parsed && Array.isArray(parsed.beats)) return parsed;
  } catch {
    /* not JSON; treat as prose */
  }
  return null;
}
