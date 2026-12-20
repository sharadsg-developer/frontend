import { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, Search, X } from 'lucide-react';
import { NIFTY_FNO_STOCKS, type FnOStock } from '../data/niftyFnOStocks';

interface StockSearchSelectProps {
  value: string;
  onChange: (symbol: string) => void;
  placeholder?: string;
  className?: string;
  ariaLabel?: string;
}

export function StockSearchSelect({
  value,
  onChange,
  placeholder = 'Search 220 F&O stocks...',
  className = '',
  ariaLabel = 'Select Nifty derivatives stock',
}: StockSearchSelectProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [highlightedIndex, setHighlightedIndex] = useState(0);
  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const selectedStock = useMemo(
    () => NIFTY_FNO_STOCKS.find((s) => s.symbol === value.toUpperCase()),
    [value]
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return NIFTY_FNO_STOCKS;
    return NIFTY_FNO_STOCKS.filter(
      (s) =>
        s.symbol.toLowerCase().includes(q) ||
        s.name.toLowerCase().includes(q) ||
        s.sector.toLowerCase().includes(q)
    );
  }, [query]);

  useEffect(() => {
    setHighlightedIndex(0);
  }, [query]);

  useEffect(() => {
    const handleOutsideClick = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false);
        setQuery('');
      }
    };
    document.addEventListener('mousedown', handleOutsideClick);
    return () => document.removeEventListener('mousedown', handleOutsideClick);
  }, []);

  useEffect(() => {
    if (open) {
      inputRef.current?.focus();
    }
  }, [open]);

  useEffect(() => {
    if (!open || !listRef.current) return;
    const el = listRef.current.querySelector(`[data-idx="${highlightedIndex}"]`);
    if (el) el.scrollIntoView({ block: 'nearest' });
  }, [highlightedIndex, open]);

  const selectStock = (stock: FnOStock) => {
    onChange(stock.symbol);
    setOpen(false);
    setQuery('');
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (!open) {
      if (e.key === 'Enter' || e.key === 'ArrowDown' || e.key === ' ') {
        e.preventDefault();
        setOpen(true);
      }
      return;
    }

    if (e.key === 'Escape') {
      e.preventDefault();
      setOpen(false);
      setQuery('');
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      setHighlightedIndex((i) => Math.min(filtered.length - 1, i + 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setHighlightedIndex((i) => Math.max(0, i - 1));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const pick = filtered[highlightedIndex];
      if (pick) selectStock(pick);
    }
  };

  return (
    <div ref={containerRef} className={`relative ${className}`}>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        onKeyDown={handleKeyDown}
        aria-label={ariaLabel}
        aria-expanded={open}
        aria-haspopup="listbox"
        className="w-full flex items-center justify-between gap-2 bg-[#090C12] border border-[#1F2A3C] hover:border-slate-600 focus:border-blue-500 rounded-md px-3 py-2 text-xs text-slate-100 transition-colors focus:outline-none"
      >
        <span className="truncate text-left flex items-center gap-2">
          <span className="font-mono font-medium text-slate-100">
            {value || 'Select stock'}
          </span>
          {selectedStock && (
            <span className="text-slate-500 truncate hidden sm:inline">
              {selectedStock.name}
            </span>
          )}
        </span>
        <ChevronDown
          className={`w-3.5 h-3.5 text-slate-400 shrink-0 transition-transform ${
            open ? 'rotate-180' : ''
          }`}
          aria-hidden="true"
        />
      </button>

      {open && (
        <div className="absolute left-0 right-0 z-50 mt-1.5 bg-[#10151F] border border-[#1F2A3C] rounded-md shadow-xl overflow-hidden min-w-[280px]">
          <div className="flex items-center gap-2 px-3 py-2 border-b border-[#1F2A3C] bg-[#090C12]">
            <Search className="w-3.5 h-3.5 text-slate-500 shrink-0" aria-hidden="true" />
            <input
              ref={inputRef}
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={handleKeyDown}
              placeholder={placeholder}
              className="w-full bg-transparent text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none"
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery('')}
                className="text-slate-500 hover:text-slate-300"
                aria-label="Clear search"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <div className="px-3 py-1.5 text-[10px] text-slate-500 border-b border-[#1F2A3C]/60 flex items-center justify-between">
            <span>Showing {filtered.length} of {NIFTY_FNO_STOCKS.length} F&O stocks</span>
            <span>Use ↑ ↓ Enter</span>
          </div>

          <div
            ref={listRef}
            role="listbox"
            className="max-h-64 overflow-y-auto divide-y divide-[#1F2A3C]/40"
          >
            {filtered.length === 0 ? (
              <div className="px-3 py-6 text-center text-xs text-slate-500">
                No F&O stock matches &ldquo;{query}&rdquo;
              </div>
            ) : (
              filtered.map((stock, idx) => {
                const isSelected = stock.symbol === value.toUpperCase();
                const isHighlighted = idx === highlightedIndex;
                return (
                  <button
                    key={stock.symbol}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    data-idx={idx}
                    onMouseEnter={() => setHighlightedIndex(idx)}
                    onClick={() => selectStock(stock)}
                    className={`w-full px-3 py-2 text-left flex items-center justify-between gap-3 text-xs transition-colors ${
                      isHighlighted
                        ? 'bg-[#1A2233] text-white'
                        : isSelected
                        ? 'bg-blue-600/15 text-blue-200'
                        : 'text-slate-300 hover:bg-[#161D2B]'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="font-mono font-medium text-slate-100">
                        {stock.symbol}
                      </div>
                      <div className="text-[11px] text-slate-400 truncate">
                        {stock.name}
                      </div>
                    </div>
                    <span className="text-[10px] text-slate-500 shrink-0">
                      {stock.sector}
                    </span>
                  </button>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
}
