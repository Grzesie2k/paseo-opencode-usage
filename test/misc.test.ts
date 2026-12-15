import assert from "node:assert/strict";
import { homedir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { findSvgIconProblem } from "@getpaseo/plugin";
import { formatCount, formatUsd } from "../server/format.js";
import { dbPath } from "../server/opencode-db.js";
import { resolvePath } from "../server/paths.js";
import { providerIcons } from "../shared/icons.js";
import { endpointSchema, settingsSchema } from "../shared/settings.js";

test("formatUsd formats dollars", () => {
  assert.equal(formatUsd(1234.5), "$1,234.50");
  assert.equal(formatUsd(0), "$0.00");
});

test("formatCount keeps at most two decimals", () => {
  assert.equal(formatCount(1234.567), "1,234.57");
  assert.equal(formatCount(300), "300");
});

test("resolvePath handles empty, tilde and absolute values", () => {
  assert.equal(resolvePath("  ", "/fallback"), "/fallback");
  assert.equal(resolvePath("~", "/fallback"), homedir());
  assert.equal(resolvePath("~/a/b.json", "/fallback"), join(homedir(), "a/b.json"));
  assert.equal(resolvePath(" /abs/x ", "/fallback"), "/abs/x");
  assert.equal(resolvePath("~other/x", "/fallback"), "~other/x");
});

test("dbPath honours XDG_DATA_HOME", () => {
  const previous = process.env.XDG_DATA_HOME;
  process.env.XDG_DATA_HOME = "/data";
  try {
    assert.equal(dbPath(), join("/data", "opencode", "opencode.db"));
  } finally {
    if (previous === undefined) delete process.env.XDG_DATA_HOME;
    else process.env.XDG_DATA_HOME = previous;
  }
});

test("settings schema fills defaults", () => {
  const settings = settingsSchema.parse({});
  assert.deepEqual(settings, {
    bitropy: { enabled: true, endpoint: "", apiKey: "" },
    copilot: { enabled: true, authPath: "" },
    litellm: { enabled: true, authPath: "" },
    local: { enabled: true, dbPath: "" },
  });
});

test("settings schema keeps partial overrides", () => {
  const settings = settingsSchema.parse({ copilot: { enabled: false } });
  assert.deepEqual(settings.copilot, { enabled: false, authPath: "" });
});

test("endpoint schema accepts empty and https, rejects the rest", () => {
  assert.equal(endpointSchema.safeParse("").success, true);
  assert.equal(endpointSchema.safeParse("  ").success, true);
  assert.equal(endpointSchema.safeParse("https://portal.example.com").success, true);
  assert.equal(endpointSchema.safeParse("http://portal.example.com").success, false);
  assert.equal(endpointSchema.safeParse("https://").success, false);
  assert.equal(endpointSchema.safeParse("portal.example.com").success, false);
});

test("provider icons are valid plugin SVGs", () => {
  for (const [name, svg] of Object.entries(providerIcons)) {
    assert.equal(findSvgIconProblem(svg), null, name);
  }
});
