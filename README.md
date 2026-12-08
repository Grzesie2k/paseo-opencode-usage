# paseo-opencode-usage

A [Paseo](https://paseo.sh) plugin that shows usage and budgets for OpenCode providers in the Usage panel. One plugin, four sources:

| Source | Shows | Reads from |
| --- | --- | --- |
| `opencode-bitropy` | Monthly router budget, per-budget spend and limit | Portal token in the OpenCode database (`opencode.db`) |
| `opencode-copilot` | GitHub Copilot premium quota | Copilot login in OpenCode's `auth.json` |
| `opencode-local` | Cost and tokens for today, the last 7 days and the last 30 days, across all providers | Session totals in the OpenCode database (`opencode.db`) |
| `opencode-litellm` | LiteLLM proxy budget | Provider API keys in OpenCode's `auth.json` and base URLs in `opencode.jsonc` |

Each source discovers its own accounts and shows nothing when no matching login exists.

## How it works

### Bitropy

- Reads the active credential that carries a portal token from `~/.local/share/opencode/opencode.db` (or `$XDG_DATA_HOME/opencode/opencode.db`) with the `sqlite3` CLI in read-only mode.
- Detects the portal from the token's `iss` claim. If the token is not a JWT, it falls back to `OPENCODE_BITROPY_AUTH_PORTAL_URL` or `BITROPY_AUTH_PORTAL_URL`.
- Calls `GET /api/v1/llm-router/me/usage` on that portal.

### GitHub Copilot

Uses the Copilot token OpenCode stores in `auth.json` to query the Copilot quota.

### LiteLLM

Finds providers with an explicit `baseURL` in `~/.config/opencode/opencode.jsonc`, or in `~/.config/litellm-usage/config.json`, and queries `/user/info` with the provider key from `auth.json`.

### Local usage

Sums the `cost` and token columns of the `session` table in `opencode.db` (read-only, a few milliseconds). A session counts toward the day it was last updated.

### Tokens

The plugin never refreshes or writes credentials. OpenCode owns the logins, so an expired token shows as unavailable until OpenCode renews it.

## Requirements

- Paseo `>= 0.9.2`
- `sqlite3` on `PATH` (Bitropy source)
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
