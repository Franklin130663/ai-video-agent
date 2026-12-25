import path from "node:path";
import { fileURLToPath } from "node:url";

/** Absolute path of the auto-video application (the folder that owns cli.mjs). */
export const APP_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const WORKSPACE_ROOT = path.resolve(APP_ROOT, "..");

export function appPath(...parts) {
  return path.join(APP_ROOT, ...parts);
}

export function workspacePath(...parts) {
  return path.join(WORKSPACE_ROOT, ...parts);
}

export function relativeToApp(file) {
  return path.relative(APP_ROOT, file).replaceAll("\\", "/");
}
