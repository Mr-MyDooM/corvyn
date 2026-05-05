CREATE TABLE IF NOT EXISTS requests (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  timestamp TEXT NOT NULL,
  task_category TEXT NOT NULL,
  provider_used TEXT NOT NULL,
  model_used TEXT NOT NULL,
  provider_tier TEXT NOT NULL,
  tokens_input INTEGER NOT NULL,
  tokens_output INTEGER NOT NULL,
  cost_usd REAL NOT NULL,
  cost_local REAL NOT NULL,
  saved_usd REAL NOT NULL,
  currency_code TEXT NOT NULL,
  latency_ms INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS quota_state (
  provider TEXT PRIMARY KEY,
  requests_today INTEGER NOT NULL,
  requests_limit INTEGER NOT NULL,
  last_reset TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS daily_stats (
  date TEXT PRIMARY KEY,
  total_requests INTEGER NOT NULL,
  free_requests INTEGER NOT NULL,
  local_requests INTEGER NOT NULL,
  paid_requests INTEGER NOT NULL,
  cost_usd REAL NOT NULL,
  cost_local REAL NOT NULL,
  saved_local REAL NOT NULL,
  currency_code TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS exchange_rates (
  currency_code TEXT PRIMARY KEY,
  rate REAL NOT NULL,
  symbol TEXT NOT NULL,
  fetched_at TEXT NOT NULL
);
