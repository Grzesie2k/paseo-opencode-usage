import { homedir } from "node:os";
import { join } from "node:path";

/** Empty falls back to the default; a leading ~ means the home directory. */
export function resolvePath(value: string, fallback: string): string {
  const text = value.trim();
  if (!text) return fallback;
  return text === "~" ? homedir() : text.startsWith("~/") ? join(homedir(), text.slice(2)) : text;
}
