# paseo-opencode-usage

See how much of your LLM budget and quota you have used. A [Paseo](https://paseo.sh) plugin that adds OpenCode usage and budgets to the Usage panel. [OpenCode](https://opencode.ai) is a terminal AI coding agent; [Bitropy](#bitropy) is an LLM router/proxy with per-budget spend limits, and one of the sources below reads its budget API.

A [Paseo](https://paseo.sh) plugin that shows usage and budgets for OpenCode providers in the Usage panel. One plugin, four sources:

| Source | Shows | Reads from |
| --- | --- | --- |
| `opencode-bitropy` | Monthly router budget, per-budget spend and limit | Portal URL and API key from the plugin settings |
| `opencode-copilot` | GitHub Copilot premium quota | Copilot login in OpenCode (`auth.json` or the `credential` table of `opencode.db`) |
| `opencode-local` | Cost and tokens for today, the last 7 days and the last 30 days, across all providers | Session totals in the OpenCode database (`opencode.db`) |
| `opencode-litellm` | LiteLLM proxy budget | Provider API keys in OpenCode's `auth.json` and base URLs in `opencode.jsonc` |

Each source discovers its own accounts and shows nothing when no matching login exists.

## How it works

### Bitropy

Calls `GET <portal URL>/api/v1/llm-router/me/usage` with your API key as a bearer token. Create the key at `<portal URL>/dashboard/api-keys`, then set the portal URL and the key under **Settings → OpenCode usage → Bitropy**. Both are required; the source shows nothing until they are set.

The key is stored in the plugin's host settings, not encrypted. When the portal answers 401 or 403 (key revoked or deleted) the source shows as unavailable until you enter a new key.

### Enabling providers

**Settings → OpenCode usage** lists every provider as a tile. Disable one to drop it from the Usage panel; enabling one asks for its settings first. File locations (OpenCode database, auth file) default to the OpenCode data directory when left empty, and `~/` is expanded. All providers are enabled by default.

### GitHub Copilot

Uses the Copilot token OpenCode stores (in `auth.json`, or in the `credential` table of `opencode.db` for newer OpenCode) to query the Copilot quota.

### LiteLLM

Finds providers with an explicit `baseURL` in `~/.config/opencode/opencode.jsonc`, or in `~/.config/litellm-usage/config.json`, and queries `/user/info` with the provider key from `auth.json` (or the `credential` table of `opencode.db`).

### Local usage

Sums the `cost` and token columns of the `session_v2` table (or the legacy `session` table on older OpenCode) in `opencode.db` (read-only, a few milliseconds). A session counts toward the day it was last updated.

### Security and credentials

The plugin reads credentials that OpenCode keeps locally (`auth.json`, or the `credential` table of `opencode.db`) and, for Bitropy, the API key you type into the plugin settings. Nothing is written back, and the plugin does not log them. Each credential is sent only to the endpoint of the source that needs it:

- Bitropy API key: the portal URL you configured (must be `https://`).
- GitHub Copilot token: `https://api.github.com/copilot_internal/user`.
- LiteLLM provider key: the `baseURL` configured for that provider in your OpenCode or LiteLLM config.
- The local source reads `opencode.db` with `sqlite3` and makes no network calls.

The Bitropy key is stored in the plugin's host settings, not encrypted, so use a key you can revoke. Plugins run unsandboxed in Paseo; read the code before installing.

## Requirements

- Paseo `>= 0.15.1`
- `sqlite3` on `PATH` (local source)
- A logged-in OpenCode provider for each source you want to see

## Install

```sh
npm install
paseo plugin install "$PWD"
```

## Develop

```sh
npm run typecheck
paseo plugin reload paseo-opencode-usage
paseo usage
```

## License

MIT
