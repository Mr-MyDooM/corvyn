export interface FreeProviderConfig {
  enabled: boolean;
  api_key: string;
  rpm?: number;
  rpd?: number;
  tpm?: number;
  models: string[];
}

export interface OpenRouterConfig {
  enabled: boolean;
  api_key: string;
  free_models: string[];
  paid_models: string[];
}

export interface PaidProviderConfig {
  enabled: boolean;
  api_key: string;
  models: string[];
}

export interface OpenCodeGoConfig {
  enabled: boolean;
  api_key: string;
  models: string[];
}

export interface OpenCodeZenConfig {
  enabled: boolean;
  api_key: string;
  free_models: string[];
  paid_models: string[];
}

export interface RoutingConfig {
  security: string[];
  complex: string[];
  generate: string[];
  test: string[];
  debug: string[];
  medium: string[];
  simple: string[];
  openrouter_models: {
    free_security: string;
    free_complex: string;
    free_generate: string;
    free_test: string;
    free_debug: string;
    free_medium: string;
    free_simple: string;
    free_fallback: string;
    paid_security: string;
    paid_complex: string;
    paid_generate: string;
    paid_test: string;
    paid_debug: string;
    paid_medium: string;
    paid_simple: string;
  };
}

export interface CorvynConfig {
  general: { deduplicate: boolean };
  currency: { mode: string; override?: string };
  budget: { daily: number; weekly: number; monthly: number };
  providers: {
    groq: FreeProviderConfig;
    gemini: FreeProviderConfig;
    cerebras: FreeProviderConfig;
    sambanova: FreeProviderConfig;
    mistral: FreeProviderConfig;
    openrouter: OpenRouterConfig;
    anthropic: PaidProviderConfig;
    openai: PaidProviderConfig;
    deepseek: PaidProviderConfig;
    kimi: PaidProviderConfig;
    opencode_go: OpenCodeGoConfig;
    opencode_zen: OpenCodeZenConfig;
    cloudflare_ai: { enabled: false };
  };
  routing: RoutingConfig;
}

// Cloudflare Workers env bindings — set secrets via: wrangler secret put KEY_NAME
// Any key that is set and non-empty automatically enables that provider.
export interface WorkerEnv {
  DB: D1Database;
  GEMINI_API_KEY?: string;
  GROQ_API_KEY?: string;
  CEREBRAS_API_KEY?: string;
  SAMBANOVA_API_KEY?: string;
  MISTRAL_API_KEY?: string;
  OPENROUTER_API_KEY?: string;
  OPENROUTER_FREE_MODELS?: string;    // comma-separated
  OPENROUTER_PAID_MODELS?: string;    // comma-separated
  ANTHROPIC_API_KEY?: string;
  OPENAI_API_KEY?: string;
  DEEPSEEK_API_KEY?: string;
  KIMI_API_KEY?: string;
  OPENCODE_GO_API_KEY?: string;
  OPENCODE_GO_MODELS?: string;        // comma-separated, default: kimi-k2.6,deepseek-v4-pro,qwen3.6-plus
  OPENCODE_ZEN_API_KEY?: string;
  OPENCODE_ZEN_FREE_MODELS?: string;  // comma-separated
  OPENCODE_ZEN_PAID_MODELS?: string;  // comma-separated
  CURRENCY_CODE?: string;             // ISO 4217 e.g. INR, NGN, USD
  BUDGET_DAILY?: string;
  BUDGET_WEEKLY?: string;
  BUDGET_MONTHLY?: string;
}

const DEFAULT_ROUTING: RoutingConfig = {
  security: ['anthropic', 'opencode-go', 'opencode-zen-paid', 'openrouter-paid', 'openrouter-free', 'opencode-zen-free'],
  complex: ['openrouter-free', 'opencode-zen-free', 'opencode-go', 'opencode-zen-paid', 'openrouter-paid', 'anthropic'],
  generate: ['groq', 'openrouter-free', 'opencode-zen-free', 'opencode-go'],
  test: ['openrouter-free', 'opencode-zen-free', 'opencode-go', 'gemini', 'groq'],
  debug: ['groq', 'openrouter-free', 'opencode-zen-free', 'opencode-go', 'sambanova'],
  medium: ['groq', 'openrouter-free', 'opencode-zen-free', 'opencode-go', 'gemini'],
  simple: ['cerebras', 'groq', 'openrouter-free', 'opencode-zen-free', 'opencode-go'],
  openrouter_models: {
    free_security: 'qwen/qwen3-coder-480b-a35b-instruct:free',
    free_complex: 'nvidia/llama-3.1-nemotron-ultra-253b-v1:free',
    free_generate: 'qwen/qwen3-coder-480b-a35b-instruct:free',
    free_test: 'qwen/qwen3-coder-480b-a35b-instruct:free',
    free_debug: 'nvidia/llama-3.1-nemotron-ultra-253b-v1:free',
    free_medium: 'minimax/minimax-m2.5:free',
    free_simple: 'google/gemma-3-12b-it:free',
    free_fallback: 'openrouter/auto',
    paid_security: 'anthropic/claude-sonnet-4-20250514',
    paid_complex: 'anthropic/claude-sonnet-4-20250514',
    paid_generate: 'deepseek/deepseek-chat',
    paid_test: 'deepseek/deepseek-chat',
    paid_debug: 'openai/gpt-4o',
    paid_medium: 'deepseek/deepseek-chat',
    paid_simple: 'openai/gpt-4o-mini',
  },
};

function csv(value: string | undefined, fallback: string[]): string[] {
  if (!value || value.trim() === '') return fallback;
  return value.split(',').map((s) => s.trim()).filter((s) => s.length > 0);
}

function num(value: string | undefined, fallback: number): number {
  if (!value) return fallback;
  const n = parseFloat(value);
  return isNaN(n) ? fallback : n;
}

function on(key: string | undefined): boolean {
  return typeof key === 'string' && key.trim() !== '';
}

export function buildConfigFromEnv(env: WorkerEnv): CorvynConfig {
  return {
    general: { deduplicate: true },
    currency: {
      mode: on(env.CURRENCY_CODE) ? 'manual' : 'auto',
      override: env.CURRENCY_CODE,
    },
    budget: {
      daily: num(env.BUDGET_DAILY, 0),
      weekly: num(env.BUDGET_WEEKLY, 0),
      monthly: num(env.BUDGET_MONTHLY, 0),
    },
    providers: {
      groq: { enabled: on(env.GROQ_API_KEY), api_key: env.GROQ_API_KEY ?? '', rpm: 30, rpd: 14400, models: ['llama-3.3-70b-versatile'] },
      gemini: { enabled: on(env.GEMINI_API_KEY), api_key: env.GEMINI_API_KEY ?? '', rpm: 15, rpd: 1500, models: ['gemini-2.5-flash'] },
      cerebras: { enabled: on(env.CEREBRAS_API_KEY), api_key: env.CEREBRAS_API_KEY ?? '', rpm: 30, rpd: 1700, models: ['llama3.1-70b'] },
      sambanova: { enabled: on(env.SAMBANOVA_API_KEY), api_key: env.SAMBANOVA_API_KEY ?? '', rpm: 30, rpd: 3000, models: ['Meta-Llama-3.3-70B-Instruct'] },
      mistral: { enabled: on(env.MISTRAL_API_KEY), api_key: env.MISTRAL_API_KEY ?? '', rpm: 15, rpd: 1000, models: ['mistral-small-latest'] },
      openrouter: {
        enabled: on(env.OPENROUTER_API_KEY),
        api_key: env.OPENROUTER_API_KEY ?? '',
        free_models: csv(env.OPENROUTER_FREE_MODELS, ['qwen/qwen3-coder:free', 'nvidia/nemotron-3-super-120b-a12b:free']),
        paid_models: csv(env.OPENROUTER_PAID_MODELS, []),
      },
      anthropic: { enabled: on(env.ANTHROPIC_API_KEY), api_key: env.ANTHROPIC_API_KEY ?? '', models: ['claude-sonnet-4-20250514'] },
      openai: { enabled: on(env.OPENAI_API_KEY), api_key: env.OPENAI_API_KEY ?? '', models: ['gpt-4o'] },
      deepseek: { enabled: on(env.DEEPSEEK_API_KEY), api_key: env.DEEPSEEK_API_KEY ?? '', models: ['deepseek-chat'] },
      kimi: { enabled: on(env.KIMI_API_KEY), api_key: env.KIMI_API_KEY ?? '', models: ['kimi-k2.6'] },
      opencode_go: {
        enabled: on(env.OPENCODE_GO_API_KEY),
        api_key: env.OPENCODE_GO_API_KEY ?? '',
        models: csv(env.OPENCODE_GO_MODELS, ['kimi-k2.6', 'deepseek-v4-pro', 'qwen3.6-plus']),
      },
      opencode_zen: {
        enabled: on(env.OPENCODE_ZEN_API_KEY),
        api_key: env.OPENCODE_ZEN_API_KEY ?? '',
        free_models: csv(env.OPENCODE_ZEN_FREE_MODELS, ['big-pickle', 'minimax-m2.5-free', 'nemotron-3-super-free']),
        paid_models: csv(env.OPENCODE_ZEN_PAID_MODELS, ['qwen3.5-plus', 'kimi-k2.6', 'glm-5.1']),
      },
      cloudflare_ai: { enabled: false },
    },
    routing: DEFAULT_ROUTING,
  };
}

export function getEnabledProviders(config: CorvynConfig): string[] {
  const p = config.providers;
  const out: string[] = [];
  if (p.groq.enabled && p.groq.api_key !== '') out.push('groq');
  if (p.gemini.enabled && p.gemini.api_key !== '') out.push('gemini');
  if (p.cerebras.enabled && p.cerebras.api_key !== '') out.push('cerebras');
  if (p.sambanova.enabled && p.sambanova.api_key !== '') out.push('sambanova');
  if (p.mistral.enabled && p.mistral.api_key !== '') out.push('mistral');
  if (p.openrouter.enabled && p.openrouter.api_key !== '') out.push('openrouter');
  if (p.anthropic.enabled && p.anthropic.api_key !== '') out.push('anthropic');
  if (p.openai.enabled && p.openai.api_key !== '') out.push('openai');
  if (p.deepseek.enabled && p.deepseek.api_key !== '') out.push('deepseek');
  if (p.kimi.enabled && p.kimi.api_key !== '') out.push('kimi');
  if (p.opencode_go.enabled && p.opencode_go.api_key !== '') out.push('opencode-go');
  if (p.opencode_zen.enabled && p.opencode_zen.api_key !== '') out.push('opencode-zen');
  return out;
}
