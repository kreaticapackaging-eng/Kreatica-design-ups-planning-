import React, { useState } from 'react';
import { ArrowLeftRight, Plus, Trash2 } from 'lucide-react';
import type {
  CutDivision,
  KappaColor,
  MachineLimits,
  MaterialGroup,
  SheetSpec,
  SheetUnit,
} from '../types/layout';
import { MM_PER_INCH } from '../utils/impositionEngine';

interface SheetSelectorPanelProps {
  boardType: MaterialGroup;
  onChangeBoardType: (b: MaterialGroup) => void;
  kappaColor: KappaColor;
  onChangeKappaColor: (c: KappaColor) => void;
  cutDivision: CutDivision;
  onChangeCutDivision: (d: CutDivision) => void;
  machineLimits: MachineLimits;
  onChangeMachineLimits: (m: MachineLimits) => void;
  sheets: SheetSpec[];
  onToggleSheet: (id: string) => void;
  onFlipSheet: (id: string) => void;
  onAddCustomSheet: (sheet: SheetSpec) => void;
  onRemoveSheet: (id: string) => void;
}

export const SheetSelectorPanel: React.FC<SheetSelectorPanelProps> = ({
  boardType,
  onChangeBoardType,
  kappaColor,
  onChangeKappaColor,
  cutDivision,
  onChangeCutDivision,
  machineLimits,
  onChangeMachineLimits,
  sheets,
  onToggleSheet,
  onFlipSheet,
  onAddCustomSheet,
  onRemoveSheet,
}) => {
  const [customUnit, setCustomUnit] = useState<SheetUnit>('in');
  const [customW, setCustomW] = useState('');
  const [customH, setCustomH] = useState('');

  const handleAddCustom = (e: React.FormEvent) => {
    e.preventDefault();
    const w = parseFloat(customW);
    const h = parseFloat(customH);
    if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) return;

    const widthMm = customUnit === 'in' ? +(w * MM_PER_INCH).toFixed(2) : +w.toFixed(2);
    const heightMm = customUnit === 'in' ? +(h * MM_PER_INCH).toFixed(2) : +h.toFixed(2);
    const label = customUnit === 'in' ? `${w} × ${h} in (Custom)` : `${w} × ${h} mm (Custom)`;

    onAddCustomSheet({
      id: `custom-sheet-${Date.now()}`,
      name: label,
      widthMm,
      heightMm,
      displayUnit: customUnit,
      isPreset: false,
      enabled: true,
    });
    setCustomW('');
    setCustomH('');
  };

  return (
    <section
      id="sheet-config"
      className="bg-white border border-slate-200 rounded-lg divide-y divide-slate-200"
    >
      {/* Board & Material Type */}
      <div className="p-4 space-y-3">
        <h2 className="text-sm font-semibold text-slate-900">02. Board Grade &amp; Sheets</h2>

        <div>
          <label className="block text-[11px] font-medium text-slate-600 mb-1.5">
            Board / Paper Material
          </label>
          <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 rounded-md border border-slate-200">
            {(
              [
                { id: 'cyber_xl', label: 'Cyber XL' },
                { id: 'kappa', label: 'Kappa Board' },
                { id: 'art_card', label: 'Art Card' },
                { id: 'partition', label: 'Partition' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => onChangeBoardType(opt.id)}
                className={`px-2 py-1 text-xs font-medium rounded transition-colors cursor-pointer ${
                  boardType === opt.id
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        {boardType === 'kappa' && (
          <div>
            <label className="block text-[11px] font-medium text-slate-600 mb-1.5">
              Kappa Colour Option
            </label>
            <div className="grid grid-cols-3 gap-1 p-1 bg-slate-100 rounded-md border border-slate-200">
              {(
                [
                  { id: 'grey_back', label: 'Grey Back' },
                  { id: 'grey_grey', label: 'Grey-Grey' },
                  { id: 'white_grey', label: 'White-Grey' },
                ] as const
              ).map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => onChangeKappaColor(c.id)}
                  className={`px-1.5 py-1 text-[11px] font-medium rounded transition-colors cursor-pointer ${
                    kappaColor === c.id
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {c.label}
                </button>
              ))}
            </div>
          </div>
        )}

        <div>
          <label className="block text-[11px] font-medium text-slate-600 mb-1.5">
            Sheet Sub-Cut Division
          </label>
          <div className="grid grid-cols-5 gap-1 p-1 bg-slate-100 rounded-md border border-slate-200">
            {(['auto', '1/1', '1/2', '1/4', '1/8'] as const).map((div) => (
              <button
                key={div}
                type="button"
                onClick={() => onChangeCutDivision(div)}
                className={`px-1.5 py-1 text-[11px] font-mono font-medium rounded transition-colors cursor-pointer ${
                  cutDivision === div
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {div === 'auto' ? 'Auto' : div}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Sheet Checklist */}
      <div className="p-4 space-y-2.5">
        <div className="flex items-center justify-between text-xs font-semibold text-slate-900">
          <span>Active Sheets ({sheets.filter((s) => s.enabled).length})</span>
          <span className="text-[11px] font-normal text-slate-400">Toggle / Flip</span>
        </div>

        <div className="space-y-1.5 max-h-[210px] overflow-y-auto pr-0.5">
          {sheets.map((s) => (
            <div
              key={s.id}
              className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded border border-slate-200 bg-slate-50/50 text-xs"
            >
              <label className="flex items-center gap-2 min-w-0 flex-1 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={s.enabled}
                  onChange={() => onToggleSheet(s.id)}
                  className="rounded border-slate-300 text-blue-700 focus:ring-blue-600"
                />
                <div className="min-w-0">
                  <div className="font-medium text-slate-800 truncate">{s.name}</div>
                  <div className="text-[10px] font-mono text-slate-500 tabular-nums">
                    {s.widthMm.toFixed(0)} × {s.heightMm.toFixed(0)} mm
                  </div>
                </div>
              </label>

              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  onClick={() => onFlipSheet(s.id)}
                  className="p-1 text-slate-500 hover:text-blue-700 rounded cursor-pointer"
                  title="Swap sheet width & height"
                  aria-label={`Flip ${s.name}`}
                >
                  <ArrowLeftRight className="w-3.5 h-3.5" />
                </button>
                {!s.isPreset && (
                  <button
                    type="button"
                    onClick={() => onRemoveSheet(s.id)}
                    className="p-1 text-slate-400 hover:text-red-700 rounded cursor-pointer"
                    title="Delete custom sheet"
                    aria-label={`Delete ${s.name}`}
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>

        {/* Add Custom Sheet */}
        <form onSubmit={handleAddCustom} className="pt-2 border-t border-slate-100 space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold text-slate-700">Add Custom Sheet</span>
            <div className="flex items-center gap-1 text-[11px]">
              {(['in', 'mm'] as const).map((u) => (
                <button
                  key={u}
                  type="button"
                  onClick={() => setCustomUnit(u)}
                  className={`px-1.5 py-0.5 rounded border cursor-pointer ${
                    customUnit === u
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-white text-slate-600 border-slate-200'
                  }`}
                >
                  {u}
                </button>
              ))}
            </div>
          </div>
          <div className="flex items-center gap-1.5">
            <input
              type="number"
              step="any"
              min="1"
              placeholder={`W (${customUnit})`}
              value={customW}
              onChange={(e) => setCustomW(e.target.value)}
              className="w-full px-2 py-1 text-xs font-mono tabular-nums border border-slate-300 rounded focus:outline-none focus:ring-1 focus:ring-blue-600"
            />
            <span className="text-xs text-slate-400">×</span>
            <input
              type="number"
              step="any"
              min="1"
              placeholder={`H (${customUnit})`}
              value={customH}
              onChange={(e) => setCustomH(e.target.value)}
              className="w-full px-2 py-1 text-xs font-mono tabular-nums border border-slate-300 rounded focus:outline-none focus:ring-1 focus:ring-blue-600"
            />
            <button
              type="submit"
              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded shrink-0 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              Add
            </button>
          </div>
        </form>
      </div>

      {/* Machine Feed Constraints */}
      <div className="p-4 space-y-2.5">
        <div className="flex items-center justify-between">
          <h3 className="text-xs font-semibold text-slate-900">Machine Feed Range (in)</h3>
          <span className="text-[11px] font-mono text-slate-500 tabular-nums">
            {machineLimits.minShortIn}×{machineLimits.minLongIn} – {machineLimits.maxShortIn}×
            {machineLimits.maxLongIn} in
          </span>
        </div>
        <div className="grid grid-cols-2 gap-2 text-[11px]">
          <div className="flex items-center gap-1">
            <span className="text-slate-500 w-8">Min:</span>
            <input
              type="number"
              step="0.5"
              value={machineLimits.minShortIn}
              onChange={(e) =>
                onChangeMachineLimits({
                  ...machineLimits,
                  minShortIn: Math.max(1, parseFloat(e.target.value) || 15.5),
                })
              }
              className="w-full px-1.5 py-1 font-mono tabular-nums border border-slate-200 rounded"
            />
            <span>×</span>
            <input
              type="number"
              step="0.5"
              value={machineLimits.minLongIn}
              onChange={(e) =>
                onChangeMachineLimits({
                  ...machineLimits,
                  minLongIn: Math.max(1, parseFloat(e.target.value) || 20.5),
                })
              }
              className="w-full px-1.5 py-1 font-mono tabular-nums border border-slate-200 rounded"
            />
          </div>
          <div className="flex items-center gap-1">
            <span className="text-slate-500 w-8">Max:</span>
            <input
              type="number"
              step="0.5"
              value={machineLimits.maxShortIn}
              onChange={(e) =>
                onChangeMachineLimits({
                  ...machineLimits,
                  maxShortIn: Math.max(1, parseFloat(e.target.value) || 28),
                })
              }
              className="w-full px-1.5 py-1 font-mono tabular-nums border border-slate-200 rounded"
            />
            <span>×</span>
            <input
              type="number"
              step="0.5"
              value={machineLimits.maxLongIn}
              onChange={(e) =>
                onChangeMachineLimits({
                  ...machineLimits,
                  maxLongIn: Math.max(1, parseFloat(e.target.value) || 40),
                })
              }
              className="w-full px-1.5 py-1 font-mono tabular-nums border border-slate-200 rounded"
            />
          </div>
        </div>
        <label className="flex items-center gap-2 text-[11px] text-slate-700 cursor-pointer select-none">
          <input
            type="checkbox"
            checked={machineLimits.onlyMachineCompatible}
            onChange={(e) =>
              onChangeMachineLimits({
                ...machineLimits,
                onlyMachineCompatible: e.target.checked,
              })
            }
            className="rounded border-slate-300 text-blue-700 focus:ring-blue-600"
          />
          Prioritize sheets within machine feed window
        </label>
      </div>
    </section>
  );
};
