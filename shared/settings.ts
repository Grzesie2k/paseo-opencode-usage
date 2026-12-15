import { defineSettings } from "@getpaseo/plugin";
import { z } from "zod";

/** Portal base URL, empty until configured. */
export const endpointSchema = z
  .string()
  .default("")
  .refine((value) => value.trim() === "" || /^https:\/\/[^\s/]+/.test(value.trim()), "Expected an https:// URL");

/** Empty means the OpenCode default location. */
const location = z.string().default("");
const enabled = z.boolean().default(true);

export const providerSchemas = {
  bitropy: z.object({ enabled, endpoint: endpointSchema, apiKey: z.string().default("") }),
  copilot: z.object({ enabled, authPath: location }),
  litellm: z.object({ enabled, authPath: location }),
  local: z.object({ enabled, dbPath: location }),
};

export const settingsSchema = z.object({
  bitropy: providerSchemas.bitropy.prefault({}),
  copilot: providerSchemas.copilot.prefault({}),
  litellm: providerSchemas.litellm.prefault({}),
  local: providerSchemas.local.prefault({}),
});

export type Settings = z.output<typeof settingsSchema>;
export type ProviderId = keyof Settings;

export const usageSettings = defineSettings({
  id: "providers",
  scope: "host",
  version: 1,
  schema: settingsSchema,
});
