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
import { fetchBudgets, normalizeEndpoint } from "./portal.js";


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

export interface Connection {
  endpoint: string;
  apiKey: string;
}

export type ConnectionProvider = () => Promise<Connection>;

export async function discover(getConnection: ConnectionProvider): Promise<UsageAccount[]> {
  const { endpoint, apiKey } = await getConnection();
  if (!endpoint.trim() || !apiKey.trim()) return [];
  return [
    {
      key: hashAccountKey(`bitropy:${normalizeEndpoint(endpoint)}`),
      label: "Bitropy",
      harness: "OpenCode",
      input: { endpoint: normalizeEndpoint(endpoint) },
    },
  ];
}

export async function fetchUsage(input: Input, getConnection: ConnectionProvider, fetchApi: typeof fetch = fetch): Promise<UsageReport> {
  const { endpoint, apiKey } = await getConnection();
  if (!apiKey.trim()) throw new Error("Bitropy API key is not set");
  // A stale account must never receive a key that was saved for another portal.
  if (normalizeEndpoint(endpoint) !== normalizeEndpoint(input.endpoint)) throw new Error("Bitropy portal URL changed; waiting for refresh");
  const response = await fetchBudgets(input.endpoint, apiKey.trim(), fetchApi);
  // Revoked or deleted key: the user has to create a new one.
  if (response.status === 401 || response.status === 403) return unavailable({ kind: "rejected", status: response.status, refreshedBy: "user" });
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
