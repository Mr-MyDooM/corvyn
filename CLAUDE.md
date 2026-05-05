# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Commands

```bash
bun install              # Install dependencies
bun run dev              # Start with auto-reload (watch mode)
bun start                # Start proxy on port 4000
bun run typecheck        # Type-check without emitting
bun run build            # Build with tsup to dist/
bun run benchmark.ts     # Run classifier accuracy benchmark (251 test cases)
```

CLI commands via bun:
```bash
bun run src/index.ts stats      # Today's usage and savings
bun run src/index.ts quota      # Free tier quota remaining
bun run src/index.ts doctor     # Diagnose setup issues
bun run src/index.ts currency   # View/change display currency
bun run src/index.ts init       # First-time setup wizard
```

## Architecture

CORVYN is an AI routing proxy: clients (OpenCode, Claude Code) POST to `localhost:4000`, and CORVYN classifies the task, picks the best available provider, and streams the response back.

### Request Flow

```
Client → POST /v1/chat/completions or /v1/messages
  → server.ts (Hono): format normalization (Anthropic → OpenAI)
  → router.ts: routeRequest()
      1. classifyTask() → TaskCategory (security/complex/generate/test/debug/medium/simple)
      2. detectMode() from model hint → auto | free | paid
      3. getRoutingOrderForTask() → ordered Provider[]
      4. Strip reasoning_content from messages (Cerebras rejects it)
      5. Loop providers: check quota → tryProvider() → stream SSE
      6. createSSEProxy(): strip non-standard fields, capture usage, write to DB, log
```

### Key Files

| File | Role |
|---|---|
| `src/index.ts` | CLI entry: 6 commands (start/stats/quota/init/doctor/currency) |
| `src/server.ts` | Hono app, endpoint routing, format conversion |
| `src/router.ts` | Core routing engine, SSE proxy, provider loop |
| `src/config.ts` | `CorvynConfig` type + TOML loader |
| `src/providers.ts` | `getAvailableProviders()`, cost calculation |
| `src/classifier.ts` | TF-IDF + tiebreakers, `classifyTask()` |
| `src/quota.ts` | RPM/RPD/TPM tracking, `hasQuota()`, `recordRequest()` |
| `src/deduplicator.ts` | Direct API key wins over OpenRouter for same model |
| `src/currency.ts` | Locale detection, exchange rates, `formatCost()` |
| `src/db/index.ts` | bun:sqlite init, schema (requests/quota_state/daily_stats/exchange_rates) |

### Provider Tiers

- `free`: Groq, Gemini, Cerebras, SambaNova, Mistral (rpm/rpd/tpm limits)
- `openrouter`: free models (`:free` suffix) and paid models
- `subscription`: OpenCode Go, OpenCode Zen
- `local`: Ollama (unlimited)
- `paid`: Anthropic, OpenAI, DeepSeek

### Routing Modes

Model hint `corvyn/auto` = free → subscription → paid. `corvyn/free` = free only. `corvyn/paid` = skip free.

## Critical Constraints

- **bun:sqlite only**: `better-sqlite3` fails on Bun (no native addon support)
- **No `hono/bun` serve**: use `Bun.serve()` directly
- **No Vercel AI SDK**: raw fetch + SSE parsing
- **No Zod**: manual validation
- **OpenRouter free models**: tier is `"openrouter"` not `"free"`. Identify them via `modelId.endsWith(":free")`
- **reasoning_content**: Qwen/DeepSeek R1 add this field; Corvyn strips it before forwarding (providers like Cerebras reject it)
- **Quota increments only on success**: failed requests do not burn quota

## Adding a Provider

1. `src/config.ts`: add interface, default config, merge function
2. `src/providers.ts`: add base URL, tier, build in `getAvailableProviders()`, add cost rates
3. `src/index.ts`: add to banner and connection checks
4. `corvyn.config.toml`: add example section
5. `AGENTS.md`: update provider table

## Config

Loaded from `./corvyn.config.toml` first, then `~/.corvyn/corvyn.config.toml`. API keys support `$VAR_NAME` and `env:VAR_NAME` env var syntax. DB stored at `~/.corvyn/corvyn.db`.
