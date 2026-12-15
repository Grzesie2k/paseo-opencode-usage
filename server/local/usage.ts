import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { promisify } from "node:util";
import { hashAccountKey, type UsageAccount, type UsageReport } from "@getpaseo/plugin/server/usage";
import { dbPath } from "../opencode-db.js";
import type { Input } from "./input.js";

const run = promisify(execFile);
const DAY_MS = 86_400_000;

type Totals = { cost: number; tokens: number };

// Newer OpenCode keeps sessions in session_v2 (a superset of the legacy session table).
function sumSince(table: string, since: number): string {
  return `select round(coalesce(sum(cost), 0), 4) as cost, coalesce(sum(tokens_input + tokens_output + tokens_reasoning + tokens_cache_read + tokens_cache_write), 0) as tokens from ${table} where time_updated >= ${Math.trunc(since)}`;
}

async function sessionTable(path: string): Promise<string> {
  const { stdout } = await run("sqlite3", ["-readonly", path, "select name from sqlite_master where type='table' and name='session_v2'"], {
    timeout: 10_000,
    maxBuffer: 1 << 10,
  });
  return stdout.trim() === "session_v2" ? "session_v2" : "session";
}

async function totalsSince(path: string, table: string, since: number): Promise<Totals> {
  const { stdout } = await run("sqlite3", ["-readonly", "-json", path, sumSince(table, since)], {
    timeout: 10_000,
    maxBuffer: 1 << 16,
  });
  const [row] = JSON.parse(stdout) as Totals[];
  return { cost: Number(row?.cost ?? 0), tokens: Number(row?.tokens ?? 0) };
}

function formatTokens(tokens: number): string {
  if (tokens >= 1e9) return `${(tokens / 1e9).toFixed(2)}B`;
  if (tokens >= 1e6) return `${(tokens / 1e6).toFixed(1)}M`;
  if (tokens >= 1e3) return `${(tokens / 1e3).toFixed(1)}k`;
  return String(tokens);
}

export async function discover(path = dbPath()): Promise<UsageAccount[]> {
  if (!existsSync(path)) return [];
  try {
    await totalsSince(path, await sessionTable(path), Date.now());
  } catch {
    return [];
  }
  return [{ key: hashAccountKey(`${path}:local`), label: "OpenCode (local)", harness: "OpenCode", input: { dbPath: path } }];
}

export async function fetchUsage(input: Input): Promise<UsageReport> {
  const now = new Date();
  const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const table = await sessionTable(input.dbPath);
  const [d1, d7, d30] = await Promise.all([
    totalsSince(input.dbPath, table, midnight),
    totalsSince(input.dbPath, table, now.getTime() - 7 * DAY_MS),
    totalsSince(input.dbPath, table, now.getTime() - 30 * DAY_MS),
  ]);
  const detail = (id: string, label: string, t: Totals) => ({
    id,
    label,
    value: `$${t.cost.toFixed(2)} · ${formatTokens(t.tokens)} tokens`,
  });
  return {
    status: "available",
    windows: [],
    details: [detail("today", "Today", d1), detail("7d", "Last 7 days", d7), detail("30d", "Last 30 days", d30)],
  };
}
