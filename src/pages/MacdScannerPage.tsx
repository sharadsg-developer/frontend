import { useMemo, useRef, useState } from 'react';
import {
  ArrowUpDown,
  CheckCircle2,
  Download,
  Play,
  Search,
  ShieldAlert,
  Square,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { DateConfig, MacdScannerResult } from '../types/trading';

interface MacdScannerPageProps {
  dateConfig: DateConfig;
  fastApiUrl: string;
  onOpenIronCondor: (symbol: string) => void;
}

type SortKey = 'macd' | 'macdSignal' | 'macdHist' | 'stochK' | 'stochD' | 'bbwp' | 'pvo' | 'changePct';


export function MacdScannerPage({
  dateConfig,
  fastApiUrl,
  onOpenIronCondor,
}: MacdScannerPageProps) {
  const [scanning, setScanning] = useState(false);
  const [progress, setProgress] = useState({ done: 0, total: 0, failed: 0 });
  const [results, setResults] = useState<MacdScannerResult[]>([]);
  const [downtrendResults, setDowntrendResults] = useState<MacdScannerResult[]>([]);
  const [scanError, setScanError] = useState<string | null>(null);
  const [lastElapsedSec, setLastElapsedSec] = useState<number | null>(null);

  const [searchTerm, setSearchTerm] = useState('');
  const [sortKey, setSortKey] = useState<SortKey>('macd');
  const [sortAsc, setSortAsc] = useState(false);

  const cancelRef = useRef(false);

  const handleStartScan = async () => {
    cancelRef.current = false;
    setScanning(true);
    setScanError(null);
    setResults([]);
    setDowntrendResults([]);
    setLastElapsedSec(null);
    setProgress({ done: 0, total: 0, failed: 0 });
    const startedAt = performance.now();

    try {
      const baseUrl = fastApiUrl.trim().replace(/\/+$/, '');
      const requestJson = async (url: string, init?: RequestInit) => {
        const controller = new AbortController();
        const timer = window.setTimeout(() => controller.abort(), 20000);
        try {
          const response = await fetch(url, { ...init, signal: controller.signal, cache: 'no-store' });
          const payload = await response.json().catch(() => ({}));
          if (!response.ok) {
            throw new Error(payload.detail || payload.message || `Scanner API returned HTTP ${response.status}`);
          }
          return payload;
        } finally {
          window.clearTimeout(timer);
        }
      };

      // The FastAPI scanner is a background job: POST starts it, GET returns
      // progress and accumulated matches. Do not send per-stock batches here.
      await requestJson(`${baseUrl}/scanner/macd-stochastics/start`, { method: 'POST' });

      while (!cancelRef.current) {
        const state = await requestJson(`${baseUrl}/scanner/macd-stochastics`, { method: 'GET' });
        const rows = Array.isArray(state.results) ? state.results : [];
        const mapped: MacdScannerResult[] = rows.flatMap((row: any) => {
          const required = [
            row.weeklyMacd,
            row.weeklyMacdSignal,
            row.dailyStochK,
            row.dailyStochD,
            row.bbwp,
            row.pvo,
          ].map(Number);
          if (!row.symbol || required.some((value) => !Number.isFinite(value))) return [];
          const [macd, macdSignal, stochK, stochD, bbwp, pvo] = required;
          if (!(macd > 0 && stochK <= 30 && stochD <= 35 && bbwp >= 10 && bbwp <= 85 && pvo > 0)) return [];
          const relaxedConditions = Array.isArray(row.relaxedConditions) ? row.relaxedConditions.map(String) : [];
          const matchType = row.matchType === 'strict' && relaxedConditions.length === 0 ? 'strict' : 'relaxed';
          const spot = row.spotPrice == null ? null : Number(row.spotPrice);
          const change = row.changePct == null ? null : Number(row.changePct);
          return [{
            symbol: String(row.symbol),
            spotPrice: spot !== null && Number.isFinite(spot) && spot > 0 ? spot : null,
            changePct: change !== null && Number.isFinite(change) ? change : null,
            sessionVwap: row.sessionVwap == null || !Number.isFinite(Number(row.sessionVwap)) ? null : Number(row.sessionVwap),
            sessionVwapDate: row.sessionVwapDate == null ? null : String(row.sessionVwapDate),
            ema20: row.ema20 == null || !Number.isFinite(Number(row.ema20)) ? null : Number(row.ema20),
            ema50: row.ema50 == null || !Number.isFinite(Number(row.ema50)) ? null : Number(row.ema50),
            macd,
            macdSignal,
            macdHist: Number.isFinite(Number(row.weeklyMacdHistogram))
              ? Number(row.weeklyMacdHistogram)
              : macd - macdSignal,
            stochK,
            stochD,
            bbwp,
            bbwpZone: row.bbwpZone,
            pvo,
            pvoSignal: Number.isFinite(Number(row.pvoSignal)) ? Number(row.pvoSignal) : null,
            matchType,
            relaxedConditions,
            passedCount: Number(row.passedCount ?? (4 - relaxedConditions.length)),
            totalConditions: 4,
            score: Number(row.score ?? (4 - relaxedConditions.length)),
          }];
        });
        const downRows = Array.isArray(state.downtrendResults) ? state.downtrendResults : [];
        const mappedDown: MacdScannerResult[] = downRows.flatMap((row: any) => {
          const values = [row.weeklyMacd, row.weeklyMacdSignal, row.dailyStochK, row.dailyStochD, row.bbwp, row.pvo].map(Number);
          if (!row.symbol || values.some((v) => !Number.isFinite(v))) return [];
          const [macd, macdSignal, stochK, stochD, bbwp, pvo] = values;
          if (!(macd < 0 && stochK >= 80 && stochD >= 80 && bbwp >= 15 && bbwp <= 75 && pvo > 3)) return [];
          const spot = row.spotPrice == null ? null : Number(row.spotPrice);
          const change = row.changePct == null ? null : Number(row.changePct);
          return [{
            symbol: String(row.symbol), spotPrice: spot !== null && Number.isFinite(spot) && spot > 0 ? spot : null,
            changePct: change !== null && Number.isFinite(change) ? change : null,
            sessionVwap: row.sessionVwap == null || !Number.isFinite(Number(row.sessionVwap)) ? null : Number(row.sessionVwap),
            sessionVwapDate: row.sessionVwapDate == null ? null : String(row.sessionVwapDate),
            ema20: row.ema20 == null || !Number.isFinite(Number(row.ema20)) ? null : Number(row.ema20),
            ema50: row.ema50 == null || !Number.isFinite(Number(row.ema50)) ? null : Number(row.ema50),
            macd, macdSignal, macdHist: macd - macdSignal, stochK, stochD, bbwp,
            bbwpZone: row.bbwpZone, pvo, pvoSignal: Number.isFinite(Number(row.pvoSignal)) ? Number(row.pvoSignal) : null,
            matchType: 'strict' as const, relaxedConditions: [], passedCount: 4, totalConditions: 4, score: 4,
          }];
        });
        setResults(mapped);
        setDowntrendResults(mappedDown);
        setProgress({
          done: Number(state.scanned ?? 0),
          total: Number(state.total ?? 0),
          failed: Number(state.failed ?? 0),
        });

        if (state.status === 'failed') {
          throw new Error(state.message || 'The backend scanner failed. Check the FastAPI terminal for details.');
        }
        if (state.status === 'completed') break;
        await new Promise((resolve) => window.setTimeout(resolve, 1000));
      }
      setLastElapsedSec(Math.round(((performance.now() - startedAt) / 1000) * 10) / 10);
    } catch (err) {
      setScanError(err instanceof Error ? err.message : 'Scanner request failed. Check FastAPI connectivity.');
    } finally {
      setScanning(false);
    }
  };

  const handleStopScan = () => {
    cancelRef.current = true;
  };

  const macdAboveSigCount = useMemo(
    () => results.filter((r) => r.macd > r.macdSignal).length,
    [results]
  );
  const stochAboveDCount = useMemo(
    () => results.filter((r) => r.stochK > r.stochD).length,
    [results]
  );
  const dualBullishCount = useMemo(
    () => results.filter((r) => r.macd > r.macdSignal && r.stochK > r.stochD).length,
    [results]
  );

  const breakdownData = useMemo(
    () => [
      { label: 'Uptrend pullbacks', value: results.length, color: '#3B82F6' },
      { label: 'Downtrend bounces', value: downtrendResults.length, color: '#EF4444' },
      { label: 'MACD > Signal (info)', value: macdAboveSigCount, color: '#10B981' },
      { label: 'Stoch %K > %D (info)', value: stochAboveDCount, color: '#F59E0B' },
      { label: 'Both momentum improving', value: dualBullishCount, color: '#22C55E' },
    ],
    [results.length, downtrendResults.length, macdAboveSigCount, stochAboveDCount, dualBullishCount]
  );

  const filteredResults = useMemo(() => {
    const q = searchTerm.trim().toUpperCase();
    const list = results.filter((r) => !q || r.symbol.includes(q));
    list.sort((a, b) => {
      const av = Number(a[sortKey]);
      const bv = Number(b[sortKey]);
      if (!Number.isFinite(av) && !Number.isFinite(bv)) return a.symbol.localeCompare(b.symbol);
      if (!Number.isFinite(av)) return 1;
      if (!Number.isFinite(bv)) return -1;
      const diff = av - bv;
      return sortAsc ? diff : -diff;
    });
    return list;
  }, [results, searchTerm, sortKey, sortAsc]);

  const handleSort = (key: SortKey) => {
    if (sortKey === key) {
      setSortAsc((prev) => !prev);
    } else {
      setSortKey(key);
      setSortAsc(false);
    }
  };

  const handleExportCsv = () => {
    if (!filteredResults.length) return;
    const headers = [
      'Symbol',
      'Spot',
      'Change %',
      'Session VWAP','Session VWAP Date','Daily EMA 20','Daily EMA 50',
      'Weekly MACD (12,26,9)',
      'MACD Signal',
      'MACD Histogram',
      'Daily Stoch %K (14,3,3)',
      'Daily Stoch %D',
      'BBWP (7,100,2.0)',
      'BBWP Zone',
      'PVO (12,26,9) %',
      'Match Type',
      'Relaxed Conditions',
      'Status',
    ];
    const rows = filteredResults.map((r) => {
      const statusNotes = r.matchType === 'strict'
        ? 'All strict conditions passed'
        : `Relaxed: ${r.relaxedConditions.join('; ')}`;
      return [
        r.symbol,
        r.spotPrice,
        r.changePct,
        r.sessionVwap,r.sessionVwapDate,r.ema20,r.ema50,
        r.macd,
        r.macdSignal,
        r.macdHist,
        r.stochK,
        r.stochD,
        r.bbwp,
        r.bbwpZone,
        r.pvo,
        r.matchType,
        `"${r.relaxedConditions.join('; ')}"`,
        `"${statusNotes}"`,
      ];
    });
    const csv = [headers.join(','), ...rows.map((r) => r.join(','))].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `uptrend_fno_stocks_${dateConfig.tradingDate}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  };

  const progressPct =
    progress.total > 0 ? Math.min(100, Math.round((progress.done / progress.total) * 100)) : 0;

  return (
    <div className="space-y-6">
      {/* Page Title & Primary Scan Action */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-slate-100">
            MACD &amp; Stochastics Scanner
          </h1>
          <p className="text-xs text-slate-400 mt-1">
            Weekly uptrend pullbacks and weekly downtrend daily-bounce candidates using MACD, Stochastics, BBWP and PVO.
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          {scanning ? (
            <button
              type="button"
              onClick={handleStopScan}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-red-600 rounded-md hover:bg-red-500 transition-colors whitespace-nowrap shrink-0"
            >
              <Square className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Stop Scan</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={handleStartScan}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-blue-600 rounded-md hover:bg-blue-500 transition-colors whitespace-nowrap shrink-0"
            >
              <Play className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Scan Nifty 500 + F&amp;O</span>
            </button>
          )}
        </div>
      </div>

      {/* Active Uptrend Criteria Strip */}
      <section className="bg-[#10151F] border border-[#1F2A3C] rounded-lg p-4 space-y-3">
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
          <div className="flex items-start gap-2.5 p-3 bg-[#090C12] border border-[#1F2A3C] rounded-md">
            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" aria-hidden="true" />
            <div>
              <div className="font-medium text-slate-100">
                1. Weekly MACD (12, 26, 9) — Uptrend
              </div>
              <div className="text-[11px] text-slate-400 mt-0.5">
                MACD line must be strictly above zero (&gt; 0) on the last completed weekly candle.
              </div>
            </div>
          </div>

          <div className="flex items-start gap-2.5 p-3 bg-[#090C12] border border-[#1F2A3C] rounded-md">
            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" aria-hidden="true" />
            <div>
              <div className="font-medium text-slate-100">
                2. Daily Stochastics (14, 3, 3) — Oversold correction
              </div>
              <div className="text-[11px] text-slate-400 mt-0.5">
                Both %K and %D must be at or below 20 on the latest completed daily candle.
              </div>
            </div>
          </div>
          <div className="flex items-start gap-2.5 p-3 bg-[#090C12] border border-[#1F2A3C] rounded-md">
            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" aria-hidden="true" />
            <div>
              <div className="font-medium text-slate-100">3. Daily BBWP (7, 100, 2.0) — Expansion</div>
              <div className="text-[11px] text-slate-400 mt-0.5">Early Expansion: 15–35 percentile; Solid Expansion: above 35 through 75.</div>
            </div>
          </div>
          <div className="flex items-start gap-2.5 p-3 bg-[#090C12] border border-[#1F2A3C] rounded-md">
            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" aria-hidden="true" />
            <div>
              <div className="font-medium text-slate-100">4. Daily PVO (12, 26, 9) — Volume interest</div>
              <div className="text-[11px] text-slate-400 mt-0.5">PVO line must be strictly greater than +3%.</div>
            </div>
          </div>
        </div>

        {(scanning || progress.total > 0) && (
          <div className="space-y-1.5 pt-1">
            <div className="flex items-center justify-between text-[11px] text-slate-400">
              <span>
                {scanning
                  ? `Scanning ${progress.done} / ${progress.total} Nifty 500 + F&O stocks via FYERS…`
                  : `Completed ${progress.done} / ${progress.total} Nifty 500 + F&O stocks`}
                {progress.failed > 0 && (
                  <span className="ml-2 text-amber-300">({progress.failed} unavailable/skipped)</span>
                )}
              </span>
              <span className="font-mono tabular-nums text-slate-300">
                {progressPct}%{lastElapsedSec !== null && !scanning ? ` · ${lastElapsedSec}s` : ''}
              </span>
            </div>
            <div className="h-1.5 w-full bg-[#090C12] rounded-full overflow-hidden">
              <div
                className="h-full bg-blue-500 transition-all duration-200"
                style={{ width: `${progressPct}%` }}
              />
            </div>
          </div>
        )}
      </section>

      {scanError && (
        <div className="bg-[#10151F] border border-red-500/40 rounded-lg p-4 text-xs text-red-300 flex items-start gap-2.5">
          <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{scanError}</span>
        </div>
      )}

      {/* Summary KPIs + Momentum Breakdown Chart */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div className="lg:col-span-7 grid grid-cols-2 sm:grid-cols-4 gap-3">
          <div className="bg-[#10151F] border border-[#1F2A3C] rounded-lg p-4">
            <div className="text-[11px] text-slate-500">Scanned</div>
            <div className="text-2xl font-semibold font-mono tabular-nums text-slate-100 mt-1">
              {progress.done}
            </div>
            <div className="text-[11px] text-slate-500 mt-1">of {progress.total || '—'} F&amp;O</div>
          </div>
          <div className="bg-[#10151F] border border-[#1F2A3C] rounded-lg p-4">
            <div className="text-[11px] text-slate-500">Pullback Candidates</div>
            <div className="text-2xl font-semibold font-mono tabular-nums text-blue-400 mt-1">
              {results.length}
            </div>
            <div className="text-[11px] text-slate-500 mt-1">Weekly uptrend + daily oversold</div>
          </div>
          <div className="bg-[#10151F] border border-[#1F2A3C] rounded-lg p-4">
            <div className="text-[11px] text-slate-500">MACD &gt; Signal</div>
            <div className="text-2xl font-semibold font-mono tabular-nums text-emerald-400 mt-1">
              {macdAboveSigCount}
            </div>
            <div className="text-[11px] text-slate-500 mt-1">Weekly bullish</div>
          </div>
          <div className="bg-[#10151F] border border-[#1F2A3C] rounded-lg p-4">
            <div className="text-[11px] text-slate-500">Stoch %K &gt; %D</div>
            <div className="text-2xl font-semibold font-mono tabular-nums text-amber-300 mt-1">
              {stochAboveDCount}
            </div>
            <div className="text-[11px] text-slate-500 mt-1">Daily rising</div>
          </div>
        </div>

        <div className="lg:col-span-5 bg-[#10151F] border border-[#1F2A3C] rounded-lg p-4">
          <div className="text-xs font-semibold text-slate-100 mb-2">
            Pullback Candidate Breakdown
          </div>
          <div className="h-[100px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={breakdownData} margin={{ top: 4, right: 8, left: -24, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#1F2A3C" vertical={false} />
                <XAxis dataKey="label" stroke="#64748B" fontSize={10} tickLine={false} />
                <YAxis stroke="#64748B" fontSize={10} tickLine={false} allowDecimals={false} />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#0B0F17',
                    borderColor: '#1F2A3C',
                    borderRadius: '6px',
                    fontSize: '12px',
                    color: '#F1F5F9',
                  }}
                />
                <Bar dataKey="value" name="Stocks" radius={[3, 3, 0, 0]}>
                  {breakdownData.map((d) => (
                    <Cell key={d.label} fill={d.color} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </section>

      {/* Weekly uptrend / daily pullback candidates table */}
      <section className="bg-[#10151F] border border-[#1F2A3C] rounded-lg overflow-hidden">
        <div className="px-5 py-4 border-b border-[#1F2A3C] flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-slate-100">Weekly Uptrend / Daily Pullback Candidates</h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Showing {filteredResults.length} of {results.length} F&amp;O stocks · {results.filter((r) => r.matchType === 'strict').length} strict · {results.filter((r) => r.matchType === 'relaxed').length} relaxed
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-1/2 -translate-y-1/2" aria-hidden="true" />
              <input
                type="text"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Filter symbol..."
                className="bg-[#090C12] border border-[#1F2A3C] rounded-md pl-8 pr-3 py-1.5 text-xs text-slate-100 focus:outline-none focus:border-blue-500 w-44"
              />
            </div>

            <button
              type="button"
              onClick={handleExportCsv}
              disabled={!filteredResults.length}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-200 bg-[#141B27] border border-[#1F2A3C] rounded-md hover:bg-[#1C2536] transition-colors disabled:opacity-40 whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Export CSV</span>
            </button>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-[#090C12] text-slate-400 border-b border-[#1F2A3C]">
              <tr>
                <th className="py-2.5 px-4 font-medium">Symbol</th>
                <th className="py-2.5 px-3 font-medium text-right">
                  <button type="button" onClick={() => handleSort('changePct')} className="inline-flex items-center gap-1 hover:text-slate-200">
                    Spot / Chg <ArrowUpDown className="w-3 h-3" />
                  </button>
                </th>
                <th className="py-2.5 px-3 font-medium text-right">Session VWAP</th>
                <th className="py-2.5 px-3 font-medium text-right">Daily EMA 20</th>
                <th className="py-2.5 px-3 font-medium text-right">Daily EMA 50</th>
                <th className="py-2.5 px-3 font-medium text-right">Price &gt; VWAP?</th>
                <th className="py-2.5 px-3 font-medium text-right">EMA20 &gt; EMA50?</th>
                <th className="py-2.5 px-3 font-medium text-right">
                  <button type="button" onClick={() => handleSort('macd')} className="inline-flex items-center gap-1 hover:text-slate-200">
                    Weekly MACD <ArrowUpDown className="w-3 h-3" />
                  </button>
                </th>
                <th className="py-2.5 px-3 font-medium text-right">
                  <button type="button" onClick={() => handleSort('macdSignal')} className="inline-flex items-center gap-1 hover:text-slate-200">
                    MACD Signal <ArrowUpDown className="w-3 h-3" />
                  </button>
                </th>
                <th className="py-2.5 px-3 font-medium text-right">
                  <button type="button" onClick={() => handleSort('macdHist')} className="inline-flex items-center gap-1 hover:text-slate-200">
                    Histogram <ArrowUpDown className="w-3 h-3" />
                  </button>
                </th>
                <th className="py-2.5 px-3 font-medium text-right">
                  <button type="button" onClick={() => handleSort('stochK')} className="inline-flex items-center gap-1 hover:text-slate-200">
                    Daily Stoch %K <ArrowUpDown className="w-3 h-3" />
                  </button>
                </th>
                <th className="py-2.5 px-3 font-medium text-right">
                  <button type="button" onClick={() => handleSort('stochD')} className="inline-flex items-center gap-1 hover:text-slate-200">
                    Stoch %D <ArrowUpDown className="w-3 h-3" />
                  </button>
                </th>
                <th className="py-2.5 px-3 font-medium text-right">
                  <button type="button" onClick={() => handleSort('bbwp')} className="inline-flex items-center gap-1 hover:text-slate-200">
                    BBWP <ArrowUpDown className="w-3 h-3" />
                  </button>
                </th>
                <th className="py-2.5 px-3 font-medium text-right">
                  <button type="button" onClick={() => handleSort('pvo')} className="inline-flex items-center gap-1 hover:text-slate-200">
                    PVO % <ArrowUpDown className="w-3 h-3" />
                  </button>
                </th>
                <th className="py-2.5 px-4 font-medium">Match Type</th>
                <th className="py-2.5 px-4 font-medium">Relaxed Conditions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#1F2A3C]/70">
              {filteredResults.length === 0 ? (
                <tr>
                  <td colSpan={16} className="py-12 px-4 text-center text-xs text-slate-500">
                    {scanning
                      ? 'Evaluating completed weekly and daily candles… Pullback candidates will appear here.'
                      : progress.total === 0
                      ? 'Click "Scan Nifty 500 + F&O" above to find weekly uptrends with daily Stochastic oversold corrections.'
                      : 'No stocks currently meet both conditions: Weekly MACD > 0 and Daily Stochastic %K / %D <= 20.'}
                  </td>
                </tr>
              ) : (
                filteredResults.map((row) => {
                  const macdBull = row.macd > row.macdSignal;
                  const stochBull = row.stochK > row.stochD;
                  return (
                    <tr key={row.symbol} className="hover:bg-[#141B27]">
                      <td className="py-3 px-4 font-mono font-semibold text-blue-400">
                        <button
                          type="button"
                          onClick={() => onOpenIronCondor(row.symbol)}
                          className="hover:underline text-left"
                        >
                          {row.symbol}
                        </button>
                      </td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                        <div className="text-slate-100">₹{row.spotPrice != null && row.spotPrice > 0 ? row.spotPrice.toFixed(2) : '—'}</div>
                        <div className={`text-[11px] ${row.changePct == null ? 'text-slate-500' : row.changePct >= 0 ? 'text-emerald-400' : 'text-red-400'}`}>
                          {row.changePct == null ? '—' : `${row.changePct >= 0 ? '+' : ''}${row.changePct.toFixed(2)}%`}
                        </div>
                      </td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums text-sky-300 whitespace-nowrap">{row.sessionVwap != null ? row.sessionVwap.toFixed(2) : '—'}</td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-200 whitespace-nowrap">{row.ema20 != null ? row.ema20.toFixed(2) : '—'}</td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-200 whitespace-nowrap">{row.ema50 != null ? row.ema50.toFixed(2) : '—'}</td>
                      <td className="py-3 px-3 text-right whitespace-nowrap">{row.spotPrice != null && row.sessionVwap != null ? <span className={row.spotPrice > row.sessionVwap ? 'text-emerald-400' : 'text-red-400'}>{row.spotPrice > row.sessionVwap ? 'YES' : 'NO'}</span> : '—'}</td>
                      <td className="py-3 px-3 text-right whitespace-nowrap">{row.ema20 != null && row.ema50 != null ? <span className={row.ema20 > row.ema50 ? 'text-emerald-400' : 'text-red-400'}>{row.ema20 > row.ema50 ? 'YES' : 'NO'}</span> : '—'}</td>
                      <td className="py-3 px-3 text-right whitespace-nowrap">{row.ema20 != null && row.ema50 != null ? <span className={row.ema20 > row.ema50 ? 'text-emerald-400' : 'text-red-400'}>{row.ema20 > row.ema50 ? 'YES' : 'NO'}</span> : '—'}</td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums text-emerald-400 whitespace-nowrap">
                        +{row.macd.toFixed(2)}
                      </td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-300 whitespace-nowrap">
                        {row.macdSignal.toFixed(2)}
                      </td>
                      <td className={`py-3 px-3 text-right font-mono tabular-nums whitespace-nowrap ${row.macdHist >= 0 ? 'text-emerald-400' : 'text-slate-400'}`}>
                        {row.macdHist >= 0 ? '+' : ''}
                        {row.macdHist.toFixed(2)}
                      </td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums text-emerald-400 whitespace-nowrap">
                        {row.stochK.toFixed(2)}
                      </td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-300 whitespace-nowrap">
                        {row.stochD.toFixed(2)}
                      </td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums text-amber-300 whitespace-nowrap">
                        {row.bbwp.toFixed(2)} <span className="text-[10px] text-slate-400">{row.bbwpZone}</span>
                      </td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums text-emerald-400 whitespace-nowrap">
                        +{row.pvo.toFixed(2)}%
                      </td>
                      <td className="py-3 px-4 text-xs whitespace-nowrap">
                        <span className={row.matchType === 'strict' ? 'text-emerald-400 font-semibold' : 'text-amber-300 font-semibold'}>
                          {row.matchType === 'strict' ? 'Strict Match' : 'Relaxed Match'}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-xs whitespace-nowrap">
                        {row.relaxedConditions.length
                          ? <span className="text-amber-300">{row.relaxedConditions.join(' · ')}</span>
                          : <span className="text-slate-500">None — all strict conditions passed</span>}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </section>

      <section className="bg-[#10151F] border border-red-500/30 rounded-lg overflow-hidden">
        <div className="px-5 py-4 border-b border-[#1F2A3C]">
          <h2 className="text-base font-semibold text-slate-100">Weekly Downtrend / Daily Bounce Candidates</h2>
          <p className="text-xs text-slate-400 mt-0.5">{downtrendResults.length} stocks · Weekly MACD &lt; 0 · Daily Stoch %K and %D ≥ 80 · BBWP 15–75 · PVO &gt; +3%</p>
          <p className="text-[11px] text-amber-300 mt-1">Potential bearish-trend pullback/bounce candidates; not confirmed reversals.</p>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-[#090C12] text-slate-400 border-b border-[#1F2A3C]">
              <tr>
                <th className="py-2.5 px-4 font-medium">Symbol</th>
                <th className="py-2.5 px-3 font-medium text-right">Spot / Chg</th>
                <th className="py-2.5 px-3 font-medium text-right">Session VWAP</th>
                <th className="py-2.5 px-3 font-medium text-right">Daily EMA 20</th>
                <th className="py-2.5 px-3 font-medium text-right">Daily EMA 50</th>
                <th className="py-2.5 px-3 font-medium text-right">Price &lt; VWAP?</th>
                <th className="py-2.5 px-3 font-medium text-right">EMA20 &lt; EMA50?</th>
                <th className="py-2.5 px-3 font-medium text-right">Weekly MACD</th>
                <th className="py-2.5 px-3 font-medium text-right">MACD Signal</th>
                <th className="py-2.5 px-3 font-medium text-right">Histogram</th>
                <th className="py-2.5 px-3 font-medium text-right">Daily Stoch %K</th>
                <th className="py-2.5 px-3 font-medium text-right">Stoch %D</th>
                <th className="py-2.5 px-3 font-medium text-right">BBWP</th>
                <th className="py-2.5 px-3 font-medium text-right">PVO %</th>
                <th className="py-2.5 px-4 font-medium">Match Type</th>
                <th className="py-2.5 px-4 font-medium">Relaxed Conditions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#1F2A3C]/70">
              {downtrendResults.length === 0 ? (
                <tr><td colSpan={16} className="py-8 px-4 text-center text-xs text-slate-500">{scanning ? 'Checking bearish-trend bounce conditions…' : progress.total === 0 ? 'Run the FYERS scan to identify downtrend bounce candidates.' : 'No stocks currently meet all four downtrend conditions.'}</td></tr>
              ) : downtrendResults.map((row) => (
                <tr key={row.symbol} className="hover:bg-[#141B27]">
                  <td className="py-3 px-4 font-mono font-semibold text-blue-400"><button type="button" onClick={() => onOpenIronCondor(row.symbol)} className="hover:underline text-left">{row.symbol}</button></td>
                  <td className="py-3 px-3 text-right font-mono tabular-nums whitespace-nowrap"><div className="text-slate-100">₹{row.spotPrice != null ? row.spotPrice.toFixed(2) : '—'}</div><div className={`text-[11px] ${row.changePct == null ? 'text-slate-500' : row.changePct >= 0 ? 'text-emerald-400' : 'text-red-400'}`}>{row.changePct == null ? '—' : `${row.changePct >= 0 ? '+' : ''}${row.changePct.toFixed(2)}%`}</div></td>
                  <td className="py-3 px-3 text-right font-mono tabular-nums text-sky-300 whitespace-nowrap">{row.sessionVwap != null ? row.sessionVwap.toFixed(2) : '—'}</td>
                  <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-200 whitespace-nowrap">{row.ema20 != null ? row.ema20.toFixed(2) : '—'}</td>
                  <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-200 whitespace-nowrap">{row.ema50 != null ? row.ema50.toFixed(2) : '—'}</td>
                  <td className="py-3 px-3 text-right whitespace-nowrap">{row.spotPrice != null && row.sessionVwap != null ? <span className={row.spotPrice < row.sessionVwap ? 'text-emerald-400' : 'text-red-400'}>{row.spotPrice < row.sessionVwap ? 'YES' : 'NO'}</span> : '—'}</td>
                  <td className="py-3 px-3 text-right whitespace-nowrap">{row.ema20 != null && row.ema50 != null ? <span className={row.ema20 < row.ema50 ? 'text-emerald-400' : 'text-red-400'}>{row.ema20 < row.ema50 ? 'YES' : 'NO'}</span> : '—'}</td>
                  <td className="py-3 px-3 text-right font-mono tabular-nums text-red-400 whitespace-nowrap">{row.macd.toFixed(2)}</td>
                  <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-300 whitespace-nowrap">{row.macdSignal.toFixed(2)}</td>
                  <td className={`py-3 px-3 text-right font-mono tabular-nums whitespace-nowrap ${row.macdHist >= 0 ? 'text-emerald-400' : 'text-red-400'}`}>{row.macdHist >= 0 ? '+' : ''}{row.macdHist.toFixed(2)}</td>
                  <td className="py-3 px-3 text-right font-mono tabular-nums text-amber-300 whitespace-nowrap">{row.stochK.toFixed(2)}</td>
                  <td className="py-3 px-3 text-right font-mono tabular-nums text-amber-300 whitespace-nowrap">{row.stochD.toFixed(2)}</td>
                  <td className="py-3 px-3 text-right font-mono tabular-nums text-amber-300 whitespace-nowrap">{row.bbwp.toFixed(2)} <span className="text-[10px] text-slate-400">{row.bbwpZone}</span></td>
                  <td className="py-3 px-3 text-right font-mono tabular-nums text-emerald-400 whitespace-nowrap">+{row.pvo.toFixed(2)}%</td>
                  <td className="py-3 px-4 text-xs whitespace-nowrap"><span className="text-emerald-400 font-semibold">Strict Match</span></td>
                  <td className="py-3 px-4 text-xs whitespace-nowrap"><span className="text-slate-500">None — all strict conditions passed</span></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

    </div>
  );
}
