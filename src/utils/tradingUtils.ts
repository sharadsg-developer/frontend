import type { IronCondorLeg } from '../types/trading';

/**
 * Returns YYYY-MM-DD for a Date object in local timezone.
 */
export function formatDateISO(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * Computes the last Thursday of a given year & month (0-indexed month).
 */
function getLastThursday(year: number, month: number): Date {
  const lastDay = new Date(year, month + 1, 0);
  const dayOfWeek = lastDay.getDay(); // 0=Sun..4=Thu..6=Sat
  const diff = (dayOfWeek - 4 + 7) % 7;
  lastDay.setDate(lastDay.getDate() - diff);
  return lastDay;
}

/**
 * Always returns the nearest forthcoming monthly expiry date (last Thursday of current
 * month if on or after tradingDate, else next month's last Thursday).
 * Used for Futures and always locked for Stock options.
 */
export function getNearestMonthlyExpiry(tradingDateStr: string): string {
  const base = tradingDateStr ? new Date(`${tradingDateStr}T00:00:00`) : new Date();
  const candidate = getLastThursday(base.getFullYear(), base.getMonth());
  if (candidate.getTime() >= base.getTime()) {
    return formatDateISO(candidate);
  }
  const nextMonth = getLastThursday(base.getFullYear(), base.getMonth() + 1);
  return formatDateISO(nextMonth);
}

/**
 * Computes nearest forthcoming Thursday weekly expiry (for Nifty / index options).
 */
export function getNearestWeeklyExpiry(tradingDateStr: string): string {
  const base = tradingDateStr ? new Date(`${tradingDateStr}T00:00:00`) : new Date();
  const dayOfWeek = base.getDay();
  const daysUntilThursday = (4 - dayOfWeek + 7) % 7;
  const target = new Date(base);
  target.setDate(base.getDate() + (daysUntilThursday === 0 ? 0 : daysUntilThursday));
  return formatDateISO(target);
}

/**
 * Auto-deciphers a Fyers OAuth redirect URL so auth_code, state, s, and code
 * are extracted automatically without manual splitting.
 */
export interface DecipheredFyersUrl {
  valid: boolean;
  authCode: string;
  state: string;
  status: string;
  code: string;
  error?: string;
}

export function decipherFyersRedirectUrl(rawInput: string): DecipheredFyersUrl {
  const trimmed = rawInput.trim();
  if (!trimmed) {
    return { valid: false, authCode: '', state: '', status: '', code: '', error: 'Paste the full redirect URL.' };
  }

  try {
    let parsedUrl: URL;
    if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) {
      parsedUrl = new URL(trimmed);
    } else if (trimmed.startsWith('?') || trimmed.includes('auth_code=')) {
      const qs = trimmed.startsWith('?') ? trimmed : `?${trimmed}`;
      parsedUrl = new URL(`https://placeholder.local/${qs}`);
    } else {
      return {
        valid: false,
        authCode: '',
        state: '',
        status: '',
        code: '',
        error: 'URL must start with https:// or contain auth_code= parameter.',
      };
    }

    const params = parsedUrl.searchParams;
    const authCode = params.get('auth_code') ?? params.get('code_token') ?? '';
    const state = params.get('state') ?? '';
    const status = params.get('s') ?? '';
    const code = params.get('code') ?? '';

    if (!authCode) {
      return {
        valid: false,
        authCode: '',
        state,
        status,
        code,
        error: 'No auth_code parameter found in the pasted URL.',
      };
    }

    return {
      valid: true,
      authCode,
      state,
      status: status || 'ok',
      code: code || '200',
    };
  } catch {
    return {
      valid: false,
      authCode: '',
      state: '',
      status: '',
      code: '',
      error: 'Could not parse URL. Verify the copied redirect address.',
    };
  }
}

export function formatCurrencyINR(value: number, decimals = 0): string {
  const sign = value < 0 ? '-' : '';
  const abs = Math.abs(value);
  return `${sign}₹${abs.toLocaleString('en-IN', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  })}`;
}

export function formatNumber(value: number, decimals = 2): string {
  return value.toLocaleString('en-US', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
}

/**
 * Computes exact payoff points for an Iron Condor strategy multiplied by lot size (or total quantity).
 */
export function buildIronCondorPayoffCurve(
  spot: number,
  legs: IronCondorLeg[],
  lotSize: number
): { price: number; pnl: number; pnlPerShare: number }[] {
  const sellPut = legs.find((l) => l.action === 'SELL' && l.type === 'PE');
  const buyPut = legs.find((l) => l.action === 'BUY' && l.type === 'PE');
  const sellCall = legs.find((l) => l.action === 'SELL' && l.type === 'CE');
  const buyCall = legs.find((l) => l.action === 'BUY' && l.type === 'CE');
  if (!sellPut || !buyPut || !sellCall || !buyCall) return [];

  const totalQty = Math.max(1, Math.round(Number(lotSize) || 1));
  const wingSpan = Math.max(sellPut.strike - buyPut.strike, buyCall.strike - sellCall.strike);
  const minPrice = Math.max(0, buyPut.strike - wingSpan * 1.4);
  const maxPrice = buyCall.strike + wingSpan * 1.4;
  const steps = 60;
  const stepSize = (maxPrice - minPrice) / steps;

  const netCredit = sellPut.premium + sellCall.premium - (buyPut.premium + buyCall.premium);

  const keyStrikes = new Set([
    Math.round(spot),
    buyPut.strike,
    sellPut.strike,
    sellCall.strike,
    buyCall.strike,
    Math.round(sellPut.strike - netCredit),
    Math.round(sellCall.strike + netCredit),
  ]);

  const prices = new Set<number>(keyStrikes);
  for (let i = 0; i <= steps; i++) {
    prices.add(Math.round(minPrice + i * stepSize));
  }

  return Array.from(prices)
    .sort((a, b) => a - b)
    .map((price) => {
      const spLoss = Math.max(0, sellPut.strike - price);
      const bpGain = Math.max(0, buyPut.strike - price);
      const scLoss = Math.max(0, price - sellCall.strike);
      const bcGain = Math.max(0, price - buyCall.strike);
      const pnlPerShare = netCredit - spLoss + bpGain - scLoss + bcGain;
      return {
        price,
        pnlPerShare: Math.round(pnlPerShare * 100) / 100,
        pnl: Math.round(pnlPerShare * totalQty),
      };
    });
}
