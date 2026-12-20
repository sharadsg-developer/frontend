import { useEffect, useState } from 'react';
import { ExternalLink, KeyRound } from 'lucide-react';
import { fetchFyersEnvConfig } from '../services/fastApiClient';

interface ConnectFyersGateProps {
  onConnect: () => void;
  fastApiUrl: string;
  fastApiOnline: boolean;
}

export function ConnectFyersGate({
  onConnect,
  fastApiUrl,
  fastApiOnline,
}: ConnectFyersGateProps) {
  const [loginUrl, setLoginUrl] = useState('');
  const [loadingConfig, setLoadingConfig] = useState(true);

  useEffect(() => {
    let active = true;
    setLoadingConfig(true);
    fetchFyersEnvConfig(fastApiUrl)
      .then((cfg) => {
        if (!active) return;
        const candidate = (cfg.loginUrl ?? '').trim();
        setLoginUrl(candidate.startsWith('https://') ? candidate : '');
      })
      .catch(() => {
        if (active) setLoginUrl('');
      })
      .finally(() => {
        if (active) setLoadingConfig(false);
      });
    return () => {
      active = false;
    };
  }, [fastApiUrl, fastApiOnline]);

  const hasValidLoginUrl = loginUrl.startsWith('https://');

  return (
    <div className="min-h-[60vh] flex items-center justify-center px-4 py-16">
      <div className="w-full max-w-md bg-[#10151F] border border-[#1F2A3C] rounded-lg p-8 text-center space-y-5">
        <div className="w-11 h-11 rounded-md bg-[#161D2B] border border-[#1F2A3C] flex items-center justify-center mx-auto text-blue-400">
          <KeyRound className="w-5 h-5" aria-hidden="true" />
        </div>

        <div className="space-y-2">
          <h1 className="text-lg font-semibold text-slate-100">
            Connect with Fyers API
          </h1>
          <p className="text-xs text-slate-400 leading-relaxed">
            No market data, account balances, positions, or strategy metrics are shown until your live Fyers API session is established through FastAPI.
          </p>
        </div>

        <div className="text-[11px] text-slate-500">
          Bridge: <span className="font-mono text-slate-300">{fastApiUrl}</span>
          <span aria-hidden="true" className="mx-2 text-slate-700">·</span>
          <span className={fastApiOnline ? 'text-emerald-400' : 'text-amber-300'}>
            {fastApiOnline ? 'Online' : 'Offline'}
          </span>
        </div>

        <div className="flex flex-wrap items-center justify-center gap-2.5 pt-1">
          {hasValidLoginUrl ? (
            <a
              href={loginUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center justify-center gap-2 px-5 py-2.5 text-xs font-medium text-white bg-blue-600 rounded-md hover:bg-blue-500 transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
            >
              <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Open Login URL</span>
            </a>
          ) : (
            <button
              type="button"
              disabled
              className="inline-flex items-center justify-center gap-2 px-5 py-2.5 text-xs font-medium text-slate-500 bg-[#161D2B] border border-[#1F2A3C] rounded-md cursor-not-allowed whitespace-nowrap shrink-0"
            >
              <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{loadingConfig ? 'Loading Login URL…' : 'Open Login URL'}</span>
            </button>
          )}

          <button
            type="button"
            onClick={onConnect}
            className="inline-flex items-center justify-center gap-2 px-5 py-2.5 text-xs font-medium text-slate-200 bg-[#161D2B] border border-[#1F2A3C] rounded-md hover:bg-[#1C2536] hover:text-white transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
          >
            <KeyRound className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Connect Fyers API</span>
          </button>
        </div>

        {!loadingConfig && !hasValidLoginUrl && (
          <p className="text-[11px] text-amber-300/90 leading-relaxed">
            Set <span className="font-mono">FYERS_APP_ID</span> and <span className="font-mono">FYERS_RETURN_URL</span> in your environment, or open Connect Fyers API to configure them.
          </p>
        )}
      </div>
    </div>
  );
}
