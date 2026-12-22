import { KeyRound, LogOut } from 'lucide-react';
import type { PageId } from '../types/trading';

interface TopHeaderProps {
  activePage: PageId;
  onSelectPage: (page: PageId) => void;
  onOpenAuth: () => void;
  onDisconnect: () => void;
  disconnecting?: boolean;
  fyersConnected: boolean;
}

const NAV_ITEMS: { id: PageId; label: string }[] = [
  { id: 'general', label: 'General' },
  { id: 'iron-condor', label: 'Iron Condor' },
  { id: 'macd-scanner', label: 'MACD Scanner' },
  { id: 'volume-profile', label: 'Volume Profile Scanner' },
  { id: 'daily-vp', label: 'Daily VP Scanner' },
  { id: 'intraday-vp', label: 'Intraday VP Scanner' },
  { id: 'bull-put', label: 'Bull Put Spread' },
  { id: 'bear-call', label: 'Bear Call Spread' },
];

export function TopHeader({
  activePage,
  onSelectPage,
  onOpenAuth,
  onDisconnect,
  disconnecting = false,
  fyersConnected,
}: TopHeaderProps) {
  return (
    <header className="w-full bg-[#0B0F17] border-b border-[#1F2A3C] px-4 lg:px-6 h-14 flex items-center justify-between gap-8">
      {/* Zone 1: Single-line Brand Wordmark */}
      <button
        type="button"
        onClick={() => onSelectPage('general')}
        className="text-base font-semibold tracking-tight text-slate-100 whitespace-nowrap shrink-0 hover:text-white transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 rounded"
      >
        AI Trading Bot
      </button>

      {/* Zone 2: 4 clean single-line navigation links */}
      <nav
        className="hidden md:flex items-center gap-6 overflow-x-auto"
        aria-label="Primary strategy navigation"
      >
        {NAV_ITEMS.map((item) => {
          const isActive = activePage === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelectPage(item.id)}
              className={`relative py-4 text-sm font-medium whitespace-nowrap shrink-0 transition-colors focus-visible:outline-none focus-visible:text-white ${
                isActive ? 'text-white' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              {item.label}
              {isActive && (
                <span
                  className="absolute left-0 right-0 bottom-0 h-[2px] bg-blue-500"
                  aria-hidden="true"
                />
              )}
            </button>
          );
        })}
      </nav>

      {/* Zone 3: Connection status & Disconnect control */}
      <div className="flex items-center gap-2 shrink-0">
        <button
          type="button"
          onClick={onOpenAuth}
          className={`inline-flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-md whitespace-nowrap shrink-0 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${
            fyersConnected
              ? 'bg-emerald-600/20 text-emerald-300 border border-emerald-500/40 hover:bg-emerald-600/30'
              : 'bg-blue-600 text-white hover:bg-blue-500'
          }`}
        >
          <KeyRound className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          <span>{fyersConnected ? 'Fyers Connected' : 'Fyers Auth'}</span>
        </button>

        {fyersConnected && (
          <button
            type="button"
            onClick={onDisconnect}
            disabled={disconnecting}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-red-300 bg-[#141B27] border border-red-500/30 rounded-md hover:bg-red-950/50 hover:text-red-200 hover:border-red-500/50 transition-colors disabled:opacity-50 whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-500"
          >
            <LogOut className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span>{disconnecting ? 'Disconnecting…' : 'Disconnect Fyers'}</span>
          </button>
        )}
      </div>
    </header>
  );
}
