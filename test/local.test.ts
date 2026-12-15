import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { inputSchema } from "../server/local/input.js";
import { discover, fetchUsage } from "../server/local/usage.js";
import { hasSqlite, sqlite, tempDir } from "./helpers.js";

const skip = !hasSqlite;

function seed(table: string, rows: { cost: number; input: number; output?: number; updated: number }[]): string {
  const path = join(tempDir(), "opencode.db");
  const values = rows.map((r) => `(${r.cost}, ${r.input}, ${r.output ?? 0}, 0, 0, 0, ${r.updated})`).join(",");
  sqlite(
    path,
    `create table ${table} (cost real, tokens_input integer, tokens_output integer, tokens_reasoning integer, tokens_cache_read integer, tokens_cache_write integer, time_updated integer);
     ${values ? `insert into ${table} values ${values};` : ""}`,
  );
  return path;
}

const details = (report: Awaited<ReturnType<typeof fetchUsage>>) => {
  if (report.status !== "available") throw new Error("expected available");
  return Object.fromEntries((report.details ?? []).map((d) => [d.id, d.value]));
};

test("input schema is strict", () => {
  assert.equal(inputSchema.safeParse({ dbPath: "/a" }).success, true);
  assert.equal(inputSchema.safeParse({ dbPath: "" }).success, false);
  assert.equal(inputSchema.safeParse({ dbPath: "/a", x: 1 }).success, false);
});

test("discover returns nothing for a missing or unreadable database", { skip }, async () => {
  assert.deepEqual(await discover(join(tempDir(), "missing.db")), []);
  const bad = join(tempDir(), "bad.db");
  sqlite(bad, "create table other (x integer);");
  assert.deepEqual(await discover(bad), []);
});

test("discover returns the local account for a valid database", { skip }, async () => {
  const path = seed("session", []);
  const [account] = await discover(path);
  assert.equal(account?.label, "OpenCode (local)");
  assert.deepEqual(account?.input, { dbPath: path });
});

test("fetchUsage sums cost and tokens per period from the legacy session table", { skip }, async () => {
  const now = Date.now();
  const day = 86_400_000;
  const path = seed("session", [
    { cost: 1.5, input: 1_000, output: 500, updated: now },
    { cost: 2, input: 2_000_000, updated: now - 3 * day },
    { cost: 4, input: 3_000_000_000, updated: now - 20 * day },
    { cost: 100, input: 999, updated: now - 60 * day },
  ]);
  const report = await fetchUsage({ dbPath: path });
  assert.deepEqual(report.status === "available" && report.windows, []);
  assert.deepEqual(details(report), {
    today: "$1.50 · 1.5k tokens",
    "7d": "$3.50 · 2.0M tokens",
    "30d": "$7.50 · 3.00B tokens",
  });
});

test("fetchUsage prefers session_v2 when present", { skip }, async () => {
  const path = seed("session_v2", [{ cost: 0.25, input: 12, updated: Date.now() }]);
  sqlite(path, "create table session (cost real, tokens_input integer, tokens_output integer, tokens_reasoning integer, tokens_cache_read integer, tokens_cache_write integer, time_updated integer); insert into session values (50, 1, 0, 0, 0, 0, strftime('%s','now') * 1000);");
  assert.deepEqual(details(await fetchUsage({ dbPath: path })), {
    today: "$0.25 · 12 tokens",
    "7d": "$0.25 · 12 tokens",
    "30d": "$0.25 · 12 tokens",
  });
});

test("fetchUsage reports zeros for an empty table", { skip }, async () => {
  const path = seed("session", []);
  assert.equal(details(await fetchUsage({ dbPath: path })).today, "$0.00 · 0 tokens");
});

test("fetchUsage rejects when the database cannot be read", { skip }, async () => {
  await assert.rejects(fetchUsage({ dbPath: join(tempDir(), "missing.db") }));
});
