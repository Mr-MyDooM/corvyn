import type { CorvynConfig } from './config';

export interface CurrencyInfo {
  code: string;
  symbol: string;
  name: string;
  rate: number;
  decimals: number;
  source: 'auto' | 'manual' | 'default';
}

export const CURRENCY_SYMBOLS: Record<string, { symbol: string; name: string; decimals: number }> = {
  INR: { symbol: '₹', name: 'Indian Rupee', decimals: 2 },
  PKR: { symbol: '₨', name: 'Pakistani Rupee', decimals: 0 },
  BDT: { symbol: '৳', name: 'Bangladeshi Taka', decimals: 2 },
  IDR: { symbol: 'Rp', name: 'Indonesian Rupiah', decimals: 0 },
  MYR: { symbol: 'RM', name: 'Malaysian Ringgit', decimals: 2 },
  PHP: { symbol: '₱', name: 'Philippine Peso', decimals: 2 },
  THB: { symbol: '฿', name: 'Thai Baht', decimals: 2 },
  VND: { symbol: '₫', name: 'Vietnamese Dong', decimals: 0 },
  SGD: { symbol: 'S$', name: 'Singapore Dollar', decimals: 2 },
  CNY: { symbol: '¥', name: 'Chinese Yuan', decimals: 2 },
  JPY: { symbol: '¥', name: 'Japanese Yen', decimals: 0 },
  KRW: { symbol: '₩', name: 'South Korean Won', decimals: 0 },
  TWD: { symbol: 'NT$', name: 'Taiwan Dollar', decimals: 0 },
  HKD: { symbol: 'HK$', name: 'Hong Kong Dollar', decimals: 2 },
  AED: { symbol: 'د.إ', name: 'UAE Dirham', decimals: 2 },
  SAR: { symbol: '﷼', name: 'Saudi Riyal', decimals: 2 },
  TRY: { symbol: '₺', name: 'Turkish Lira', decimals: 2 },
  NGN: { symbol: '₦', name: 'Nigerian Naira', decimals: 2 },
  KES: { symbol: 'KSh', name: 'Kenyan Shilling', decimals: 2 },
  ZAR: { symbol: 'R', name: 'South African Rand', decimals: 2 },
  EGP: { symbol: '£', name: 'Egyptian Pound', decimals: 2 },
  USD: { symbol: '$', name: 'US Dollar', decimals: 2 },
  CAD: { symbol: 'C$', name: 'Canadian Dollar', decimals: 2 },
  MXN: { symbol: 'MX$', name: 'Mexican Peso', decimals: 2 },
  BRL: { symbol: 'R$', name: 'Brazilian Real', decimals: 2 },
  ARS: { symbol: '$', name: 'Argentine Peso', decimals: 2 },
  EUR: { symbol: '€', name: 'Euro', decimals: 2 },
  GBP: { symbol: '£', name: 'British Pound', decimals: 2 },
  CHF: { symbol: 'Fr', name: 'Swiss Franc', decimals: 2 },
  NOK: { symbol: 'kr', name: 'Norwegian Krone', decimals: 2 },
  SEK: { symbol: 'kr', name: 'Swedish Krona', decimals: 2 },
  PLN: { symbol: 'zł', name: 'Polish Złoty', decimals: 2 },
  AUD: { symbol: 'A$', name: 'Australian Dollar', decimals: 2 },
  NZD: { symbol: 'NZ$', name: 'New Zealand Dollar', decimals: 2 },
  RUB: { symbol: '₽', name: 'Russian Ruble', decimals: 2 },
  UAH: { symbol: '₴', name: 'Ukrainian Hryvnia', decimals: 2 },
  ILS: { symbol: '₪', name: 'Israeli Shekel', decimals: 2 },
};

export function isValidCurrencyCode(code: string): boolean {
  return code in CURRENCY_SYMBOLS;
}

async function fetchExchangeRate(code: string): Promise<number> {
  try {
    const res = await fetch('https://api.exchangerate-api.com/v4/latest/USD');
    if (!res.ok) return 1;
    const data = (await res.json()) as { rates: Record<string, number> };
    return data.rates[code] ?? 1;
  } catch {
    return 1;
  }
}

async function getCachedRate(db: D1Database, code: string): Promise<number | null> {
  const row = await db
    .prepare('SELECT rate, fetched_at FROM exchange_rates WHERE currency_code = ?')
    .bind(code)
    .first<{ rate: number; fetched_at: string }>();
  if (!row) return null;
  const hoursSince = (Date.now() - new Date(row.fetched_at).getTime()) / (1000 * 60 * 60);
  return hoursSince > 24 ? null : row.rate;
}

async function cacheRate(db: D1Database, code: string, rate: number, symbol: string): Promise<void> {
  await db
    .prepare('INSERT OR REPLACE INTO exchange_rates (currency_code, rate, symbol, fetched_at) VALUES (?, ?, ?, ?)')
    .bind(code, rate, symbol, new Date().toISOString())
    .run();
}

export async function getCurrency(db: D1Database, config?: CorvynConfig): Promise<CurrencyInfo> {
  let code = 'USD';
  let source: CurrencyInfo['source'] = 'default';

  if (config?.currency.mode === 'manual' && config.currency.override) {
    const override = config.currency.override.toUpperCase();
    if (isValidCurrencyCode(override)) {
      code = override;
      source = 'manual';
    }
  }

  const info = CURRENCY_SYMBOLS[code] ?? CURRENCY_SYMBOLS['USD']!;
  const cached = await getCachedRate(db, code);

  if (cached !== null) {
    return { code, symbol: info.symbol, name: info.name, rate: cached, decimals: info.decimals, source };
  }

  const rate = await fetchExchangeRate(code);
  await cacheRate(db, code, rate, info.symbol);
  return { code, symbol: info.symbol, name: info.name, rate, decimals: info.decimals, source };
}

export function formatCost(usd: number, currency: CurrencyInfo): string {
  const local = usd * currency.rate;
  const decimals = currency.decimals ?? 2;
  if (decimals === 0) return `${currency.symbol}${Math.round(local).toLocaleString('en-US')}`;
  return `${currency.symbol}${local.toLocaleString('en-US', { minimumFractionDigits: decimals, maximumFractionDigits: decimals })}`;
}
