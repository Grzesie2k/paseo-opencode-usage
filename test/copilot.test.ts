import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { authPath, readToken } from "../server/copilot/config.js";
import { inputSchema } from "../server/copilot/input.js";
import { discover, fetchUsage } from "../server/copilot/usage.js";
import { fakeFetch, hasSqlite, jsonResponse, sqlite, tempDir } from "./helpers.js";

function authFile(content: unknown): string {
  const path = join(tempDir(), "auth.json");
  writeFileSync(path, typeof content === "string" ? content : JSON.stringify(content));
  return path;
}

const login = { "github-copilot": { type: "oauth", refresh: " gho_fake ", access: "short" } };

test("authPath prefers XDG_DATA_HOME, then HOME", () => {
  assert.equal(authPath({ XDG_DATA_HOME: "/x" }), join("/x", "opencode", "auth.json"));
  assert.equal(authPath({ HOME: "/home/u" }), join("/home/u", ".local", "share", "opencode", "auth.json"));
});

test("readToken returns the trimmed refresh token of an oauth login", async () => {
  assert.equal(await readToken(authFile(login)), "gho_fake");
});

test("readToken ignores other types, blank tokens, broken JSON and missing files", async () => {
  assert.equal(await readToken(authFile({ "github-copilot": { type: "api", key: "k" } })), null);
  assert.equal(await readToken(authFile({ "github-copilot": { type: "oauth", refresh: "  " } })), null);
  assert.equal(await readToken(authFile("{not json")), null);
  assert.equal(await readToken(join(tempDir(), "missing.json")), null);
});

test("readToken falls back to the credential table", { skip: !hasSqlite }, async () => {
  const dir = tempDir();
  sqlite(
    join(dir, "opencode.db"),
    `create table credential (integration_id text, value text, active integer, time_updated integer);
     insert into credential values ('github-copilot', '{"type":"oauth","refresh":"old"}', 0, 5);
     insert into credential values ('github-copilot', '{"type":"oauth","refresh":"db_fake"}', 1, 1);
     insert into credential values ('github-copilot', '{"type":"key","key":"nope"}', 1, 9);`,
  );
  assert.equal(await readToken(join(dir, "auth.json")), "db_fake");
});

test("input schema is strict", () => {
  assert.equal(inputSchema.safeParse({ provider: "p", authPath: "/a" }).success, true);
  assert.equal(inputSchema.safeParse({ provider: "", authPath: "/a" }).success, false);
  assert.equal(inputSchema.safeParse({ provider: "p", authPath: "/a", x: 1 }).success, false);
});

const quota = (premium: object | undefined, extra: object = {}) => ({
  login: "octocat",
  copilot_plan: "pro",
  quota_reset_date: "2030-02-01",
  quota_snapshots: { premium_interactions: premium },
  ...extra,
});

test("discover returns no accounts without a token or on API failure", async () => {
  const none = fakeFetch(() => jsonResponse(quota({ entitlement: 300 })));
  assert.deepEqual(await discover(join(tempDir(), "missing.json"), none.fn), []);
  assert.equal(none.calls.length, 0);

  const path = authFile(login);
  assert.deepEqual(await discover(path, fakeFetch(() => new Response("", { status: 401 })).fn), []);
  assert.deepEqual(await discover(path, fakeFetch(() => jsonResponse({ nope: true })).fn), []);
  assert.deepEqual(await discover(path, (async () => { throw new Error("offline"); }) as typeof fetch), []);
});

test("discover labels the account with the GitHub login", async () => {
  const path = authFile(login);
  const { fn, calls } = fakeFetch(() => jsonResponse(quota({ entitlement: 300 })));
  const [account] = await discover(path, fn);
  assert.equal(account?.label, "OpenCode Copilot (octocat)");
  assert.deepEqual(account?.input, { provider: "github-copilot", authPath: path });
  assert.equal(calls[0]?.init?.headers && (calls[0].init.headers as Record<string, string>).Authorization, "token gho_fake");

  const anonymous = await discover(path, fakeFetch(() => jsonResponse(quota({ entitlement: 300 }, { login: undefined }))).fn);
  assert.equal(anonymous[0]?.label, "OpenCode Copilot");
});

test("fetchUsage fails when the login disappeared", async () => {
  const input = { provider: "github-copilot", authPath: join(tempDir(), "missing.json") };
  await assert.rejects(fetchUsage(input, fakeFetch(() => jsonResponse({})).fn), /no longer exists/);
});

test("fetchUsage maps 401/403 to unavailable and others to errors", async () => {
  const input = { provider: "github-copilot", authPath: authFile(login) };
  const rejected = await fetchUsage(input, fakeFetch(() => new Response("", { status: 403 })).fn);
  assert.deepEqual(rejected, { status: "unavailable", problem: { kind: "rejected", status: 403, refreshedBy: "opencode" } });
  await assert.rejects(fetchUsage(input, fakeFetch(() => new Response("", { status: 502 })).fn), /returned 502/);
});

test("fetchUsage computes the premium window and details", async () => {
  const input = { provider: "github-copilot", authPath: authFile(login) };
  const report = await fetchUsage(input, fakeFetch(() => jsonResponse(quota({ entitlement: 300, remaining: 225 }))).fn);
  if (report.status !== "available") return assert.fail("expected available");
  assert.equal(report.windows[0]?.usedPct, 25);
  assert.equal(report.windows[0]?.resetsAt, "2030-02-01");
  assert.deepEqual(report.details, [
    { id: "used", label: "Premium credits", value: "75 / 300" },
    { id: "plan", label: "Plan", value: "pro" },
  ]);
});

test("fetchUsage prefers credits_used and caps utilization at 100", async () => {
  const input = { provider: "github-copilot", authPath: authFile(login) };
  const report = await fetchUsage(input, fakeFetch(() => jsonResponse(quota({ entitlement: 100, credits_used: 150, remaining: 0 }, { copilot_plan: undefined }))).fn);
  if (report.status !== "available") return assert.fail("expected available");
  assert.equal(report.windows[0]?.usedPct, 100);
  assert.equal(report.details?.length, 1);
});

test("fetchUsage returns an empty report for unlimited or missing quotas", async () => {
  const input = { provider: "github-copilot", authPath: authFile(login) };
  const empty = { status: "available", windows: [], balances: [], details: [] };
  assert.deepEqual(await fetchUsage(input, fakeFetch(() => jsonResponse(quota({ unlimited: true, entitlement: 0 }))).fn), empty);
  assert.deepEqual(await fetchUsage(input, fakeFetch(() => jsonResponse(quota(undefined))).fn), empty);
  assert.deepEqual(await fetchUsage(input, fakeFetch(() => jsonResponse(quota({ entitlement: 0 }))).fn), empty);
});
