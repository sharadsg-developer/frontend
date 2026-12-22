import { useCallback, useEffect, useState } from 'react';
import { MarketTickerBar } from './components/MarketTickerBar';
import { TopHeader } from './components/TopHeader';
import { DateExpiryBar } from './components/DateExpiryBar';
import { FyersAuthModal } from './components/FyersAuthModal';
import { ConnectFyersGate } from './components/ConnectFyersGate';
import { GeneralPage } from './pages/GeneralPage';
import { IronCondorPage } from './pages/IronCondorPage';
import { MacdScannerPage } from './pages/MacdScannerPage';
import { VolumeProfilePage } from './pages/VolumeProfilePage';
import { DailyVPScannerPage } from './pages/DailyVPScannerPage';
import { IntradayVPScannerPage } from './pages/IntradayVPScannerPage';
import { UpcomingStrategyPage } from './pages/UpcomingStrategyPage';
import type {
  BotConfig,
  DateConfig,
  FundsData,
  FyersAuthState,
  OrderRecord,
  PageId,
  PositionItem,
  TickerItem,
} from './types/trading';
import {
  decipherFyersRedirectUrl,
  formatDateISO,
  getNearestMonthlyExpiry,
  getNearestWeeklyExpiry,
} from './utils/tradingUtils';
import {
  checkFastApiHealth,
  disconnectFyersOnFastApi,
  fetchFundsFromFastApi,
  fetchIntradayFromFastApi,
  fetchPositionsFromFastApi,
  fetchTickersFromFastApi,
  type IntradayPoint,
} from './services/fastApiClient';

export default function App() {
  const initialTradingDate = formatDateISO(new Date());

  const [activePage, setActivePage] = useState<PageId>('general');
  const [selectedSymbol, setSelectedSymbol] = useState<string>('HDFCBANK');
  const [authModalOpen, setAuthModalOpen] = useState(false);

  const [dateConfig, setDateConfig] = useState<DateConfig>({
    tradingDate: initialTradingDate,
    weeklyExpiry: getNearestWeeklyExpiry(initialTradingDate),
    monthlyExpiry: getNearestMonthlyExpiry(initialTradingDate),
  });

  const [authState, setAuthState] = useState<FyersAuthState>({
    appId: '',
    secretId: '',
    returnUrl: 'http://127.0.0.1:8000/callback',
    rawRedirectUrl: '',
    authCode: '',
    stateParam: 'ai_trading_bot_state',
    statusCode: '',
    accessTokenActive: false,
    clientName: '',
    connectedAt: null,
    fastApiUrl:
      (import.meta.env.VITE_FASTAPI_URL as string | undefined)?.trim() ||
      'https://households-venues-designer-bruce.trycloudflare.com',
    fastApiOnline: false,
    staticIp: '223.235.241.210',
    appName: 'Algo trading app',
  });

  const [refreshing, setRefreshing] = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);

  // Strictly empty until Fyers API connection is live
  const [tickers, setTickers] = useState<TickerItem[]>([]);
  const [funds, setFunds] = useState<FundsData | null>(null);
  const [positions, setPositions] = useState<PositionItem[]>([]);
  const [intradaySeries, setIntradaySeries] = useState<IntradayPoint[]>([]);
  const [orders, setOrders] = useState<OrderRecord[]>([]);

  const [botConfig, setBotConfig] = useState<BotConfig>({
    isRunning: false,
    autoExecute: false,
    appName: 'Algo trading app',
    staticIp: '223.235.241.210',
    maxDailyLoss: 25000,
    riskPerTradePct: 1.5,
    maxOpenCondors: 3,
    lastHeartbeat: null,
  });

  const handleUpdateAuth = (next: Partial<FyersAuthState>) => {
    setAuthState((prev) => ({ ...prev, ...next }));
  };

  const handleUpdateBot = (next: Partial<BotConfig>) => {
    setBotConfig((prev) => ({ ...prev, ...next }));
  };

  const handleAddOrder = (order: OrderRecord) => {
    setOrders((prev) => [order, ...prev].slice(0, 50));
  };

  const handleTradingDateChange = (tradingDate: string) => {
    if (!tradingDate) return;
    setDateConfig({
      tradingDate,
      weeklyExpiry: getNearestWeeklyExpiry(tradingDate),
      monthlyExpiry: getNearestMonthlyExpiry(tradingDate),
    });
  };

  const clearLiveData = useCallback(() => {
    setTickers([]);
    setFunds(null);
    setPositions([]);
    setIntradaySeries([]);
  }, []);

  const handleDisconnectFyers = useCallback(async () => {
    setDisconnecting(true);
    try {
      await disconnectFyersOnFastApi(authState.fastApiUrl);
    } catch {
      // Clear client session immediately even if backend is offline or unreachable
    } finally {
      clearLiveData();
      setBotConfig((prev) => ({ ...prev, isRunning: false, autoExecute: false }));
      setAuthState((prev) => ({
        ...prev,
        accessTokenActive: false,
        clientName: '',
        connectedAt: null,
        authCode: '',
        rawRedirectUrl: '',
        statusCode: '',
        secretId: '',
      }));
      setAuthModalOpen(false);
      setDisconnecting(false);
    }
  }, [authState.fastApiUrl, clearLiveData]);

  const refreshBridge = useCallback(
    async (targetUrl?: string) => {
      const url = targetUrl ?? authState.fastApiUrl;
      setRefreshing(true);
      try {
        const health = await checkFastApiHealth(url);
        const fyersReady = health.online && health.fyersAuthenticated;

        setAuthState((prev) => ({
          ...prev,
          fastApiOnline: health.online,
          accessTokenActive: fyersReady,
          clientName: health.clientName ?? prev.clientName,
        }));

        if (fyersReady) {
          const [liveFunds, livePositions, liveTickers, liveIntraday] =
            await Promise.allSettled([
              fetchFundsFromFastApi(url),
              fetchPositionsFromFastApi(url),
              fetchTickersFromFastApi(url),
              fetchIntradayFromFastApi(url),
            ]);
          setFunds(liveFunds.status === 'fulfilled' ? liveFunds.value : null);
          setPositions(livePositions.status === 'fulfilled' ? livePositions.value : []);
          setTickers(liveTickers.status === 'fulfilled' ? liveTickers.value : []);
          setIntradaySeries(liveIntraday.status === 'fulfilled' ? liveIntraday.value : []);
        } else {
          clearLiveData();
        }
      } finally {
        setRefreshing(false);
      }
    },
    [authState.fastApiUrl, clearLiveData]
  );

  // Sync live data immediately when user authenticates Fyers via modal
  useEffect(() => {
    if (authState.accessTokenActive && authState.fastApiOnline) {
      refreshBridge(authState.fastApiUrl).catch(() => {});
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authState.accessTokenActive]);

  // Auto-decipher auth_code & state if the user landed back with Fyers query params
  useEffect(() => {
    const search = window.location.search;
    if (search && (search.includes('auth_code=') || search.includes('code_token='))) {
      const deciphered = decipherFyersRedirectUrl(window.location.href);
      if (deciphered.valid) {
        setAuthState((prev) => ({
          ...prev,
          rawRedirectUrl: window.location.href,
          authCode: deciphered.authCode,
          stateParam: deciphered.state || prev.stateParam,
          statusCode: deciphered.code,
        }));
        setAuthModalOpen(true);
      }
    }
  }, []);

  // Load the FastAPI URL from the AI Studio server environment at runtime.
  // The URL is public configuration, not a credential.
  useEffect(() => {
    let cancelled = false;
    const connect = async () => {
      let targetUrl = authState.fastApiUrl;
      try {
        const response = await fetch('/api/runtime-config', { cache: 'no-store' });
        if (response.ok) {
          const config = await response.json();
          if (typeof config.fastApiUrl === 'string' && config.fastApiUrl.trim()) {
            targetUrl = config.fastApiUrl.trim().replace(/\/+$/, '');
            if (!cancelled) {
              setAuthState((prev) => ({ ...prev, fastApiUrl: targetUrl }));
            }
          }
        }
      } catch {
        // Fall back to the build-time URL or local development default.
      }
      if (!cancelled) {
        refreshBridge(targetUrl).catch(() => {});
      }
    };
    connect();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleOpenIronCondorFromGeneral = (symbol: string) => {
    setSelectedSymbol(symbol);
    setActivePage('iron-condor');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const isConnected = authState.accessTokenActive && authState.fastApiOnline;

  return (
    <div className="min-h-screen bg-[#090C12] text-[#F1F5F9] flex flex-col">
      {/* Live Market Ticker Strip — hidden completely when Fyers is disconnected */}
      <MarketTickerBar tickers={isConnected ? tickers : []} />

      {/* Main 3-Zone Header Navigation */}
      <TopHeader
        activePage={activePage}
        onSelectPage={setActivePage}
        onOpenAuth={() => setAuthModalOpen(true)}
        onDisconnect={handleDisconnectFyers}
        disconnecting={disconnecting}
        fyersConnected={isConnected}
      />

      {/* Trading Date, Weekly Expiry, Monthly Expiry & FastAPI Bridge Bar */}
      <DateExpiryBar
        dateConfig={dateConfig}
        onChangeTradingDate={handleTradingDateChange}
        onChangeWeeklyExpiry={(weeklyExpiry) =>
          setDateConfig((prev) => ({ ...prev, weeklyExpiry }))
        }
        onChangeMonthlyExpiry={(monthlyExpiry) =>
          setDateConfig((prev) => ({ ...prev, monthlyExpiry }))
        }
        fastApiUrl={authState.fastApiUrl}
        fastApiOnline={authState.fastApiOnline}
        fyersConnected={isConnected}
        onRefreshBridge={() => refreshBridge(authState.fastApiUrl)}
        refreshing={refreshing}
        activePage={activePage}
        onSelectPage={setActivePage}
      />

      {/* Main Workspace — strictly blank with Fyers prompt until connected */}
      <main className="flex-1 w-full max-w-[1440px] mx-auto px-4 lg:px-6 py-6">
        {!isConnected ? (
          <ConnectFyersGate
            onConnect={() => setAuthModalOpen(true)}
            fastApiUrl={authState.fastApiUrl}
            fastApiOnline={authState.fastApiOnline}
          />
        ) : (
          <>
            {activePage === 'general' && (
              <GeneralPage
                funds={funds}
                positions={positions}
                intradaySeries={intradaySeries}
                orders={orders}
                onAddOrder={handleAddOrder}
                botConfig={botConfig}
                onUpdateBot={handleUpdateBot}
                dateConfig={dateConfig}
                fastApiUrl={authState.fastApiUrl}
                fastApiOnline={authState.fastApiOnline}
                onOpenIronCondor={handleOpenIronCondorFromGeneral}
              />
            )}

            {activePage === 'iron-condor' && (
              <IronCondorPage
                selectedSymbol={selectedSymbol}
                onSelectSymbol={setSelectedSymbol}
                dateConfig={dateConfig}
                fastApiUrl={authState.fastApiUrl}
                onAddOrder={handleAddOrder}
              />
            )}

            {activePage === 'macd-scanner' && (
              <MacdScannerPage
                dateConfig={dateConfig}
                fastApiUrl={authState.fastApiUrl}
                onOpenIronCondor={handleOpenIronCondorFromGeneral}
              />
            )}

            {activePage === 'volume-profile' && (
              <VolumeProfilePage fastApiUrl={authState.fastApiUrl} />
            )}

            {activePage === 'daily-vp' && <DailyVPScannerPage fastApiUrl={authState.fastApiUrl} />}

            {activePage === 'intraday-vp' && <IntradayVPScannerPage fastApiUrl={authState.fastApiUrl} />}

            {activePage === 'bull-put' && (
              <UpcomingStrategyPage
                title="Credit Put Bull Spread"
                description="This page is prepared in the navigation for the next build phase. Let us know the exact entry, delta, and risk conditions you want to feed into the AI Condition Evaluation Engine."
                onNavigate={setActivePage}
              />
            )}

            {activePage === 'bear-call' && (
              <UpcomingStrategyPage
                title="Credit Call Bear Spread"
                description="This page is prepared in the navigation for the next build phase. Share your preferred resistance, IV, RSI, and hedge-width criteria to configure this strategy."
                onNavigate={setActivePage}
              />
            )}
          </>
        )}
      </main>

      {/* Quiet Footer */}
      <footer className="border-t border-[#1F2A3C] px-4 lg:px-6 py-4 text-[11px] text-slate-500 flex flex-wrap items-center justify-between gap-2">
        <span>
          AI Trading Bot · {botConfig.appName} · Static IP {botConfig.staticIp}
        </span>
        <span>
          Always verify live orders and broker margin requirements before execution.
        </span>
      </footer>

      {/* Fyers API Auth & Auto-Decipher Modal */}
      <FyersAuthModal
        open={authModalOpen}
        onClose={() => setAuthModalOpen(false)}
        authState={authState}
        onUpdateAuth={handleUpdateAuth}
        onRefreshHealth={refreshBridge}
      />
    </div>
  );
}
