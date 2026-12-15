/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useEffect, useMemo, useRef, useState } from 'react';
import { Layers } from 'lucide-react';
import { BlueprintCanvas } from './components/BlueprintCanvas';
import { ComparisonTable } from './components/ComparisonTable';
import { Header } from './components/Header';
import { JobSpecPanel } from './components/JobSpecPanel';
import { KeylinePanel } from './components/KeylinePanel';
import { SheetSelectorPanel } from './components/SheetSelectorPanel';
import type {
  CutDivision,
  InterlockProfile,
  JobSpecData,
  KappaColor,
  MachineLimits,
  MarginConfig,
  MaterialGroup,
  PlacementItem,
  ProjectKeylineItem,
  SheetOrientationPolicy,
  SheetSpec,
} from './types/layout';
import {
  DEFAULT_ARTWORK_GAP_MM,
  DEFAULT_MACHINE_LIMITS,
  DEFAULT_MARGINS,
  applyDirectPlacementMoves,
  applyDirectPlacementRotations,
  evaluateMovedPlacementsAcrossSheets,
  formatInches,
  getPresetSheetsForMaterialGroup,
} from './utils/impositionEngine';
import { PRESET_KEYLINES } from './utils/keylineParser';
import { exportMultiPageLayoutPdf } from './utils/layoutFileExporter';
import { buildProjectLayoutPlan, getMaterialGroupLabel } from './utils/multiKeylinePacker';
import { computeInterlockProfile } from './utils/silhouetteNesting';

interface PageMovedLayout {
  sheetId: string;
  strategyIdx: number;
  placements: PlacementItem[];
  usedKeylineAreaMm2: number;
}

const STORAGE_CUSTOM_SHEETS_KEY = 'dieplan_custom_sheets_v1';

function loadInitialCustomSheets(): SheetSpec[] {
  try {
    const raw = localStorage.getItem(STORAGE_CUSTOM_SHEETS_KEY);
    if (raw) {
      const custom = JSON.parse(raw) as SheetSpec[];
      if (Array.isArray(custom)) {
        return custom.filter((s) => !s.isPreset);
      }
    }
  } catch {
    // Ignore storage errors
  }
  return [];
}

function getDefaultBoardLabel(group: MaterialGroup, kappaColor: KappaColor): string {
  if (group === 'cyber_xl') return '300 GSM CYBER XL';
  if (group === 'art_card') return '350 GSM ART CARD';
  if (group === 'partition') return 'PARTITION SEPARATION BOARD';
  if (kappaColor === 'grey_back') return '1.5 MM KAPPA GREY BACK';
  if (kappaColor === 'grey_grey') return '1.5 MM KAPPA GREY-GREY';
  return '1.5 MM KAPPA WHITE-GREY';
}

export default function App() {
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [projectItems, setProjectItems] = useState<ProjectKeylineItem[]>(() => [
    {
      id: `item-${PRESET_KEYLINES[0].id}`,
      keyline: PRESET_KEYLINES[0],
      materialGroup: 'cyber_xl',
      qtyPerSet: 1,
      enabled: true,
      baseRotationDeg: 0,
      rotationMode: 'auto',
    },
  ]);
  const [selectedItemId, setSelectedItemId] = useState<string>(`item-${PRESET_KEYLINES[0].id}`);
  const [combineSameMaterial, setCombineSameMaterial] = useState<boolean>(true);

  const [margins, setMargins] = useState<MarginConfig>(DEFAULT_MARGINS);
  const [gapMm, setGapMm] = useState<number>(DEFAULT_ARTWORK_GAP_MM);
  const [sheetOrientationPolicy, setSheetOrientationPolicy] =
    useState<SheetOrientationPolicy>('fixed');

  const [kappaColor, setKappaColor] = useState<KappaColor>('grey_back');
  const [cutDivision, setCutDivision] = useState<CutDivision>('auto');
  const [machineLimits, setMachineLimits] = useState<MachineLimits>(DEFAULT_MACHINE_LIMITS);
  const [interlockProfiles, setInterlockProfiles] = useState<
    Record<string, InterlockProfile | undefined>
  >({});

  const [customSheets, setCustomSheets] = useState<SheetSpec[]>(() => loadInitialCustomSheets());
  const [disabledSheetIds, setDisabledSheetIds] = useState<Record<string, boolean>>({});
  const [flippedSheetMap, setFlippedSheetMap] = useState<
    Record<string, { widthMm: number; heightMm: number }>
  >({});

  const [activePageId, setActivePageId] = useState<string>('');
  const [selectedSheetIdsByPage, setSelectedSheetIdsByPage] = useState<Record<string, string>>({});
  const [selectedStrategyIdxByPage, setSelectedStrategyIdxByPage] = useState<
    Record<string, number>
  >({});
  const [movedLayoutByPage, setMovedLayoutByPage] = useState<
    Record<string, PageMovedLayout>
  >({});
  const latestMovedRef = useRef<Record<string, PageMovedLayout>>({});

  const [jobSpec, setJobSpec] = useState<JobSpecData>(() => {
    const today = new Date().toLocaleDateString('en-GB').replace(/\//g, '.');
    return {
      date: today,
      customerName: '',
      jobName: PRESET_KEYLINES[0].name,
      cartonSize: 'AS PER KLD',
      cartonType: 'RTI',
      boardGsm: '300 GSM CYBER XL',
      fluteType: '-',
      noPly: '-',
      kraftGsm: '-',
      noOfColors: '4 COLOR',
      finish: 'MATT LAMINATION AND SPOT UV',
      punch: 'FRONT',
      machine: 'AUTO',
      stitchingPasting: 'SIDE PASTING',
      preparedBy: '',
      approvedBy: '',
    };
  });

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_CUSTOM_SHEETS_KEY, JSON.stringify(customSheets));
    } catch {
      // Ignore storage errors
    }
  }, [customSheets]);

  useEffect(() => {
    let cancelled = false;
    void Promise.all(
      projectItems.map(async (item) => {
        const profile = await computeInterlockProfile(item.keyline, gapMm);
        return [item.id, profile] as const;
      })
    ).then((entries) => {
      if (cancelled) return;
      const next: Record<string, InterlockProfile | undefined> = {};
      for (const [id, prof] of entries) {
        next[id] = prof;
      }
      setInterlockProfiles(next);
    });
    return () => {
      cancelled = true;
    };
  }, [projectItems, gapMm]);

  const activeItem = useMemo(
    () => projectItems.find((it) => it.id === selectedItemId) ?? projectItems[0],
    [projectItems, selectedItemId]
  );

  const sheetsByGroup = useMemo(() => {
    const groups: MaterialGroup[] = ['kappa', 'art_card', 'cyber_xl', 'partition'];
    const result = {} as Record<MaterialGroup, SheetSpec[]>;
    for (const g of groups) {
      const base = [...getPresetSheetsForMaterialGroup(g, kappaColor), ...customSheets];
      result[g] = base.map((s) => {
        const flipped = flippedSheetMap[s.id];
        const widthMm = flipped ? flipped.widthMm : s.widthMm;
        const heightMm = flipped ? flipped.heightMm : s.heightMm;
        const flippedName = flipped
          ? s.displayUnit === 'in'
            ? `${formatInches(widthMm)} × ${formatInches(heightMm)} in`
            : `${widthMm} × ${heightMm} mm`
          : s.name;
        return {
          ...s,
          widthMm,
          heightMm,
          name: flipped ? (s.isPreset ? flippedName : `${flippedName} (Custom)`) : s.name,
          enabled: disabledSheetIds[s.id] ? false : s.enabled,
        };
      });
    }
    return result;
  }, [kappaColor, customSheets, disabledSheetIds, flippedSheetMap]);

  const basePlannedPages = useMemo(
    () =>
      buildProjectLayoutPlan({
        items: projectItems,
        combineSameMaterial,
        kappaColor,
        customSheets,
        activeGroupOverrides: sheetsByGroup,
        margins,
        gapMm,
        rotationPolicy: 'auto',
        sheetOrientationPolicy,
        machineLimits,
        cutDivision,
        interlockProfiles,
      }),
    [
      projectItems,
      combineSameMaterial,
      kappaColor,
      customSheets,
      sheetsByGroup,
      margins,
      gapMm,
      sheetOrientationPolicy,
      machineLimits,
      cutDivision,
      interlockProfiles,
    ]
  );

  const plannedPages = useMemo(() => {
    if (Object.keys(movedLayoutByPage).length === 0) return basePlannedPages;
    return basePlannedPages.map((page) => {
      const moved = movedLayoutByPage[page.pageId];
      if (!moved || moved.placements.length === 0) return page;
      const evals = evaluateMovedPlacementsAcrossSheets(
        page.evaluations,
        moved.sheetId,
        moved.strategyIdx,
        moved.placements,
        moved.usedKeylineAreaMm2,
        margins,
        machineLimits
      );
      return { ...page, evaluations: evals };
    });
  }, [basePlannedPages, movedLayoutByPage, margins, machineLimits]);

  const activePage = useMemo(() => {
    if (plannedPages.length === 0) return null;
    return plannedPages.find((p) => p.pageId === activePageId) ?? plannedPages[0];
  }, [plannedPages, activePageId]);

  const activePageEvaluations = activePage?.evaluations ?? [];
  const selectedSheetIdForPage = activePage ? selectedSheetIdsByPage[activePage.pageId] ?? '' : '';
  const selectedStrategyIdxForPage = activePage
    ? selectedStrategyIdxByPage[activePage.pageId] ?? 0
    : 0;

  const activeEvaluation = useMemo(() => {
    if (activePageEvaluations.length === 0) return null;
    const matched = activePageEvaluations.find((ev) => ev.sheet.id === selectedSheetIdForPage);
    return matched ?? activePageEvaluations[0];
  }, [activePageEvaluations, selectedSheetIdForPage]);

  const { maxDragWidthMm, maxDragHeightMm } = useMemo(() => {
    const basePage = basePlannedPages.find((p) => p.pageId === activePage?.pageId);
    const evals = basePage?.evaluations ?? [];
    let maxW = 0;
    let maxH = 0;
    for (const ev of evals) {
      for (const st of ev.allLayouts) {
        if (st.effectiveSheetWidthMm > maxW) maxW = st.effectiveSheetWidthMm;
        if (st.effectiveSheetHeightMm > maxH) maxH = st.effectiveSheetHeightMm;
      }
    }
    return { maxDragWidthMm: maxW, maxDragHeightMm: maxH };
  }, [basePlannedPages, activePage?.pageId]);

  const commitBestBoardForPage = (pageId: string, moved: PageMovedLayout) => {
    const basePage = basePlannedPages.find((p) => p.pageId === pageId);
    if (!basePage) return;
    const evals = evaluateMovedPlacementsAcrossSheets(
      basePage.evaluations,
      moved.sheetId,
      moved.strategyIdx,
      moved.placements,
      moved.usedKeylineAreaMm2,
      margins,
      machineLimits
    );
    const bestEv = evals.find((e) => e.isOptimal) ?? evals.find((e) => e.fits);
    if (!bestEv) return;

    setSelectedSheetIdsByPage((prev) => ({
      ...prev,
      [pageId]: bestEv.sheet.id,
    }));
    setSelectedStrategyIdxByPage((prev) => ({
      ...prev,
      [pageId]: 0,
    }));

    if (bestEv.sheet.id !== moved.sheetId || moved.strategyIdx !== 0) {
      const rebased: PageMovedLayout = {
        sheetId: bestEv.sheet.id,
        strategyIdx: 0,
        placements: bestEv.bestLayout.placements,
        usedKeylineAreaMm2: moved.usedKeylineAreaMm2,
      };
      latestMovedRef.current = { ...latestMovedRef.current, [pageId]: rebased };
      setMovedLayoutByPage((prev) => ({
        ...prev,
        [pageId]: rebased,
      }));
    }
  };

  const optimalEvaluation = useMemo(
    () => activePageEvaluations.find((ev) => ev.isOptimal) ?? null,
    [activePageEvaluations]
  );

  const clearAllMovedLayouts = () => {
    latestMovedRef.current = {};
    setMovedLayoutByPage({});
  };

  const handleReplaceProjectItems = (items: ProjectKeylineItem[], selectId?: string) => {
    if (items.length === 0) return;
    setProjectItems(items);
    setSelectedItemId(selectId ?? items[0].id);
    setActivePageId('');
    setSelectedSheetIdsByPage({});
    setSelectedStrategyIdxByPage({});
    clearAllMovedLayouts();
    setJobSpec((prev) => ({
      ...prev,
      jobName:
        items.length > 1
          ? items.map((i) => i.keyline.name).slice(0, 2).join(' + ')
          : items[0].keyline.name,
      boardGsm: getDefaultBoardLabel(items[0].materialGroup, kappaColor),
      specOverrides: undefined,
    }));
  };

  const handleAddProjectItems = (items: ProjectKeylineItem[]) => {
    if (items.length === 0) return;
    setProjectItems((prev) => [...prev, ...items]);
    setSelectedItemId(items[0].id);
    setSelectedStrategyIdxByPage({});
  };

  const handleUpdateProjectItem = (id: string, patch: Partial<ProjectKeylineItem>) => {
    setProjectItems((prev) =>
      prev.map((it) => (it.id === id ? { ...it, ...patch } : it))
    );
    if (patch.materialGroup) {
      setJobSpec((prev) => ({
        ...prev,
        boardGsm: getDefaultBoardLabel(patch.materialGroup!, kappaColor),
      }));
    }
    if (
      patch.materialGroup !== undefined ||
      patch.baseRotationDeg !== undefined ||
      patch.rotationMode !== undefined ||
      patch.enabled !== undefined ||
      patch.qtyPerSet !== undefined ||
      patch.keyline !== undefined
    ) {
      setSelectedStrategyIdxByPage({});
      clearAllMovedLayouts();
    }
  };

  const handleBulkUpdateProjectItems = (
    updater: (items: ProjectKeylineItem[]) => ProjectKeylineItem[]
  ) => {
    setProjectItems((prev) => updater(prev));
    setSelectedStrategyIdxByPage({});
  };

  const handleRemoveProjectItem = (id: string) => {
    setProjectItems((prev) => {
      if (prev.length <= 1) return prev;
      const filtered = prev.filter((it) => it.id !== id);
      if (selectedItemId === id && filtered[0]) {
        setSelectedItemId(filtered[0].id);
      }
      if (filtered.every((it) => it.enabled === false) && filtered[0]) {
        return filtered.map((it, idx) => (idx === 0 ? { ...it, enabled: true } : it));
      }
      return filtered;
    });
  };

  const handleSelectItem = (id: string) => {
    setSelectedItemId(id);
    const found = projectItems.find((it) => it.id === id);
    if (found) {
      const pageForItem = plannedPages.find((p) => p.items.some((pi) => pi.id === id));
      if (pageForItem) {
        setActivePageId(pageForItem.pageId);
      }
    }
  };

  const displayedMaterialGroup: MaterialGroup =
    activePage?.materialGroup ?? activeItem.materialGroup;
  const displayedSheets = sheetsByGroup[displayedMaterialGroup] ?? [];

  const handleBoardTypeChange = (nextGroup: MaterialGroup) => {
    handleUpdateProjectItem(activeItem.id, { materialGroup: nextGroup });
    setActivePageId('');
  };

  const handleKappaColorChange = (nextColor: KappaColor) => {
    setKappaColor(nextColor);
    setJobSpec((prev) => ({
      ...prev,
      boardGsm: getDefaultBoardLabel('kappa', nextColor),
    }));
    setSelectedSheetIdsByPage({});
    setSelectedStrategyIdxByPage({});
  };

  const handleToggleSheet = (id: string) => {
    const isCustom = customSheets.some((c) => c.id === id);
    if (isCustom) {
      setCustomSheets((prev) =>
        prev.map((s) => (s.id === id ? { ...s, enabled: !s.enabled } : s))
      );
    } else {
      setDisabledSheetIds((prev) => ({ ...prev, [id]: !prev[id] }));
    }
  };

  const handleFlipSheet = (id: string) => {
    const target = displayedSheets.find((s) => s.id === id);
    if (!target) return;
    setFlippedSheetMap((prev) => ({
      ...prev,
      [id]: { widthMm: target.heightMm, heightMm: target.widthMm },
    }));
    setSelectedStrategyIdxByPage({});
  };

  const handleAddCustomSheet = (sheet: SheetSpec) => {
    setCustomSheets((prev) => [...prev, sheet]);
    if (activePage) {
      setSelectedSheetIdsByPage((prev) => ({ ...prev, [activePage.pageId]: sheet.id }));
      setSelectedStrategyIdxByPage((prev) => ({ ...prev, [activePage.pageId]: 0 }));
    }
  };

  const handleRemoveSheet = (id: string) => {
    setCustomSheets((prev) => prev.filter((s) => s.id !== id));
  };

  const handleExportAllPagesPdf = async () => {
    await exportMultiPageLayoutPdf(
      plannedPages,
      selectedSheetIdsByPage,
      selectedStrategyIdxByPage,
      margins,
      gapMm,
      jobSpec
    );
  };

  const pagePrimaryKeyline = activePage?.items[0]?.keyline ?? activeItem.keyline;

  return (
    <div id="top" className="min-h-screen flex flex-col bg-slate-50 text-slate-900">
      <Header onTriggerUpload={() => fileInputRef.current?.click()} />

      <main className="flex-1 max-w-[1440px] w-full mx-auto px-4 sm:px-6 py-5 space-y-5">
        <section
          aria-label="Optimal Imposition Summary"
          className="bg-white border border-slate-200 rounded-lg grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-slate-200"
        >
          <div className="px-4 py-3">
            <div className="text-xs font-medium text-slate-500">
              Recommended Sheet ({getMaterialGroupLabel(displayedMaterialGroup)})
            </div>
            {optimalEvaluation ? (
              <div className="mt-1 flex items-baseline gap-2 flex-wrap">
                <span className="text-lg font-bold text-slate-900 tracking-tight">
                  {optimalEvaluation.sheet.name}
                </span>
                <span className="text-xs font-mono text-emerald-700 font-semibold tabular-nums">
                  {optimalEvaluation.bestLayout.cutDivisionLabel}
                </span>
              </div>
            ) : (
              <div className="mt-1 text-base font-semibold text-red-700">
                No fitting sheet active
              </div>
            )}
          </div>

          <div className="px-4 py-3">
            <div className="text-xs font-medium text-slate-500">Optimal Sheet Yield</div>
            {optimalEvaluation ? (
              <div className="mt-1 flex items-baseline gap-2 flex-wrap">
                <span className="text-lg font-bold font-mono text-slate-900 tabular-nums">
                  {optimalEvaluation.bestLayout.isCombined
                    ? `Each ${optimalEvaluation.bestLayout.setsPerCut ?? 0} sets`
                    : `${optimalEvaluation.bestLayout.totalUps} ups`}
                </span>
                {optimalEvaluation.bestLayout.cutMultiplier > 1 && (
                  <span className="text-xs font-mono text-blue-700 font-semibold tabular-nums">
                    (
                    {optimalEvaluation.bestLayout.isCombined
                      ? `${optimalEvaluation.bestLayout.setsPerBoard ?? 0} sets`
                      : `${optimalEvaluation.bestLayout.totalBoardUps}`}{' '}
                    / full board)
                  </span>
                )}
              </div>
            ) : (
              <div className="mt-1 text-base font-mono text-slate-400 tabular-nums">0 ups</div>
            )}
          </div>

          <div className="px-4 py-3">
            <div className="text-xs font-medium text-slate-500">Minimum Paper Wastage</div>
            {optimalEvaluation ? (
              <div className="mt-1 flex items-baseline gap-2">
                <span className="text-lg font-bold font-mono text-emerald-700 tabular-nums">
                  {optimalEvaluation.bestLayout.wastagePercent.toFixed(1)}%
                </span>
                <span className="text-xs font-mono text-slate-600 tabular-nums">
                  ({(100 - optimalEvaluation.bestLayout.wastagePercent).toFixed(1)}% utilized)
                </span>
              </div>
            ) : (
              <div className="mt-1 text-base font-mono text-slate-400 tabular-nums">100.0%</div>
            )}
          </div>

          <div className="px-4 py-3">
            <div className="text-xs font-medium text-slate-500">
              {plannedPages.length > 1 ? 'Output Pages & Active Part' : 'Keyline End-to-End & Gaps'}
            </div>
            <div className="mt-1 flex items-baseline gap-2 flex-wrap">
              <span className="text-lg font-bold font-mono text-slate-900 tabular-nums">
                {plannedPages.length > 1
                  ? `${plannedPages.length} Pages`
                  : `${pagePrimaryKeyline.widthMm} × ${pagePrimaryKeyline.heightMm} mm`}
              </span>
              <span className="text-xs font-mono text-amber-800 tabular-nums">
                {plannedPages.length > 1
                  ? `${projectItems.filter((it) => it.enabled !== false).length}/${projectItems.length} active · ${gapMm}mm gap`
                  : `L${margins.leftMm}/R${margins.rightMm}/T${margins.topMm}/B${margins.bottomMm} · ${gapMm}mm gap`}
              </span>
            </div>
          </div>
        </section>

        <div className="grid grid-cols-1 lg:grid-cols-[360px_1fr] gap-5 items-start">
          <aside className="no-print space-y-5">
            <KeylinePanel
              projectItems={projectItems}
              selectedItemId={activeItem.id}
              onSelectItem={handleSelectItem}
              onReplaceProjectItems={handleReplaceProjectItems}
              onAddProjectItems={handleAddProjectItems}
              onUpdateProjectItem={handleUpdateProjectItem}
              onBulkUpdateProjectItems={handleBulkUpdateProjectItems}
              onRemoveProjectItem={handleRemoveProjectItem}
              combineSameMaterial={combineSameMaterial}
              onChangeCombineSameMaterial={(c) => {
                setCombineSameMaterial(c);
                setActivePageId('');
                setSelectedStrategyIdxByPage({});
                clearAllMovedLayouts();
              }}
              defaultMaterialGroup={displayedMaterialGroup}
              margins={margins}
              onChangeMargins={(m) => {
                setMargins(m);
                clearAllMovedLayouts();
              }}
              gapMm={gapMm}
              onChangeGapMm={(g) => {
                setGapMm(g);
                clearAllMovedLayouts();
              }}
              sheetOrientationPolicy={sheetOrientationPolicy}
              onChangeSheetOrientationPolicy={(s) => {
                setSheetOrientationPolicy(s);
                setSelectedStrategyIdxByPage({});
                clearAllMovedLayouts();
              }}
              fileInputRef={fileInputRef}
            />

            <SheetSelectorPanel
              boardType={displayedMaterialGroup}
              onChangeBoardType={handleBoardTypeChange}
              kappaColor={kappaColor}
              onChangeKappaColor={handleKappaColorChange}
              cutDivision={cutDivision}
              onChangeCutDivision={(d) => {
                setCutDivision(d);
                setSelectedStrategyIdxByPage({});
                clearAllMovedLayouts();
              }}
              machineLimits={machineLimits}
              onChangeMachineLimits={setMachineLimits}
              sheets={displayedSheets}
              onToggleSheet={handleToggleSheet}
              onFlipSheet={handleFlipSheet}
              onAddCustomSheet={handleAddCustomSheet}
              onRemoveSheet={handleRemoveSheet}
            />
          </aside>

          <div className="min-w-0 space-y-5">
            {activePage && (
              <section
                aria-label="Layout Output Pages"
                className="bg-white border border-slate-200 rounded-lg px-4 py-3 space-y-2"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs font-semibold text-slate-900">
                    <Layers className="w-4 h-4 text-blue-700" />
                    <span>Output Layout Pages ({plannedPages.length})</span>
                  </div>
                  <div
                    className="flex items-center gap-1.5 flex-wrap"
                    role="tablist"
                    aria-label="Layout output pages"
                  >
                    {plannedPages.map((p) => {
                      const isCurrent = p.pageId === activePage.pageId;
                      return (
                        <button
                          key={p.pageId}
                          type="button"
                          role="tab"
                          aria-selected={isCurrent}
                          onClick={() => {
                            setActivePageId(p.pageId);
                            if (p.items[0]) {
                              setSelectedItemId(p.items[0].id);
                            }
                          }}
                          className={`px-2.5 py-1.5 text-xs font-medium rounded-md border transition-colors whitespace-nowrap cursor-pointer ${
                            isCurrent
                              ? 'bg-slate-900 text-white border-slate-900'
                              : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                          }`}
                        >
                          Page {p.pageNumber}: {getMaterialGroupLabel(p.materialGroup)}
                          {p.isCombined ? ' (Combined)' : ''}
                        </button>
                      );
                    })}
                  </div>
                </div>
                <p className="text-xs text-slate-600">{activePage.combinationNote}</p>
              </section>
            )}

            <BlueprintCanvas
              evaluation={activeEvaluation}
              selectedStrategyIndex={selectedStrategyIdxForPage}
              onSelectStrategyIndex={(idx) => {
                if (!activePage) return;
                setSelectedStrategyIdxByPage((prev) => ({
                  ...prev,
                  [activePage.pageId]: idx,
                }));
              }}
              keyline={pagePrimaryKeyline}
              pageItems={activePage?.items}
              materialGroup={activePage?.materialGroup}
              pageTitle={activePage?.title}
              totalPages={plannedPages.length}
              onExportAllPagesPdf={handleExportAllPagesPdf}
              margins={margins}
              gapMm={gapMm}
              jobSpec={jobSpec}
              onSelectKeylinePart={(id) => {
                if (projectItems.some((it) => it.id === id)) {
                  setSelectedItemId(id);
                }
              }}
              maxDragWidthMm={maxDragWidthMm}
              maxDragHeightMm={maxDragHeightMm}
              onRotatePlacements={(placementIndices, rotationDeg) => {
                if (!activePage || !activeEvaluation || placementIndices.length === 0) return;
                const pageId = activePage.pageId;
                const currentStrat =
                  activeEvaluation.allLayouts[selectedStrategyIdxForPage] ??
                  activeEvaluation.bestLayout;
                const prevMoved = latestMovedRef.current[pageId] ?? movedLayoutByPage[pageId];
                const sourcePlacements = prevMoved?.placements ?? currentStrat.placements;
                const usedArea =
                  prevMoved?.usedKeylineAreaMm2 ?? currentStrat.usedKeylineAreaMm2;
                const limitBounds = {
                  widthMm: Math.max(currentStrat.effectiveSheetWidthMm, maxDragWidthMm),
                  heightMm: Math.max(currentStrat.effectiveSheetHeightMm, maxDragHeightMm),
                };
                const nextPlacements = applyDirectPlacementRotations(
                  sourcePlacements,
                  placementIndices,
                  rotationDeg,
                  limitBounds
                );
                const nextMoved: PageMovedLayout = {
                  sheetId: prevMoved?.sheetId ?? activeEvaluation.sheet.id,
                  strategyIdx: prevMoved?.strategyIdx ?? selectedStrategyIdxForPage,
                  placements: nextPlacements,
                  usedKeylineAreaMm2: usedArea,
                };
                latestMovedRef.current = { ...latestMovedRef.current, [pageId]: nextMoved };
                setMovedLayoutByPage((prev) => ({ ...prev, [pageId]: nextMoved }));
                commitBestBoardForPage(pageId, nextMoved);
              }}
              onMovePlacements={(updates, commit) => {
                if (!activePage || !activeEvaluation || updates.length === 0) return;
                const pageId = activePage.pageId;
                const currentStrat =
                  activeEvaluation.allLayouts[selectedStrategyIdxForPage] ??
                  activeEvaluation.bestLayout;
                const prevMoved = latestMovedRef.current[pageId] ?? movedLayoutByPage[pageId];
                const sourcePlacements = prevMoved?.placements ?? currentStrat.placements;
                const usedArea =
                  prevMoved?.usedKeylineAreaMm2 ?? currentStrat.usedKeylineAreaMm2;
                const limitBounds = {
                  widthMm: Math.max(currentStrat.effectiveSheetWidthMm, maxDragWidthMm),
                  heightMm: Math.max(currentStrat.effectiveSheetHeightMm, maxDragHeightMm),
                };
                const nextPlacements = applyDirectPlacementMoves(
                  sourcePlacements,
                  updates,
                  limitBounds
                );
                const nextMoved: PageMovedLayout = {
                  sheetId: prevMoved?.sheetId ?? activeEvaluation.sheet.id,
                  strategyIdx: prevMoved?.strategyIdx ?? selectedStrategyIdxForPage,
                  placements: nextPlacements,
                  usedKeylineAreaMm2: usedArea,
                };
                latestMovedRef.current = { ...latestMovedRef.current, [pageId]: nextMoved };
                setMovedLayoutByPage((prev) => ({ ...prev, [pageId]: nextMoved }));
                if (commit) {
                  commitBestBoardForPage(pageId, nextMoved);
                }
              }}
              onCommitMove={() => {
                if (!activePage) return;
                const moved =
                  latestMovedRef.current[activePage.pageId] ??
                  movedLayoutByPage[activePage.pageId];
                if (moved) {
                  commitBestBoardForPage(activePage.pageId, moved);
                }
              }}
              onRotateKeylinePart={(keylineItemId, rotationDeg) => {
                handleUpdateProjectItem(keylineItemId, {
                  baseRotationDeg: rotationDeg,
                  rotationMode: 'fixed',
                });
                if (activePage) {
                  const nextRef = { ...latestMovedRef.current };
                  delete nextRef[activePage.pageId];
                  latestMovedRef.current = nextRef;
                  setMovedLayoutByPage((prev) => {
                    const next = { ...prev };
                    delete next[activePage.pageId];
                    return next;
                  });
                }
              }}
              hasPlacementOverrides={Boolean(activePage && movedLayoutByPage[activePage.pageId])}
              onClearPlacementOverrides={() => {
                if (!activePage) return;
                const pageId = activePage.pageId;
                const nextRef = { ...latestMovedRef.current };
                delete nextRef[pageId];
                latestMovedRef.current = nextRef;
                setMovedLayoutByPage((prev) => {
                  const next = { ...prev };
                  delete next[pageId];
                  return next;
                });
                setSelectedSheetIdsByPage((prev) => {
                  const next = { ...prev };
                  delete next[pageId];
                  return next;
                });
                setSelectedStrategyIdxByPage((prev) => ({ ...prev, [pageId]: 0 }));
              }}
            />

            <ComparisonTable
              evaluations={activePageEvaluations}
              selectedSheetId={activeEvaluation?.sheet.id ?? ''}
              onSelectSheet={(sheetId) => {
                if (!activePage) return;
                const pageId = activePage.pageId;
                const prevMoved = latestMovedRef.current[pageId] ?? movedLayoutByPage[pageId];
                const clickedEv = activePageEvaluations.find((e) => e.sheet.id === sheetId);
                if (prevMoved && clickedEv?.fits) {
                  const rebased: PageMovedLayout = {
                    sheetId,
                    strategyIdx: 0,
                    placements: clickedEv.bestLayout.placements,
                    usedKeylineAreaMm2: prevMoved.usedKeylineAreaMm2,
                  };
                  latestMovedRef.current = { ...latestMovedRef.current, [pageId]: rebased };
                  setMovedLayoutByPage((prev) => ({ ...prev, [pageId]: rebased }));
                }
                setSelectedSheetIdsByPage((prev) => ({
                  ...prev,
                  [pageId]: sheetId,
                }));
                setSelectedStrategyIdxByPage((prev) => ({
                  ...prev,
                  [pageId]: 0,
                }));
              }}
            />

            <JobSpecPanel
              jobSpec={jobSpec}
              onChangeJobSpec={setJobSpec}
              evaluation={activeEvaluation}
              selectedStrategyIndex={selectedStrategyIdxForPage}
              keyline={pagePrimaryKeyline}
              pageItems={activePage?.items}
              materialGroup={activePage?.materialGroup}
              pageTitle={activePage?.title}
              totalPages={plannedPages.length}
              onExportAllPagesPdf={handleExportAllPagesPdf}
              margins={margins}
              gapMm={gapMm}
            />
          </div>
        </div>
      </main>
    </div>
  );
}
