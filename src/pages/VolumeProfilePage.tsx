import { useCallback, useEffect, useRef, useState } from 'react';
import { Activity, Download, Play, RefreshCw, TrendingDown, TrendingUp } from 'lucide-react';

type Profile = { poc: number | null; vah: number | null; val: number | null };
type VolumeProfileRow = {
  symbol: string; signal: string; price: number | null; hourDelta: number | null;
  previousDay: Profile; previousWeek: Profile; previousMonth: Profile;
  referenceSessionDate?: string | null; previousDayProfileDate?: string | null;
  previousWeekProfileStartDate?: string | null; previousWeekProfileEndDate?: string | null;
  previousMonthProfileStartDate?: string | null; previousMonthProfileEndDate?: string | null;
  priceSource?: string;
  breaksThrough: string; sessionVwap: number | null; supertrend: string;
  ema20?: number | null; ema50?: number | null; timeframe?: string;
  volumeDelta1hPct: number | null; volumeComparisonTime?: string | null; atr5: number | null; atr20: number | null;
  bbwp: number | null; bbwpStatus: string; pvoPct: number | null;
};
type FilterMap = Record<string, boolean>;
type FilterConfig = { uptrend: FilterMap; downtrend: FilterMap };
type ScannerState = {
  timeframe?: string; status: string; progressPct: number; scanned: number; total: number;
  matched: number; failed: number; uptrend: VolumeProfileRow[]; downtrend: VolumeProfileRow[];
  errors: { symbol: string; message: string }[]; message: string; profileMethod?: string; activeFilters?: FilterConfig;
};


const UP_FILTERS = [
  ['previous_day_vah', 'Previous Day VAH — price crosses above'],
  ['all_three_vahs', 'All Three VAHs — crosses above Day, Week & Month'],
  ['atr_expansion', 'ATR Expansion — ATR(5) > ATR(20), positive slope'],
  ['candle_range_expansion', 'Candle Range Expansion — latest completed H–L > preceding H–L'],
  ['value_area_range_expansion', 'Value Area Expansion — breaks above Previous Day VAH into wider Monthly VA'],
  ['rsi_momentum', 'RSI Momentum — 30m RSI(14) change > +0.5%'],
  ['supertrend', 'Supertrend(14,3) — GREEN'],
  ['volume', 'Volume — last 30m candle > same-time 20-session average (daily: full-day)'],
  ['session_vwap', 'Session VWAP — price above VWAP'],
  ['ema_trend', 'EMA Trend — 30m EMA(9)>EMA(21); daily EMA(20)>EMA(50)'],
] as const;
const DOWN_FILTERS = [
  ['previous_day_val', 'Previous Day VAL — price crosses below'],
  ['all_three_vals', 'All Three VALs — crosses below Day, Week & Month'],
  ['atr_expansion', 'ATR Expansion — ATR(5) > ATR(20), positive slope'],
  ['candle_range_expansion', 'Candle Range Expansion — latest completed H–L > preceding H–L'],
  ['value_area_range_expansion', 'Value Area Expansion — breaks below Previous Day VAL into wider Monthly VA'],
  ['rsi_momentum', 'RSI Momentum — 30m RSI(14) change > −0.5%'],
  ['supertrend', 'Supertrend(14,3) — RED'],
  ['volume', 'Volume — last 30m candle > same-time 20-session average (daily: full-day)'],
  ['session_vwap', 'Session VWAP — price below VWAP'],
  ['ema_trend', 'EMA Trend — 30m EMA(9)<EMA(21); daily EMA(20)<EMA(50)'],
] as const;
const emptyFilters = (): FilterConfig => ({
  uptrend: Object.fromEntries(UP_FILTERS.map(([key]) => [key, false])),
  downtrend: Object.fromEntries(DOWN_FILTERS.map(([key]) => [key, false])),
});

const numberText = (value: number | null | undefined) =>
  value == null || !Number.isFinite(Number(value))
    ? '—'
    : Number(value).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

function candleWindowText(row: VolumeProfileRow): string {
  const timeframe = (row.timeframe ?? '').toLowerCase();
  if (timeframe === 'daily' || timeframe === '1d') return 'Last Trading Day';
  if (timeframe.includes('30')) {
    const match = row.volumeComparisonTime?.match(/^(\d{1,2}):(\d{2})$/);
    if (!match) return 'Latest 30-minute candle';
    const start = Number(match[1]) * 60 + Number(match[2]);
    const formatTime = (total: number) => {
      const hour = Math.floor((total % (24 * 60)) / 60);
      const minute = total % 60;
      const suffix = hour >= 12 ? 'PM' : 'AM';
      const displayHour = hour % 12 || 12;
      return displayHour + ':' + String(minute).padStart(2, '0') + ' ' + suffix;
    };
    return formatTime(start) + ' – ' + formatTime(start + 30);
  }
  return row.timeframe || '—';
}
function ProfileTable({ title, rows, direction }: { title: string; rows: VolumeProfileRow[]; direction: 'up' | 'down' }) {
  const headers = ['#', 'Stock', 'Price', '1h Δ', 'Signal', 'Prev Day POC / VAH / VAL', 'Prev Week POC / VAH / VAL', 'Prev Month POC / VAH / VAL', 'Reference Session', 'Prev Day Profile Date', 'Prev Week Profile Dates', 'Prev Month Profile Dates', 'VAH / VAL crossed', 'VWAP', 'Supertrend', 'EMA Fast / Slow', 'Timeframe', 'Candle Window', 'Volume Δ 1h', 'ATR 5 / 20', 'BBWP', 'PVO %'];
  const profileText = (p?: Profile) => p ? [p.poc, p.vah, p.val].map(numberText).join(' / ') : '—';
  return (
    <section className="bg-[#10151F] border border-[#1F2A3C] rounded-lg overflow-hidden">
      <div className="px-5 py-4 border-b border-[#1F2A3C] flex items-center justify-between gap-3">
        <div className="flex items-center gap-2 text-sm font-semibold text-slate-100">
          {direction === 'up' ? <TrendingUp className="w-4 h-4 text-emerald-400" /> : <TrendingDown className="w-4 h-4 text-rose-400" />}
          {title}
        </div>
        <span className="text-xs text-slate-400">{rows.length} stocks</span>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[1800px] text-left text-xs">
          <thead className="bg-[#090C12] text-slate-400"><tr>{headers.map(h => <th key={h} className="px-3 py-3 font-medium whitespace-nowrap">{h}</th>)}</tr></thead>
          <tbody className="divide-y divide-[#1F2A3C]/70">
            {rows.map((r, i) => <tr key={r.symbol} className="hover:bg-[#141B27]">
              <td className="px-3 py-3 text-slate-500">{i + 1}</td>
              <td className="px-3 py-3 font-semibold text-slate-100">{r.symbol}</td>
              <td className="px-3 py-3 font-mono">{numberText(r.price)}</td>
              <td className={`px-3 py-3 font-mono ${r.hourDelta == null ? 'text-slate-400' : r.hourDelta >= 0 ? 'text-emerald-300' : 'text-rose-300'}`}>{numberText(r.hourDelta)}</td>
              <td className={`px-3 py-3 font-semibold ${direction === 'up' ? 'text-emerald-300' : 'text-rose-300'}`}>{r.signal}</td>
              <td className="px-3 py-3 font-mono">{profileText(r.previousDay)}</td><td className="px-3 py-3 font-mono">{profileText(r.previousWeek)}</td><td className="px-3 py-3 font-mono">{profileText(r.previousMonth)}</td>
              <td className="px-3 py-3 whitespace-nowrap">{r.referenceSessionDate || '—'}</td><td className="px-3 py-3 whitespace-nowrap">{r.previousDayProfileDate || '—'}</td><td className="px-3 py-3 whitespace-nowrap">{r.previousWeekProfileStartDate && r.previousWeekProfileEndDate ? `${r.previousWeekProfileStartDate} – ${r.previousWeekProfileEndDate}` : '—'}</td><td className="px-3 py-3 whitespace-nowrap">{r.previousMonthProfileStartDate && r.previousMonthProfileEndDate ? `${r.previousMonthProfileStartDate} – ${r.previousMonthProfileEndDate}` : '—'}</td>
              <td className="px-3 py-3">{r.breaksThrough || '—'}</td><td className="px-3 py-3 font-mono">{numberText(r.sessionVwap)}</td><td className="px-3 py-3">{r.supertrend || '—'}</td>
              <td className="px-3 py-3 font-mono">{numberText(r.ema20)} / {numberText(r.ema50)}</td><td className="px-3 py-3">{r.timeframe || '—'}</td><td className="px-3 py-3 whitespace-nowrap">{candleWindowText(r)}</td>
              <td className="px-3 py-3 font-mono">{r.volumeDelta1hPct == null ? '—' : `${r.volumeDelta1hPct > 0 ? '+' : ''}${r.volumeDelta1hPct.toFixed(2)}%`}</td>
              <td className="px-3 py-3 font-mono">{numberText(r.atr5)} / {numberText(r.atr20)}</td><td className="px-3 py-3">{numberText(r.bbwp)} · {r.bbwpStatus || '—'}</td><td className="px-3 py-3 font-mono">{numberText(r.pvoPct)}</td>
            </tr>)}
            {!rows.length && <tr><td colSpan={22} className="px-4 py-9 text-center text-slate-500">No matching stocks reported yet.</td></tr>}
          </tbody>
        </table>
      </div>
    </section>
  );
}

export function VolumeProfilePage({ fastApiUrl }: { fastApiUrl: string }) {
  const [data, setData] = useState<ScannerState | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [filters, setFilters] = useState<FilterConfig>(emptyFilters);
  const requestLock = useRef(false);
  const base = fastApiUrl.trim().replace(/\/+$/, '');

  const refresh = useCallback(async () => {
    if (requestLock.current) return;
    requestLock.current = true;
    try {
      const response = await fetch(`${base}/scanner/volume-profile`, { cache: 'no-store' });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload.detail || `Scanner status failed (${response.status})`);
      setData(payload as ScannerState);
      if (payload.activeFilters) setFilters({ uptrend: { ...emptyFilters().uptrend, ...(payload.activeFilters.uptrend ?? {}) }, downtrend: { ...emptyFilters().downtrend, ...(payload.activeFilters.downtrend ?? {}) } });
      setError('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to read Volume Profile scanner status.');
    } finally {
      requestLock.current = false;
      setBusy(false);
    }
  }, [base]);

  const start = async () => {
    setBusy(true);
    try {
      const response = await fetch(`${base}/scanner/volume-profile/start`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(filters) });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload.detail || `Scanner start failed (${response.status})`);
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to start scanner.');
      setBusy(false);
    }
  };

  useEffect(() => {
    void refresh();
    const timer = window.setInterval(() => {
      if (data?.status === 'running' || !data) void refresh();
    }, 4000);
    return () => window.clearInterval(timer);
  }, [refresh, data?.status]);

  const exportCsv = () => {
    const rows = [...(data?.uptrend ?? []), ...(data?.downtrend ?? [])];
    if (!rows.length) return;
    const headers = ['Direction','Symbol','Price','1h Delta','Signal','Prev Day POC','Prev Day VAH','Prev Day VAL','Prev Week POC','Prev Week VAH','Prev Week VAL','Prev Month POC','Prev Month VAH','Prev Month VAL','Reference Session Date','Prev Day Profile Date','Prev Week Profile Start','Prev Week Profile End','Prev Month Profile Start','Prev Month Profile End','Price Source','Crossed','VWAP','Supertrend','EMA Fast','EMA Slow','Timeframe','Candle Window','Volume Delta 1h %','ATR5','ATR20','BBWP','BBWP Status','PVO %'];
    // Direction comes from the backend's separate result arrays, never from BUY/SELL signal text.
    const values = [
      ...(data?.uptrend ?? []).map(r => ['Uptrend',r.symbol,r.price,r.hourDelta,r.signal,r.previousDay?.poc,r.previousDay?.vah,r.previousDay?.val,r.previousWeek?.poc,r.previousWeek?.vah,r.previousWeek?.val,r.previousMonth?.poc,r.previousMonth?.vah,r.previousMonth?.val,r.referenceSessionDate,r.previousDayProfileDate,r.previousWeekProfileStartDate,r.previousWeekProfileEndDate,r.previousMonthProfileStartDate,r.previousMonthProfileEndDate,r.priceSource,r.breaksThrough,r.sessionVwap,r.supertrend,r.ema20,r.ema50,r.timeframe,candleWindowText(r),r.volumeDelta1hPct,r.atr5,r.atr20,r.bbwp,r.bbwpStatus,r.pvoPct]),
      ...(data?.downtrend ?? []).map(r => ['Downtrend',r.symbol,r.price,r.hourDelta,r.signal,r.previousDay?.poc,r.previousDay?.vah,r.previousDay?.val,r.previousWeek?.poc,r.previousWeek?.vah,r.previousWeek?.val,r.previousMonth?.poc,r.previousMonth?.vah,r.previousMonth?.val,r.breaksThrough,r.sessionVwap,r.supertrend,r.ema20,r.ema50,r.timeframe,candleWindowText(r),r.volumeDelta1hPct,r.atr5,r.atr20,r.bbwp,r.bbwpStatus,r.pvoPct]),
    ];
    const csv = [headers.join(','), ...values.map(row => row.map(v => v == null ? '' : `"${String(v).replace(/"/g, '""')}"`).join(','))].join('\n');
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8;' }));
    const anchor = document.createElement('a'); anchor.href = url; anchor.download = 'volume_profile_scanner.csv'; anchor.click(); URL.revokeObjectURL(url);
  };

  const toggleFilter = (direction: 'uptrend' | 'downtrend', key: string, checked: boolean) => setFilters(current => {
    const next = { ...current[direction], [key]: checked };
    if (checked && key === 'all_three_vahs') next.value_area_range_expansion = false;
    if (checked && key === 'value_area_range_expansion') next.all_three_vahs = false;
    if (checked && key === 'all_three_vals') next.value_area_range_expansion = false;
    if (checked && key === 'value_area_range_expansion') next.all_three_vals = false;
    return { ...current, [direction]: next };
  });
  const selectedCount = Object.values(filters.uptrend).filter(Boolean).length + Object.values(filters.downtrend).filter(Boolean).length;
  const progress = data?.total ? Math.min(100, Math.round((data.scanned / data.total) * 100)) : 0;
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div><div className="flex items-center gap-2 text-xs uppercase tracking-wide text-blue-300"><Activity className="w-4 h-4" /> FYERS · Nifty 500 · {data?.timeframe ?? 'Auto timeframe'}</div><h1 className="text-xl font-semibold text-slate-100 mt-2">Volume Profile Scanner</h1><p className="text-xs text-slate-400 mt-1">Previous-day, previous-week and previous-month volume profile levels · ATR expansion · EMA 20/50 · Supertrend confirmation.</p></div>
        <div className="flex gap-2">
          <button type="button" onClick={() => void refresh()} disabled={busy} className="inline-flex items-center gap-2 px-3 py-2 text-xs text-slate-200 bg-[#141B27] border border-[#1F2A3C] rounded-md disabled:opacity-50"><RefreshCw className={`w-3.5 h-3.5 ${busy ? 'animate-spin' : ''}`} />Refresh</button>
          <button type="button" onClick={() => void start()} disabled={busy || data?.status === 'running' || selectedCount === 0} className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-blue-600 rounded-md hover:bg-blue-500 disabled:opacity-50"><Play className="w-3.5 h-3.5" />{data?.status === 'running' ? 'Scanning…' : 'Run Scanner'}</button>
          <button type="button" onClick={exportCsv} disabled={!data?.matched} className="inline-flex items-center gap-2 px-3 py-2 text-xs text-slate-200 bg-[#141B27] border border-[#1F2A3C] rounded-md disabled:opacity-40"><Download className="w-3.5 h-3.5" />Export CSV</button>
        </div>
      </div>
      {error && <div className="rounded-md border border-red-500/40 bg-red-950/20 p-3 text-xs text-red-300">{error}</div>}

      <section className="grid grid-cols-1 xl:grid-cols-2 gap-4">
        <div className="bg-[#10151F] border border-[#1F2A3C] rounded-lg p-4">
          <h2 className="text-sm font-semibold text-emerald-300 mb-3">Uptrend filters</h2>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-x-5 gap-y-3">
            {UP_FILTERS.map(([key, label]) => <label key={key} className="flex items-start gap-2 text-xs text-slate-300 cursor-pointer">
              <input type="checkbox" className="mt-0.5 accent-emerald-500" checked={!!filters.uptrend[key]} disabled={data?.status === 'running'} onChange={e => toggleFilter('uptrend', key, e.target.checked)} />
              <span>{label}</span>
            </label>)}
          </div>
        </div>
        <div className="bg-[#10151F] border border-[#1F2A3C] rounded-lg p-4">
          <h2 className="text-sm font-semibold text-rose-300 mb-3">Downtrend filters</h2>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-x-5 gap-y-3">
            {DOWN_FILTERS.map(([key, label]) => <label key={key} className="flex items-start gap-2 text-xs text-slate-300 cursor-pointer">
              <input type="checkbox" className="mt-0.5 accent-rose-500" checked={!!filters.downtrend[key]} disabled={data?.status === 'running'} onChange={e => toggleFilter('downtrend', key, e.target.checked)} />
              <span>{label}</span>
            </label>)}
          </div>
        </div>
      </section>
      <p className="text-[11px] text-slate-400">{selectedCount} selected condition(s). Selected conditions within each direction are combined with AND. A direction with no selected conditions produces no candidates. Unchecked conditions are not applied.</p>

      <section className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {([['Scanned', `${data?.scanned ?? 0} / ${data?.total ?? 500}`], ['Matches', String(data?.matched ?? 0)], ['Data errors', String(data?.failed ?? 0)], ['Progress', `${progress}%`]] as const).map(([label, value]) => <div key={label} className="bg-[#10151F] border border-[#1F2A3C] rounded-lg p-4"><div className="text-[11px] text-slate-500">{label}</div><div className="mt-1 text-xl font-semibold font-mono text-slate-100">{value}</div></div>)}
      </section>
      <div className="h-1.5 rounded-full bg-[#1A2233] overflow-hidden"><div className="h-full bg-blue-500 transition-all" style={{ width: `${progress}%` }} /></div>
      <p className="text-xs text-slate-400">{data?.message ?? 'Select conditions and run the scanner.'}</p>
      <p className="text-[11px] text-amber-300">Live market uses 30-minute candles; off-market uses daily candles. Volume-at-price is estimated from OHLCV candle ranges, not tick-level trade data.</p>
      <ProfileTable title="Uptrend · BUY candidates" rows={data?.uptrend ?? []} direction="up" />
      <ProfileTable title="Downtrend · SELL candidates" rows={data?.downtrend ?? []} direction="down" />
      {!!data?.errors?.length && <section className="bg-[#10151F] border border-[#1F2A3C] rounded-lg p-4"><h2 className="text-xs font-semibold text-slate-100 mb-2">Recent FYERS data errors</h2><div className="max-h-40 overflow-auto space-y-1">{data.errors.map((item, index) => <p key={item.symbol + index} className="text-[11px] text-amber-300">{item.symbol}: {item.message}</p>)}</div></section>}
    </div>
  );
}
