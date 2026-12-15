import React from 'react';
import { Layers, Upload } from 'lucide-react';

interface HeaderProps {
  onTriggerUpload: () => void;
}

export const Header: React.FC<HeaderProps> = ({ onTriggerUpload }) => {
  return (
    <header className="no-print bg-white border-b border-slate-200 sticky top-0 z-30">
      <div className="max-w-[1440px] mx-auto px-4 sm:px-6 h-14 flex items-center justify-between gap-4">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-8 h-8 rounded-md bg-slate-900 text-white flex items-center justify-center shrink-0">
            <Layers className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <div className="flex items-baseline gap-2">
              <span className="text-sm font-bold tracking-tight text-slate-900">DiePlan</span>
              <span className="text-xs text-slate-500 hidden sm:inline truncate">
                Packaging Keyline Imposition &amp; Sheet Optimization
              </span>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onTriggerUpload}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-md transition-colors cursor-pointer"
          >
            <Upload className="w-3.5 h-3.5" />
            Upload Keyline PDF
          </button>
        </div>
      </div>
    </header>
  );
};
