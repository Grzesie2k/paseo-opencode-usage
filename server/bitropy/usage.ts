import { z } from "zod";
import {
  hashAccountKey,
  toneFromUsedPct,
  unavailable,
  windowFromUsedPct,
  type UsageAccount,
  type UsageReport,
} from "@getpaseo/plugin/server/usage";
import { formatUsd } from "../format.js";
import type { Input } from "./input.js";
import { dbPath, readLogins } from "./config.js";

const money = z.union([z.string(), z.number()]).transform(Number).pipe(z.number().finite());

const budgetSchema = z.object({
  scope: z.string(),
  max_budget: money,
  current_spend: money,
  remaining: money.nullable().optional(),
  budget_duration: z.string().nullable().optional(),
  cycle_ends_at: z.string().nullable().optional(),
  binding: z.boolean().optional(),
});

const bodySchema = z.object({ budgets: z.array(budgetSchema) });
const responseSchema = z.union([z.object({ data: bodySchema }).transform((r) => r.data), bodySchema]);

function durationDays(duration: string | null | undefined): string | undefined {
  if (duration === "monthly") return undefined;
  return duration?.match(/^(\d+)d$/)?.[1];
}

function scopeLabel(scope: string): string {
  const name = scope.replace(/_/g, " ");
  return `${name.charAt(0).toUpperCase()}${name.slice(1)} budget`;
}

const REFRESH_SKEW_MS = 30_000;

function isStale(expiresAt: number | undefined): boolean {
  return expiresAt !== undefined && expiresAt * 1000 <= Date.now() + REFRESH_SKEW_MS;
}

export async function discover(path = dbPath()): Promise<UsageAccount[]> {
  return (await readLogins(path)).filter((login) => login.portalUrl).map((login) => ({
    key: hashAccountKey(`${path}:bitropy:${login.credentialId}`),
    label: login.email ? `Bitropy (${login.email})` : "Bitropy",
    harness: "OpenCode",
    input: { dbPath: path, credentialId: login.credentialId },
  }));
}

export async function fetchUsage(input: Input, fetchApi: typeof fetch = fetch): Promise<UsageReport> {
  const [login] = await readLogins(input.dbPath, input.credentialId);
  if (!login) throw new Error("Bitropy login no longer exists");
  // OpenCode owns token refresh; refreshing here could rotate the token out from under it.
  if (isStale(login.expiresAt)) return unavailable({ kind: "rejected", status: 401, refreshedBy: "opencode" });

  if (!login.portalUrl) throw new Error("Portal URL could not be determined");
  const response = await fetchApi(`${login.portalUrl}/api/v1/llm-router/me/usage`, {
    headers: { Authorization: `Bearer ${login.accessToken}`, Accept: "application/json" },
    signal: AbortSignal.timeout(15_000),
  });
  if (response.status === 401 || response.status === 403)
    return unavailable({ kind: "rejected", status: response.status, refreshedBy: "opencode" });
  if (!response.ok) throw new Error(`Bitropy usage API returned ${response.status}`);

  const budgets = responseSchema.parse(await response.json()).budgets;
  // Each budget is a separate cap; the binding one is the effective limit.
  const sorted = [...budgets].sort((a, b) => Number(b.binding ?? false) - Number(a.binding ?? false));
  const main = sorted[0];

  const windows = main && main.max_budget > 0
    ? (() => {
        const pct = (main.current_spend / main.max_budget) * 100;
        const days = durationDays(main.budget_duration);
        return [
          windowFromUsedPct({
            id: "budget",
            label: days ? `${days}-day budget` : main.budget_duration === "monthly" ? "Monthly budget" : "Budget",
            shortLabel: days ? `${days}d` : main.budget_duration === "monthly" ? "mo" : "",
            utilizationPct: Math.min(100, pct),
            resetsAt: main.cycle_ends_at ?? null,
            tone: toneFromUsedPct(pct),
          }),
        ];
      })()
    : [];

  return {
    status: "available",
    windows,
    // The window already draws the main budget's bar, so only the other budgets become balances.
    balances: sorted.slice(windows.length).map((b, i) => {
      const limit = b.max_budget > 0 ? b.max_budget : null;
      const pct = limit === null ? 0 : (b.current_spend / limit) * 100;
      return {
        id: `budget_usd_${i + windows.length}`,
        label: scopeLabel(b.scope),
        used: b.current_spend,
        remaining: limit === null ? null : Math.max(0, b.remaining ?? limit - b.current_spend),
        limit,
        unit: "usd" as const,
        resetsAt: b.cycle_ends_at ?? null,
        tone: toneFromUsedPct(pct),
      };
    }),
    details:
      main && windows.length > 0
        ? [{ id: "spent", label: "Spent", value: `${formatUsd(main.current_spend)} / ${formatUsd(main.max_budget)}` }]
        : [],
  };
}
