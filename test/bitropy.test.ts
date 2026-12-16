import assert from "node:assert/strict";
import { test } from "node:test";
import { inputSchema } from "../server/bitropy/input.js";
import { fetchBudgets, normalizeEndpoint } from "../server/bitropy/portal.js";
import { discover, fetchUsage } from "../server/bitropy/usage.js";
import { fakeFetch, jsonResponse } from "./helpers.js";

const connection = (endpoint = "https://portal.example.com/", apiKey = "test-key") => async () => ({ endpoint, apiKey });
const input = { endpoint: "https://portal.example.com" };

test("normalizeEndpoint trims whitespace and trailing slashes", () => {
  assert.equal(normalizeEndpoint("  https://portal.example.com///  "), "https://portal.example.com");
});

test("fetchBudgets calls the usage endpoint with the bearer key", async () => {
  const { fn, calls } = fakeFetch(() => jsonResponse({}));
  await fetchBudgets("https://portal.example.com/", "k", fn);
  assert.equal(calls[0]?.url, "https://portal.example.com/api/v1/llm-router/me/usage");
  assert.deepEqual(calls[0]?.init?.headers, { Authorization: "Bearer k", Accept: "application/json" });
});

test("input schema requires a URL and rejects extra keys", () => {
  assert.equal(inputSchema.safeParse(input).success, true);
  assert.equal(inputSchema.safeParse({ endpoint: "nope" }).success, false);
  assert.equal(inputSchema.safeParse({ ...input, extra: 1 }).success, false);
});

test("discover returns nothing without endpoint or key", async () => {
  assert.deepEqual(await discover(connection("", "k")), []);
  assert.deepEqual(await discover(connection("https://x.example", "  ")), []);
});

test("discover returns one account keyed by the normalized endpoint", async () => {
  const [account] = await discover(connection());
  assert.equal(account?.label, "Bitropy");
  assert.deepEqual(account?.input, input);
  const [again] = await discover(connection("https://portal.example.com"));
  assert.equal(again?.key, account?.key);
});

test("fetchUsage refuses a missing key and a changed portal", async () => {
  const { fn } = fakeFetch(() => jsonResponse({ budgets: [] }));
  await assert.rejects(fetchUsage(input, connection("https://portal.example.com", " "), fn), /API key is not set/);
  await assert.rejects(fetchUsage(input, connection("https://other.example.com"), fn), /portal URL changed/);
});

test("fetchUsage reports rejected keys as unavailable", async () => {
  const { fn } = fakeFetch(() => new Response("", { status: 401 }));
  const report = await fetchUsage(input, connection(), fn);
  assert.equal(report.status, "unavailable");
});

test("fetchUsage throws on other HTTP errors", async () => {
  const { fn } = fakeFetch(() => new Response("", { status: 500 }));
  await assert.rejects(fetchUsage(input, connection(), fn), /returned 500/);
});

test("fetchUsage turns the binding budget into a window and others into balances", async () => {
  const { fn } = fakeFetch(() =>
    jsonResponse({
      data: {
        budgets: [
          { scope: "team_total", max_budget: "100", current_spend: "10", remaining: "90", budget_duration: "monthly" },
          { scope: "user", max_budget: 50, current_spend: "40.5", budget_duration: "7d", cycle_ends_at: "2030-01-01T00:00:00Z", binding: true },
        ],
      },
    }),
  );
  const report = await fetchUsage(input, connection(), fn);
  assert.equal(report.status, "available");
  if (report.status !== "available") return;
  assert.equal(report.windows.length, 1);
  assert.equal(report.windows[0]?.label, "7-day budget");
  assert.equal(report.windows[0]?.shortLabel, "7d");
  assert.equal(report.windows[0]?.usedPct, 81);
  assert.equal(report.windows[0]?.resetsAt, "2030-01-01T00:00:00Z");
  assert.deepEqual(report.details, [{ id: "spent", label: "Spent", value: "$40.50 / $50.00" }]);
  assert.equal(report.balances?.length, 1);
  const balance = report.balances?.[0];
  assert.equal(balance?.id, "budget_usd_1");
  assert.equal(balance?.label, "Team total budget");
  assert.equal(balance?.used, 10);
  assert.equal(balance?.remaining, 90);
  assert.equal(balance?.limit, 100);
});

test("fetchUsage caps utilization at 100 and labels monthly budgets", async () => {
  const { fn } = fakeFetch(() => jsonResponse({ budgets: [{ scope: "user", max_budget: 10, current_spend: 25, budget_duration: "monthly" }] }));
  const report = await fetchUsage(input, connection(), fn);
  if (report.status !== "available") return assert.fail("expected available");
  assert.equal(report.windows[0]?.usedPct, 100);
  assert.equal(report.windows[0]?.label, "Monthly budget");
  assert.equal(report.windows[0]?.shortLabel, "mo");
});

test("fetchUsage with no budget yields empty lists, and zero max_budget becomes an unlimited balance", async () => {
  const empty = fakeFetch(() => jsonResponse({ budgets: [] }));
  const none = await fetchUsage(input, connection(), empty.fn);
  assert.deepEqual(none, { status: "available", windows: [], balances: [], details: [] });

  const zero = fakeFetch(() => jsonResponse({ budgets: [{ scope: "user", max_budget: 0, current_spend: 3 }] }));
  const report = await fetchUsage(input, connection(), zero.fn);
  if (report.status !== "available") return assert.fail("expected available");
  assert.equal(report.windows.length, 0);
  assert.equal(report.balances?.[0]?.limit, null);
  assert.equal(report.balances?.[0]?.remaining, null);
  assert.equal(report.balances?.[0]?.used, 3);
});

test("fetchUsage rejects malformed bodies", async () => {
  const { fn } = fakeFetch(() => jsonResponse({ budgets: [{ scope: "user", max_budget: "abc", current_spend: 1 }] }));
  await assert.rejects(fetchUsage(input, connection(), fn));
});
