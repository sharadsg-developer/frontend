import { RefreshCw, Calendar } from 'lucide-react';
import type { DateConfig, PageId } from '../types/trading';

interface DateExpiryBarProps {
  dateConfig: DateConfig;
  onChangeTradingDate: (date: string) => void;
  onChangeWeeklyExpiry: (date: string) => void;
  onChangeMonthlyExpiry: (date: string) => void;
  fastApiUrl: string;
  fastApiOnline: boolean;
  fyersConnected: boolean;
  onRefreshBridge: () => void;
  refreshing: boolean;
  activePage: PageId;
  onSelectPage: (page: PageId) => void;
}

const MOBILE_NAV: { id: PageId; label: string }[] = [
  { id: 'general', label: 'General' },
  { id: 'iron-condor', label: 'Iron Condor' },
  { id: 'macd-scanner', label: 'MACD Scan' },
  { id: 'bull-put', label: 'Bull Put' },
  { id: 'bear-call', label: 'Bear Call' },
];

export function DateExpiryBar({
  dateConfig,
  onChangeTradingDate,
  onChangeWeeklyExpiry,
  onChangeMonthlyExpiry,
  fastApiUrl,
  fastApiOnline,
  fyersConnected,
  onRefreshBridge,
  refreshing,
  activePage,
  onSelectPage,
}: DateExpiryBarProps) {
  return (
    <div className="w-full bg-[#0E131D] border-b border-[#1F2A3C] px-4 lg:px-6 py-2.5 flex flex-col gap-2.5">
      {/* Mobile page switcher */}
      <div className="flex md:hidden items-center gap-1 overflow-x-auto pb-1">
        {MOBILE_NAV.map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => onSelectPage(item.id)}
            className={`px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap shrink-0 transition-colors ${
              activePage === item.id
                ? 'bg-blue-600 text-white'
                : 'text-slate-400 hover:text-slate-200 bg-[#141B27]'
            }`}
          >
            {item.label}
          </button>
        ))}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-4">
        {/* Date & Expiry selectors */}
        <div className="flex flex-wrap items-center gap-4 lg:gap-6">
          <label className="flex items-center gap-2 text-xs text-slate-400">
            <Calendar className="w-3.5 h-3.5 text-slate-500 shrink-0" aria-hidden="true" />
            <span className="whitespace-nowrap">Trading Date</span>
            <input
              type="date"
              value={dateConfig.tradingDate}
              onChange={(e) => onChangeTradingDate(e.target.value)}
              className="bg-[#090C12] border border-[#1F2A3C] rounded px-2.5 py-1 text-xs font-mono tabular-nums text-slate-100 focus:outline-none focus:border-blue-500"
            />
          </label>

          <label className="flex items-center gap-2 text-xs text-slate-400">
            <span className="whitespace-nowrap">Weekly Expiry</span>
            <input
              type="date"
              value={dateConfig.weeklyExpiry}
              onChange={(e) => onChangeWeeklyExpiry(e.target.value)}
              className="bg-[#090C12] border border-[#1F2A3C] rounded px-2.5 py-1 text-xs font-mono tabular-nums text-slate-100 focus:outline-none focus:border-blue-500"
            />
          </label>

          <label className="flex items-center gap-2 text-xs text-slate-400">
            <span className="whitespace-nowrap">Monthly Expiry (Futures & Stocks)</span>
            <input
              type="date"
              value={dateConfig.monthlyExpiry}
              onChange={(e) => onChangeMonthlyExpiry(e.target.value)}
              className="bg-[#090C12] border border-[#1F2A3C] rounded px-2.5 py-1 text-xs font-mono tabular-nums text-blue-300 focus:outline-none focus:border-blue-500"
            />
          </label>
        </div>

        {/* Live FastAPI / Fyers status */}
        <div className="flex flex-wrap items-center gap-3 text-xs">
          <div className="flex items-center gap-2 text-slate-400">
            <span
              className={`w-2 h-2 rounded-full shrink-0 ${
                fyersConnected && fastApiOnline ? 'bg-emerald-400' : 'bg-amber-400'
              }`}
              aria-hidden="true"
            />
            <span className="font-mono text-[11px] text-slate-300 truncate max-w-[200px]">
              {fastApiUrl}
            </span>
            <span aria-hidden="true" className="text-slate-600">·</span>
            <span className={fyersConnected && fastApiOnline ? 'text-emerald-400' : 'text-amber-300'}>
              {fyersConnected && fastApiOnline
                ? 'Fyers Live'
                : fastApiOnline
                ? 'Fyers Not Authenticated'
                : 'Bridge Offline'}
            </span>
          </div>

          <button
            type="button"
            onClick={onRefreshBridge}
            disabled={refreshing}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-medium text-slate-300 bg-[#141B27] border border-[#1F2A3C] rounded-md hover:bg-[#1C2536] hover:text-white transition-colors disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            <RefreshCw className={`w-3 h-3 ${refreshing ? 'animate-spin' : ''}`} aria-hidden="true" />
            <span>Sync</span>
          </button>
        </div>
      </div>
    </div>
  );
}
