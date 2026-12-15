import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { normalizeBaseUrl, parseJsonc, readCandidates, readKey } from "../server/litellm/config.js";
import { inputSchema } from "../server/litellm/input.js";
import { discover, fetchUsage } from "../server/litellm/usage.js";
import { fakeFetch, hasSqlite, jsonResponse, sqlite, tempDir } from "./helpers.js";

function write(path: string, content: unknown): string {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, typeof content === "string" ? content : JSON.stringify(content));
  return path;
}

test("normalizeBaseUrl strips slashes and a trailing /v1", () => {
  assert.equal(normalizeBaseUrl(" https://llm.example.com/v1/ "), "https://llm.example.com");
  assert.equal(normalizeBaseUrl("https://llm.example.com//"), "https://llm.example.com");
  assert.equal(normalizeBaseUrl("https://llm.example.com/api"), "https://llm.example.com/api");
});

test("parseJsonc drops comments and trailing commas but keeps strings intact", () => {
  const text = `{
    // line comment
    "url": "https://a.example/x", /* block
    comment */
    "note": "has // and /* inside \\" quote",
    "list": [1, 2,],
  }`;
  assert.deepEqual(parseJsonc(text), {
    url: "https://a.example/x",
    note: 'has // and /* inside " quote',
    list: [1, 2],
  });
});

test("parseJsonc throws on invalid JSON", () => {
  assert.throws(() => parseJsonc("{ nope"));
});

test("readCandidates merges opencode.jsonc and the own config, the latter winning", async () => {
  const config = tempDir();
  write(
    join(config, "opencode", "opencode.jsonc"),
    `{
      // providers
      "provider": {
        "alpha": { "name": "Alpha", "options": { "baseURL": "https://alpha.example.com/v1/" } },
        "beta": { "options": { "baseURL": "https://beta.example.com" } },
        "skipped": { "options": {} },
      },
    }`,
  );
  write(join(config, "litellm-usage", "config.json"), {
    providers: {
      beta: "https://beta2.example.com/v1",
      gamma: { baseUrl: "https://gamma.example.com", name: "Gamma" },
      bad: { baseUrl: "  " },
    },
  });
  const found = await readCandidates({ XDG_CONFIG_HOME: config });
  assert.deepEqual(found, [
    { provider: "alpha", name: "Alpha", baseUrl: "https://alpha.example.com" },
    { provider: "beta", name: "beta", baseUrl: "https://beta2.example.com" },
    { provider: "gamma", name: "Gamma", baseUrl: "https://gamma.example.com" },
  ]);
});

test("readCandidates returns nothing when no config exists", async () => {
  assert.deepEqual(await readCandidates({ XDG_CONFIG_HOME: tempDir() }), []);
});

test("readKey reads and trims key entries, ignoring blanks", async () => {
  const path = write(join(tempDir(), "auth.json"), { a: { type: "api", key: " fake-key " }, b: { key: " " }, c: "x" });
  assert.equal(await readKey(path, "a"), "fake-key");
  assert.equal(await readKey(path, "b"), null);
  assert.equal(await readKey(path, "c"), null);
  assert.equal(await readKey(path, "missing"), null);
});

test("readKey falls back to the credential table", { skip: !hasSqlite }, async () => {
  const dir = tempDir();
  sqlite(
    join(dir, "opencode.db"),
    `create table credential (integration_id text, value text, active integer, time_updated integer);
     insert into credential values ('it''s', '{"type":"key","key":"db-fake"}', 1, 1);
     insert into credential values ('it''s', '{"type":"oauth","refresh":"x"}', 1, 2);`,
  );
  assert.equal(await readKey(join(dir, "auth.json"), "it's"), "db-fake");
});

test("input schema requires a URL base and is strict", () => {
  const ok = { provider: "p", authPath: "/a", baseUrl: "https://x.example" };
  assert.equal(inputSchema.safeParse(ok).success, true);
  assert.equal(inputSchema.safeParse({ ...ok, baseUrl: "x" }).success, false);
  assert.equal(inputSchema.safeParse({ ...ok, extra: 1 }).success, false);
});

const info = (user_info: object) => ({ user_info: { spend: 0, max_budget: null, ...user_info } });

test("fetchUsage fails without a key and maps 401 to unavailable", async () => {
  const dir = tempDir();
  const missing = { provider: "p", authPath: join(dir, "none.json"), baseUrl: "https://llm.example.com" };
  await assert.rejects(fetchUsage(missing, fakeFetch(() => jsonResponse({})).fn), /no longer exists/);

  const authPath = write(join(dir, "auth.json"), { p: { type: "api", key: "fake" } });
  const input = { provider: "p", authPath, baseUrl: "https://llm.example.com" };
  const rejected = await fetchUsage(input, fakeFetch(() => new Response("", { status: 401 })).fn);
  assert.deepEqual(rejected, { status: "unavailable", problem: { kind: "rejected", status: 401, refreshedBy: "opencode" } });
  await assert.rejects(fetchUsage(input, fakeFetch(() => new Response("", { status: 500 })).fn), /returned 500/);
});

test("fetchUsage with a budget returns a window and a Spent detail", async () => {
  const authPath = write(join(tempDir(), "auth.json"), { p: { type: "api", key: "fake" } });
  const input = { provider: "p", authPath, baseUrl: "https://llm.example.com" };
  const { fn, calls } = fakeFetch(() => jsonResponse(info({ spend: 30, max_budget: 120, budget_duration: "30d", budget_reset_at: "2030-03-01" })));
  const report = await fetchUsage(input, fn);
  assert.equal(calls[0]?.url, "https://llm.example.com/user/info");
  if (report.status !== "available") return assert.fail("expected available");
  assert.equal(report.windows[0]?.usedPct, 25);
  assert.equal(report.windows[0]?.label, "30-day budget");
  assert.equal(report.windows[0]?.shortLabel, "30d");
  assert.equal(report.windows[0]?.resetsAt, "2030-03-01");
  assert.deepEqual(report.balances, []);
  assert.deepEqual(report.details, [{ id: "spent", label: "Spent", value: "$30.00 / $120.00" }]);
});

test("fetchUsage without a limit reports a plain spend balance", async () => {
  const authPath = write(join(tempDir(), "auth.json"), { p: { type: "api", key: "fake" } });
  const input = { provider: "p", authPath, baseUrl: "https://llm.example.com" };
  const report = await fetchUsage(input, fakeFetch(() => jsonResponse(info({ spend: 4.2, max_budget: 0 }))).fn);
  if (report.status !== "available") return assert.fail("expected available");
  assert.deepEqual(report.windows, []);
  assert.deepEqual(report.details, []);
  assert.deepEqual(report.balances, [{ id: "budget_usd", label: "Spent", used: 4.2, remaining: null, limit: null, unit: "usd", tone: "ok" }]);
});

test("fetchUsage caps utilization at 100", async () => {
  const authPath = write(join(tempDir(), "auth.json"), { p: { key: "fake" } });
  const input = { provider: "p", authPath, baseUrl: "https://llm.example.com" };
  const report = await fetchUsage(input, fakeFetch(() => jsonResponse(info({ spend: 20, max_budget: 10 }))).fn);
  if (report.status !== "available") return assert.fail("expected available");
  assert.equal(report.windows[0]?.usedPct, 100);
  assert.equal(report.windows[0]?.label, "Budget");
});

test("discover lists reachable providers and labels them with the identity", async () => {
  const config = tempDir();
  const previous = process.env.XDG_CONFIG_HOME;
  process.env.XDG_CONFIG_HOME = config;
  try {
    write(join(config, "litellm-usage", "config.json"), {
      providers: {
        good: { baseUrl: "https://good.example.com", name: "Good" },
        plain: "https://plain.example.com",
        denied: "https://denied.example.com",
        nokey: "https://nokey.example.com",
      },
    });
    const authPath = write(join(tempDir(), "auth.json"), {
      good: { key: "k1" },
      plain: { key: "k2" },
      denied: { key: "k3" },
    });
    const { fn } = fakeFetch((url) => {
      if (url.startsWith("https://good.")) return jsonResponse(info({ user_email: "me@example.com" }));
      if (url.startsWith("https://plain.")) return jsonResponse(info({}));
      return new Response("", { status: 401 });
    });
    const accounts = await discover(authPath, fn);
    assert.deepEqual(accounts.map((a) => a.label), ["Good (me@example.com)", "plain"]);
    assert.deepEqual(accounts[0]?.input, { provider: "good", authPath, baseUrl: "https://good.example.com" });
  } finally {
    if (previous === undefined) delete process.env.XDG_CONFIG_HOME;
    else process.env.XDG_CONFIG_HOME = previous;
  }
});
