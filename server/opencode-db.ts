import { homedir } from "node:os";
import { join } from "node:path";

export function dbPath(): string {
  return join(process.env.XDG_DATA_HOME || join(homedir(), ".local", "share"), "opencode", "opencode.db");
}
