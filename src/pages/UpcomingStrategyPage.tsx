import { ArrowLeft, CalendarClock } from 'lucide-react';
import type { PageId } from '../types/trading';

interface UpcomingStrategyPageProps {
  title: string;
  description: string;
  onNavigate: (page: PageId) => void;
}

export function UpcomingStrategyPage({
  title,
  description,
  onNavigate,
}: UpcomingStrategyPageProps) {
  return (
    <div className="max-w-2xl mx-auto py-16">
      <div className="bg-[#10151F] border border-[#1F2A3C] rounded-lg p-8 text-center space-y-4">
        <div className="w-11 h-11 rounded-md bg-[#161D2B] border border-[#1F2A3C] flex items-center justify-center mx-auto text-blue-400">
          <CalendarClock className="w-5 h-5" aria-hidden="true" />
        </div>
        <h1 className="text-xl font-semibold text-slate-100">{title}</h1>
        <p className="text-sm text-slate-400 max-w-md mx-auto leading-relaxed">
          {description}
        </p>
        <div className="pt-3 flex items-center justify-center gap-3">
          <button
            type="button"
            onClick={() => onNavigate('general')}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-slate-200 bg-[#1A2233] rounded-md hover:bg-[#243047] transition-colors"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Back to General</span>
          </button>
          <button
            type="button"
            onClick={() => onNavigate('iron-condor')}
            className="px-4 py-2 text-xs font-medium text-white bg-blue-600 rounded-md hover:bg-blue-500 transition-colors"
          >
            Open Iron Condor
          </button>
        </div>
      </div>
    </div>
  );
}
