import { useEffect, useState } from 'react';
import { Check, CheckCircle2, Copy, ExternalLink, Link2, ShieldAlert, X } from 'lucide-react';
import type { FyersAuthState } from '../types/trading';
import { decipherFyersRedirectUrl } from '../utils/tradingUtils';
import {
  fetchFyersEnvConfig,
  submitFyersSessionToFastApi,
  type FyersEnvConfig,
} from '../services/fastApiClient';

interface FyersAuthModalProps {
  open: boolean;
  onClose: () => void;
  authState: FyersAuthState;
  onUpdateAuth: (next: Partial<FyersAuthState>) => void;
  onRefreshHealth: (url: string) => Promise<void>;
}

const FASTAPI_ENDPOINTS = [
  { method: 'GET', path: '/health', desc: 'Checks FastAPI bridge, Python AI, and Fyers session status' },
  { method: 'GET', path: '/fyers/auth/config', desc: 'Reads FYERS_APP_ID, FYERS_SECRET_ID, FYERS_RETURN_URL env status' },
  { method: 'POST', path: '/fyers/auth/decipher', desc: 'Automatically separates auth_code & state from redirect URL' },
  { method: 'POST', path: '/fyers/auth/session', desc: 'Exchanges auto-deciphered redirect URL using env vars for access token' },
  { method: 'POST', path: '/fyers/auth/disconnect', desc: 'Clears the active in-memory Fyers session immediately' },
  { method: 'GET', path: '/funds', desc: 'Returns available margin, utilized margin, collateral, and P&L' },
  { method: 'GET', path: '/positions', desc: 'Returns open & closed net positions across NFO/NSE/BSE/MCX' },
  { method: 'POST', path: '/orders', desc: 'Places a live Fyers order (tag: Algo trading app)' },
  { method: 'POST', path: '/orders/basket', desc: 'Dispatches 4-leg Iron Condor basket sequentially' },
  { method: 'GET', path: '/market/quotes', desc: 'Fetches live quotes for Nifty, Bank Nifty, Sensex, Midcap, VIX' },
  { method: 'GET', path: '/market/intraday', desc: 'Fetches live intraday Nifty 50 and India VIX series' },
  { method: 'GET', path: '/market/iron-condor/{symbol}', desc: 'Vectorized NumPy/Pandas 14-rule engine + optional Python LLM synthesis' },
  { method: 'POST', path: '/scanner/macd-stochastics', desc: 'Scans Nifty 500 stocks in batches of 3 (Weekly MACD, Stoch, BBWP, PVO)' },
  { method: 'POST', path: '/ai/evaluate-strategy', desc: 'Python Gemini LLM evaluation for any strategy' },
  { method: 'POST', path: '/ai/evaluate-iron-condor', desc: 'Python Gemini LLM 14-condition Iron Condor evaluator' },
];

export function FyersAuthModal({
  open,
  onClose,
  authState,
  onUpdateAuth,
  onRefreshHealth,
}: FyersAuthModalProps) {
  const [tab, setTab] = useState<'auth' | 'fastapi'>('auth');
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [envConfig, setEnvConfig] = useState<FyersEnvConfig | null>(null);

  useEffect(() => {
    if (!open) return;
    let active = true;
    fetchFyersEnvConfig(authState.fastApiUrl)
      .then((cfg) => {
        if (!active) return;
        setEnvConfig(cfg);
        const updates: Partial<FyersAuthState> = {};
        if (!authState.appId && cfg.appId) updates.appId = cfg.appId;
        if ((!authState.returnUrl || authState.returnUrl === 'http://127.0.0.1:8000/callback') && cfg.returnUrl) {
          updates.returnUrl = cfg.returnUrl;
        }
        if (Object.keys(updates).length > 0) onUpdateAuth(updates);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, authState.fastApiUrl]);

  if (!open) return null;

  const effectiveAppId = authState.appId.trim() || envConfig?.appId || '';
  const effectiveReturnUrl = authState.returnUrl.trim() || envConfig?.returnUrl || '';

  const generatedLoginUrl =
    effectiveAppId && effectiveReturnUrl
      ? `https://api-t1.fyers.in/api/v3/generate-authcode?client_id=${encodeURIComponent(
          effectiveAppId
        )}&redirect_uri=${encodeURIComponent(
          effectiveReturnUrl
        )}&response_type=code&state=${encodeURIComponent(authState.stateParam || 'ai_trading_bot_state')}`
      : envConfig?.loginUrl || '';
  const hasValidLoginUrl = generatedLoginUrl.startsWith('https://');

  const handlePasteRedirect = (value: string) => {
    const deciphered = decipherFyersRedirectUrl(value);
    onUpdateAuth({
      rawRedirectUrl: value,
      authCode: deciphered.authCode,
      stateParam: deciphered.state || authState.stateParam,
      statusCode: deciphered.code || '',
    });

    if (deciphered.valid) {
      setFeedback({
        type: 'ok',
        text: `Separated automatically — auth_code (${deciphered.authCode.slice(0, 14)}...) & state "${deciphered.state || 'none'}".`,
      });
    } else if (value.trim()) {
      setFeedback({ type: 'err', text: deciphered.error ?? 'Could not parse redirect URL.' });
    } else {
      setFeedback(null);
    }
  };

  const handleExchangeSession = async () => {
    setFeedback(null);
    if (!authState.rawRedirectUrl.trim() && !authState.authCode) {
      setFeedback({
        type: 'err',
        text: 'Paste the full Fyers redirect link to auto-decipher auth_code and state.',
      });
      return;
    }

    const appIdReady = Boolean(authState.appId.trim() || envConfig?.appIdConfigured);
    const secretReady = Boolean(authState.secretId.trim() || envConfig?.secretIdConfigured);
    const returnReady = Boolean(authState.returnUrl.trim() || envConfig?.returnUrlConfigured);

    if (!appIdReady || !secretReady || !returnReady) {
      setFeedback({
        type: 'err',
        text: 'Configure FYERS_APP_ID, FYERS_SECRET_ID, and FYERS_RETURN_URL in environment variables or fill the optional fields below.',
      });
      return;
    }

    setSubmitting(true);
    try {
      const res = await submitFyersSessionToFastApi(authState.fastApiUrl, {
        appId: authState.appId || undefined,
        secretId: authState.secretId || undefined,
        returnUrl: authState.returnUrl || undefined,
        authCode: authState.authCode || undefined,
        state: authState.stateParam || undefined,
        redirectUrl: authState.rawRedirectUrl || undefined,
      });
      onUpdateAuth({
        accessTokenActive: true,
        clientName: res.clientName ?? 'Fyers Live',
        connectedAt: new Date().toLocaleTimeString(),
        fastApiOnline: true,
      });
      setFeedback({ type: 'ok', text: res.message });
    } catch (err) {
      setFeedback({
        type: 'err',
        text:
          err instanceof Error
            ? `${err.message} — Verify fastapi_backend/main.py is running at ${authState.fastApiUrl}.`
            : 'Failed to contact FastAPI auth endpoint.',
      });
    } finally {
      setSubmitting(false);
    }
  };

  const handleCopy = (label: string, text: string) => {
    navigator.clipboard.writeText(text).catch(() => {});
    setCopiedKey(label);
    window.setTimeout(() => setCopiedKey(null), 1800);
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Fyers API Access and FastAPI Bridge"
    >
      <div className="w-full max-w-2xl bg-[#10151F] border border-[#1F2A3C] rounded-lg overflow-hidden max-h-[90vh] flex flex-col">
        {/* Header */}
        <div className="px-6 py-4 border-b border-[#1F2A3C] flex items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-slate-100">
              Fyers API &amp; FastAPI Bridge
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              {authState.appName} · Static IP <span className="font-mono text-slate-300">{authState.staticIp}</span>
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-slate-400 hover:text-white rounded-md hover:bg-[#1A2233] transition-colors"
            aria-label="Close modal"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Tabs */}
        <div className="px-6 pt-3 border-b border-[#1F2A3C] flex items-center gap-6">
          <button
            type="button"
            onClick={() => setTab('auth')}
            className={`pb-3 text-xs font-medium border-b-2 transition-colors whitespace-nowrap ${
              tab === 'auth'
                ? 'border-blue-500 text-white'
                : 'border-transparent text-slate-400 hover:text-slate-200'
            }`}
          >
            Fyers Auth &amp; Auto-Decipher
          </button>
          <button
            type="button"
            onClick={() => setTab('fastapi')}
            className={`pb-3 text-xs font-medium border-b-2 transition-colors whitespace-nowrap ${
              tab === 'fastapi'
                ? 'border-blue-500 text-white'
                : 'border-transparent text-slate-400 hover:text-slate-200'
            }`}
          >
            FastAPI Endpoints &amp; Setup
          </button>
        </div>

        {/* Body */}
        <div className="p-6 overflow-y-auto space-y-5 text-sm">
          {tab === 'auth' ? (
            <>
              {/* Environment variable status */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
                {[
                  { key: 'FYERS_APP_ID', ok: Boolean(envConfig?.appIdConfigured) },
                  { key: 'FYERS_SECRET_ID', ok: Boolean(envConfig?.secretIdConfigured) },
                  { key: 'FYERS_RETURN_URL', ok: Boolean(envConfig?.returnUrlConfigured) },
                ].map((item) => (
                  <div
                    key={item.key}
                    className="px-3 py-2 bg-[#090C12] border border-[#1F2A3C] rounded-md flex items-center justify-between gap-2"
                  >
                    <span className="font-mono text-[11px] text-slate-300 truncate">{item.key}</span>
                    {item.ok ? (
                      <span className="inline-flex items-center gap-1 text-[11px] text-emerald-400 shrink-0">
                        <CheckCircle2 className="w-3 h-3" />
                        Env
                      </span>
                    ) : (
                      <span className="text-[11px] text-amber-300 shrink-0">Manual</span>
                    )}
                  </div>
                ))}
              </div>

              {/* Step 1: Open Login URL (always visible) */}
              <div className="flex flex-wrap items-center justify-between gap-3 p-3 bg-[#090C12] border border-[#1F2A3C] rounded-md">
                <div className="min-w-0 flex-1">
                  <div className="text-[11px] font-medium text-slate-300">
                    Fyers Login URL
                  </div>
                  <div className="text-[11px] text-slate-500 truncate font-mono mt-0.5">
                    {hasValidLoginUrl
                      ? generatedLoginUrl
                      : 'Enter App ID & Return URL below (or set FYERS_APP_ID & FYERS_RETURN_URL env vars)'}
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  {hasValidLoginUrl && (
                    <button
                      type="button"
                      onClick={() => handleCopy('login-url', generatedLoginUrl)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs bg-[#1A2233] text-slate-200 rounded-md hover:bg-[#243047] transition-colors whitespace-nowrap shrink-0"
                    >
                      {copiedKey === 'login-url' ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                      <span>{copiedKey === 'login-url' ? 'Copied' : 'Copy URL'}</span>
                    </button>
                  )}
                  {hasValidLoginUrl ? (
                    <a
                      href={generatedLoginUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium bg-blue-600 text-white rounded-md hover:bg-blue-500 transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      <span>Open Login URL</span>
                    </a>
                  ) : (
                    <button
                      type="button"
                      disabled
                      className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium bg-[#161D2B] text-slate-500 border border-[#1F2A3C] rounded-md cursor-not-allowed whitespace-nowrap shrink-0"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      <span>Open Login URL</span>
                    </button>
                  )}
                </div>
              </div>

              {/* Primary Auto-Decipher Link */}
              <div className="space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-100">
                    <Link2 className="w-3.5 h-3.5 text-blue-400" />
                    Paste Fyers Redirect Link (Auto-Decipher)
                  </span>
                  <span className="text-[11px] text-slate-500">
                    No manual splitting required
                  </span>
                </div>

                <textarea
                  rows={2}
                  value={authState.rawRedirectUrl}
                  onChange={(e) => handlePasteRedirect(e.target.value)}
                  placeholder="Paste full redirected URL (e.g. https://.../?s=ok&code=200&auth_code=eyJ...&state=ai_trading_bot_state)"
                  className="w-full bg-[#090C12] border border-[#1F2A3C] rounded-md px-3 py-2 text-xs font-mono text-slate-100 focus:outline-none focus:border-blue-500 resize-none"
                />

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                  <div className="p-2.5 bg-[#090C12] border border-[#1F2A3C] rounded-md">
                    <div className="text-[11px] text-slate-500 mb-1">auth_code (auto)</div>
                    <div className="font-mono text-slate-200 truncate">
                      {authState.authCode || 'Waiting for URL'}
                    </div>
                  </div>
                  <div className="p-2.5 bg-[#090C12] border border-[#1F2A3C] rounded-md">
                    <div className="text-[11px] text-slate-500 mb-1">state (auto)</div>
                    <div className="font-mono text-slate-200 truncate">
                      {authState.stateParam || '—'}
                    </div>
                  </div>
                  <div className="p-2.5 bg-[#090C12] border border-[#1F2A3C] rounded-md">
                    <div className="text-[11px] text-slate-500 mb-1">status / code</div>
                    <div className="font-mono text-slate-200 truncate">
                      {authState.statusCode || '—'}
                    </div>
                  </div>
                </div>
              </div>

              {/* Optional manual override if env vars are not yet set */}
              <div className="pt-3 border-t border-[#1F2A3C] space-y-3">
                <div className="text-[11px] text-slate-400">
                  Optional overrides (automatically loaded from <span className="font-mono text-slate-300">FYERS_APP_ID</span>,{' '}
                  <span className="font-mono text-slate-300">FYERS_SECRET_ID</span>, and{' '}
                  <span className="font-mono text-slate-300">FYERS_RETURN_URL</span> env vars when configured):
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <label className="block space-y-1">
                    <span className="text-xs font-medium text-slate-300">App ID</span>
                    <input
                      type="text"
                      value={authState.appId}
                      onChange={(e) => onUpdateAuth({ appId: e.target.value })}
                      placeholder={envConfig?.appIdConfigured ? 'Loaded from FYERS_APP_ID' : 'e.g. ABCD1234EF-100'}
                      className="w-full bg-[#090C12] border border-[#1F2A3C] rounded-md px-3 py-2 text-xs font-mono text-slate-100 focus:outline-none focus:border-blue-500"
                    />
                  </label>

                  <label className="block space-y-1">
                    <span className="text-xs font-medium text-slate-300">Secret ID (session memory only)</span>
                    <input
                      type="password"
                      value={authState.secretId}
                      onChange={(e) => onUpdateAuth({ secretId: e.target.value })}
                      placeholder={envConfig?.secretIdConfigured ? 'Loaded from FYERS_SECRET_ID' : '••••••••••••'}
                      className="w-full bg-[#090C12] border border-[#1F2A3C] rounded-md px-3 py-2 text-xs font-mono text-slate-100 focus:outline-none focus:border-blue-500"
                    />
                  </label>
                </div>

                <label className="block space-y-1">
                  <span className="text-xs font-medium text-slate-300">Return URL</span>
                  <input
                    type="url"
                    value={authState.returnUrl}
                    onChange={(e) => onUpdateAuth({ returnUrl: e.target.value })}
                    placeholder={envConfig?.returnUrlConfigured ? 'Loaded from FYERS_RETURN_URL' : 'http://127.0.0.1:8000/callback'}
                    className="w-full bg-[#090C12] border border-[#1F2A3C] rounded-md px-3 py-2 text-xs font-mono text-slate-100 focus:outline-none focus:border-blue-500"
                  />
                </label>
              </div>

              {feedback && (
                <div
                  className={`p-3 rounded-md text-xs border flex items-start gap-2 ${
                    feedback.type === 'ok'
                      ? 'bg-emerald-950/40 border-emerald-500/40 text-emerald-300'
                      : 'bg-red-950/40 border-red-500/40 text-red-300'
                  }`}
                >
                  {feedback.type === 'err' && <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />}
                  <span>{feedback.text}</span>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
                <p className="text-[11px] text-slate-500">
                  Secrets remain strictly server-side and in session memory only.
                </p>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={onClose}
                    className="px-4 py-2 text-xs font-medium text-slate-300 bg-[#1A2233] rounded-md hover:bg-[#243047] transition-colors"
                  >
                    Close
                  </button>
                  <button
                    type="button"
                    onClick={handleExchangeSession}
                    disabled={submitting}
                    className="px-4 py-2 text-xs font-medium text-white bg-blue-600 rounded-md hover:bg-blue-500 transition-colors disabled:opacity-50"
                  >
                    {submitting ? 'Authenticating...' : 'Authenticate via FastAPI'}
                  </button>
                </div>
              </div>
            </>
          ) : (
            <div className="space-y-4">
              <div className="flex flex-wrap items-end gap-3">
                <label className="flex-1 min-w-[220px] space-y-1.5">
                  <span className="text-xs font-medium text-slate-300">FastAPI Base URL</span>
                  <input
                    type="url"
                    value={authState.fastApiUrl}
                    onChange={(e) => onUpdateAuth({ fastApiUrl: e.target.value })}
                    className="w-full bg-[#090C12] border border-[#1F2A3C] rounded-md px-3 py-2 text-xs font-mono text-slate-100 focus:outline-none focus:border-blue-500"
                  />
                </label>
                <button
                  type="button"
                  onClick={() => onRefreshHealth(authState.fastApiUrl)}
                  className="px-4 py-2 text-xs font-medium text-white bg-blue-600 rounded-md hover:bg-blue-500 transition-colors"
                >
                  Test Connection
                </button>
              </div>

              <div className="text-xs text-slate-400">
                Status:{' '}
                <span className={authState.fastApiOnline ? 'text-emerald-400 font-medium' : 'text-amber-300 font-medium'}>
                  {authState.fastApiOnline ? 'Connected' : 'Offline (start uvicorn locally)'}
                </span>
                <span aria-hidden="true" className="mx-2 text-slate-600">·</span>
                App: <span className="text-slate-200">{authState.appName}</span>
                <span aria-hidden="true" className="mx-2 text-slate-600">·</span>
                Whitelisted IP: <span className="font-mono text-slate-200">{authState.staticIp}</span>
              </div>

              <div className="border border-[#1F2A3C] rounded-md overflow-hidden">
                <table className="w-full text-left text-xs">
                  <thead className="bg-[#090C12] text-slate-400 border-b border-[#1F2A3C]">
                    <tr>
                      <th className="py-2 px-3 font-medium">Method</th>
                      <th className="py-2 px-3 font-medium">Endpoint</th>
                      <th className="py-2 px-3 font-medium">Purpose</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#1F2A3C]/70">
                    {FASTAPI_ENDPOINTS.map((ep) => (
                      <tr key={ep.path} className="hover:bg-[#141B27]">
                        <td className="py-2 px-3 font-mono text-[11px] text-blue-300">{ep.method}</td>
                        <td className="py-2 px-3 font-mono text-[11px] text-slate-100">{ep.path}</td>
                        <td className="py-2 px-3 text-slate-400">{ep.desc}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="p-3 bg-[#090C12] border border-[#1F2A3C] rounded-md space-y-1.5">
                <div className="flex items-center justify-between text-xs text-slate-300">
                  <span>Set environment vars &amp; start FastAPI locally</span>
                  <button
                    type="button"
                    onClick={() => handleCopy('cmd', 'uvicorn fastapi_backend.main:app --host 127.0.0.1 --port 8000 --reload')}
                    className="inline-flex items-center gap-1 text-[11px] text-blue-400 hover:text-blue-300"
                  >
                    {copiedKey === 'cmd' ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                    <span>{copiedKey === 'cmd' ? 'Copied' : 'Copy'}</span>
                  </button>
                </div>
                <pre className="text-[11px] font-mono text-slate-300 overflow-x-auto">
                  uvicorn fastapi_backend.main:app --host 127.0.0.1 --port 8000 --reload
                </pre>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
