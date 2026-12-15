import type { PluginSurfaceProps } from "@getpaseo/plugin/client";
import { useSettings } from "@getpaseo/plugin/client";
import { Icon, Loading, ScrollView, SettingsAction, SettingsInput, SettingsRow, SettingsSection } from "@getpaseo/plugin/client/ui";
import React, { useState } from "react";
import { Pressable, Text, View } from "react-native";
import { providerIcons } from "../shared/icons.js";
import { endpointSchema, usageSettings, type ProviderId, type Settings } from "../shared/settings.js";

interface Field {
  key: string;
  label: string;
  hint: string;
  dynamicHint?: (draft: Draft) => string;
  placeholder: string;
  kind: "path" | "url" | "secret";
  required?: boolean;
}

interface ProviderInfo {
  id: ProviderId;
  title: string;
  description: string;
  fields: Field[];
}

const location = (key: string, label: string, hint: string, placeholder: string): Field => ({ key, label, hint, placeholder, kind: "path" });

const PROVIDERS: ProviderInfo[] = [
  {
    id: "bitropy",
    title: "Bitropy",
    description: "Budget of a Bitropy account, read from the portal with your API key.",
    fields: [
      { key: "endpoint", label: "Portal URL", hint: "Base URL of the Bitropy portal, https://…", placeholder: "https://portal.example.com", kind: "url", required: true },
      { key: "apiKey", label: "API key", hint: "API key created in the Bitropy portal", dynamicHint: (draft) => { const base = (draft.endpoint ?? "").trim().replace(/\/+$/, ""); return /^https:\/\//.test(base) ? `Create one at ${base}/dashboard/api-keys` : "Create one under API keys in the Bitropy portal"; }, placeholder: "sk_bit_…", kind: "secret", required: true },
    ],
  },
  {
    id: "copilot",
    title: "GitHub Copilot",
    description: "Premium request quota of the Copilot login stored by OpenCode.",
    fields: [location("authPath", "OpenCode auth file", "Leave empty for ~/.local/share/opencode/auth.json", "default location")],
  },
  {
    id: "litellm",
    title: "LiteLLM",
    description: "Spend and budget of OpenCode providers that point at a LiteLLM gateway.",
    fields: [location("authPath", "OpenCode auth file", "Leave empty for ~/.local/share/opencode/auth.json", "default location")],
  },
  {
    id: "local",
    title: "OpenCode (local)",
    description: "Cost and tokens of your own OpenCode sessions: today, 7 and 30 days.",
    fields: [location("dbPath", "OpenCode database", "Leave empty for ~/.local/share/opencode/opencode.db", "default location")],
  },
];

type Draft = Record<string, string>;

function toDraft(info: ProviderInfo, config: Record<string, unknown>): Draft {
  return Object.fromEntries(info.fields.map((f) => [f.key, typeof config[f.key] === "string" ? (config[f.key] as string) : ""]));
}

function fieldError(field: Field, value: string): string | undefined {
  const text = value.trim();
  if (!text) return field.required ? "Required" : undefined;
  if (field.kind !== "url") return undefined;
  const result = endpointSchema.safeParse(text);
  return result.success ? undefined : result.error.issues[0]?.message;
}

function fromDraft(info: ProviderInfo, draft: Draft): Record<string, string> {
  return Object.fromEntries(info.fields.map((f) => [f.key, draft[f.key]?.trim() ?? ""]));
}

function summary(info: ProviderInfo, config: Record<string, unknown>): string {
  const shown = info.fields.filter((f) => f.kind !== "secret" && typeof config[f.key] === "string" && config[f.key]);
  const secret = info.fields.find((f) => f.kind === "secret");
  if (secret && !config[secret.key]) return "Not configured";
  return shown.length ? shown.map((f) => `${f.label}: ${config[f.key]}`).join(" · ") : "Default settings";
}

export function UsageSettingsScreen({ theme }: PluginSurfaceProps) {
  const settings = useSettings(usageSettings);
  const [editing, setEditing] = useState<{ id: ProviderId; draft: Draft; epoch: number; enabling: boolean } | null>(null);

  if (settings.status === "loading") return <Loading />;
  if (settings.status === "error") {
    return (
      <SettingsSection title="OpenCode usage">
        <SettingsRow label="Could not load settings" error={settings.error} />
        <SettingsAction label="Settings" actionLabel="Retry" onPress={() => void settings.reload()} />
      </SettingsSection>
    );
  }
  if (settings.status === "invalid") {
    return (
      <SettingsSection title="OpenCode usage">
        <SettingsRow label="Stored settings are invalid" error={settings.error} />
        <SettingsAction label="Start over" hint="Discards the stored settings" actionLabel="Reset" onPress={() => void settings.reset()} />
      </SettingsSection>
    );
  }

  const c = theme.colors;
  const { values, revision } = settings;
  const patch = (id: ProviderId, changes: Record<string, unknown>) =>
    settings.save({ ...values, [id]: { ...values[id], ...changes } } as Settings, revision);

  if (editing) {
    const info = PROVIDERS.find((p) => p.id === editing.id)!;
    const errors = Object.fromEntries(info.fields.map((f) => [f.key, fieldError(f, editing.draft[f.key] ?? "")]));
    const valid = info.fields.every((f) => !errors[f.key]);
    const close = () => setEditing(null);
    const save = async () => {
      if (!valid) return;
      const saved = await patch(editing.id, { ...fromDraft(info, editing.draft), enabled: editing.enabling ? true : values[editing.id].enabled });
      if (saved) close();
    };
    return (
      <ScrollView>
        <SettingsSection title={editing.enabling ? `Enable ${info.title}` : `Edit ${info.title}`}>
          <SettingsRow label={info.description} />
          {info.fields.map((f) => (
            <SettingsInput
              key={`${f.key}-${editing.epoch}`}
              label={f.label}
              hint={f.dynamicHint ? f.dynamicHint(editing.draft) : f.hint}
              placeholder={f.placeholder}
              initialValue={editing.draft[f.key]}
              error={errors[f.key]}
              secureTextEntry={f.kind === "secret"}
              onChangeText={(text: string) => setEditing((e) => (e ? { ...e, draft: { ...e.draft, [f.key]: text } } : e))}
            />
          ))}
        </SettingsSection>
        {settings.saveError ? <SettingsRow label="Save failed" error={settings.saveError} /> : null}
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, padding: 12 }}>
          <Tile
            theme={theme}
            primary
            label={settings.saving ? "Saving…" : editing.enabling ? "Enable" : "Save"}
            disabled={!valid || settings.saving}
            onPress={() => void save()}
          />
          <Tile
            theme={theme}
            label="Use defaults"
            onPress={() => setEditing({ ...editing, epoch: editing.epoch + 1, draft: toDraft(info, usageDefaults(info.id)) })}
          />
          <Tile theme={theme} label="Cancel" onPress={close} />
        </View>
      </ScrollView>
    );
  }

  const startEditing = (info: ProviderInfo, enabling: boolean) =>
    setEditing({ id: info.id, draft: toDraft(info, values[info.id]), epoch: 0, enabling });

  return (
    <ScrollView>
      <SettingsSection title="Providers">
        {settings.saveError ? <SettingsRow label="Save failed" error={settings.saveError} /> : null}
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 12, padding: 12 }}>
          {PROVIDERS.map((info) => {
            const config = values[info.id];
            return (
              <View
                key={info.id}
                style={{
                  flexGrow: 1,
                  flexBasis: 260,
                  gap: 8,
                  padding: 14,
                  borderRadius: 12,
                  borderWidth: 1,
                  borderColor: config.enabled ? c.accent : c.border,
                  backgroundColor: c.surface1,
                  opacity: config.enabled ? 1 : 0.8,
                }}
              >
                <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                    <Icon icon={{ svg: providerIcons[info.id] }} size={18} color={c.foreground} />
                    <Text style={{ color: c.foreground, fontSize: 15, fontWeight: "600" }}>{info.title}</Text>
                  </View>
                  <Text style={{ color: config.enabled ? c.accent : c.foregroundMuted, fontSize: 12 }}>
                    {config.enabled ? "Enabled" : "Disabled"}
                  </Text>
                </View>
                <Text style={{ color: c.foregroundMuted, fontSize: 13 }}>{info.description}</Text>
                <Text style={{ color: c.foregroundMuted, fontSize: 12 }}>{summary(info, config)}</Text>
                <View style={{ flexDirection: "row", gap: 8, marginTop: 4 }}>
                  <Tile
                    theme={theme}
                    label={config.enabled ? "Disable" : "Enable…"}
                    disabled={settings.saving}
                    onPress={() => (config.enabled ? void patch(info.id, { enabled: false }) : startEditing(info, true))}
                  />
                  <Tile theme={theme} label="Edit" onPress={() => startEditing(info, false)} />
                </View>
              </View>
            );
          })}
        </View>
      </SettingsSection>
    </ScrollView>
  );
}

function usageDefaults(id: ProviderId): Record<string, unknown> {
  return usageSettings.schema.parse({})[id];
}

function Tile({ theme, label, onPress, disabled, primary }: { theme: PluginSurfaceProps["theme"]; label: string; onPress(): void; disabled?: boolean; primary?: boolean }) {
  const c = theme.colors;
  return (
    <Pressable
      accessibilityRole="button"
      disabled={disabled}
      onPress={onPress}
      style={{
        paddingVertical: 6,
        paddingHorizontal: 12,
        borderRadius: 999,
        borderWidth: 1,
        borderColor: primary ? c.accent : c.border,
        backgroundColor: primary ? c.accent : c.surface2,
        opacity: disabled ? 0.5 : 1,
      }}
    >
      <Text style={{ color: primary ? c.accentForeground : c.foreground, fontSize: 13, fontWeight: "500" }}>{label}</Text>
    </Pressable>
  );
}
