import type { PluginServerContext } from "@getpaseo/plugin/server";
import { inputSchema as bitropyInput } from "./server/bitropy/input.js";
import { discover as discoverBitropy, fetchUsage as fetchBitropy } from "./server/bitropy/usage.js";
import { inputSchema as copilotInput } from "./server/copilot/input.js";
import { discover as discoverCopilot, fetchUsage as fetchCopilot } from "./server/copilot/usage.js";
import { inputSchema as localInput } from "./server/local/input.js";
import { discover as discoverLocal, fetchUsage as fetchLocal } from "./server/local/usage.js";
import { inputSchema as litellmInput } from "./server/litellm/input.js";
import { discover as discoverLitellm, fetchUsage as fetchLitellm } from "./server/litellm/usage.js";

export default function contribute(server: PluginServerContext) {
  server.registerUsageSource({
    id: "opencode-bitropy",
    label: "Bitropy",
    input: bitropyInput,
    discover: (scope) => (scope.kind === "global" ? discoverBitropy() : Promise.resolve([])),
    fetch: fetchBitropy,
  });
  server.registerUsageSource({
    id: "opencode-copilot",
    label: "GitHub Copilot",
    input: copilotInput,
    discover: (scope) => (scope.kind === "global" ? discoverCopilot() : Promise.resolve([])),
    fetch: fetchCopilot,
  });
  server.registerUsageSource({
    id: "opencode-litellm",
    label: "LiteLLM",
    input: litellmInput,
    discover: (scope) => (scope.kind === "global" ? discoverLitellm() : Promise.resolve([])),
    fetch: fetchLitellm,
  });
  server.registerUsageSource({
    id: "opencode-local",
    label: "OpenCode",
    input: localInput,
    discover: (scope) => (scope.kind === "global" ? discoverLocal() : Promise.resolve([])),
    fetch: fetchLocal,
  });
  return () => {};
}
