import type {
  FundsData,
  IronCondorAiReport,
  IronCondorMetricsSnapshot,
  MacdScannerBatchResponse,
  MacdScannerConfig,
  OrderRecord,
  OrderRequest,
  PositionItem,
  StrategyEvaluationRequest,
  StrategyEvaluationResult,
  TickerItem,
} from '../types/trading';

const DEFAULT_TIMEOUT_MS = 4500;

async function fetchWithTimeout(url: string, options: RequestInit = {}, timeoutMs = DEFAULT_TIMEOUT_MS) {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, {
      ...options,
      credentials: 'include',
      signal: controller.signal,
      headers: {
        'Content-Type': 'application/json',
        ...(options.headers ?? {}),
      },
    });
  } finally {
    window.clearTimeout(timer);
  }
}

export function normalizeBaseUrl(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, '');
  return trimmed || 'https://households-venues-designer-bruce.trycloudflare.com';
}

export async function checkFastApiHealth(
  baseUrl: string
): Promise<{ online: boolean; fyersAuthenticated: boolean; clientName?: string; message: string }> {
  const clean = normalizeBaseUrl(baseUrl);
  try {
    const res = await fetchWithTimeout(`${clean}/health`, { method: 'GET' }, 2500);
    if (!res.ok) {
      return { online: false, fyersAuthenticated: false, message: `HTTP ${res.status} from FastAPI` };
    }
    const data = await res.json().catch(() => ({}));
    return {
      online: true,
      fyersAuthenticated: Boolean(data.fyers_authenticated),
      clientName: data.client_name,
      message: `Connected to ${clean}`,
    };
  } catch {
    return {
      online: false,
      fyersAuthenticated: false,
      message: `Unreachable at ${clean} — start fastapi_backend/main.py locally`,
    };
  }
}

export interface FyersEnvConfig {
  appIdConfigured: boolean;
  secretIdConfigured: boolean;
  returnUrlConfigured: boolean;
  appId: string;
  returnUrl: string;
  loginUrl: string;
  source: 'fastapi-env' | 'express-env' | 'none';
}

export async function fetchFyersEnvConfig(baseUrl: string): Promise<FyersEnvConfig> {
  const clean = normalizeBaseUrl(baseUrl);
  try {
    const pyRes = await fetchWithTimeout(`${clean}/fyers/auth/config`, { method: 'GET' }, 2000);
    if (pyRes.ok) {
      const d = await pyRes.json();
      return {
        appIdConfigured: Boolean(d.app_id_configured),
        secretIdConfigured: Boolean(d.secret_id_configured),
        returnUrlConfigured: Boolean(d.return_url_configured),
        appId: d.app_id ?? '',
        returnUrl: d.return_url ?? '',
        loginUrl: d.login_url ?? '',
        source: 'fastapi-env',
      };
    }
  } catch {
    // Try Express env status
  }

  try {
    const res = await fetchWithTimeout('/api/fyers/env-status', { method: 'GET' }, 2500);
    if (res.ok) {
      const d = await res.json();
      return {
        appIdConfigured: Boolean(d.appIdConfigured),
        secretIdConfigured: Boolean(d.secretIdConfigured),
        returnUrlConfigured: Boolean(d.returnUrlConfigured),
        appId: d.appId ?? '',
        returnUrl: d.returnUrl ?? '',
        loginUrl: d.loginUrl ?? '',
        source: 'express-env',
      };
    }
  } catch {
    // No env info available
  }

  return {
    appIdConfigured: false,
    secretIdConfigured: false,
    returnUrlConfigured: false,
    appId: '',
    returnUrl: '',
    loginUrl: '',
    source: 'none',
  };
}

export async function submitFyersSessionToFastApi(
  baseUrl: string,
  payload: {
    appId?: string;
    secretId?: string;
    returnUrl?: string;
    authCode?: string;
    state?: string;
    redirectUrl?: string;
  }
): Promise<{ ok: boolean; clientName?: string; message: string }> {
  const clean = normalizeBaseUrl(baseUrl);
  const res = await fetchWithTimeout(
    `${clean}/fyers/auth/session`,
    {
      method: 'POST',
      body: JSON.stringify({
        ...(payload.appId?.trim() ? { app_id: payload.appId.trim() } : {}),
        ...(payload.secretId?.trim() ? { secret_id: payload.secretId.trim() } : {}),
        ...(payload.returnUrl?.trim() ? { return_url: payload.returnUrl.trim() } : {}),
        ...(payload.authCode?.trim() ? { auth_code: payload.authCode.trim() } : {}),
        ...(payload.state?.trim() ? { state: payload.state.trim() } : {}),
        ...(payload.redirectUrl?.trim() ? { redirect_url: payload.redirectUrl.trim() } : {}),
      }),
    },
    7000
  );
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.detail ?? data.message ?? `Fyers session exchange failed (${res.status})`);
  }
  return {
    ok: true,
    clientName: data.client_name ?? 'Fyers User',
    message: data.message ?? 'Fyers access token generated on FastAPI backend.',
  };
}

export async function disconnectFyersOnFastApi(baseUrl: string): Promise<void> {
  const clean = normalizeBaseUrl(baseUrl);
  await fetchWithTimeout(`${clean}/fyers/auth/disconnect`, { method: 'POST' }, 2500);
}

export async function fetchFundsFromFastApi(baseUrl: string): Promise<FundsData> {
  const clean = normalizeBaseUrl(baseUrl);
  const res = await fetchWithTimeout(`${clean}/funds`, { method: 'GET' });
  if (!res.ok) throw new Error(`GET /funds failed (${res.status})`);
  return res.json();
}

export async function fetchPositionsFromFastApi(baseUrl: string): Promise<PositionItem[]> {
  const clean = normalizeBaseUrl(baseUrl);
  const res = await fetchWithTimeout(`${clean}/positions`, { method: 'GET' });
  if (!res.ok) throw new Error(`GET /positions failed (${res.status})`);
  const data = await res.json();
  return Array.isArray(data) ? data : data.positions ?? [];
}

export async function fetchTickersFromFastApi(baseUrl: string): Promise<TickerItem[]> {
  const clean = normalizeBaseUrl(baseUrl);
  const res = await fetchWithTimeout(`${clean}/market/quotes`, { method: 'GET' });
  if (!res.ok) throw new Error(`GET /market/quotes failed (${res.status})`);
  const data = await res.json();
  return Array.isArray(data) ? data : data.tickers ?? [];
}

export interface IntradayPoint {
  time: string;
  nifty: number;
  vix: number;
}

export async function fetchIntradayFromFastApi(baseUrl: string): Promise<IntradayPoint[]> {
  const clean = normalizeBaseUrl(baseUrl);
  const res = await fetchWithTimeout(`${clean}/market/intraday`, { method: 'GET' });
  if (!res.ok) throw new Error(`GET /market/intraday failed (${res.status})`);
  const data = await res.json();
  return Array.isArray(data) ? data : data.series ?? [];
}

export async function fetchIronCondorSnapshotFromFastApi(
  baseUrl: string,
  symbol: string,
  tradingDate: string,
  expiryDate: string,
  includeAi = true
): Promise<IronCondorMetricsSnapshot> {
  const clean = normalizeBaseUrl(baseUrl);
  const params = new URLSearchParams({
    trading_date: tradingDate,
    expiry_date: expiryDate,
    include_ai: includeAi ? 'true' : 'false',
  });
  const res = await fetchWithTimeout(
    `${clean}/market/iron-condor/${encodeURIComponent(symbol.toUpperCase())}?${params.toString()}`,
    { method: 'GET' },
    35000
  );
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.detail ?? data.message ?? `GET /market/iron-condor/${symbol} failed (${res.status})`);
  }
  return data as IronCondorMetricsSnapshot;
}

export async function placeOrderViaFastApi(baseUrl: string, order: OrderRequest): Promise<OrderRecord> {
  const clean = normalizeBaseUrl(baseUrl);
  const res = await fetchWithTimeout(
    `${clean}/orders`,
    {
      method: 'POST',
      body: JSON.stringify(order),
    },
    6000
  );
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.detail ?? data.message ?? `Order rejected (${res.status})`);
  }
  return {
    ...order,
    orderId: data.order_id ?? `FYR-${Date.now()}`,
    status: data.status ?? 'PLACED',
    timestamp: new Date().toISOString(),
    message: data.message ?? 'Order routed to Fyers via FastAPI.',
    source: 'fastapi',
  };
}

export async function placeBasketViaFastApi(
  baseUrl: string,
  orders: OrderRequest[]
): Promise<{ placed: number; message: string }> {
  const clean = normalizeBaseUrl(baseUrl);
  const res = await fetchWithTimeout(
    `${clean}/orders/basket`,
    {
      method: 'POST',
      body: JSON.stringify({ orders, app_name: 'Algo trading app', static_ip: '223.235.241.210' }),
    },
    8000
  );
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.detail ?? data.message ?? `Basket order failed (${res.status})`);
  }
  return {
    placed: data.placed ?? orders.length,
    message: data.message ?? `Placed ${orders.length} Iron Condor legs via FastAPI.`,
  };
}

/**
 * Delegates strategy evaluation directly to the FastAPI Python LLM Engine first
 * for single-stack low latency. If FastAPI does not have GEMINI_API_KEY configured
 * locally (503), delegates cleanly to the server-side Express Gemini endpoint.
 */
export async function evaluateStrategyWithAI(
  payload: StrategyEvaluationRequest,
  fastApiUrl?: string
): Promise<StrategyEvaluationResult> {
  if (fastApiUrl) {
    try {
      const clean = normalizeBaseUrl(fastApiUrl);
      const pyRes = await fetchWithTimeout(
        `${clean}/ai/evaluate-strategy`,
        {
          method: 'POST',
          body: JSON.stringify(payload),
        },
        25000
      );
      if (pyRes.ok) {
        return await pyRes.json();
      }
      if (pyRes.status !== 503 && pyRes.status !== 404) {
        const errData = await pyRes.json().catch(() => ({}));
        throw new Error(errData.detail ?? `FastAPI AI error (${pyRes.status})`);
      }
    } catch (err) {
      if (err instanceof Error && err.message.startsWith('FastAPI AI error')) {
        throw err;
      }
      // Fall through to Express server-side Gemini endpoint when local key is absent
    }
  }

  const res = await fetchWithTimeout(
    '/api/ai/evaluate-strategy',
    {
      method: 'POST',
      body: JSON.stringify(payload),
    },
    30000
  );
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error ?? `AI Evaluation failed (${res.status})`);
  }
  return data;
}

/**
 * Delegates full 14-condition Iron Condor LLM evaluation to FastAPI Python engine first,
 * falling back to server-side Express Gemini endpoint if local Python key is not configured.
 */
export async function evaluateIronCondorWithAI(
  snapshot: IronCondorMetricsSnapshot,
  fastApiUrl?: string
): Promise<IronCondorAiReport> {
  if (fastApiUrl) {
    try {
      const clean = normalizeBaseUrl(fastApiUrl);
      const pyRes = await fetchWithTimeout(
        `${clean}/ai/evaluate-iron-condor`,
        {
          method: 'POST',
          body: JSON.stringify({ snapshot }),
        },
        35000
      );
      if (pyRes.ok) {
        return await pyRes.json();
      }
      if (pyRes.status !== 503 && pyRes.status !== 404) {
        const errData = await pyRes.json().catch(() => ({}));
        throw new Error(errData.detail ?? `FastAPI AI error (${pyRes.status})`);
      }
    } catch (err) {
      if (err instanceof Error && err.message.startsWith('FastAPI AI error')) {
        throw err;
      }
      // Fall through to Express server-side Gemini endpoint
    }
  }

  const res = await fetchWithTimeout(
    '/api/ai/evaluate-iron-condor',
    {
      method: 'POST',
      body: JSON.stringify({ snapshot }),
    },
    45000
  );
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error ?? `Iron Condor AI Evaluation failed (${res.status})`);
  }
  return data;
}

export async function scanMacdStochasticsBatch(
  baseUrl: string,
  symbols: string[],
  tradingDate: string,
  config: MacdScannerConfig = {}
): Promise<MacdScannerBatchResponse> {
  const clean = normalizeBaseUrl(baseUrl);
  const res = await fetchWithTimeout(
    `${clean}/scanner/macd-stochastics`,
    {
      method: 'POST',
      body: JSON.stringify({
        symbols,
        trading_date: tradingDate,
        macd_min: config.macdMin ?? 0,
        macd_signal_min: config.macdSignalMin ?? 0,
        stoch_max: config.stochMax ?? 100,
        bbwp_min_zone: config.bbwpMinZone ?? 0,
        bbwp_max_zone: config.bbwpMaxZone ?? 100,
        include_relaxed: config.includeRelaxed ?? true,
        max_relaxed: config.maxRelaxed ?? 6,
      }),
    },
    35000
  );
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 404) {
      throw new Error(
        `404 Not Found: ${clean}/scanner/macd-stochastics is missing on your running FastAPI server. Update local fastapi_backend/main.py & fastapi_backend/quant_engine.py and restart uvicorn.`
      );
    }
    throw new Error(data.detail ?? data.message ?? `Scanner batch failed (${res.status})`);
  }
  return data as MacdScannerBatchResponse;
}

