import type { PluginServerContext } from "@getpaseo/plugin/server";
import type { UsageAccount } from "@getpaseo/plugin/server/usage";
import { usageSettings, type ProviderId, type Settings } from "./shared/settings.js";
import { authPath as copilotAuthPath } from "./server/copilot/config.js";
import { authPath as litellmAuthPath } from "./server/litellm/config.js";
import { dbPath } from "./server/opencode-db.js";
import { resolvePath } from "./server/paths.js";
import { inputSchema as bitropyInput, type Input as BitropyInput } from "./server/bitropy/input.js";
import { discover as discoverBitropy, fetchUsage as fetchBitropy } from "./server/bitropy/usage.js";
import { inputSchema as copilotInput } from "./server/copilot/input.js";
import { discover as discoverCopilot, fetchUsage as fetchCopilot } from "./server/copilot/usage.js";
import { inputSchema as localInput } from "./server/local/input.js";
import { discover as discoverLocal, fetchUsage as fetchLocal } from "./server/local/usage.js";
import { inputSchema as litellmInput } from "./server/litellm/input.js";
import { discover as discoverLitellm, fetchUsage as fetchLitellm } from "./server/litellm/usage.js";

export default function contribute(server: PluginServerContext) {
  const settings = server.registerSettings(usageSettings);
  const current = async (): Promise<Settings> => {
    const state = await settings.read();
    if (state.status !== "ready") throw new Error(`Invalid usage settings: ${state.error}`);
    return state.values;
  };
  // A disabled provider reports no accounts, so the Usage panel drops it.
  const discoverWhenEnabled =
    <Id extends ProviderId>(id: Id, discover: (config: Settings[Id]) => Promise<UsageAccount[]>) =>
    async (scope: { kind: string }) => {
      if (scope.kind !== "global") return [];
      const config = (await current())[id];
      return config.enabled ? discover(config) : [];
    };

  server.registerUsageSource({
    id: "opencode-bitropy",
    label: "Bitropy",
    icon: "icons/bitropy.svg",
    input: bitropyInput,
    discover: discoverWhenEnabled("bitropy", (config) => discoverBitropy(async () => config)),
    fetch: (input: BitropyInput) => fetchBitropy(input, async () => (await current()).bitropy),
  });
  server.registerUsageSource({
    id: "opencode-copilot",
    label: "GitHub Copilot",
    icon: "icons/copilot.svg",
    input: copilotInput,
    discover: discoverWhenEnabled("copilot", (config) => discoverCopilot(resolvePath(config.authPath, copilotAuthPath()))),
    fetch: fetchCopilot,
  });
  server.registerUsageSource({
    id: "opencode-litellm",
    label: "LiteLLM",
    icon: "icons/litellm.svg",
    input: litellmInput,
    discover: discoverWhenEnabled("litellm", (config) => discoverLitellm(resolvePath(config.authPath, litellmAuthPath()))),
    fetch: fetchLitellm,
  });
  server.registerUsageSource({
    id: "opencode-local",
    label: "OpenCode",
    icon: "icons/opencode.svg",
    input: localInput,
    discover: discoverWhenEnabled("local", (config) => discoverLocal(resolvePath(config.dbPath, dbPath()))),
    fetch: fetchLocal,
  });
  return () => {};
}
