import { useState } from 'react';
import { ArrowDownRight, ArrowUpRight, Pause, Play } from 'lucide-react';
import type { TickerItem } from '../types/trading';
import { formatNumber } from '../utils/tradingUtils';

interface MarketTickerBarProps {
  tickers: TickerItem[];
}

export function MarketTickerBar({ tickers }: MarketTickerBarProps) {
  const [paused, setPaused] = useState(false);

  // Never show dummy or empty ticker items when Fyers is disconnected
  if (tickers.length === 0) return null;

  const renderItem = (item: TickerItem, keySuffix: string) => {
    const isUp = item.change >= 0;
    const prefix = item.currency === 'USD' ? '$' : '';
    const sign = isUp ? '+' : '';
    return (
      <div
        key={`${item.id}-${keySuffix}`}
        className="flex items-center gap-2.5 px-4 py-1.5 border-r border-[#1F2A3C]/80 shrink-0 whitespace-nowrap"
      >
        <span className="text-[11px] font-medium text-slate-400 tracking-tight">
          {item.displayName}
        </span>
        <span className="text-[12px] font-mono tabular-nums font-medium text-slate-100">
          {prefix}
          {formatNumber(item.price, 2)}
        </span>
        <span
          className={`inline-flex items-center gap-0.5 text-[11px] font-mono tabular-nums ${
            isUp ? 'text-emerald-400' : 'text-red-400'
          }`}
        >
          {isUp ? (
            <ArrowUpRight className="w-3 h-3 shrink-0" aria-hidden="true" />
          ) : (
            <ArrowDownRight className="w-3 h-3 shrink-0" aria-hidden="true" />
          )}
          {sign}
          {formatNumber(item.change, 2)} ({sign}
          {formatNumber(item.changePct, 2)}%)
        </span>
      </div>
    );
  };

  return (
    <div
      className="w-full bg-[#07090E] border-b border-[#1F2A3C] flex items-center overflow-hidden"
      role="region"
      aria-label="Global and Indian market ticker"
    >
      <div className="flex-1 overflow-hidden relative">
        <div className={`ticker-track ${paused ? 'ticker-paused' : ''}`}>
          {tickers.map((t) => renderItem(t, 'a'))}
          {tickers.map((t) => renderItem(t, 'b'))}
        </div>
      </div>
      <button
        type="button"
        onClick={() => setPaused((p) => !p)}
        className="h-8 px-3 bg-[#0B0F17] border-l border-[#1F2A3C] text-slate-400 hover:text-slate-100 transition-colors flex items-center justify-center shrink-0 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-blue-500"
        title={paused ? 'Resume ticker' : 'Pause ticker'}
        aria-label={paused ? 'Resume ticker' : 'Pause ticker'}
      >
        {paused ? <Play className="w-3.5 h-3.5" /> : <Pause className="w-3.5 h-3.5" />}
      </button>
    </div>
  );
}
