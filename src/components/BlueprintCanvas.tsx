import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlignCenter,
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Download,
  Move,
  Printer,
  RotateCcw,
  RotateCw,
  X,
} from 'lucide-react';
import type {
  JobSpecData,
  KeylineData,
  MarginConfig,
  MaterialGroup,
  PlacementItem,
  ProjectKeylineItem,
  RotationDeg,
  SheetEvaluation,
} from '../types/layout';
import { formatInches } from '../utils/impositionEngine';
import { exportLayoutPlanningPdf } from '../utils/layoutFileExporter';

type SelectionScopeMode = 'single' | 'row' | 'col' | 'all';

interface BlueprintCanvasProps {
  evaluation: SheetEvaluation | null;
  selectedStrategyIndex: number;
  onSelectStrategyIndex: (idx: number) => void;
  keyline: KeylineData;
  pageItems?: ProjectKeylineItem[];
  materialGroup?: MaterialGroup;
  pageTitle?: string;
  totalPages?: number;
  onExportAllPagesPdf?: () => Promise<void>;
  margins: MarginConfig;
  gapMm: number;
  jobSpec: JobSpecData;
  onRotatePlacements?: (placementIndices: number[], rotationDeg: RotationDeg) => void;
  onMovePlacements?: (
    updates: Array<{ index: number; xMm: number; yMm: number }>,
    commit?: boolean
  ) => void;
  onCommitMove?: () => void;
  maxDragWidthMm?: number;
  maxDragHeightMm?: number;
  onRotateKeylinePart?: (keylineItemId: string, rotationDeg: RotationDeg) => void;
  onSelectKeylinePart?: (keylineItemId: string) => void;
  hasPlacementOverrides?: boolean;
  onClearPlacementOverrides?: () => void;
}

const PART_COLORS = [
  { stroke: '#1d4ed8', fill: 'rgba(29, 78, 216, 0.06)', text: '#1e40af' },
  { stroke: '#047857', fill: 'rgba(4, 120, 87, 0.06)', text: '#065f46' },
  { stroke: '#7c3aed', fill: 'rgba(124, 58, 237, 0.06)', text: '#5b21b6' },
  { stroke: '#b45309', fill: 'rgba(180, 83, 9, 0.06)', text: '#92400e' },
  { stroke: '#be185d', fill: 'rgba(190, 24, 93, 0.06)', text: '#9d174d' },
];

function computeScopeIndices(
  anchor: PlacementItem,
  allPlacements: PlacementItem[],
  scope: SelectionScopeMode
): number[] {
  if (scope === 'single') return [anchor.index];
  if (scope === 'all') return allPlacements.map((p) => p.index);
  const anchorCx = anchor.xMm + anchor.widthMm / 2;
  const anchorCy = anchor.yMm + anchor.heightMm / 2;

  if (scope === 'row') {
    return allPlacements
      .filter((p) => {
        const cy = p.yMm + p.heightMm / 2;
        return Math.abs(cy - anchorCy) <= Math.max(p.heightMm, anchor.heightMm) * 0.45;
      })
      .map((p) => p.index);
  }

  return allPlacements
    .filter((p) => {
      const cx = p.xMm + p.widthMm / 2;
      return Math.abs(cx - anchorCx) <= Math.max(p.widthMm, anchor.widthMm) * 0.45;
    })
    .map((p) => p.index);
}

export const BlueprintCanvas: React.FC<BlueprintCanvasProps> = ({
  evaluation,
  selectedStrategyIndex,
  onSelectStrategyIndex,
  keyline,
  pageItems,
  materialGroup = 'cyber_xl',
  pageTitle,
  totalPages = 1,
  onExportAllPagesPdf,
  margins,
  gapMm,
  jobSpec,
  onRotatePlacements,
  onMovePlacements,
  onCommitMove,
  maxDragWidthMm,
  maxDragHeightMm,
  onRotateKeylinePart,
  onSelectKeylinePart,
  hasPlacementOverrides = false,
  onClearPlacementOverrides,
}) => {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const [exporting, setExporting] = useState(false);
  const [selectionScope, setSelectionScope] = useState<SelectionScopeMode>('single');
  const [selectedIndices, setSelectedIndices] = useState<number[]>([]);
  const [anchorIndex, setAnchorIndex] = useState<number | null>(null);
  const [moveStepMm, setMoveStepMm] = useState<number>(1);
  const [isDraggingMove, setIsDraggingMove] = useState(false);

  const [dialogPlacement, setDialogPlacement] = useState<PlacementItem | null>(null);
  const [dialogIndices, setDialogIndices] = useState<number[]>([]);
  const [rot90Checked, setRot90Checked] = useState(false);
  const [rot180Checked, setRot180Checked] = useState(false);
  const [applyScope, setApplyScope] = useState<'selected_ups' | 'whole_keyline'>('selected_ups');

  const strategy = useMemo(() => {
    if (!evaluation) return null;
    return evaluation.allLayouts[selectedStrategyIndex] ?? evaluation.bestLayout;
  }, [evaluation, selectedStrategyIndex]);

  const sheetId = evaluation?.sheet.id ?? '';
  useEffect(() => {
    setSelectedIndices([]);
    setAnchorIndex(null);
  }, [pageTitle, selectedStrategyIndex]);

  useEffect(() => {
    if (!hasPlacementOverrides) {
      setSelectedIndices([]);
      setAnchorIndex(null);
    }
  }, [sheetId, hasPlacementOverrides]);

  const selectedSet = useMemo(() => new Set(selectedIndices), [selectedIndices]);

  const clientToSvgMm = useCallback((clientX: number, clientY: number): { x: number; y: number } | null => {
    const svg = svgRef.current;
    if (!svg) return null;
    const ctm = svg.getScreenCTM();
    if (!ctm) return null;
    const pt = svg.createSVGPoint();
    pt.x = clientX;
    pt.y = clientY;
    const res = pt.matrixTransform(ctm.inverse());
    return { x: res.x, y: res.y };
  }, []);

  const nudgeSelected = useCallback(
    (dx: number, dy: number) => {
      if (!strategy || selectedIndices.length === 0 || !onMovePlacements) return;
      const targets = strategy.placements.filter((p) => selectedSet.has(p.index));
      if (targets.length === 0) return;

      const sheetW = Math.max(strategy.effectiveSheetWidthMm, maxDragWidthMm ?? 0);
      const sheetH = Math.max(strategy.effectiveSheetHeightMm, maxDragHeightMm ?? 0);

      let minAllowedDx = -Infinity;
      let maxAllowedDx = Infinity;
      let minAllowedDy = -Infinity;
      let maxAllowedDy = Infinity;

      for (const p of targets) {
        minAllowedDx = Math.max(minAllowedDx, -p.xMm);
        maxAllowedDx = Math.min(maxAllowedDx, sheetW - p.widthMm - p.xMm);
        minAllowedDy = Math.max(minAllowedDy, -p.yMm);
        maxAllowedDy = Math.min(maxAllowedDy, sheetH - p.heightMm - p.yMm);
      }

      const clampedDx = Math.max(minAllowedDx, Math.min(maxAllowedDx, dx));
      const clampedDy = Math.max(minAllowedDy, Math.min(maxAllowedDy, dy));
      if (Math.abs(clampedDx) < 1e-4 && Math.abs(clampedDy) < 1e-4) return;

      onMovePlacements(
        targets.map((p) => ({
          index: p.index,
          xMm: +(p.xMm + clampedDx).toFixed(2),
          yMm: +(p.yMm + clampedDy).toFixed(2),
        })),
        true
      );
    },
    [
      strategy,
      selectedIndices.length,
      selectedSet,
      onMovePlacements,
      maxDragWidthMm,
      maxDragHeightMm,
    ]
  );

  const centerOnPage = useCallback(() => {
    if (!strategy || !onMovePlacements || strategy.placements.length === 0) return;
    const targets =
      selectedIndices.length > 0
        ? strategy.placements.filter((p) => selectedSet.has(p.index))
        : strategy.placements;
    if (targets.length === 0) return;

    let minL = Infinity;
    let minT = Infinity;
    let maxR = -Infinity;
    let maxB = -Infinity;
    for (const p of targets) {
      if (p.xMm < minL) minL = p.xMm;
      if (p.yMm < minT) minT = p.yMm;
      if (p.xMm + p.widthMm > maxR) maxR = p.xMm + p.widthMm;
      if (p.yMm + p.heightMm > maxB) maxB = p.yMm + p.heightMm;
    }

    const spanW = maxR - minL;
    const spanH = maxB - minT;
    const targetL = margins.leftMm + Math.max(0, (strategy.usableWidthMm - spanW) / 2);
    const targetT = margins.topMm + Math.max(0, (strategy.usableHeightMm - spanH) / 2);
    const dx = targetL - minL;
    const dy = targetT - minT;
    if (Math.abs(dx) < 0.05 && Math.abs(dy) < 0.05) return;

    onMovePlacements(
      targets.map((p) => ({
        index: p.index,
        xMm: +(p.xMm + dx).toFixed(2),
        yMm: +(p.yMm + dy).toFixed(2),
      })),
      true
    );
  }, [strategy, onMovePlacements, selectedIndices.length, selectedSet, margins]);

  useEffect(() => {
    if (selectedIndices.length === 0 || dialogPlacement) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;
      if (e.key === 'Escape') {
        setSelectedIndices([]);
        setAnchorIndex(null);
        return;
      }
      const step = e.shiftKey ? moveStepMm * 5 : moveStepMm;
      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        nudgeSelected(-step, 0);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        nudgeSelected(step, 0);
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        nudgeSelected(0, -step);
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        nudgeSelected(0, step);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [selectedIndices.length, dialogPlacement, moveStepMm, nudgeSelected]);

  useEffect(() => {
    if (!dialogPlacement) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setDialogPlacement(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [dialogPlacement]);

  const openRotationDialog = (p: PlacementItem, activeSelection: number[]) => {
    const targetIndices =
      activeSelection.length > 1 && activeSelection.includes(p.index)
        ? activeSelection
        : [p.index];
    setDialogPlacement(p);
    setDialogIndices(targetIndices);
    setRot90Checked(p.rotationDeg === 90 || p.rotationDeg === 270);
    setRot180Checked(p.rotationDeg === 180 || p.rotationDeg === 270);
    setApplyScope('selected_ups');
  };

  const computedTargetDeg: RotationDeg = (
    (rot90Checked ? 90 : 0) + (rot180Checked ? 180 : 0)
  ) as RotationDeg;

  const startDragPlacements = (
    e: React.PointerEvent<SVGGElement>,
    clicked: PlacementItem,
    groupIndices: number[]
  ) => {
    if (e.button !== 0 || !strategy || !onMovePlacements) return;
    const startPt = clientToSvgMm(e.clientX, e.clientY);
    if (!startPt) return;

    const groupSet = new Set(groupIndices);
    const snapshot = strategy.placements
      .filter((p) => groupSet.has(p.index))
      .map((p) => ({
        index: p.index,
        x0: p.xMm,
        y0: p.yMm,
        w: p.widthMm,
        h: p.heightMm,
      }));
    if (snapshot.length === 0) return;

    const sW = Math.max(strategy.effectiveSheetWidthMm, maxDragWidthMm ?? 0);
    const sH = Math.max(strategy.effectiveSheetHeightMm, maxDragHeightMm ?? 0);

    let minAllowedDx = -Infinity;
    let maxAllowedDx = Infinity;
    let minAllowedDy = -Infinity;
    let maxAllowedDy = Infinity;
    for (const item of snapshot) {
      minAllowedDx = Math.max(minAllowedDx, -item.x0);
      maxAllowedDx = Math.min(maxAllowedDx, sW - item.w - item.x0);
      minAllowedDy = Math.max(minAllowedDy, -item.y0);
      maxAllowedDy = Math.min(maxAllowedDy, sH - item.h - item.y0);
    }

    let moved = false;
    setIsDraggingMove(true);

    const onMove = (ev: PointerEvent) => {
      const cur = clientToSvgMm(ev.clientX, ev.clientY);
      if (!cur) return;
      const rawDx = cur.x - startPt.x;
      const rawDy = cur.y - startPt.y;
      if (!moved && Math.hypot(rawDx, rawDy) < 1.2) return;
      moved = true;

      const clampedDx = Math.max(minAllowedDx, Math.min(maxAllowedDx, rawDx));
      const clampedDy = Math.max(minAllowedDy, Math.min(maxAllowedDy, rawDy));
      onMovePlacements(
        snapshot.map((item) => ({
          index: item.index,
          xMm: +(item.x0 + clampedDx).toFixed(2),
          yMm: +(item.y0 + clampedDy).toFixed(2),
        })),
        false
      );
    };

    const onUp = () => {
      setIsDraggingMove(false);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      if (moved) {
        onCommitMove?.();
      }
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    void clicked;
  };

  const svgAssetMap = useMemo(() => {
    const items =
      pageItems && pageItems.length > 0
        ? pageItems
        : [{ id: keyline.id, keyline, materialGroup, qtyPerSet: 1 }];
    const map = new Map<string, { item: ProjectKeylineItem; colorIdx: number; dataUrl?: string }>();

    items.forEach((it, idx) => {
      let dataUrl = it.keyline.imageDataUrl;
      if (it.keyline.svgInnerMarkup && it.keyline.svgViewBox) {
        const vb = it.keyline.svgViewBox;
        const xml = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${vb.minX} ${vb.minY} ${vb.width} ${vb.height}" preserveAspectRatio="none">${it.keyline.svgInnerMarkup}</svg>`;
        dataUrl = `data:image/svg+xml;utf8,${encodeURIComponent(xml)}`;
      }
      map.set(it.id, { item: it, colorIdx: idx, dataUrl });
    });
    return map;
  }, [pageItems, keyline, materialGroup]);

  if (!evaluation || !strategy) {
    return (
      <section className="bg-white border border-slate-200 rounded-lg p-8 text-center text-sm text-slate-500">
        Enable at least one paper sheet size to preview the imposition blueprint.
      </section>
    );
  }

  const sheetW = strategy.effectiveSheetWidthMm;
  const sheetH = strategy.effectiveSheetHeightMm;
  const padL = 75;
  const padR = 45;
  const padT = 65;
  const padB = 60;
  const vbW = sheetW + padL + padR;
  const vbH = sheetH + padT + padB;

  const usableX = margins.leftMm;
  const usableY = margins.topMm;
  const usableW = strategy.usableWidthMm;
  const usableH = strategy.usableHeightMm;

  const handleExportCurrent = async () => {
    setExporting(true);
    try {
      await exportLayoutPlanningPdf(
        evaluation,
        strategy,
        keyline,
        margins,
        gapMm,
        jobSpec,
        pageItems,
        materialGroup,
        pageTitle
      );
    } finally {
      setExporting(false);
    }
  };

  const handleExportAll = async () => {
    if (!onExportAllPagesPdf) return;
    setExporting(true);
    try {
      await onExportAllPagesPdf();
    } finally {
      setExporting(false);
    }
  };

  const labelFontSize = Math.max(8, Math.min(18, Math.min(sheetW, sheetH) * 0.022));

  return (
    <section
      id="blueprint"
      className="bg-white border border-slate-200 rounded-lg overflow-hidden"
    >
      <div className="px-4 py-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <h2 className="text-sm font-semibold text-slate-900">
              {evaluation.sheet.name}
            </h2>
            <span className="text-xs font-mono font-semibold text-blue-700 tabular-nums">
              {strategy.cutDivisionLabel}
            </span>
            <span className="text-xs font-mono text-slate-500 tabular-nums">
              ({sheetW.toFixed(1)} × {sheetH.toFixed(1)} mm)
            </span>
          </div>
          <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
            Cut-to-Cut: <span className="font-mono font-medium text-slate-700">{strategy.cutToCutWidthMm} × {strategy.cutToCutHeightMm} mm</span>
            {' · '}
            Board Cutting: <span className="font-mono font-medium text-slate-700">{strategy.boardCuttingWidthMm} × {strategy.boardCuttingHeightMm} mm</span>
            <span className="hidden sm:inline text-slate-400"> · Drag or arrow-nudge UPs · Right-click to rotate</span>
          </p>
        </div>

        <div className="no-print flex items-center gap-2 flex-wrap">
          {hasPlacementOverrides && onClearPlacementOverrides && (
            <button
              type="button"
              onClick={onClearPlacementOverrides}
              className="inline-flex items-center gap-1 px-2 py-1.5 text-xs font-medium text-amber-800 bg-amber-50 border border-amber-200 hover:bg-amber-100 rounded-md cursor-pointer"
              title="Reset moved and rotated UP positions"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Reset Sheet UPs
            </button>
          )}
          {evaluation.allLayouts.length > 1 && (
            <select
              aria-label="Select imposition strategy"
              value={selectedStrategyIndex}
              onChange={(e) => onSelectStrategyIndex(parseInt(e.target.value, 10) || 0)}
              className="text-xs border border-slate-200 rounded-md px-2 py-1.5 bg-slate-50 text-slate-800 font-medium focus:outline-none focus:ring-2 focus:ring-blue-600 max-w-[230px]"
            >
              {evaluation.allLayouts.map((st, idx) => (
                <option key={`${st.cutDivisionLabel}-${st.strategyName}-${idx}`} value={idx}>
                  {st.cutDivisionLabel} · {st.strategyName} ({st.isCombined ? `${st.setsPerCut} sets` : `${st.totalUps} ups`})
                </option>
              ))}
            </select>
          )}

          <button
            type="button"
            disabled={exporting}
            onClick={() => void handleExportCurrent()}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-md cursor-pointer disabled:opacity-50"
          >
            <Download className="w-3.5 h-3.5" />
            Page PDF
          </button>

          {totalPages > 1 && onExportAllPagesPdf && (
            <button
              type="button"
              disabled={exporting}
              onClick={() => void handleExportAll()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-md cursor-pointer disabled:opacity-50"
            >
              <Download className="w-3.5 h-3.5" />
              All {totalPages} Pages PDF
            </button>
          )}

          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-md cursor-pointer"
          >
            <Printer className="w-3.5 h-3.5" />
            Print
          </button>
        </div>
      </div>

      {/* Selection & Move Control Bar */}
      <div className="no-print px-4 py-2 bg-slate-50/90 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2.5 text-xs">
        <div className="flex items-center gap-2 flex-wrap">
          <span className="font-semibold text-slate-700">Select Mode:</span>
          <div className="inline-flex items-center p-0.5 bg-white border border-slate-200 rounded-md">
            {(
              [
                { id: 'single', label: 'Single UP' },
                { id: 'row', label: 'Row Line' },
                { id: 'col', label: 'Col Line' },
                { id: 'all', label: 'All UPs' },
              ] as const
            ).map((mode) => (
              <button
                key={mode.id}
                type="button"
                onClick={() => {
                  setSelectionScope(mode.id);
                  if (mode.id === 'all') {
                    setSelectedIndices(strategy.placements.map((p) => p.index));
                    if (anchorIndex === null && strategy.placements[0]) {
                      setAnchorIndex(strategy.placements[0].index);
                    }
                  } else if (anchorIndex !== null) {
                    const anchor = strategy.placements.find((p) => p.index === anchorIndex);
                    if (anchor) {
                      setSelectedIndices(computeScopeIndices(anchor, strategy.placements, mode.id));
                    }
                  }
                }}
                className={`px-2 py-1 text-[11px] font-medium rounded transition-colors cursor-pointer ${
                  selectionScope === mode.id
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {mode.label}
              </button>
            ))}
          </div>

          {selectedIndices.length > 0 ? (
            <span className="text-[11px] font-mono text-blue-800 bg-blue-50 border border-blue-200 rounded px-2 py-0.5">
              {selectedIndices.length === 1
                ? `UP #${selectedIndices[0]} selected`
                : `${selectedIndices.length} UPs selected`}
              <button
                type="button"
                onClick={() => {
                  setSelectedIndices([]);
                  setAnchorIndex(null);
                }}
                className="ml-1.5 text-blue-600 hover:text-blue-900 underline cursor-pointer"
              >
                Clear
              </button>
            </span>
          ) : (
            <span className="text-[11px] text-slate-500">
              Click any UP (or Shift+Click) to select &amp; move
            </span>
          )}
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <div className="flex items-center gap-1 text-[11px] text-slate-600">
            <Move className="w-3.5 h-3.5 text-slate-500" />
            <span>Step:</span>
            <select
              aria-label="Move step size in millimeters"
              value={moveStepMm}
              onChange={(e) => setMoveStepMm(parseFloat(e.target.value) || 1)}
              className="px-1.5 py-0.5 text-[11px] font-mono border border-slate-200 rounded bg-white text-slate-800 cursor-pointer"
            >
              {[0.5, 1, 2, 3, 5, 10].map((s) => (
                <option key={s} value={s}>
                  {s} mm
                </option>
              ))}
            </select>
          </div>

          <div
            className="inline-flex items-center gap-0.5 bg-white border border-slate-200 rounded-md p-0.5"
            role="group"
            aria-label="Move selected keylines"
          >
            <button
              type="button"
              disabled={selectedIndices.length === 0}
              onClick={() => nudgeSelected(-moveStepMm, 0)}
              className="p-1 rounded text-slate-700 hover:bg-slate-100 disabled:opacity-35 cursor-pointer disabled:cursor-not-allowed"
              title={`Move left ${moveStepMm} mm`}
              aria-label="Move left"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              disabled={selectedIndices.length === 0}
              onClick={() => nudgeSelected(0, -moveStepMm)}
              className="p-1 rounded text-slate-700 hover:bg-slate-100 disabled:opacity-35 cursor-pointer disabled:cursor-not-allowed"
              title={`Move up ${moveStepMm} mm`}
              aria-label="Move up"
            >
              <ArrowUp className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              disabled={selectedIndices.length === 0}
              onClick={() => nudgeSelected(0, moveStepMm)}
              className="p-1 rounded text-slate-700 hover:bg-slate-100 disabled:opacity-35 cursor-pointer disabled:cursor-not-allowed"
              title={`Move down ${moveStepMm} mm`}
              aria-label="Move down"
            >
              <ArrowDown className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              disabled={selectedIndices.length === 0}
              onClick={() => nudgeSelected(moveStepMm, 0)}
              className="p-1 rounded text-slate-700 hover:bg-slate-100 disabled:opacity-35 cursor-pointer disabled:cursor-not-allowed"
              title={`Move right ${moveStepMm} mm`}
              aria-label="Move right"
            >
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>

          <button
            type="button"
            disabled={strategy.placements.length === 0}
            onClick={centerOnPage}
            className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium bg-white border border-slate-200 rounded-md text-slate-700 hover:bg-slate-100 disabled:opacity-35 cursor-pointer disabled:cursor-not-allowed"
            title={
              selectedIndices.length > 0
                ? 'Center selected UPs in the printable page area'
                : 'Center all UPs in the printable page area'
            }
          >
            <AlignCenter className="w-3.5 h-3.5 text-blue-700" />
            <span>{selectedIndices.length > 0 ? 'Center Selected' : 'Center on Page'}</span>
          </button>
        </div>
      </div>

      {strategy.isCombined && pageItems && pageItems.length > 1 && (
        <div className="px-4 py-2 bg-white border-b border-slate-200 flex flex-wrap items-center gap-3 text-xs">
          <span className="font-semibold text-slate-700">Combined Parts Legend:</span>
          {pageItems.map((it, idx) => {
            const c = PART_COLORS[idx % PART_COLORS.length];
            const cnt = strategy.partCounts?.find((p) => p.keylineId === it.id)?.countPerCut ?? 0;
            const rotTag =
              it.rotationMode && it.rotationMode !== 'auto'
                ? it.rotationMode === 'fixed'
                  ? ` · ${it.baseRotationDeg ?? 0}°`
                  : it.rotationMode === 'both_90_180'
                  ? ' · 90°/180°'
                  : it.rotationMode === 'allow_90'
                  ? ' · 90°'
                  : ' · 180°'
                : it.baseRotationDeg
                ? ` · ${it.baseRotationDeg}°`
                : '';
            return (
              <span key={it.id} className="inline-flex items-center gap-1.5 font-mono text-[11px]">
                <span
                  className="w-2.5 h-2.5 rounded-xs inline-block border"
                  style={{ borderColor: c.stroke, backgroundColor: c.fill }}
                />
                <span className="font-sans font-medium text-slate-800">{it.keyline.name}</span>
                <span className="text-slate-500">
                  ({it.keyline.widthMm}×{it.keyline.heightMm}mm · ×{cnt}{rotTag})
                </span>
              </span>
            );
          })}
        </div>
      )}

      <div className="p-4 bg-slate-50/70">
        <div className="w-full bg-white border border-slate-200 rounded-md p-2 flex items-center justify-center">
          <svg
            ref={svgRef}
            viewBox={`${-padL} ${-padT} ${vbW} ${vbH}`}
            overflow="visible"
            className={`w-full h-auto max-h-[540px] select-none ${
              isDraggingMove ? 'cursor-grabbing' : ''
            }`}
            role="img"
            aria-label="Imposition CAD Sheet Blueprint"
            onClick={(e) => {
              if (e.target === svgRef.current) {
                setSelectedIndices([]);
                setAnchorIndex(null);
              }
            }}
          >
            {/* Full Sheet */}
            <rect
              x={0}
              y={0}
              width={sheetW}
              height={sheetH}
              fill="#ffffff"
              stroke="#0f172a"
              strokeWidth={1.6}
            />

            {/* Bottom Gripper Zone */}
            {margins.bottomMm > 0 && (
              <>
                <rect
                  x={0}
                  y={sheetH - margins.bottomMm}
                  width={sheetW}
                  height={margins.bottomMm}
                  fill="rgba(217, 119, 6, 0.14)"
                />
                <line
                  x1={0}
                  y1={sheetH - margins.bottomMm}
                  x2={sheetW}
                  y2={sheetH - margins.bottomMm}
                  stroke="#d97706"
                  strokeWidth={1}
                  strokeDasharray="6 4"
                />
                <text
                  x={sheetW / 2}
                  y={sheetH - margins.bottomMm / 2 + labelFontSize * 0.32}
                  textAnchor="middle"
                  fill="#92400e"
                  fontSize={labelFontSize * 0.78}
                  fontFamily="monospace"
                >
                  GRIPPER MARGIN ({margins.bottomMm} MM)
                </text>
              </>
            )}

            {/* Usable Printable Area */}
            <rect
              x={usableX}
              y={usableY}
              width={usableW}
              height={usableH}
              fill="none"
              stroke="#1d4ed8"
              strokeWidth={1}
              strokeDasharray="8 5"
            />

            {/* Offcut Zones */}
            {strategy.offcuts.map((off, i) => (
              <rect
                key={`offcut-${i}`}
                x={off.xMm}
                y={off.yMm}
                width={off.widthMm}
                height={off.heightMm}
                fill="rgba(148, 163, 184, 0.12)"
              />
            ))}

            {/* Keyline Placements */}
            {strategy.placements.map((p) => {
              const asset =
                svgAssetMap.get(p.keylineId ?? '') ??
                svgAssetMap.values().next().value;
              const color = PART_COLORS[(asset?.colorIdx ?? 0) % PART_COLORS.length];
              const cx = p.xMm + p.widthMm / 2;
              const cy = p.yMm + p.heightMm / 2;
              const baseW = p.rotationDeg === 90 || p.rotationDeg === 270 ? p.heightMm : p.widthMm;
              const baseH = p.rotationDeg === 90 || p.rotationDeg === 270 ? p.widthMm : p.heightMm;
              const isSelectedUp = selectedSet.has(p.index);

              return (
                <g
                  key={p.index}
                  className={isDraggingMove && isSelectedUp ? 'cursor-grabbing' : 'cursor-grab'}
                  onPointerDown={(e) => {
                    if (e.button !== 0) return;
                    e.stopPropagation();
                    const targetId = p.keylineId ?? asset?.item.id;
                    if (targetId && onSelectKeylinePart) {
                      onSelectKeylinePart(targetId);
                    }

                    let nextGroup: number[];
                    if (e.shiftKey) {
                      nextGroup = selectedSet.has(p.index)
                        ? selectedIndices.filter((idx) => idx !== p.index)
                        : [...selectedIndices, p.index];
                      setSelectedIndices(nextGroup);
                      setAnchorIndex(p.index);
                    } else if (selectedSet.has(p.index) && selectedIndices.length > 0) {
                      nextGroup = selectedIndices;
                      setAnchorIndex(p.index);
                    } else {
                      nextGroup = computeScopeIndices(p, strategy.placements, selectionScope);
                      setSelectedIndices(nextGroup);
                      setAnchorIndex(p.index);
                    }

                    if (nextGroup.length > 0) {
                      startDragPlacements(e, p, nextGroup);
                    }
                  }}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    const targetId = p.keylineId ?? asset?.item.id;
                    if (targetId && onSelectKeylinePart) {
                      onSelectKeylinePart(targetId);
                    }
                    let nextGroup = selectedIndices;
                    if (!selectedSet.has(p.index)) {
                      nextGroup = computeScopeIndices(p, strategy.placements, selectionScope);
                      setSelectedIndices(nextGroup);
                      setAnchorIndex(p.index);
                    }
                    openRotationDialog(p, nextGroup);
                  }}
                >
                  <rect
                    x={p.xMm}
                    y={p.yMm}
                    width={p.widthMm}
                    height={p.heightMm}
                    fill={isSelectedUp ? 'rgba(37, 99, 235, 0.16)' : color.fill}
                    stroke={isSelectedUp ? '#1d4ed8' : color.stroke}
                    strokeWidth={isSelectedUp ? 2.4 : 0.9}
                    strokeDasharray={!isSelectedUp && strategy.isCombined ? '4 2.5' : undefined}
                  />
                  {asset?.dataUrl && (
                    <image
                      href={asset.dataUrl}
                      x={cx - baseW / 2}
                      y={cy - baseH / 2}
                      width={baseW}
                      height={baseH}
                      preserveAspectRatio="none"
                      style={{ mixBlendMode: 'multiply' }}
                      transform={
                        p.rotationDeg !== 0
                          ? `rotate(${p.rotationDeg} ${cx} ${cy})`
                          : undefined
                      }
                    />
                  )}
                  {p.widthMm > 24 && p.heightMm > 18 && (
                    <text
                      x={cx}
                      y={cy + labelFontSize * 0.32}
                      textAnchor="middle"
                      fill={color.text}
                      fontSize={Math.max(7, Math.min(labelFontSize * 0.85, p.heightMm * 0.25))}
                      fontFamily="monospace"
                      fontWeight="bold"
                    >
                      {strategy.isCombined
                        ? `P${(asset?.colorIdx ?? 0) + 1} #${p.index}${p.rotationDeg !== 0 && p.widthMm > 44 ? ` (${p.rotationDeg}°)` : ''}`
                        : `#${p.index}${p.rotationDeg !== 0 && p.widthMm > 40 ? ` (${p.rotationDeg}°)` : ''}`}
                    </text>
                  )}
                </g>
              );
            })}

            {/* Top Sheet Width Dimension */}
            <line x1={0} y1={-22} x2={sheetW} y2={-22} stroke="#1d4ed8" strokeWidth={1.2} />
            <line x1={0} y1={-32} x2={0} y2={-4} stroke="#1d4ed8" strokeWidth={1.2} />
            <line x1={sheetW} y1={-32} x2={sheetW} y2={-4} stroke="#1d4ed8" strokeWidth={1.2} />
            <text
              x={sheetW / 2}
              y={-30}
              textAnchor="middle"
              fill="#1d4ed8"
              fontSize={labelFontSize}
              fontFamily="monospace"
              fontWeight="bold"
            >
              {sheetW.toFixed(1)} mm ({formatInches(sheetW)} in)
            </text>

            {/* Left Sheet Height Dimension */}
            <line x1={-24} y1={0} x2={-24} y2={sheetH} stroke="#1d4ed8" strokeWidth={1.2} />
            <line x1={-34} y1={0} x2={-4} y2={0} stroke="#1d4ed8" strokeWidth={1.2} />
            <line x1={-34} y1={sheetH} x2={-4} y2={sheetH} stroke="#1d4ed8" strokeWidth={1.2} />
            <text
              x={-34}
              y={sheetH / 2}
              textAnchor="middle"
              fill="#1d4ed8"
              fontSize={labelFontSize}
              fontFamily="monospace"
              fontWeight="bold"
              transform={`rotate(-90 -34 ${sheetH / 2})`}
            >
              {sheetH.toFixed(1)} mm ({formatInches(sheetH)} in)
            </text>

            {/* Bottom Summary Callout */}
            <text
              x={sheetW / 2}
              y={sheetH + 34}
              textAnchor="middle"
              fill="#0f172a"
              fontSize={labelFontSize * 0.9}
              fontFamily="monospace"
              fontWeight="600"
            >
              {strategy.isCombined
                ? `EACH ${strategy.setsPerCut ?? 0} SETS/CUT (${strategy.totalUps} PCS) · ${strategy.wastagePercent.toFixed(1)}% WASTE`
                : `${strategy.totalUps} UPS/CUT (${strategy.totalBoardUps} UPS/BOARD) · ${strategy.wastagePercent.toFixed(1)}% WASTE`}
            </text>
          </svg>
        </div>
      </div>

      {dialogPlacement && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="up-rotate-dialog-title"
          onClick={() => setDialogPlacement(null)}
        >
          <div
            className="bg-white border border-slate-200 rounded-lg shadow-xl w-full max-w-md overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between">
              <div className="min-w-0">
                <h3
                  id="up-rotate-dialog-title"
                  className="text-sm font-semibold text-slate-900 flex items-center gap-1.5"
                >
                  <RotateCw className="w-4 h-4 text-blue-700 shrink-0" />
                  <span>Rotate Keyline UP #{dialogPlacement.index}</span>
                </h3>
                <p className="text-xs text-slate-500 mt-0.5 truncate">
                  {dialogPlacement.partLabel ?? keyline.name} · {dialogPlacement.widthMm} ×{' '}
                  {dialogPlacement.heightMm} mm · Current: {dialogPlacement.rotationDeg}°
                </p>
              </div>
              <button
                type="button"
                onClick={() => setDialogPlacement(null)}
                className="p-1 text-slate-400 hover:text-slate-700 rounded cursor-pointer"
                aria-label="Close rotation dialog"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 space-y-4">
              <div>
                <div className="text-xs font-semibold text-slate-800 mb-2">
                  Select Rotation (90° and / or 180°)
                </div>
                <div className="grid grid-cols-2 gap-2.5">
                  <label
                    className={`flex items-center gap-2.5 p-3 rounded-md border cursor-pointer transition-colors ${
                      rot90Checked
                        ? 'border-blue-600 bg-blue-50/70 text-blue-950'
                        : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={rot90Checked}
                      onChange={(e) => setRot90Checked(e.target.checked)}
                      className="rounded border-slate-300 text-blue-700 focus:ring-blue-600"
                    />
                    <div>
                      <div className="text-xs font-semibold">90° Degree</div>
                      <div className="text-[11px] text-slate-500">Turn sideways (W ↔ H)</div>
                    </div>
                  </label>

                  <label
                    className={`flex items-center gap-2.5 p-3 rounded-md border cursor-pointer transition-colors ${
                      rot180Checked
                        ? 'border-blue-600 bg-blue-50/70 text-blue-950'
                        : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={rot180Checked}
                      onChange={(e) => setRot180Checked(e.target.checked)}
                      className="rounded border-slate-300 text-blue-700 focus:ring-blue-600"
                    />
                    <div>
                      <div className="text-xs font-semibold">180° Degree</div>
                      <div className="text-[11px] text-slate-500">Flip upside down</div>
                    </div>
                  </label>
                </div>

                <div className="mt-2.5 flex items-center justify-between gap-2 text-xs">
                  <span className="text-slate-600">
                    Final angle:{' '}
                    <span className="font-mono font-bold text-blue-700">
                      {computedTargetDeg}°
                      {computedTargetDeg === 270 ? ' (90° + 180°)' : ''}
                    </span>
                  </span>
                  <div className="flex items-center gap-1">
                    {([0, 90, 180, 270] as const).map((deg) => (
                      <button
                        key={deg}
                        type="button"
                        onClick={() => {
                          setRot90Checked(deg === 90 || deg === 270);
                          setRot180Checked(deg === 180 || deg === 270);
                        }}
                        className={`px-2 py-0.5 text-[11px] font-mono rounded border cursor-pointer ${
                          computedTargetDeg === deg
                            ? 'bg-slate-900 text-white border-slate-900'
                            : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                        }`}
                      >
                        {deg}°
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <div>
                <div className="text-xs font-semibold text-slate-800 mb-2">Apply To</div>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setApplyScope('selected_ups')}
                    className={`px-3 py-2 text-xs font-medium rounded-md border text-left cursor-pointer transition-colors ${
                      applyScope === 'selected_ups'
                        ? 'border-blue-600 bg-blue-50 text-blue-900'
                        : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    <div className="font-semibold">
                      {dialogIndices.length > 1
                        ? `Selected (${dialogIndices.length} UPs)`
                        : `Only UP #${dialogPlacement.index}`}
                    </div>
                    <div className="text-[10px] text-slate-500">
                      {dialogIndices.length > 1
                        ? 'Rotate selected UPs in line'
                        : 'Rotate this single UP on sheet'}
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => setApplyScope('whole_keyline')}
                    className={`px-3 py-2 text-xs font-medium rounded-md border text-left cursor-pointer transition-colors ${
                      applyScope === 'whole_keyline'
                        ? 'border-blue-600 bg-blue-50 text-blue-900'
                        : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    <div className="font-semibold">All of Keyline</div>
                    <div className="text-[10px] text-slate-500">Rotate &amp; re-pack keyline</div>
                  </button>
                </div>
              </div>
            </div>

            <div className="px-4 py-3 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setDialogPlacement(null)}
                className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-md hover:bg-slate-100 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  const targetKeylineId =
                    dialogPlacement.keylineId ?? pageItems?.[0]?.id ?? keyline.id;
                  if (applyScope === 'selected_ups' && onRotatePlacements) {
                    onRotatePlacements(
                      dialogIndices.length > 0 ? dialogIndices : [dialogPlacement.index],
                      computedTargetDeg
                    );
                  } else if (applyScope === 'whole_keyline' && onRotateKeylinePart) {
                    onRotateKeylinePart(targetKeylineId, computedTargetDeg);
                  } else if (onRotatePlacements) {
                    onRotatePlacements(
                      dialogIndices.length > 0 ? dialogIndices : [dialogPlacement.index],
                      computedTargetDeg
                    );
                  }
                  setDialogPlacement(null);
                }}
                className="px-3.5 py-1.5 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-md cursor-pointer"
              >
                Apply {computedTargetDeg}° Rotation
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
};
