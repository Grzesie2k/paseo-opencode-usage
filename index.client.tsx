import type { PluginClientContext } from "@getpaseo/plugin/client";
import { UsageSettingsScreen } from "./client/settings-screen.js";

export default function contribute(client: PluginClientContext) {
  const cleanup = client.addSettingsScreen({
    id: "providers",
    title: "OpenCode usage",
    icon: "Gauge",
    Component: UsageSettingsScreen,
  });
  return () => void cleanup();
}
