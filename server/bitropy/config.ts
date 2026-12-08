import { execFile } from "node:child_process";
import { homedir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);

/** The portal that issued the token, from its `iss` claim; falls back to the environment. */
export function portalUrlFromToken(accessToken: string): string | undefined {
  try {
    const payload = accessToken.split(".")[1] ?? "";
    const iss = (JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as { iss?: unknown }).iss;
    if (typeof iss === "string" && new URL(iss).protocol === "https:") return iss.replace(/\/+$/, "");
  } catch {
    // not a JWT; use the environment
  }
  return process.env.OPENCODE_BITROPY_AUTH_PORTAL_URL || process.env.BITROPY_AUTH_PORTAL_URL || undefined;
}

function emailFromToken(accessToken: string): string | undefined {
  try {
    const payload = accessToken.split(".")[1] ?? "";
    return str((JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as { email?: unknown }).email);
  } catch {
    return undefined;
  }
}

export function dbPath(): string {
  return join(process.env.XDG_DATA_HOME || join(homedir(), ".local", "share"), "opencode", "opencode.db");
}

export type BitropyLogin = {
  credentialId: string;
  accessToken: string;
  portalUrl?: string;
  expiresAt?: number;
  userId?: string;
  email?: string;
  keyAlias?: string;
};

function str(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value : undefined;
}

function toLogin(id: string, value: string): BitropyLogin | null {
  let metadata: Record<string, unknown> | undefined;
  try {
    metadata = (JSON.parse(value) as { metadata?: Record<string, unknown> }).metadata;
  } catch {
    return null;
  }
  const accessToken = str(metadata?.bitropyPortalAccessToken);
  if (!metadata || !accessToken) return null;
  const expires = Number(metadata.bitropyPortalTokenExpiresAt);
  return {
    credentialId: id,
    accessToken,
    portalUrl: portalUrlFromToken(accessToken),
    expiresAt: Number.isFinite(expires) ? expires : undefined,
    userId: str(metadata.bitropyUserId),
    email: emailFromToken(accessToken),
    keyAlias: str(metadata.bitropyRouterKeyAlias),
  };
}

/** Active credentials of any integration that carry a portal token. */
export async function readLogins(path: string, credentialId?: string): Promise<BitropyLogin[]> {
  let stdout: string;
  try {
    ({ stdout } = await run(
      "sqlite3",
      ["-readonly", "-json", path, "select id, value from credential where active=1 and value like '%bitropyPortalAccessToken%'"],
      { timeout: 10_000, maxBuffer: 1 << 20 },
    ));
  } catch {
    return [];
  }
  if (!stdout.trim()) return [];
  let rows: { id: string; value: string }[];
  try {
    rows = JSON.parse(stdout) as { id: string; value: string }[];
  } catch {
    return [];
  }
  return rows
    .filter((row) => credentialId === undefined || row.id === credentialId)
    .map((row) => toLogin(row.id, row.value))
    .filter((login): login is BitropyLogin => login !== null);
}
