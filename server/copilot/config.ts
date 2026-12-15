import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);

export const PROVIDER = "github-copilot";

export function authPath(env: NodeJS.ProcessEnv = process.env): string {
  return join(
    env.XDG_DATA_HOME || join(env.HOME || homedir(), ".local", "share"),
    "opencode",
    "auth.json",
  );
}

async function readFileToken(path: string, provider: string): Promise<string | null> {
  try {
    const entry = (JSON.parse(await readFile(path, "utf8")) as Record<string, unknown>)[provider];
    if (!entry || typeof entry !== "object") return null;
    const { type, refresh } = entry as Record<string, unknown>;
    return type === "oauth" && typeof refresh === "string" && refresh.trim() ? refresh.trim() : null;
  } catch {
    return null;
  }
}

// Newer OpenCode keeps logins in the credential table of opencode.db instead of auth.json.
async function readDbToken(authFile: string, provider: string): Promise<string | null> {
  try {
    const { stdout } = await run(
      "sqlite3",
      [
        "-readonly",
        join(dirname(authFile), "opencode.db"),
        `select json_extract(value, '$.refresh') from credential where integration_id = '${provider.replace(/'/g, "''")}' and json_extract(value, '$.type') = 'oauth' order by active desc, time_updated desc limit 1`,
      ],
      { timeout: 10_000, maxBuffer: 1 << 12 },
    );
    return stdout.trim() || null;
  } catch {
    return null;
  }
}

/** GitHub OAuth token (OpenCode stores it as `refresh`); `access` is a short-lived Copilot token. */
export async function readToken(path: string, provider = PROVIDER): Promise<string | null> {
  return (await readFileToken(path, provider)) ?? (await readDbToken(path, provider));
}
