import fs from "node:fs";

/**
 * Minimal .env loader (KEY=VALUE lines, # comments, optional surrounding quotes).
 * Existing process environment always wins. Only variable names are returned so
 * callers can report what was loaded without ever exposing values.
 */
export function loadDotEnv(file) {
  const loaded = [];
  if (!fs.existsSync(file)) return loaded;
  const text = fs.readFileSync(file, "utf8");
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq <= 0) continue;
    let key = line.slice(0, eq).trim();
    if (key.startsWith("export ")) key = key.slice(7).trim();
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) continue;
    let value = line.slice(eq + 1).trim();
    if (
      value.length >= 2 &&
      ((value.startsWith('"') && value.endsWith('"')) ||
        (value.startsWith("'") && value.endsWith("'")))
    ) {
      value = value.slice(1, -1);
    }
    if (process.env[key] === undefined) {
      process.env[key] = value;
      loaded.push(key);
    }
  }
  return loaded;
}

/** Read a secret-ish env var and return {configured, value} without logging value. */
export function getSecret(name) {
  const value = process.env[name];
  return { configured: typeof value === "string" && value.trim().length > 0, value: value?.trim() || "" };
}
