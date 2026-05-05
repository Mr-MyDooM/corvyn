import type { Provider } from './providers';

export interface BudgetStatus {
  dailySpend: number;
  weeklySpend: number;
  monthlySpend: number;
  dailyLimit: number;
  weeklyLimit: number;
  monthlyLimit: number;
  dailyExceeded: boolean;
  weeklyExceeded: boolean;
  monthlyExceeded: boolean;
  blocked: boolean;
}

function getToday(): string {
  return new Date().toISOString().split('T')[0]!;
}

function getStartOfWeek(): string {
  const now = new Date();
  const day = now.getDay();
  const diff = day === 0 ? 6 : day - 1;
  const monday = new Date(now);
  monday.setDate(now.getDate() - diff);
  return monday.toISOString().split('T')[0]!;
}

function getStartOfMonth(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-01`;
}

function providerKey(provider: Provider): string {
  if (provider.tier === 'openrouter' && provider.modelId) return `openrouter:${provider.modelId}`;
  return provider.name.toLowerCase();
}

async function resetIfNeeded(db: D1Database, provider: Provider): Promise<void> {
  const today = getToday();
  const key = providerKey(provider);
  const now = new Date().toISOString();
  const limit = provider.rpd ?? 999999;

  const row = await db
    .prepare('SELECT last_reset FROM quota_state WHERE provider = ?')
    .bind(key)
    .first<{ last_reset: string }>();

  if (!row) {
    await db
      .prepare('INSERT INTO quota_state (provider, requests_today, requests_limit, last_reset, updated_at) VALUES (?, 0, ?, ?, ?)')
      .bind(key, limit, today, now)
      .run();
    return;
  }

  if (row.last_reset !== today) {
    await db
      .prepare('UPDATE quota_state SET requests_today = 0, requests_limit = ?, last_reset = ?, updated_at = ? WHERE provider = ?')
      .bind(limit, today, now, key)
      .run();
  }
}

export async function hasQuota(db: D1Database, provider: Provider): Promise<boolean> {
  if (provider.tier === 'local' || provider.tier === 'paid' || provider.tier === 'openrouter') return true;
  if (provider.rpd === undefined) return true;

  await resetIfNeeded(db, provider);
  const key = providerKey(provider);
  const row = await db
    .prepare('SELECT requests_today, requests_limit FROM quota_state WHERE provider = ?')
    .bind(key)
    .first<{ requests_today: number; requests_limit: number }>();

  return !row || row.requests_today < row.requests_limit;
}

export async function hasRpmQuota(db: D1Database, provider: Provider, rpmLimit: number): Promise<boolean> {
  if (!rpmLimit) return true;
  const key = providerKey(provider);
  const oneMinuteAgo = new Date(Date.now() - 60_000).toISOString();
  const row = await db
    .prepare('SELECT COUNT(*) as count FROM requests WHERE provider_used = ? AND timestamp > ?')
    .bind(key, oneMinuteAgo)
    .first<{ count: number }>();
  return !row || row.count < rpmLimit;
}

export async function hasTpmQuota(db: D1Database, provider: Provider, tpmLimit: number): Promise<boolean> {
  if (!tpmLimit) return true;
  const key = providerKey(provider);
  const monthStart = getStartOfMonth();
  const row = await db
    .prepare('SELECT COALESCE(SUM(tokens_input + tokens_output), 0) as total FROM requests WHERE provider_used = ? AND timestamp > ?')
    .bind(key, monthStart)
    .first<{ total: number }>();
  return !row || row.total < tpmLimit;
}

export async function incrementQuota(db: D1Database, provider: Provider): Promise<void> {
  if (provider.tier === 'local' || provider.tier === 'openrouter' || provider.tier === 'paid') return;
  if (provider.rpd === undefined) return;

  await resetIfNeeded(db, provider);
  const key = providerKey(provider);
  await db
    .prepare('UPDATE quota_state SET requests_today = requests_today + 1, updated_at = ? WHERE provider = ?')
    .bind(new Date().toISOString(), key)
    .run();
}

export async function checkBudget(
  db: D1Database,
  dailyLimit: number,
  weeklyLimit: number,
  monthlyLimit: number,
): Promise<BudgetStatus> {
  const [dailyRow, weeklyRow, monthlyRow] = await Promise.all([
    db.prepare('SELECT COALESCE(SUM(cost_local), 0) as total FROM daily_stats WHERE date = ?').bind(getToday()).first<{ total: number }>(),
    db.prepare('SELECT COALESCE(SUM(cost_local), 0) as total FROM daily_stats WHERE date >= ?').bind(getStartOfWeek()).first<{ total: number }>(),
    db.prepare('SELECT COALESCE(SUM(cost_local), 0) as total FROM daily_stats WHERE date >= ?').bind(getStartOfMonth()).first<{ total: number }>(),
  ]);

  const dailySpend = dailyRow?.total ?? 0;
  const weeklySpend = weeklyRow?.total ?? 0;
  const monthlySpend = monthlyRow?.total ?? 0;
  const dailyExceeded = dailyLimit > 0 && dailySpend >= dailyLimit;
  const weeklyExceeded = weeklyLimit > 0 && weeklySpend >= weeklyLimit;
  const monthlyExceeded = monthlyLimit > 0 && monthlySpend >= monthlyLimit;

  return {
    dailySpend, weeklySpend, monthlySpend,
    dailyLimit, weeklyLimit, monthlyLimit,
    dailyExceeded, weeklyExceeded, monthlyExceeded,
    blocked: dailyExceeded || weeklyExceeded || monthlyExceeded,
  };
}

export async function recordRequest(
  db: D1Database,
  data: {
    timestamp: string;
    taskCategory: string;
    providerUsed: string;
    modelUsed: string;
    providerTier: string;
    tokensInput: number;
    tokensOutput: number;
    costUsd: number;
    costLocal: number;
    savedUsd: number;
    currencyCode: string;
    latencyMs: number;
  },
): Promise<void> {
  await db
    .prepare('INSERT INTO requests (timestamp, task_category, provider_used, model_used, provider_tier, tokens_input, tokens_output, cost_usd, cost_local, saved_usd, currency_code, latency_ms) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .bind(data.timestamp, data.taskCategory, data.providerUsed, data.modelUsed, data.providerTier, data.tokensInput, data.tokensOutput, data.costUsd, data.costLocal, data.savedUsd, data.currencyCode, data.latencyMs)
    .run();

  const today = data.timestamp.split('T')[0]!;
  const tierFlag = data.providerTier === 'free' ? 'free'
    : data.providerTier === 'local' ? 'local'
    : data.providerTier === 'openrouter' ? (data.modelUsed.endsWith(':free') ? 'free' : 'paid')
    : 'paid';

  const existing = await db.prepare('SELECT date FROM daily_stats WHERE date = ?').bind(today).first<{ date: string }>();

  if (existing) {
    await db
      .prepare('UPDATE daily_stats SET total_requests = total_requests + 1, free_requests = free_requests + ?, local_requests = local_requests + ?, paid_requests = paid_requests + ?, cost_usd = cost_usd + ?, cost_local = cost_local + ?, saved_local = saved_local + ? WHERE date = ?')
      .bind(tierFlag === 'free' ? 1 : 0, tierFlag === 'local' ? 1 : 0, tierFlag === 'paid' ? 1 : 0, data.costUsd, data.costLocal, data.savedUsd, today)
      .run();
  } else {
    await db
      .prepare('INSERT INTO daily_stats (date, total_requests, free_requests, local_requests, paid_requests, cost_usd, cost_local, saved_local, currency_code) VALUES (?, 1, ?, ?, ?, ?, ?, ?, ?)')
      .bind(today, tierFlag === 'free' ? 1 : 0, tierFlag === 'local' ? 1 : 0, tierFlag === 'paid' ? 1 : 0, data.costUsd, data.costLocal, data.savedUsd, data.currencyCode)
      .run();
  }
}
