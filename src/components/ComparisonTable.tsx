import React from 'react';
import type { SheetEvaluation } from '../types/layout';
import { formatInches } from '../utils/impositionEngine';

interface ComparisonTableProps {
  evaluations: SheetEvaluation[];
  selectedSheetId: string;
  onSelectSheet: (sheetId: string) => void;
}

export const ComparisonTable: React.FC<ComparisonTableProps> = ({
  evaluations,
  selectedSheetId,
  onSelectSheet,
}) => {
  return (
    <section
      id="comparison-matrix"
      className="bg-white border border-slate-200 rounded-lg overflow-hidden"
    >
      <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between gap-2">
        <h2 className="text-sm font-semibold text-slate-900">
          Sheet Wastage &amp; Machine Fit Comparison
        </h2>
        <span className="text-xs text-slate-500">Click any row to inspect layout</span>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full text-left border-collapse text-xs">
          <thead>
            <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-600">
              <th className="py-2.5 px-3">Rank</th>
              <th className="py-2.5 px-3">Sheet Size</th>
              <th className="py-2.5 px-3">Cut Division</th>
              <th className="py-2.5 px-3 text-right">Yield / Cut</th>
              <th className="py-2.5 px-3 text-right">Full Board</th>
              <th className="py-2.5 px-3 text-right">Cut-to-Cut (mm)</th>
              <th className="py-2.5 px-3 text-right">Wastage %</th>
              <th className="py-2.5 px-3">Machine Feed</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {evaluations.map((ev) => {
              const isSelected = ev.sheet.id === selectedSheetId;
              const b = ev.bestLayout;
              return (
                <tr
                  key={ev.sheet.id}
                  onClick={() => onSelectSheet(ev.sheet.id)}
                  className={`cursor-pointer transition-colors ${
                    isSelected
                      ? 'bg-blue-50/70'
                      : ev.isOptimal
                      ? 'bg-emerald-50/40 hover:bg-emerald-50/70'
                      : 'hover:bg-slate-50'
                  }`}
                >
                  <td className="py-2.5 px-3 font-mono tabular-nums font-semibold">
                    {ev.isOptimal ? (
                      <span className="text-emerald-700">#{ev.rank} Optimal</span>
                    ) : (
                      <span className="text-slate-500">#{ev.rank}</span>
                    )}
                  </td>
                  <td className="py-2.5 px-3">
                    <div className="font-semibold text-slate-900">{ev.sheet.name}</div>
                    <div className="text-[11px] font-mono text-slate-500 tabular-nums">
                      {formatInches(b.effectiveSheetWidthMm)} × {formatInches(b.effectiveSheetHeightMm)} in feed
                    </div>
                  </td>
                  <td className="py-2.5 px-3 font-mono text-slate-700">
                    {b.cutDivisionLabel}
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono font-semibold text-slate-900 tabular-nums">
                    {ev.fits
                      ? b.isCombined
                        ? `${b.setsPerCut} sets (${b.totalUps})`
                        : `${b.totalUps} ups`
                      : '0'}
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono text-slate-700 tabular-nums">
                    {ev.fits
                      ? b.isCombined
                        ? `${b.setsPerBoard} sets (${b.totalBoardUps})`
                        : `${b.totalBoardUps} ups`
                      : '0'}
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono text-slate-600 tabular-nums">
                    {ev.fits ? `${b.cutToCutWidthMm} × ${b.cutToCutHeightMm}` : '—'}
                  </td>
                  <td
                    className={`py-2.5 px-3 text-right font-mono font-bold tabular-nums ${
                      !ev.fits
                        ? 'text-red-700'
                        : b.wastagePercent <= 22
                        ? 'text-emerald-700'
                        : b.wastagePercent <= 35
                        ? 'text-amber-700'
                        : 'text-slate-700'
                    }`}
                  >
                    {b.wastagePercent.toFixed(1)}%
                  </td>
                  <td className="py-2.5 px-3">
                    <span
                      className={`text-[11px] font-medium ${
                        ev.machineStatus === 'fits'
                          ? 'text-emerald-700'
                          : 'text-amber-700'
                      }`}
                    >
                      {ev.machineNote}
                    </span>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
};
