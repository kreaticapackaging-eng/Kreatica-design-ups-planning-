import type {
  CutDivision,
  InterlockProfile,
  KappaColor,
  LayoutStrategyResult,
  MachineLimits,
  MarginConfig,
  MaterialGroup,
  OffcutZone,
  PlacementItem,
  PlannedLayoutPage,
  ProjectKeylineItem,
  RotationDeg,
  RotationPolicy,
  SheetEvaluation,
  SheetOrientationPolicy,
  SheetSpec,
} from '../types/layout';
import {
  DEFAULT_MACHINE_LIMITS,
  checkMachineFit,
  evaluateSheets,
  formatInches,
  getPresetSheetsForMaterialGroup,
  getSubCutOptions,
  resolveKeylineRotationConfig,
} from './impositionEngine';

const EPS = 1e-5;

interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

interface PackPieceInput {
  keylineId: string;
  name: string;
  widthMm: number;
  heightMm: number;
  allowRotate: boolean;
  allowedAngles?: RotationDeg[];
  alternate180?: boolean;
  qty: number;
}

interface ExpandedPiece {
  keylineId: string;
  name: string;
  widthMm: number;
  heightMm: number;
  angle0?: RotationDeg;
  angle90?: RotationDeg;
  prefer90First: boolean;
  alternate180: boolean;
  area: number;
  maxDim: number;
}

export function packRectanglesMaxRects(
  usableW: number,
  usableH: number,
  gapMm: number,
  pieces: PackPieceInput[]
): PlacementItem[] | null {
  if (usableW <= 0 || usableH <= 0) return null;
  const g = Math.max(0, gapMm);
  const binW = usableW + g;
  const binH = usableH + g;

  const expanded: ExpandedPiece[] = [];
  for (const p of pieces) {
    const angles: RotationDeg[] =
      p.allowedAngles && p.allowedAngles.length > 0
        ? p.allowedAngles
        : p.allowRotate
        ? [0, 90]
        : [0];
    const angle0 = angles.find((a) => a === 0 || a === 180);
    const angle90 = angles.find((a) => a === 90 || a === 270);
    const prefer90First = angles[0] === 90 || angles[0] === 270;
    const has180Alternate =
      Boolean(p.alternate180) &&
      ((angles.includes(0) && angles.includes(180)) ||
        (angles.includes(90) && angles.includes(270)));

    for (let i = 0; i < p.qty; i++) {
      expanded.push({
        keylineId: p.keylineId,
        name: p.name,
        widthMm: p.widthMm,
        heightMm: p.heightMm,
        angle0,
        angle90,
        prefer90First,
        alternate180: has180Alternate,
        area: p.widthMm * p.heightMm,
        maxDim: Math.max(p.widthMm, p.heightMm),
      });
    }
  }

  if (expanded.length === 0) return [];

  const orderings: ExpandedPiece[][] = [
    [...expanded].sort((a, b) => b.maxDim - a.maxDim || b.area - a.area),
    [...expanded].sort((a, b) => b.area - a.area || b.maxDim - a.maxDim),
  ];

  for (const ordered of orderings) {
    for (const heuristic of ['bssf', 'baf', 'blsf'] as const) {
      const result = runMaxRectsPass(binW, binH, g, ordered, heuristic);
      if (result) return result;
    }
  }

  return null;
}

function runMaxRectsPass(
  binW: number,
  binH: number,
  gapMm: number,
  pieces: ExpandedPiece[],
  heuristic: 'bssf' | 'baf' | 'blsf'
): PlacementItem[] | null {
  let freeRects: Rect[] = [{ x: 0, y: 0, w: binW, h: binH }];
  const placed: PlacementItem[] = [];
  const occCounter = new Map<string, number>();

  for (let i = 0; i < pieces.length; i++) {
    const piece = pieces[i];
    const reqW0 = piece.widthMm + gapMm;
    const reqH0 = piece.heightMm + gapMm;
    const reqW90 = piece.heightMm + gapMm;
    const reqH90 = piece.widthMm + gapMm;

    const best: {
      score1: number;
      score2: number;
      node: Rect | null;
      rotated: boolean;
    } = {
      score1: Infinity,
      score2: Infinity,
      node: null,
      rotated: false,
    };

    const tryCandidate = (
      fr: Rect,
      reqW: number,
      reqH: number,
      is90: boolean
    ) => {
      if (fr.w + EPS < reqW || fr.h + EPS < reqH) return;
      const leftoverH = Math.abs(fr.w - reqW);
      const leftoverV = Math.abs(fr.h - reqH);
      const shortSide = Math.min(leftoverH, leftoverV);
      const longSide = Math.max(leftoverH, leftoverV);
      const areaFit = fr.w * fr.h - reqW * reqH;
      const s1 = heuristic === 'bssf' ? shortSide : heuristic === 'blsf' ? longSide : areaFit;
      const s2 = heuristic === 'bssf' ? longSide : shortSide;
      if (s1 < best.score1 - EPS || (Math.abs(s1 - best.score1) <= EPS && s2 < best.score2)) {
        best.score1 = s1;
        best.score2 = s2;
        best.node = { x: fr.x, y: fr.y, w: reqW, h: reqH };
        best.rotated = is90;
      }
    };

    for (const fr of freeRects) {
      if (piece.prefer90First) {
        if (piece.angle90 !== undefined) {
          tryCandidate(fr, reqW90, reqH90, true);
        }
        if (
          piece.angle0 !== undefined &&
          (piece.angle90 === undefined || Math.abs(piece.widthMm - piece.heightMm) > 0.1)
        ) {
          tryCandidate(fr, reqW0, reqH0, false);
        }
      } else {
        if (piece.angle0 !== undefined) {
          tryCandidate(fr, reqW0, reqH0, false);
        }
        if (
          piece.angle90 !== undefined &&
          (piece.angle0 === undefined || Math.abs(piece.widthMm - piece.heightMm) > 0.1)
        ) {
          tryCandidate(fr, reqW90, reqH90, true);
        }
      }
    }

    const chosenNode = best.node;
    if (!chosenNode) {
      return null;
    }

    const bestRotated = best.rotated;
    const actualW = bestRotated ? piece.heightMm : piece.widthMm;
    const actualH = bestRotated ? piece.widthMm : piece.heightMm;

    const baseAngle: RotationDeg = bestRotated
      ? (piece.angle90 ?? 90)
      : (piece.angle0 ?? 0);
    const occIdx = occCounter.get(piece.keylineId) ?? 0;
    occCounter.set(piece.keylineId, occIdx + 1);
    const placedDeg: RotationDeg =
      piece.alternate180 && occIdx % 2 === 1
        ? (((baseAngle + 180) % 360) as RotationDeg)
        : baseAngle;

    placed.push({
      index: i + 1,
      xMm: chosenNode.x,
      yMm: chosenNode.y,
      widthMm: actualW,
      heightMm: actualH,
      rotated: bestRotated,
      rotationDeg: placedDeg,
      keylineId: piece.keylineId,
      partLabel: piece.name,
    });

    const nextFree: Rect[] = [];
    for (const fr of freeRects) {
      if (!intersects(fr, chosenNode)) {
        nextFree.push(fr);
        continue;
      }
      if (chosenNode.x > fr.x + EPS) {
        nextFree.push({ x: fr.x, y: fr.y, w: chosenNode.x - fr.x, h: fr.h });
      }
      if (chosenNode.x + chosenNode.w < fr.x + fr.w - EPS) {
        nextFree.push({
          x: chosenNode.x + chosenNode.w,
          y: fr.y,
          w: fr.x + fr.w - (chosenNode.x + chosenNode.w),
          h: fr.h,
        });
      }
      if (chosenNode.y > fr.y + EPS) {
        nextFree.push({ x: fr.x, y: fr.y, w: fr.w, h: chosenNode.y - fr.y });
      }
      if (chosenNode.y + chosenNode.h < fr.y + fr.h - EPS) {
        nextFree.push({
          x: fr.x,
          y: chosenNode.y + chosenNode.h,
          w: fr.w,
          h: fr.y + fr.h - (chosenNode.y + chosenNode.h),
        });
      }
    }

    freeRects = pruneFreeRects(nextFree);
  }

  return placed;
}

function intersects(a: Rect, b: Rect): boolean {
  return (
    a.x < b.x + b.w - EPS &&
    a.x + a.w > b.x + EPS &&
    a.y < b.y + b.h - EPS &&
    a.y + a.h > b.y + EPS
  );
}

function pruneFreeRects(rects: Rect[]): Rect[] {
  const out: Rect[] = [];
  for (let i = 0; i < rects.length; i++) {
    const a = rects[i];
    if (a.w <= EPS || a.h <= EPS) continue;
    let contained = false;
    for (let j = 0; j < rects.length; j++) {
      if (i === j) continue;
      const b = rects[j];
      if (
        a.x >= b.x - EPS &&
        a.y >= b.y - EPS &&
        a.x + a.w <= b.x + b.w + EPS &&
        a.y + a.h <= b.y + b.h + EPS
      ) {
        if (
          j < i ||
          Math.abs(a.w - b.w) > EPS ||
          Math.abs(a.h - b.h) > EPS ||
          Math.abs(a.x - b.x) > EPS ||
          Math.abs(a.y - b.y) > EPS
        ) {
          contained = true;
          break;
        }
      }
    }
    if (!contained) out.push(a);
  }
  return out;
}

function packMaxBalancedSets(
  items: ProjectKeylineItem[],
  usableW: number,
  usableH: number,
  gapMm: number,
  rotationPolicy: RotationPolicy
): { sets: number; placements: PlacementItem[] } {
  const totalSetArea = items.reduce(
    (sum, it) => sum + it.qtyPerSet * Math.max(1, it.keyline.widthMm) * Math.max(1, it.keyline.heightMm),
    0
  );
  if (totalSetArea <= 0 || usableW <= 0 || usableH <= 0) {
    return { sets: 0, placements: [] };
  }

  const theoreticalMax = Math.max(1, Math.min(80, Math.floor((usableW * usableH) / totalSetArea) + 1));

  const trySets = (n: number): PlacementItem[] | null => {
    const inputs: PackPieceInput[] = items.map((it) => {
      const resolved = resolveKeylineRotationConfig(
        it.baseRotationDeg ?? 0,
        it.rotationMode ?? 'auto',
        rotationPolicy
      );
      return {
        keylineId: it.id,
        name: it.keyline.name,
        widthMm: Math.max(0.5, it.keyline.widthMm),
        heightMm: Math.max(0.5, it.keyline.heightMm),
        allowRotate:
          resolved.allowedAngles.some((a) => a === 90 || a === 270) &&
          resolved.allowedAngles.some((a) => a === 0 || a === 180),
        allowedAngles: resolved.allowedAngles,
        alternate180: resolved.allowInterlock180,
        qty: n * Math.max(1, it.qtyPerSet),
      };
    });
    return packRectanglesMaxRects(usableW, usableH, gapMm, inputs);
  };

  const oneSet = trySets(1);
  if (!oneSet) {
    return { sets: 0, placements: [] };
  }

  let lo = 1;
  let hi = theoreticalMax;
  let bestSets = 1;
  let bestPlacements = oneSet;

  while (lo <= hi) {
    const mid = Math.floor((lo + hi) / 2);
    if (mid === 1) {
      lo = 2;
      continue;
    }
    const candidate = trySets(mid);
    if (candidate) {
      bestSets = mid;
      bestPlacements = candidate;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }

  return { sets: bestSets, placements: bestPlacements };
}

function buildCombinedStrategyResult(
  items: ProjectKeylineItem[],
  setsPerCut: number,
  rawPlacements: PlacementItem[],
  strategyName: string,
  sheetRotated: boolean,
  cutDivisionLabel: LayoutStrategyResult['cutDivisionLabel'],
  cutMultiplier: number,
  fullSheetW: number,
  fullSheetH: number,
  sheetW: number,
  sheetH: number,
  margins: MarginConfig,
  usableW: number,
  usableH: number
): LayoutStrategyResult {
  let rawMinL = Infinity;
  let rawMinT = Infinity;
  let rawMaxR = -Infinity;
  let rawMaxB = -Infinity;
  for (const p of rawPlacements) {
    if (p.xMm < rawMinL) rawMinL = p.xMm;
    if (p.yMm < rawMinT) rawMinT = p.yMm;
    if (p.xMm + p.widthMm > rawMaxR) rawMaxR = p.xMm + p.widthMm;
    if (p.yMm + p.heightMm > rawMaxB) rawMaxB = p.yMm + p.heightMm;
  }
  const spanW = rawPlacements.length > 0 ? rawMaxR - rawMinL : 0;
  const spanH = rawPlacements.length > 0 ? rawMaxB - rawMinT : 0;
  const startOffsetX =
    rawPlacements.length > 0
      ? margins.leftMm + Math.max(0, (usableW - spanW) / 2) - rawMinL
      : margins.leftMm;
  const startOffsetY =
    rawPlacements.length > 0
      ? margins.topMm + Math.max(0, (usableH - spanH) / 2) - rawMinT
      : margins.topMm;

  const placements: PlacementItem[] = rawPlacements.map((p, idx) => ({
    ...p,
    index: idx + 1,
    xMm: +(p.xMm + startOffsetX).toFixed(2),
    yMm: +(p.yMm + startOffsetY).toFixed(2),
  }));

  const totalUps = placements.length;
  const totalBoardUps = totalUps * cutMultiplier;
  const setsPerBoard = setsPerCut * cutMultiplier;

  const partCounts = items.map((it) => ({
    keylineId: it.id,
    name: it.keyline.name,
    countPerCut: setsPerCut * Math.max(1, it.qtyPerSet),
  }));

  const sheetAreaMm2 = sheetW * sheetH;
  const usableAreaMm2 = usableW * usableH;
  const usedKeylineAreaMm2 = Math.min(
    usableAreaMm2,
    placements.reduce((sum, p) => sum + p.widthMm * p.heightMm, 0)
  );

  const wastagePercent =
    sheetAreaMm2 > 0 ? Math.max(0, (1 - usedKeylineAreaMm2 / sheetAreaMm2) * 100) : 100;
  const usableWastagePercent =
    usableAreaMm2 > 0 ? Math.max(0, (1 - usedKeylineAreaMm2 / usableAreaMm2) * 100) : 100;
  const marginWastePercent =
    sheetAreaMm2 > 0 ? Math.max(0, ((sheetAreaMm2 - usableAreaMm2) / sheetAreaMm2) * 100) : 0;

  let minLeft = Infinity;
  let minTop = Infinity;
  let maxRight = -Infinity;
  let maxBottom = -Infinity;
  const offcuts: OffcutZone[] = [];

  if (totalUps > 0) {
    for (const p of placements) {
      if (p.xMm < minLeft) minLeft = p.xMm;
      if (p.yMm < minTop) minTop = p.yMm;
      if (p.xMm + p.widthMm > maxRight) maxRight = p.xMm + p.widthMm;
      if (p.yMm + p.heightMm > maxBottom) maxBottom = p.yMm + p.heightMm;
    }
    const leftRemW = minLeft - margins.leftMm;
    const rightRemW = margins.leftMm + usableW - maxRight;
    const topRemH = minTop - margins.topMm;
    const bottomRemH = margins.topMm + usableH - maxBottom;
    if (leftRemW >= 1) {
      offcuts.push({
        xMm: margins.leftMm,
        yMm: margins.topMm,
        widthMm: leftRemW,
        heightMm: usableH,
        label: `${leftRemW.toFixed(1)} × ${usableH.toFixed(1)} mm`,
      });
    }
    if (rightRemW >= 1) {
      offcuts.push({
        xMm: maxRight,
        yMm: margins.topMm,
        widthMm: rightRemW,
        heightMm: usableH,
        label: `${rightRemW.toFixed(1)} × ${usableH.toFixed(1)} mm`,
      });
    }
    if (topRemH >= 1) {
      offcuts.push({
        xMm: minLeft,
        yMm: margins.topMm,
        widthMm: Math.max(1, maxRight - minLeft),
        heightMm: topRemH,
        label: `${Math.max(1, maxRight - minLeft).toFixed(1)} × ${topRemH.toFixed(1)} mm`,
      });
    }
    if (bottomRemH >= 1) {
      offcuts.push({
        xMm: minLeft,
        yMm: maxBottom,
        widthMm: Math.max(1, maxRight - minLeft),
        heightMm: bottomRemH,
        label: `${Math.max(1, maxRight - minLeft).toFixed(1)} × ${bottomRemH.toFixed(1)} mm`,
      });
    }
  } else if (usableW > 0 && usableH > 0) {
    offcuts.push({
      xMm: margins.leftMm,
      yMm: margins.topMm,
      widthMm: usableW,
      heightMm: usableH,
      label: `Combined set does not fit (${usableW.toFixed(1)} × ${usableH.toFixed(1)} mm usable)`,
    });
  }

  const cutToCutWidthMm = totalUps > 0 ? +(maxRight - minLeft).toFixed(1) : 0;
  const cutToCutHeightMm = totalUps > 0 ? +(maxBottom - minTop).toFixed(1) : 0;
  const boardCuttingWidthMm =
    totalUps > 0
      ? +Math.min(sheetW, cutToCutWidthMm + margins.leftMm + margins.rightMm).toFixed(1)
      : +sheetW.toFixed(1);
  const boardCuttingHeightMm =
    totalUps > 0
      ? +Math.min(sheetH, cutToCutHeightMm + margins.topMm + margins.bottomMm).toFixed(1)
      : +sheetH.toFixed(1);

  return {
    strategyName,
    sheetRotated,
    cutDivisionLabel,
    cutMultiplier,
    fullSheetWidthMm: fullSheetW,
    fullSheetHeightMm: fullSheetH,
    effectiveSheetWidthMm: sheetW,
    effectiveSheetHeightMm: sheetH,
    usableWidthMm: usableW,
    usableHeightMm: usableH,
    totalUps,
    totalBoardUps,
    colsPrimary: setsPerCut,
    rowsPrimary: items.length,
    upsPrimary: totalUps,
    upsSecondary: 0,
    placements,
    offcuts,
    cutToCutWidthMm,
    cutToCutHeightMm,
    boardCuttingWidthMm,
    boardCuttingHeightMm,
    isInterlocked: false,
    isCombined: true,
    setsPerCut,
    setsPerBoard,
    partCounts,
    sheetAreaMm2,
    usableAreaMm2,
    usedKeylineAreaMm2,
    wastagePercent,
    usableWastagePercent,
    marginWastePercent,
  };
}

export function evaluateCombinedMaterialGroup(
  items: ProjectKeylineItem[],
  sheets: SheetSpec[],
  margins: MarginConfig,
  gapMm: number,
  rotationPolicy: RotationPolicy,
  sheetOrientationPolicy: SheetOrientationPolicy,
  machineLimits: MachineLimits = DEFAULT_MACHINE_LIMITS,
  cutDivision: CutDivision = 'auto'
): SheetEvaluation[] {
  const activeSheets = sheets.filter((s) => s.enabled);

  const evaluations: SheetEvaluation[] = activeSheets.map((sheet) => {
    const subCuts = getSubCutOptions(sheet.widthMm, sheet.heightMm, cutDivision);
    const candidates: LayoutStrategyResult[] = [];

    for (const sub of subCuts) {
      const subMachine = checkMachineFit(sub.w, sub.h, machineLimits);
      if (cutDivision === 'auto' && sub.multiplier > 1 && subMachine.status !== 'fits') {
        continue;
      }

      const evalOrient = (w: number, h: number, sheetRotated: boolean) => {
        const usableW = Math.max(0, w - margins.leftMm - margins.rightMm);
        const usableH = Math.max(0, h - margins.topMm - margins.bottomMm);
        const packed = packMaxBalancedSets(items, usableW, usableH, gapMm, rotationPolicy);
        candidates.push(
          buildCombinedStrategyResult(
            items,
            packed.sets,
            packed.placements,
            `Combined Set (Each ${packed.sets} sets · ${gapMm}mm gap)`,
            sheetRotated,
            sub.label,
            sub.multiplier,
            sheet.widthMm,
            sheet.heightMm,
            w,
            h,
            margins,
            usableW,
            usableH
          )
        );
      };

      evalOrient(sub.w, sub.h, false);
      if (sheetOrientationPolicy === 'auto' && Math.abs(sub.w - sub.h) > 0.5) {
        evalOrient(sub.h, sub.w, true);
      }
    }

    if (candidates.length === 0) {
      const usableW = Math.max(0, sheet.widthMm - margins.leftMm - margins.rightMm);
      const usableH = Math.max(0, sheet.heightMm - margins.topMm - margins.bottomMm);
      const packed = packMaxBalancedSets(items, usableW, usableH, gapMm, rotationPolicy);
      candidates.push(
        buildCombinedStrategyResult(
          items,
          packed.sets,
          packed.placements,
          `Combined Set (Each ${packed.sets} sets · ${gapMm}mm gap)`,
          false,
          '1/1 Full',
          1,
          sheet.widthMm,
          sheet.heightMm,
          sheet.widthMm,
          sheet.heightMm,
          margins,
          usableW,
          usableH
        )
      );
    }

    candidates.sort((a, b) => {
      const aFitsMach =
        checkMachineFit(a.effectiveSheetWidthMm, a.effectiveSheetHeightMm, machineLimits)
          .status === 'fits' && a.totalUps > 0;
      const bFitsMach =
        checkMachineFit(b.effectiveSheetWidthMm, b.effectiveSheetHeightMm, machineLimits)
          .status === 'fits' && b.totalUps > 0;
      if (aFitsMach !== bFitsMach) return aFitsMach ? -1 : 1;

      const aSets = a.setsPerBoard ?? 0;
      const bSets = b.setsPerBoard ?? 0;
      if (bSets !== aSets) return bSets - aSets;
      if (a.cutMultiplier !== b.cutMultiplier) return a.cutMultiplier - b.cutMultiplier;
      return a.wastagePercent - b.wastagePercent;
    });

    const bestLayout = candidates[0];
    const machineCheck = checkMachineFit(
      bestLayout.effectiveSheetWidthMm,
      bestLayout.effectiveSheetHeightMm,
      machineLimits
    );

    return {
      sheet,
      bestLayout,
      allLayouts: candidates,
      rank: 0,
      isOptimal: false,
      fits: (bestLayout.setsPerCut ?? 0) >= 1 && bestLayout.totalUps > 0,
      machineStatus: machineCheck.status,
      machineNote:
        bestLayout.cutMultiplier > 1 && machineCheck.status === 'fits'
          ? `${bestLayout.cutDivisionLabel} (${formatInches(bestLayout.effectiveSheetWidthMm)}×${formatInches(bestLayout.effectiveSheetHeightMm)} in) feeds OK`
          : machineCheck.note,
    };
  });

  const sorted = [...evaluations].sort((a, b) => {
    if (machineLimits.onlyMachineCompatible) {
      const aMach = a.machineStatus === 'fits';
      const bMach = b.machineStatus === 'fits';
      if (aMach !== bMach) return aMach ? -1 : 1;
    }
    if (a.fits !== b.fits) return a.fits ? -1 : 1;
    if (Math.abs(a.bestLayout.wastagePercent - b.bestLayout.wastagePercent) > 0.01) {
      return a.bestLayout.wastagePercent - b.bestLayout.wastagePercent;
    }
    return (b.bestLayout.setsPerBoard ?? 0) - (a.bestLayout.setsPerBoard ?? 0);
  });

  sorted.forEach((ev, idx) => {
    ev.rank = idx + 1;
    const machineEligible =
      !machineLimits.onlyMachineCompatible || ev.machineStatus === 'fits';
    ev.isOptimal = idx === 0 && ev.fits && machineEligible;
  });

  return sorted;
}

const MATERIAL_GROUP_ORDER: MaterialGroup[] = ['kappa', 'art_card', 'cyber_xl', 'partition'];

export function getMaterialGroupLabel(group: MaterialGroup): string {
  switch (group) {
    case 'kappa':
      return 'Kappa Board';
    case 'art_card':
      return 'Art Card';
    case 'cyber_xl':
      return 'Cyber XL';
    case 'partition':
      return 'Partition Separation';
  }
}

export function buildProjectLayoutPlan(params: {
  items: ProjectKeylineItem[];
  combineSameMaterial: boolean;
  kappaColor: KappaColor;
  customSheets: SheetSpec[];
  activeGroupOverrides?: Partial<Record<MaterialGroup, SheetSpec[]>>;
  margins: MarginConfig;
  gapMm: number;
  rotationPolicy: RotationPolicy;
  sheetOrientationPolicy: SheetOrientationPolicy;
  machineLimits: MachineLimits;
  cutDivision: CutDivision;
  interlockProfiles: Record<string, InterlockProfile | undefined>;
}): PlannedLayoutPage[] {
  const {
    items,
    combineSameMaterial,
    kappaColor,
    customSheets,
    activeGroupOverrides,
    margins,
    gapMm,
    rotationPolicy,
    sheetOrientationPolicy,
    machineLimits,
    cutDivision,
    interlockProfiles,
  } = params;

  const activeItems = items.filter((it) => it.enabled !== false);
  const effectiveItems = activeItems.length > 0 ? activeItems : items.slice(0, 1);

  const pages: PlannedLayoutPage[] = [];
  let pageCounter = 1;

  for (const group of MATERIAL_GROUP_ORDER) {
    const groupItems = effectiveItems.filter((it) => it.materialGroup === group);
    if (groupItems.length === 0) continue;

    const groupSheets = activeGroupOverrides?.[group] ?? [
      ...getPresetSheetsForMaterialGroup(group, kappaColor),
      ...customSheets,
    ];

    if (groupItems.length === 1) {
      const single = groupItems[0];
      const evals = evaluateSheets(
        groupSheets,
        single.keyline,
        margins,
        gapMm,
        rotationPolicy,
        sheetOrientationPolicy,
        machineLimits,
        cutDivision,
        interlockProfiles[single.id],
        {
          baseRotationDeg: single.baseRotationDeg,
          rotationMode: single.rotationMode,
        }
      );
      const best = evals.find((e) => e.isOptimal) ?? evals[0];
      const note =
        group === 'partition'
          ? `Dedicated Partition Separation layout (${single.keyline.name}) on ${best?.sheet.name ?? 'Partition sheet'} — ${best?.bestLayout.totalUps ?? 0} ups/cut.`
          : `Single ${getMaterialGroupLabel(group)} layout (${single.keyline.name}) — ${best?.bestLayout.totalUps ?? 0} ups/cut.`;

      pages.push({
        pageId: `page-${group}-${single.id}`,
        pageNumber: pageCounter++,
        title:
          group === 'partition'
            ? `Partition Separation · ${single.keyline.name}`
            : `${getMaterialGroupLabel(group)} · ${single.keyline.name}`,
        materialGroup: group,
        items: [single],
        evaluations: evals,
        isCombined: false,
        combinationNote: note,
      });
      continue;
    }

    if (combineSameMaterial && group !== 'partition') {
      const combinedEvals = evaluateCombinedMaterialGroup(
        groupItems,
        groupSheets,
        margins,
        gapMm,
        rotationPolicy,
        sheetOrientationPolicy,
        machineLimits,
        cutDivision
      );
      const bestCombined = combinedEvals.find((e) => e.isOptimal) ?? combinedEvals[0];

      if (bestCombined && bestCombined.fits && (bestCombined.bestLayout.setsPerCut ?? 0) >= 1) {
        const setsCut = bestCombined.bestLayout.setsPerCut ?? 1;
        const setsBoard = bestCombined.bestLayout.setsPerBoard ?? setsCut;
        const partSummary = groupItems.map((it) => it.keyline.name).join(' + ');
        pages.push({
          pageId: `page-${group}-combined`,
          pageNumber: pageCounter++,
          title: `${getMaterialGroupLabel(group)} Combined (${groupItems.length} parts · Each ${setsCut} sets)`,
          materialGroup: group,
          items: groupItems,
          evaluations: combinedEvals,
          isCombined: true,
          combinationNote: `Combined ${groupItems.length} ${getMaterialGroupLabel(group)} keylines (${partSummary}) onto ${bestCombined.sheet.name} (${bestCombined.bestLayout.cutDivisionLabel}) — ${setsCut} sets/cut (${setsBoard} sets/board), ${bestCombined.bestLayout.wastagePercent.toFixed(1)}% waste.`,
        });
        continue;
      }
    }

    for (const item of groupItems) {
      const evals = evaluateSheets(
        groupSheets,
        item.keyline,
        margins,
        gapMm,
        rotationPolicy,
        sheetOrientationPolicy,
        machineLimits,
        cutDivision,
        interlockProfiles[item.id],
        {
          baseRotationDeg: item.baseRotationDeg,
          rotationMode: item.rotationMode,
        }
      );
      const best = evals.find((e) => e.isOptimal) ?? evals[0];
      pages.push({
        pageId: `page-${group}-${item.id}`,
        pageNumber: pageCounter++,
        title:
          group === 'partition'
            ? `Partition Separation · ${item.keyline.name}`
            : `${getMaterialGroupLabel(group)} · ${item.keyline.name}`,
        materialGroup: group,
        items: [item],
        evaluations: evals,
        isCombined: false,
        combinationNote:
          group === 'partition'
            ? `Dedicated Partition Separation page (${item.keyline.name}) — ${best?.bestLayout.totalUps ?? 0} ups/cut on ${best?.sheet.name ?? 'Partition sheet'}.`
            : combineSameMaterial
            ? `Could not fit all ${getMaterialGroupLabel(group)} parts together on one sheet — placed ${item.keyline.name} on its own page (${best?.sheet.name ?? 'best sheet'}).`
            : `Separated onto individual ${getMaterialGroupLabel(group)} page (${best?.bestLayout.totalUps ?? 0} ups/cut).`,
      });
    }
  }

  return pages;
}
