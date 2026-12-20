import { useState } from 'react';
import {
  AlertTriangle,
  BarChart3,
  CheckCircle2,
  PauseCircle,
  PlayCircle,
  Send,
  ShieldAlert,
  Sparkles,
  Square,
  XCircle,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { StockSearchSelect } from '../components/StockSearchSelect';
import type {
  BotConfig,
  ConditionStatus,
  DateConfig,
  FundsData,
  OrderRecord,
  OrderRequest,
  PositionItem,
  StrategyEvaluationRequest,
  StrategyEvaluationResult,
} from '../types/trading';
import { formatCurrencyINR } from '../utils/tradingUtils';
import {
  evaluateStrategyWithAI,
  placeOrderViaFastApi,
  type IntradayPoint,
} from '../services/fastApiClient';

interface GeneralPageProps {
  funds: FundsData | null;
  positions: PositionItem[];
  intradaySeries: IntradayPoint[];
  orders: OrderRecord[];
  onAddOrder: (order: OrderRecord) => void;
  botConfig: BotConfig;
  onUpdateBot: (next: Partial<BotConfig>) => void;
  dateConfig: DateConfig;
  fastApiUrl: string;
  fastApiOnline: boolean;
  onOpenIronCondor: (symbol: string) => void;
}

const STATUS_STYLE: Record<ConditionStatus, { text: string; label: string }> = {
  pass: { text: 'text-emerald-400', label: 'Pass' },
  caution: { text: 'text-amber-400', label: 'Caution' },
  fail: { text: 'text-red-400', label: 'Fail' },
};

export function GeneralPage({
  funds,
  positions,
  intradaySeries,
  orders,
  onAddOrder,
  botConfig,
  onUpdateBot,
  dateConfig,
  fastApiUrl,
  fastApiOnline,
  onOpenIronCondor,
}: GeneralPageProps) {
  // Order entry state
  const [orderForm, setOrderForm] = useState<OrderRequest>({
    symbol: '',
    exchange: 'NFO',
    side: 'SELL',
    orderType: 'LIMIT',
    product: 'MARGIN',
    qty: 1,
    price: 0,
    triggerPrice: 0,
    tag: 'Algo trading app',
  });
  const [orderConfirmOpen, setOrderConfirmOpen] = useState(false);
  const [orderSubmitting, setOrderSubmitting] = useState(false);
  const [orderMessage, setOrderMessage] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [squareOffConfirm, setSquareOffConfirm] = useState(false);

  // Condition evaluation engine state (blank numeric fields until entered or fetched from live feed)
  const [evalInput, setEvalInput] = useState<StrategyEvaluationRequest>({
    symbol: 'HDFCBANK',
    strategy: 'Iron Condor',
    tradingDate: dateConfig.tradingDate,
    expiryDate: dateConfig.monthlyExpiry,
    spotPrice: 0,
    iv: 0,
    hv10: 0,
    hv30: 0,
    adx14: 0,
    rsiDaily: 0,
    rsiWeekly: 0,
    indiaVix: 0,
    niftyTrend: '',
  });
  const [evalLoading, setEvalLoading] = useState(false);
  const [evalError, setEvalError] = useState<string | null>(null);
  const [evalResult, setEvalResult] = useState<StrategyEvaluationResult | null>(null);

  const totalPnl = funds ? funds.realizedPnl + funds.unrealizedPnl : 0;

  const marginPieData = funds
    ? [
        { name: 'Available Margin', value: funds.availableMargin, color: '#3B82F6' },
        { name: 'Utilized Margin', value: funds.utilizedMargin, color: '#F59E0B' },
        { name: 'Collateral', value: funds.collateralMargin, color: '#10B981' },
      ].filter((d) => d.value > 0)
    : [];

  const positionPnlData = positions.map((p) => ({
    name: p.symbol.length > 16 ? `${p.symbol.slice(0, 14)}…` : p.symbol,
    pnl: Math.round(p.realizedPnl + p.unrealizedPnl),
  }));

  const handleRunEvaluation = async () => {
    setEvalLoading(true);
    setEvalError(null);
    try {
      const result = await evaluateStrategyWithAI(
        {
          ...evalInput,
          tradingDate: dateConfig.tradingDate,
          expiryDate: dateConfig.monthlyExpiry,
        },
        fastApiUrl
      );
      setEvalResult(result);
    } catch (err) {
      setEvalError(err instanceof Error ? err.message : 'Unable to reach AI evaluation service.');
    } finally {
      setEvalLoading(false);
    }
  };

  const handleConfirmOrder = async () => {
    setOrderSubmitting(true);
    setOrderMessage(null);
    try {
      const record = await placeOrderViaFastApi(fastApiUrl, orderForm);
      onAddOrder(record);
      setOrderMessage({ type: 'ok', text: `Order ${record.orderId} submitted to FastAPI (${fastApiUrl}).` });
      setOrderConfirmOpen(false);
    } catch (err) {
      setOrderMessage({
        type: 'err',
        text: err instanceof Error ? err.message : 'Order execution failed.',
      });
      setOrderConfirmOpen(false);
    } finally {
      setOrderSubmitting(false);
    }
  };

  const handleEmergencySquareOff = async () => {
    onUpdateBot({ isRunning: false, autoExecute: false });
    try {
      const record = await placeOrderViaFastApi(fastApiUrl, {
        symbol: 'ALL_OPEN_POSITIONS',
        exchange: 'NFO',
        side: 'SELL',
        orderType: 'MARKET',
        product: 'MARGIN',
        qty: Math.max(
          1,
          positions.reduce((acc, p) => acc + p.qty, 0)
        ),
        tag: 'Emergency Square-Off',
      });
      onAddOrder(record);
      setOrderMessage({ type: 'ok', text: record.message });
    } catch (err) {
      setOrderMessage({
        type: 'err',
        text: err instanceof Error ? err.message : 'Square-off request failed.',
      });
    } finally {
      setSquareOffConfirm(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Contextual Header Row */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-slate-100">
            Trading Overview
          </h1>
          <p className="text-xs text-slate-400 mt-1">
            {botConfig.appName}
            <span aria-hidden="true" className="mx-2 text-slate-600">·</span>
            Static IP <span className="font-mono text-slate-300">{botConfig.staticIp}</span>
            <span aria-hidden="true" className="mx-2 text-slate-600">·</span>
            <span className={fastApiOnline ? 'text-emerald-400' : 'text-amber-300'}>
              {fastApiOnline ? 'Live Fyers Session' : 'FastAPI Unreachable'}
            </span>
          </p>
        </div>

        {/* Bot Execution Controls */}
        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() =>
              onUpdateBot({
                isRunning: !botConfig.isRunning,
                lastHeartbeat: new Date().toLocaleTimeString(),
              })
            }
            className={`inline-flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
              botConfig.isRunning
                ? 'bg-amber-600/20 text-amber-300 border border-amber-500/40 hover:bg-amber-600/30'
                : 'bg-emerald-600 text-white hover:bg-emerald-500'
            }`}
          >
            {botConfig.isRunning ? (
              <>
                <PauseCircle className="w-4 h-4 shrink-0" />
                <span>Pause Bot</span>
              </>
            ) : (
              <>
                <PlayCircle className="w-4 h-4 shrink-0" />
                <span>Start Bot</span>
              </>
            )}
          </button>

          <button
            type="button"
            onClick={() => setSquareOffConfirm(true)}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-red-300 bg-red-950/40 border border-red-500/40 rounded-md hover:bg-red-900/50 transition-colors whitespace-nowrap shrink-0"
          >
            <Square className="w-3.5 h-3.5 shrink-0" />
            <span>Square Off All</span>
          </button>
        </div>
      </div>

      {/* Funds & Margin KPI Strip */}
      <section aria-label="Account funds summary" className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-[#10151F] border border-[#1F2A3C] rounded-lg p-4">
          <div className="text-xs text-slate-400">Available Margin</div>
          <div className="mt-2 text-2xl font-mono tabular-nums font-semibold text-slate-100">
            {funds ? formatCurrencyINR(funds.availableMargin) : '—'}
          </div>
          <div className="mt-1.5 text-[11px] text-slate-500 font-mono tabular-nums">
            {funds ? `Total ${formatCurrencyINR(funds.totalBalance)} · GET /funds` : 'Awaiting /funds response'}
          </div>
        </div>

        <div className="bg-[#10151F] border border-[#1F2A3C] rounded-lg p-4">
          <div className="text-xs text-slate-400">Utilized Margin</div>
          <div className="mt-2 text-2xl font-mono tabular-nums font-semibold text-slate-100">
            {funds ? formatCurrencyINR(funds.utilizedMargin) : '—'}
          </div>
          <div className="mt-1.5 text-[11px] text-slate-500 font-mono tabular-nums">
            {funds
              ? `${funds.marginUtilizationPct.toFixed(1)}% deployed · Collateral ${formatCurrencyINR(funds.collateralMargin)}`
              : 'Awaiting /funds response'}
          </div>
        </div>

        <div className="bg-[#10151F] border border-[#1F2A3C] rounded-lg p-4">
          <div className="text-xs text-slate-400">Net Day P&L</div>
          <div
            className={`mt-2 text-2xl font-mono tabular-nums font-semibold ${
              !funds ? 'text-slate-100' : totalPnl >= 0 ? 'text-emerald-400' : 'text-red-400'
            }`}
          >
            {funds ? `${totalPnl >= 0 ? '+' : ''}${formatCurrencyINR(totalPnl)}` : '—'}
          </div>
          <div className="mt-1.5 text-[11px] text-slate-500 font-mono tabular-nums">
            {funds
              ? `Realized ${formatCurrencyINR(funds.realizedPnl)} · Unrealized ${formatCurrencyINR(funds.unrealizedPnl)}`
              : 'Awaiting /funds response'}
          </div>
        </div>

        <div className="bg-[#10151F] border border-[#1F2A3C] rounded-lg p-4">
          <div className="text-xs text-slate-400">Execution Engine</div>
          <div className="mt-2 text-2xl font-semibold text-slate-100 flex items-center gap-2">
            <span className={botConfig.isRunning ? 'text-emerald-400' : 'text-slate-300'}>
              {botConfig.isRunning ? 'Active' : 'Standby'}
            </span>
          </div>
          <div className="mt-1.5 flex items-center justify-between text-[11px] text-slate-500">
            <span>Auto-trade: {botConfig.autoExecute ? 'Enabled' : 'Manual confirm'}</span>
            <button
              type="button"
              onClick={() => onUpdateBot({ autoExecute: !botConfig.autoExecute })}
              className="text-blue-400 hover:text-blue-300 font-medium"
            >
              Toggle
            </button>
          </div>
        </div>
      </section>

      {/* Primary Charts Row: Intraday Index Line Graph + Margin Allocation Donut */}
      <section className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <div className="lg:col-span-2 bg-[#10151F] border border-[#1F2A3C] rounded-lg p-5">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
            <div>
              <h2 className="text-sm font-semibold text-slate-100">
                Nifty 50 vs India VIX Intraday Profile
              </h2>
              <p className="text-xs text-slate-400 mt-0.5">
                Live series from FastAPI <span className="font-mono text-slate-300">GET /market/intraday</span>
              </p>
            </div>
            <div className="flex items-center gap-4 text-[11px] text-slate-400">
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-0.5 bg-blue-500" />
                Nifty 50
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-0.5 bg-amber-400" />
                India VIX
              </span>
            </div>
          </div>

          <div className="h-[260px] w-full flex items-center justify-center">
            {intradaySeries.length > 0 ? (
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={intradaySeries} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#1F2A3C" />
                  <XAxis dataKey="time" stroke="#64748B" fontSize={11} tickLine={false} />
                  <YAxis yAxisId="left" domain={['auto', 'auto']} stroke="#64748B" fontSize={11} tickLine={false} />
                  <YAxis yAxisId="right" orientation="right" domain={['auto', 'auto']} stroke="#64748B" fontSize={11} tickLine={false} />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#0B0F17',
                      borderColor: '#1F2A3C',
                      borderRadius: '6px',
                      fontSize: '12px',
                      color: '#F1F5F9',
                    }}
                  />
                  <Line yAxisId="left" type="monotone" dataKey="nifty" name="Nifty 50" stroke="#3B82F6" strokeWidth={2} dot={false} />
                  <Line yAxisId="right" type="monotone" dataKey="vix" name="India VIX" stroke="#F59E0B" strokeWidth={2} dot={false} />
                </LineChart>
              </ResponsiveContainer>
            ) : (
              <p className="text-xs text-slate-500">No live intraday candles returned yet from /market/intraday.</p>
            )}
          </div>
        </div>

        <div className="bg-[#10151F] border border-[#1F2A3C] rounded-lg p-5 flex flex-col">
          <div>
            <h2 className="text-sm font-semibold text-slate-100">Margin Allocation</h2>
            <p className="text-xs text-slate-400 mt-0.5">Breakdown from FastAPI /funds</p>
          </div>

          <div className="h-[195px] w-full mt-2 flex items-center justify-center">
            {marginPieData.length > 0 ? (
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie
                    data={marginPieData}
                    dataKey="value"
                    nameKey="name"
                    cx="50%"
                    cy="50%"
                    innerRadius={52}
                    outerRadius={78}
                    paddingAngle={2}
                    stroke="#10151F"
                    strokeWidth={2}
                  >
                    {marginPieData.map((entry) => (
                      <Cell key={entry.name} fill={entry.color} />
                    ))}
                  </Pie>
                  <Tooltip
                    formatter={(value: unknown) => formatCurrencyINR(Number(value))}
                    contentStyle={{
                      backgroundColor: '#0B0F17',
                      borderColor: '#1F2A3C',
                      borderRadius: '6px',
                      fontSize: '12px',
                      color: '#F1F5F9',
                    }}
                  />
                </PieChart>
              </ResponsiveContainer>
            ) : (
              <p className="text-xs text-slate-500">Awaiting margin figures from /funds.</p>
            )}
          </div>

          {marginPieData.length > 0 && (
            <div className="space-y-2 mt-auto pt-2 border-t border-[#1F2A3C]/70 text-xs">
              {marginPieData.map((entry) => (
                <div key={entry.name} className="flex items-center justify-between">
                  <span className="flex items-center gap-2 text-slate-300">
                    <span className="w-2.5 h-2.5 rounded-sm shrink-0" style={{ backgroundColor: entry.color }} />
                    {entry.name}
                  </span>
                  <span className="font-mono tabular-nums text-slate-100">
                    {formatCurrencyINR(entry.value)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>

      {/* Condition Evaluation Engine + Live Order Entry Split */}
      <section className="grid grid-cols-1 xl:grid-cols-5 gap-4">
        {/* AI Condition Evaluation Engine */}
        <div className="xl:col-span-3 bg-[#10151F] border border-[#1F2A3C] rounded-lg p-5 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold text-slate-100 flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-blue-400" aria-hidden="true" />
                Condition Evaluation Engine
              </h2>
              <p className="text-xs text-slate-400 mt-0.5">
                Search all 220 Nifty derivatives stocks and evaluate any strategy with AI reasoning
              </p>
            </div>
            <button
              type="button"
              onClick={() => onOpenIronCondor(evalInput.symbol)}
              className="text-xs text-blue-400 hover:text-blue-300 font-medium whitespace-nowrap"
            >
              Open 14-Rule Iron Condor View →
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 text-xs">
            <div className="sm:col-span-5 space-y-1">
              <span className="text-slate-400 block">Stock (220 F&O)</span>
              <StockSearchSelect
                value={evalInput.symbol}
                onChange={(symbol) => setEvalInput((prev) => ({ ...prev, symbol }))}
                ariaLabel="Choose F&O stock for strategy evaluation"
              />
            </div>

            <label className="sm:col-span-4 space-y-1">
              <span className="text-slate-400 block">Strategy</span>
              <select
                value={evalInput.strategy}
                onChange={(e) =>
                  setEvalInput((prev) => ({
                    ...prev,
                    strategy: e.target.value as StrategyEvaluationRequest['strategy'],
                  }))
                }
                className="w-full bg-[#090C12] border border-[#1F2A3C] rounded-md px-2.5 py-2 text-xs text-slate-100 focus:outline-none focus:border-blue-500"
              >
                <option value="Iron Condor">Iron Condor</option>
                <option value="Credit Put Bull Spread">Credit Put Bull Spread</option>
                <option value="Credit Call Bear Spread">Credit Call Bear Spread</option>
                <option value="Short Strangle">Short Strangle</option>
                <option value="Long Straddle">Long Straddle</option>
              </select>
            </label>

            <div className="sm:col-span-3 flex items-end">
              <button
                type="button"
                onClick={handleRunEvaluation}
                disabled={evalLoading}
                className="w-full py-2 px-4 bg-blue-600 hover:bg-blue-500 text-white text-xs font-medium rounded-md transition-colors disabled:opacity-50 whitespace-nowrap"
              >
                {evalLoading ? 'Evaluating…' : 'Evaluate Strategy'}
              </button>
            </div>
          </div>

          {/* Quantitative inputs (populated from live feed or manual override) */}
          <div className="grid grid-cols-3 sm:grid-cols-6 gap-2.5 text-xs pt-1">
            {[
              { label: 'IV %', key: 'iv' as const },
              { label: 'HV(10) %', key: 'hv10' as const },
              { label: 'HV(30) %', key: 'hv30' as const },
              { label: 'ADX(14)', key: 'adx14' as const },
              { label: 'RSI Daily', key: 'rsiDaily' as const },
              { label: 'RSI Weekly', key: 'rsiWeekly' as const },
            ].map((field) => (
              <label key={field.key} className="space-y-1">
                <span className="text-[11px] text-slate-500">{field.label}</span>
                <input
                  type="number"
                  step="0.1"
                  value={evalInput[field.key]}
                  onChange={(e) =>
                    setEvalInput((prev) => ({ ...prev, [field.key]: Number(e.target.value) }))
                  }
                  className="w-full bg-[#090C12] border border-[#1F2A3C] rounded px-2 py-1.5 text-xs font-mono tabular-nums text-slate-200 focus:outline-none focus:border-blue-500"
                />
              </label>
            ))}
          </div>

          {evalError && (
            <div className="p-3 bg-red-950/40 border border-red-500/40 rounded-md text-xs text-red-300 flex items-start gap-2">
              <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{evalError}</span>
            </div>
          )}

          {evalResult ? (
            <div className="pt-3 border-t border-[#1F2A3C] space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-3">
                  <span
                    className={`text-sm font-semibold ${
                      evalResult.verdict === 'FAVORABLE'
                        ? 'text-emerald-400'
                        : evalResult.verdict === 'NEUTRAL'
                        ? 'text-amber-300'
                        : 'text-red-400'
                    }`}
                  >
                    Verdict: {evalResult.verdict}
                  </span>
                  <span aria-hidden="true" className="text-slate-600">·</span>
                  <span className="text-xs font-mono tabular-nums text-slate-300">
                    Confidence {Math.round(evalResult.confidence)}%
                  </span>
                </div>
                <span className="text-[11px] text-slate-500">
                  Expiry {dateConfig.monthlyExpiry}
                </span>
              </div>

              <p className="text-xs text-slate-200 leading-relaxed">{evalResult.summary}</p>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {evalResult.reasons.map((reason) => (
                  <div key={reason.label} className="p-2.5 bg-[#090C12] border border-[#1F2A3C] rounded-md text-xs">
                    <div className="flex items-center justify-between gap-2 mb-1">
                      <span className="font-medium text-slate-200">{reason.label}</span>
                      <span className={`font-medium ${STATUS_STYLE[reason.status].text}`}>
                        {STATUS_STYLE[reason.status].label}
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-400 leading-relaxed">{reason.detail}</p>
                  </div>
                ))}
              </div>

              <div className="text-[11px] text-slate-400 pt-1">
                <span className="text-slate-200 font-medium">Suggested action:</span>{' '}
                {evalResult.suggestedAction}
                <span aria-hidden="true" className="mx-2 text-slate-600">·</span>
                <span className="text-slate-200 font-medium">Risk note:</span>{' '}
                {evalResult.riskNotes}
              </div>
            </div>
          ) : (
            <div className="p-4 bg-[#090C12] border border-[#1F2A3C] rounded-md text-xs text-slate-400">
              Pick any of the 220 F&O stocks and strategy above, enter live indicator values, and click{' '}
              <strong className="text-slate-200">Evaluate Strategy</strong>.
            </div>
          )}
        </div>

        {/* Live Order Entry Mechanism (POST /orders) */}
        <div className="xl:col-span-2 bg-[#10151F] border border-[#1F2A3C] rounded-lg p-5 space-y-4">
          <div>
            <h2 className="text-sm font-semibold text-slate-100">Order Entry</h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Routes to FastAPI <span className="font-mono text-slate-300">POST /orders</span> · {botConfig.appName}
            </p>
          </div>

          <div className="flex items-center bg-[#090C12] border border-[#1F2A3C] rounded-md p-0.5">
            {(['BUY', 'SELL'] as const).map((side) => (
              <button
                key={side}
                type="button"
                onClick={() => setOrderForm((prev) => ({ ...prev, side }))}
                className={`flex-1 py-1.5 text-xs font-medium rounded transition-colors ${
                  orderForm.side === side
                    ? side === 'BUY'
                      ? 'bg-emerald-600 text-white'
                      : 'bg-red-600 text-white'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {side}
              </button>
            ))}
          </div>

          <div className="grid grid-cols-2 gap-3 text-xs">
            <div className="col-span-2 space-y-1">
              <span className="text-slate-400 block">Quick Pick F&O Stock</span>
              <StockSearchSelect
                value={orderForm.symbol.split(':')[1] ?? orderForm.symbol}
                onChange={(symbol) => setOrderForm((prev) => ({ ...prev, symbol }))}
                placeholder="Type stock name or symbol..."
                ariaLabel="Pick F&O stock for order entry"
              />
            </div>

            <label className="col-span-2 space-y-1">
              <span className="text-slate-400">Contract / Trading Symbol</span>
              <input
                type="text"
                value={orderForm.symbol}
                onChange={(e) => setOrderForm((prev) => ({ ...prev, symbol: e.target.value.toUpperCase() }))}
                placeholder="e.g. NSE:HDFCBANK26DEC1780CE"
                className="w-full bg-[#090C12] border border-[#1F2A3C] rounded-md px-3 py-2 font-mono text-slate-100 focus:outline-none focus:border-blue-500"
              />
            </label>

            <label className="space-y-1">
              <span className="text-slate-400">Exchange</span>
              <select
                value={orderForm.exchange}
                onChange={(e) =>
                  setOrderForm((prev) => ({
                    ...prev,
                    exchange: e.target.value as OrderRequest['exchange'],
                  }))
                }
                className="w-full bg-[#090C12] border border-[#1F2A3C] rounded-md px-2.5 py-2 text-slate-100 focus:outline-none focus:border-blue-500"
              >
                <option value="NFO">NFO</option>
                <option value="NSE">NSE</option>
                <option value="BSE">BSE</option>
                <option value="MCX">MCX</option>
              </select>
            </label>

            <label className="space-y-1">
              <span className="text-slate-400">Product</span>
              <select
                value={orderForm.product}
                onChange={(e) =>
                  setOrderForm((prev) => ({
                    ...prev,
                    product: e.target.value as OrderRequest['product'],
                  }))
                }
                className="w-full bg-[#090C12] border border-[#1F2A3C] rounded-md px-2.5 py-2 text-slate-100 focus:outline-none focus:border-blue-500"
              >
                <option value="MARGIN">MARGIN</option>
                <option value="INTRADAY">INTRADAY</option>
                <option value="CNC">CNC</option>
              </select>
            </label>

            <label className="space-y-1">
              <span className="text-slate-400">Order Type</span>
              <select
                value={orderForm.orderType}
                onChange={(e) =>
                  setOrderForm((prev) => ({
                    ...prev,
                    orderType: e.target.value as OrderRequest['orderType'],
                  }))
                }
                className="w-full bg-[#090C12] border border-[#1F2A3C] rounded-md px-2.5 py-2 text-slate-100 focus:outline-none focus:border-blue-500"
              >
                <option value="LIMIT">LIMIT</option>
                <option value="MARKET">MARKET</option>
                <option value="SL">SL</option>
                <option value="SL-M">SL-M</option>
              </select>
            </label>

            <label className="space-y-1">
              <span className="text-slate-400">Quantity</span>
              <input
                type="number"
                min={1}
                value={orderForm.qty}
                onChange={(e) => setOrderForm((prev) => ({ ...prev, qty: Number(e.target.value) }))}
                className="w-full bg-[#090C12] border border-[#1F2A3C] rounded-md px-2.5 py-2 font-mono tabular-nums text-slate-100 focus:outline-none focus:border-blue-500"
              />
            </label>

            {orderForm.orderType !== 'MARKET' && orderForm.orderType !== 'SL-M' && (
              <label className="space-y-1">
                <span className="text-slate-400">Limit Price (₹)</span>
                <input
                  type="number"
                  step="0.05"
                  value={orderForm.price ?? 0}
                  onChange={(e) => setOrderForm((prev) => ({ ...prev, price: Number(e.target.value) }))}
                  className="w-full bg-[#090C12] border border-[#1F2A3C] rounded-md px-2.5 py-2 font-mono tabular-nums text-slate-100 focus:outline-none focus:border-blue-500"
                />
              </label>
            )}

            {(orderForm.orderType === 'SL' || orderForm.orderType === 'SL-M') && (
              <label className="space-y-1">
                <span className="text-slate-400">Trigger Price (₹)</span>
                <input
                  type="number"
                  step="0.05"
                  value={orderForm.triggerPrice ?? 0}
                  onChange={(e) => setOrderForm((prev) => ({ ...prev, triggerPrice: Number(e.target.value) }))}
                  className="w-full bg-[#090C12] border border-[#1F2A3C] rounded-md px-2.5 py-2 font-mono tabular-nums text-slate-100 focus:outline-none focus:border-blue-500"
                />
              </label>
            )}
          </div>

          {orderMessage && (
            <div
              className={`p-2.5 rounded-md text-xs border ${
                orderMessage.type === 'ok'
                  ? 'bg-emerald-950/40 border-emerald-500/40 text-emerald-300'
                  : 'bg-red-950/40 border-red-500/40 text-red-300'
              }`}
            >
              {orderMessage.text}
            </div>
          )}

          <button
            type="button"
            disabled={!orderForm.symbol.trim()}
            onClick={() => setOrderConfirmOpen(true)}
            className="w-full py-2.5 px-4 inline-flex items-center justify-center gap-2 bg-blue-600 hover:bg-blue-500 text-white text-xs font-medium rounded-md transition-colors disabled:opacity-50"
          >
            <Send className="w-3.5 h-3.5" />
            <span>Review & Submit {orderForm.side} Order</span>
          </button>
        </div>
      </section>

      {/* Net Positions Table + P&L Bar Chart */}
      <section className="grid grid-cols-1 xl:grid-cols-3 gap-4">
        <div className="xl:col-span-2 bg-[#10151F] border border-[#1F2A3C] rounded-lg overflow-hidden">
          <div className="px-5 py-4 border-b border-[#1F2A3C]">
            <h2 className="text-sm font-semibold text-slate-100">Net Positions</h2>
            <p className="text-xs text-slate-400 mt-0.5">
              {positions.length} active legs · GET /positions
            </p>
          </div>

          {positions.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-500">
              No open positions returned by Fyers.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-[#090C12] text-slate-400 border-b border-[#1F2A3C]">
                  <tr>
                    <th className="py-2.5 px-4 font-medium">Symbol</th>
                    <th className="py-2.5 px-3 font-medium">Side</th>
                    <th className="py-2.5 px-3 font-medium text-right">Qty</th>
                    <th className="py-2.5 px-3 font-medium text-right">Avg</th>
                    <th className="py-2.5 px-3 font-medium text-right">LTP</th>
                    <th className="py-2.5 px-4 font-medium text-right">Net P&L</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#1F2A3C]/70">
                  {positions.map((pos) => {
                    const net = pos.realizedPnl + pos.unrealizedPnl;
                    return (
                      <tr key={pos.id} className="hover:bg-[#141B27] transition-colors">
                        <td className="py-2.5 px-4">
                          <div className="font-mono text-slate-100 whitespace-nowrap">{pos.symbol}</div>
                          <div className="text-[11px] text-slate-500">
                            {pos.exchange} · {pos.product}
                          </div>
                        </td>
                        <td className="py-2.5 px-3">
                          <span className={`font-medium ${pos.side === 'BUY' ? 'text-emerald-400' : 'text-red-400'}`}>
                            {pos.side}
                          </span>
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-200">{pos.qty}</td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-300">{pos.avgPrice.toFixed(2)}</td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-100">{pos.ltp.toFixed(2)}</td>
                        <td className={`py-2.5 px-4 text-right font-mono tabular-nums font-medium ${net >= 0 ? 'text-emerald-400' : 'text-red-400'}`}>
                          {net >= 0 ? '+' : ''}
                          {formatCurrencyINR(net, 0)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <div className="bg-[#10151F] border border-[#1F2A3C] rounded-lg p-5 flex flex-col">
          <div className="mb-3">
            <h2 className="text-sm font-semibold text-slate-100 flex items-center gap-2">
              <BarChart3 className="w-4 h-4 text-blue-400" aria-hidden="true" />
              P&L by Position
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">Realized + unrealized (₹)</p>
          </div>

          <div className="h-[240px] w-full flex-1 flex items-center justify-center">
            {positionPnlData.length > 0 ? (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={positionPnlData} layout="vertical" margin={{ top: 4, right: 16, left: 0, bottom: 4 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#1F2A3C" horizontal={false} />
                  <XAxis type="number" stroke="#64748B" fontSize={10} tickLine={false} />
                  <YAxis type="category" dataKey="name" stroke="#94A3B8" fontSize={10} width={95} tickLine={false} />
                  <Tooltip
                    formatter={(v: unknown) => formatCurrencyINR(Number(v))}
                    contentStyle={{
                      backgroundColor: '#0B0F17',
                      borderColor: '#1F2A3C',
                      borderRadius: '6px',
                      fontSize: '12px',
                      color: '#F1F5F9',
                    }}
                  />
                  <Bar dataKey="pnl" radius={[0, 3, 3, 0]}>
                    {positionPnlData.map((item) => (
                      <Cell key={item.name} fill={item.pnl >= 0 ? '#10B981' : '#EF4444'} />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            ) : (
              <p className="text-xs text-slate-500">No position P&L data yet.</p>
            )}
          </div>
        </div>
      </section>

      {/* Order Log */}
      {orders.length > 0 && (
        <section className="bg-[#10151F] border border-[#1F2A3C] rounded-lg overflow-hidden">
          <div className="px-5 py-3.5 border-b border-[#1F2A3C]">
            <h2 className="text-sm font-semibold text-slate-100">Session Order Log</h2>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-[#090C12] text-slate-400 border-b border-[#1F2A3C]">
                <tr>
                  <th className="py-2 px-4 font-medium">Order ID</th>
                  <th className="py-2 px-3 font-medium">Symbol</th>
                  <th className="py-2 px-3 font-medium">Action</th>
                  <th className="py-2 px-3 font-medium text-right">Qty</th>
                  <th className="py-2 px-3 font-medium">Status</th>
                  <th className="py-2 px-4 font-medium">Message</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1F2A3C]/70">
                {orders.map((ord) => (
                  <tr key={ord.orderId} className="hover:bg-[#141B27]">
                    <td className="py-2 px-4 font-mono text-slate-200">{ord.orderId}</td>
                    <td className="py-2 px-3 font-mono text-slate-100">{ord.symbol}</td>
                    <td className={`py-2 px-3 font-medium ${ord.side === 'BUY' ? 'text-emerald-400' : 'text-red-400'}`}>
                      {ord.side} · {ord.orderType}
                    </td>
                    <td className="py-2 px-3 text-right font-mono tabular-nums text-slate-200">{ord.qty}</td>
                    <td className="py-2 px-3">
                      <span className="inline-flex items-center gap-1 text-slate-200">
                        {ord.status === 'PLACED' || ord.status === 'FILLED' ? (
                          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
                        ) : ord.status === 'REJECTED' ? (
                          <XCircle className="w-3.5 h-3.5 text-red-400" />
                        ) : (
                          <AlertTriangle className="w-3.5 h-3.5 text-amber-400" />
                        )}
                        {ord.status}
                      </span>
                    </td>
                    <td className="py-2 px-4 text-slate-400">{ord.message}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* Order Confirmation Dialog */}
      {orderConfirmOpen && (
        <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4" role="dialog" aria-modal="true">
          <div className="w-full max-w-md bg-[#10151F] border border-[#1F2A3C] rounded-lg p-6 space-y-4">
            <h3 className="text-base font-semibold text-slate-100">Confirm Live Order Dispatch</h3>
            <p className="text-xs text-slate-400">
              This order will be sent live to FastAPI at {fastApiUrl} under &ldquo;{botConfig.appName}&rdquo;.
            </p>
            <div className="p-3 bg-[#090C12] border border-[#1F2A3C] rounded-md text-xs font-mono space-y-1 text-slate-200">
              <div>{orderForm.side} {orderForm.qty} × {orderForm.symbol} ({orderForm.exchange})</div>
              <div className="text-slate-400">
                {orderForm.product} · {orderForm.orderType}
                {orderForm.orderType !== 'MARKET' && orderForm.orderType !== 'SL-M' ? ` @ ₹${orderForm.price}` : ''}
              </div>
            </div>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setOrderConfirmOpen(false)}
                className="px-4 py-2 text-xs font-medium text-slate-300 bg-[#1A2233] rounded-md hover:bg-[#243047]"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmOrder}
                disabled={orderSubmitting}
                className="px-4 py-2 text-xs font-medium text-white bg-blue-600 rounded-md hover:bg-blue-500 disabled:opacity-50"
              >
                {orderSubmitting ? 'Submitting…' : 'Confirm Live Order'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Square-off confirmation dialog */}
      {squareOffConfirm && (
        <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4" role="dialog" aria-modal="true">
          <div className="w-full max-w-md bg-[#10151F] border border-[#1F2A3C] rounded-lg p-6 space-y-4">
            <h3 className="text-base font-semibold text-red-400">Emergency Square Off All</h3>
            <p className="text-xs text-slate-300">
              This will immediately halt the algo bot and send a square-off request to FastAPI for all open positions.
            </p>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setSquareOffConfirm(false)}
                className="px-4 py-2 text-xs font-medium text-slate-300 bg-[#1A2233] rounded-md hover:bg-[#243047]"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleEmergencySquareOff}
                className="px-4 py-2 text-xs font-medium text-white bg-red-600 rounded-md hover:bg-red-500"
              >
                Confirm Square Off
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
