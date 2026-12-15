import type {
  BoardType,
  CutDivision,
  InterlockProfile,
  KappaColor,
  KeylineData,
  KeylineRotationMode,
  LayoutStrategyResult,
  MachineFitStatus,
  MachineLimits,
  MarginConfig,
  MaterialGroup,
  OffcutZone,
  PlacementItem,
  PlacementOverride,
  RotationDeg,
  RotationPolicy,
  SheetEvaluation,
  SheetOrientationPolicy,
  SheetSpec,
} from '../types/layout';

const EPS = 1e-6;
export const MM_PER_INCH = 25.4;

export const DEFAULT_MARGINS: MarginConfig = {
  leftMm: 8,
  rightMm: 8,
  topMm: 8,
  bottomMm: 13,
};

export const DEFAULT_ARTWORK_GAP_MM = 3;
export const MIN_ARTWORK_GAP_MM = 3;
export const MAX_ARTWORK_GAP_MM = 6;

export const DEFAULT_MACHINE_LIMITS: MachineLimits = {
  minShortIn: 15.5,
  minLongIn: 20.5,
  maxShortIn: 28,
  maxLongIn: 40,
  onlyMachineCompatible: false,
};

function makeInchSheet(id: string, wIn: number, hIn: number, labelSuffix = ''): SheetSpec {
  const baseName = `${wIn} × ${hIn} in`;
  return {
    id,
    name: labelSuffix ? `${baseName} (${labelSuffix})` : baseName,
    widthMm: +(wIn * MM_PER_INCH).toFixed(2),
    heightMm: +(hIn * MM_PER_INCH).toFixed(2),
    displayUnit: 'in',
    isPreset: true,
    enabled: true,
  };
}

export function getPresetSheetsForBoard(
  boardType: BoardType,
  kappaColor: KappaColor
): SheetSpec[] {
  if (boardType === 'cyber_xl') {
    return [
      makeInchSheet('sheet-cyber-31.5x20.75', 31.5, 20.75),
      makeInchSheet('sheet-cyber-41.5x31.5', 41.5, 31.5, 'Full Board'),
      makeInchSheet('sheet-cyber-25x18', 25, 18),
      makeInchSheet('sheet-cyber-23x18', 23, 18),
      makeInchSheet('sheet-cyber-25x30', 25, 30),
      makeInchSheet('sheet-cyber-23x36', 23, 36),
      makeInchSheet('sheet-cyber-25x36', 25, 36),
    ];
  }

  if (boardType === 'kappa') {
    if (kappaColor === 'grey_back') {
      return [
        makeInchSheet('sheet-kappa-gb-25x36', 25, 36, 'Kappa Grey Back'),
        makeInchSheet('sheet-kappa-gb-31x41', 31, 41, 'Kappa Grey Back'),
      ];
    }
    if (kappaColor === 'grey_grey') {
      return [makeInchSheet('sheet-kappa-gg-31x41', 31, 41, 'Kappa Grey-Grey')];
    }
    return [makeInchSheet('sheet-kappa-wg-31x41', 31, 41, 'Kappa White-Grey')];
  }

  return [
    makeInchSheet('sheet-artcard-25x30', 25, 30, 'Art Card'),
    makeInchSheet('sheet-artcard-23x36', 23, 36, 'Art Card'),
    makeInchSheet('sheet-artcard-25x36', 25, 36, 'Art Card'),
    makeInchSheet('sheet-artcard-30x40', 30, 40, 'Art Card'),
  ];
}

export function getPresetSheetsForMaterialGroup(
  group: MaterialGroup,
  kappaColor: KappaColor
): SheetSpec[] {
  if (group === 'partition') {
    return [
      makeInchSheet('sheet-part-25x30', 25, 30, 'Partition'),
      makeInchSheet('sheet-part-23x36', 23, 36, 'Partition'),
      makeInchSheet('sheet-part-25x36', 25, 36, 'Partition'),
      makeInchSheet('sheet-part-13x19', 13, 19, 'Digital 330×482'),
    ];
  }
  return getPresetSheetsForBoard(group, kappaColor);
}

export const PRESET_SHEETS: SheetSpec[] = getPresetSheetsForBoard('cyber_xl', 'grey_back');

export function checkMachineFit(
  sheetWmm: number,
  sheetHmm: number,
  limits: MachineLimits
): { status: MachineFitStatus; note: string } {
  const wIn = sheetWmm / MM_PER_INCH;
  const hIn = sheetHmm / MM_PER_INCH;
  const shortIn = Math.min(wIn, hIn);
  const longIn = Math.max(wIn, hIn);

  const minS = Math.min(limits.minShortIn, limits.minLongIn);
  const minL = Math.max(limits.minShortIn, limits.minLongIn);
  const maxS = Math.min(limits.maxShortIn, limits.maxLongIn);
  const maxL = Math.max(limits.maxShortIn, limits.maxLongIn);

  if (shortIn + 0.01 < minS || longIn + 0.01 < minL) {
    return {
      status: 'too_small',
      note: `Below min feed (${limits.minShortIn}×${limits.minLongIn} in)`,
    };
  }
  if (shortIn - 0.01 > maxS || longIn - 0.01 > maxL) {
    return {
      status: 'too_large',
      note: `Exceeds max feed (${limits.maxShortIn}×${limits.maxLongIn} in)`,
    };
  }
  return {
    status: 'fits',
    note: `Feeds OK (${limits.minShortIn}×${limits.minLongIn}–${limits.maxShortIn}×${limits.maxLongIn} in)`,
  };
}

function fitCount(usableSpan: number, itemSpan: number, gap: number): number {
  if (usableSpan + EPS < itemSpan || itemSpan <= 0) return 0;
  return Math.max(0, Math.floor((usableSpan + gap + EPS) / (itemSpan + gap)));
}

function buildMetricsAndOffcuts(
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
  usableH: number,
  keylineW: number,
  keylineH: number,
  fillFraction: number,
  placements: PlacementItem[],
  colsPrimary: number,
  rowsPrimary: number,
  upsPrimary: number,
  upsSecondary: number,
  isInterlocked: boolean
): LayoutStrategyResult {
  const totalUps = placements.length;
  const totalBoardUps = totalUps * cutMultiplier;
  const sheetAreaMm2 = sheetW * sheetH;
  const usableAreaMm2 = usableW * usableH;

  const unitArea = isInterlocked ? keylineW * keylineH * fillFraction : keylineW * keylineH;
  const usedKeylineAreaMm2 = Math.min(usableAreaMm2, totalUps * unitArea);

  const wastagePercent =
    sheetAreaMm2 > 0 ? Math.max(0, (1 - usedKeylineAreaMm2 / sheetAreaMm2) * 100) : 100;
  const usableWastagePercent =
    usableAreaMm2 > 0 ? Math.max(0, (1 - usedKeylineAreaMm2 / usableAreaMm2) * 100) : 100;
  const marginWastePercent =
    sheetAreaMm2 > 0 ? Math.max(0, ((sheetAreaMm2 - usableAreaMm2) / sheetAreaMm2) * 100) : 0;

  let minLeft = Infinity;
  let minTop = Infinity;
  let maxRight = margins.leftMm;
  let maxBottom = margins.topMm;

  let finalPlacements = placements;
  const offcuts: OffcutZone[] = [];
  if (totalUps > 0) {
    let rawMinL = Infinity;
    let rawMinT = Infinity;
    let rawMaxR = -Infinity;
    let rawMaxB = -Infinity;
    for (const p of placements) {
      if (p.xMm < rawMinL) rawMinL = p.xMm;
      if (p.yMm < rawMinT) rawMinT = p.yMm;
      if (p.xMm + p.widthMm > rawMaxR) rawMaxR = p.xMm + p.widthMm;
      if (p.yMm + p.heightMm > rawMaxB) rawMaxB = p.yMm + p.heightMm;
    }
    const spanW = rawMaxR - rawMinL;
    const spanH = rawMaxB - rawMinT;
    const targetL = margins.leftMm + Math.max(0, (usableW - spanW) / 2);
    const targetT = margins.topMm + Math.max(0, (usableH - spanH) / 2);
    const shiftX = targetL - rawMinL;
    const shiftY = targetT - rawMinT;

    if (Math.abs(shiftX) > 0.01 || Math.abs(shiftY) > 0.01) {
      finalPlacements = placements.map((p) => ({
        ...p,
        xMm: +(p.xMm + shiftX).toFixed(2),
        yMm: +(p.yMm + shiftY).toFixed(2),
      }));
    }

    maxRight = -Infinity;
    maxBottom = -Infinity;
    for (const p of finalPlacements) {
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
      label: `Does not fit (${usableW.toFixed(1)} × ${usableH.toFixed(1)} mm usable)`,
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
    colsPrimary,
    rowsPrimary,
    upsPrimary,
    upsSecondary,
    placements: finalPlacements,
    offcuts,
    cutToCutWidthMm,
    cutToCutHeightMm,
    boardCuttingWidthMm,
    boardCuttingHeightMm,
    isInterlocked,
    sheetAreaMm2,
    usableAreaMm2,
    usedKeylineAreaMm2,
    wastagePercent,
    usableWastagePercent,
    marginWastePercent,
  };
}

function generateGridPlacements(
  startX: number,
  startY: number,
  cols: number,
  rows: number,
  itemW: number,
  itemH: number,
  gap: number,
  rotationDeg: RotationDeg,
  startIndex: number
): PlacementItem[] {
  const items: PlacementItem[] = [];
  let idx = startIndex;
  const rotated = rotationDeg === 90 || rotationDeg === 270;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      items.push({
        index: idx++,
        xMm: startX + c * (itemW + gap),
        yMm: startY + r * (itemH + gap),
        widthMm: itemW,
        heightMm: itemH,
        rotated,
        rotationDeg,
      });
    }
  }
  return items;
}

function generateVerticalInterlockPlacements(
  originX: number,
  originY: number,
  usableW: number,
  usableH: number,
  kw: number,
  kh: number,
  profile: InterlockProfile,
  rotate90: boolean
): { placements: PlacementItem[]; cols: number; rows: number } {
  const itemW = rotate90 ? kh : kw;
  const itemH = rotate90 ? kw : kh;
  const colPitch = rotate90 ? profile.vRowPitchMm : profile.vColPitchMm;
  const pairCycle = rotate90 ? profile.vColPitchMm : profile.vRowPitchMm;
  const mateDx = rotate90 ? profile.vMateYMm : profile.vMateXMm;
  const mateDy = rotate90 ? profile.vMateXMm : profile.vMateYMm;

  if (rotate90) {
    const rColPitch = profile.hRowPitchMm;
    const rPairCycle = profile.hColPitchMm;
    const rMateDx = profile.hMateYMm;
    const rMateDy = profile.hMateXMm;

    const maxCols =
      usableW + EPS < itemW + Math.abs(rMateDx)
        ? 0
        : Math.max(0, Math.floor((usableW - Math.abs(rMateDx) - itemW + EPS) / rColPitch) + 1);
    if (maxCols <= 0 || usableH + EPS < itemH) {
      return { placements: [], cols: 0, rows: 0 };
    }

    const placements: PlacementItem[] = [];
    let idx = 1;
    let rowCount = 0;
    let cycle = 0;

    while (true) {
      const y0 = originY + cycle * rPairCycle;
      if (y0 + itemH > originY + usableH + EPS) break;
      rowCount++;
      for (let c = 0; c < maxCols; c++) {
        const baseX = originX + (rMateDx < 0 ? -rMateDx : 0) + c * rColPitch;
        placements.push({
          index: idx++,
          xMm: baseX,
          yMm: y0,
          widthMm: itemW,
          heightMm: itemH,
          rotated: true,
          rotationDeg: 90,
        });
      }

      const y1 = y0 + rMateDy;
      if (y1 + itemH > originY + usableH + EPS) break;
      rowCount++;
      for (let c = 0; c < maxCols; c++) {
        const baseX = originX + (rMateDx < 0 ? -rMateDx : 0) + c * rColPitch + rMateDx;
        if (baseX >= originX - EPS && baseX + itemW <= originX + usableW + EPS) {
          placements.push({
            index: idx++,
            xMm: baseX,
            yMm: y1,
            widthMm: itemW,
            heightMm: itemH,
            rotated: true,
            rotationDeg: 270,
          });
        }
      }
      cycle++;
    }
    return { placements, cols: maxCols, rows: rowCount };
  }

  const maxCols =
    usableW + EPS < itemW + Math.abs(mateDx)
      ? 0
      : Math.max(0, Math.floor((usableW - Math.abs(mateDx) - itemW + EPS) / colPitch) + 1);
  if (maxCols <= 0 || usableH + EPS < itemH) {
    return { placements: [], cols: 0, rows: 0 };
  }

  const placements: PlacementItem[] = [];
  let idx = 1;
  let rowCount = 0;
  let cycle = 0;

  while (true) {
    const y0 = originY + cycle * pairCycle;
    if (y0 + itemH > originY + usableH + EPS) break;
    rowCount++;
    for (let c = 0; c < maxCols; c++) {
      const baseX = originX + (mateDx < 0 ? -mateDx : 0) + c * colPitch;
      placements.push({
        index: idx++,
        xMm: baseX,
        yMm: y0,
        widthMm: itemW,
        heightMm: itemH,
        rotated: false,
        rotationDeg: 0,
      });
    }

    const y1 = y0 + mateDy;
    if (y1 + itemH > originY + usableH + EPS) break;
    rowCount++;
    for (let c = 0; c < maxCols; c++) {
      const baseX = originX + (mateDx < 0 ? -mateDx : 0) + c * colPitch + mateDx;
      if (baseX >= originX - EPS && baseX + itemW <= originX + usableW + EPS) {
        placements.push({
          index: idx++,
          xMm: baseX,
          yMm: y1,
          widthMm: itemW,
          heightMm: itemH,
          rotated: false,
          rotationDeg: 180,
        });
      }
    }
    cycle++;
  }

  return { placements, cols: maxCols, rows: rowCount };
}

function generateHorizontalInterlockPlacements(
  originX: number,
  originY: number,
  usableW: number,
  usableH: number,
  kw: number,
  kh: number,
  profile: InterlockProfile
): { placements: PlacementItem[]; cols: number; rows: number } {
  const rowPitch = profile.hRowPitchMm;
  const pairCycle = profile.hColPitchMm;
  const mateDx = profile.hMateXMm;
  const mateDy = profile.hMateYMm;

  const maxRows =
    usableH + EPS < kh + Math.abs(mateDy)
      ? 0
      : Math.max(0, Math.floor((usableH - Math.abs(mateDy) - kh + EPS) / rowPitch) + 1);
  if (maxRows <= 0 || usableW + EPS < kw) {
    return { placements: [], cols: 0, rows: 0 };
  }

  const placements: PlacementItem[] = [];
  let idx = 1;
  let colCount = 0;
  let cycle = 0;

  while (true) {
    const x0 = originX + cycle * pairCycle;
    if (x0 + kw > originX + usableW + EPS) break;
    colCount++;
    for (let r = 0; r < maxRows; r++) {
      const baseY = originY + (mateDy < 0 ? -mateDy : 0) + r * rowPitch;
      placements.push({
        index: idx++,
        xMm: x0,
        yMm: baseY,
        widthMm: kw,
        heightMm: kh,
        rotated: false,
        rotationDeg: 0,
      });
    }

    const x1 = x0 + mateDx;
    if (x1 + kw > originX + usableW + EPS) break;
    colCount++;
    for (let r = 0; r < maxRows; r++) {
      const baseY = originY + (mateDy < 0 ? -mateDy : 0) + r * rowPitch + mateDy;
      if (baseY >= originY - EPS && baseY + kh <= originY + usableH + EPS) {
        placements.push({
          index: idx++,
          xMm: x1,
          yMm: baseY,
          widthMm: kw,
          heightMm: kh,
          rotated: false,
          rotationDeg: 180,
        });
      }
    }
    cycle++;
  }

  return { placements, cols: colCount, rows: maxRows };
}

export interface ResolvedKeylineRotation {
  baseDeg: RotationDeg;
  allowedAngles: RotationDeg[];
  allowMixed90: boolean;
  allowInterlock180: boolean;
  explicitAlternating180: boolean;
}

export function resolveKeylineRotationConfig(
  baseRotationDeg: RotationDeg = 0,
  rotationMode: KeylineRotationMode = 'auto',
  globalPolicy: RotationPolicy = 'auto'
): ResolvedKeylineRotation {
  const baseDeg = baseRotationDeg;
  const rot90 = ((baseDeg + 90) % 360) as RotationDeg;
  const rot180 = ((baseDeg + 180) % 360) as RotationDeg;
  const rot270 = ((baseDeg + 270) % 360) as RotationDeg;

  if (rotationMode === 'fixed') {
    return {
      baseDeg,
      allowedAngles: [baseDeg],
      allowMixed90: false,
      allowInterlock180: false,
      explicitAlternating180: false,
    };
  }
  if (rotationMode === 'allow_90') {
    return {
      baseDeg,
      allowedAngles: [baseDeg, rot90],
      allowMixed90: true,
      allowInterlock180: false,
      explicitAlternating180: false,
    };
  }
  if (rotationMode === 'allow_180') {
    return {
      baseDeg,
      allowedAngles: [baseDeg, rot180],
      allowMixed90: false,
      allowInterlock180: true,
      explicitAlternating180: true,
    };
  }
  if (rotationMode === 'both_90_180') {
    return {
      baseDeg,
      allowedAngles: [baseDeg, rot90, rot180, rot270],
      allowMixed90: true,
      allowInterlock180: true,
      explicitAlternating180: true,
    };
  }

  // Inherit globalPolicy
  if (globalPolicy === '0') {
    return {
      baseDeg,
      allowedAngles: [baseDeg],
      allowMixed90: false,
      allowInterlock180: false,
      explicitAlternating180: false,
    };
  }
  if (globalPolicy === '90') {
    return {
      baseDeg: rot90,
      allowedAngles: [rot90],
      allowMixed90: false,
      allowInterlock180: false,
      explicitAlternating180: false,
    };
  }
  if (globalPolicy === '180') {
    return {
      baseDeg: rot180,
      allowedAngles: [rot180],
      allowMixed90: false,
      allowInterlock180: false,
      explicitAlternating180: false,
    };
  }
  if (globalPolicy === '270') {
    return {
      baseDeg: rot270,
      allowedAngles: [rot270],
      allowMixed90: false,
      allowInterlock180: false,
      explicitAlternating180: false,
    };
  }
  if (globalPolicy === 'mixed') {
    return {
      baseDeg,
      allowedAngles: [baseDeg, rot90],
      allowMixed90: true,
      allowInterlock180: false,
      explicitAlternating180: false,
    };
  }
  if (globalPolicy === 'interlock') {
    return {
      baseDeg,
      allowedAngles: [baseDeg, rot180],
      allowMixed90: false,
      allowInterlock180: true,
      explicitAlternating180: true,
    };
  }

  return {
    baseDeg,
    allowedAngles: [baseDeg, rot90, rot180, rot270],
    allowMixed90: true,
    allowInterlock180: true,
    explicitAlternating180: globalPolicy === 'both_90_180',
  };
}

function generateAlternating180GridPlacements(
  startX: number,
  startY: number,
  cols: number,
  rows: number,
  itemW: number,
  itemH: number,
  gap: number,
  evenDeg: RotationDeg,
  oddDeg: RotationDeg
): PlacementItem[] {
  const items: PlacementItem[] = [];
  let idx = 1;
  for (let r = 0; r < rows; r++) {
    const deg = r % 2 === 0 ? evenDeg : oddDeg;
    const rotated = deg === 90 || deg === 270;
    for (let c = 0; c < cols; c++) {
      items.push({
        index: idx++,
        xMm: startX + c * (itemW + gap),
        yMm: startY + r * (itemH + gap),
        widthMm: itemW,
        heightMm: itemH,
        rotated,
        rotationDeg: deg,
      });
    }
  }
  return items;
}

function evaluateForSheetDimensions(
  fullSheetW: number,
  fullSheetH: number,
  cutDivisionLabel: LayoutStrategyResult['cutDivisionLabel'],
  cutMultiplier: number,
  sheetW: number,
  sheetH: number,
  sheetRotated: boolean,
  keyline: KeylineData,
  margins: MarginConfig,
  gapMm: number,
  resolvedRot: ResolvedKeylineRotation,
  interlockProfile?: InterlockProfile
): LayoutStrategyResult[] {
  const usableW = Math.max(0, sheetW - margins.leftMm - margins.rightMm);
  const usableH = Math.max(0, sheetH - margins.topMm - margins.bottomMm);
  const kw = Math.max(0.1, keyline.widthMm);
  const kh = Math.max(0.1, keyline.heightMm);
  const g = Math.max(0, gapMm);
  const fillFraction = interlockProfile?.fillFraction ?? 1;

  const strategies: LayoutStrategyResult[] = [];
  const { allowedAngles, allowMixed90, allowInterlock180, explicitAlternating180, baseDeg } =
    resolvedRot;

  const has0Parity = allowedAngles.includes(0) || allowedAngles.includes(180);
  const has90Parity = allowedAngles.includes(90) || allowedAngles.includes(270);

  // Straight grid strategies in priority order matching allowedAngles
  const emittedStraight = new Set<RotationDeg>();
  for (const deg of allowedAngles) {
    if (emittedStraight.has(deg)) continue;
    emittedStraight.add(deg);
    const isSwapped = deg === 90 || deg === 270;
    const itemW = isSwapped ? kh : kw;
    const itemH = isSwapped ? kw : kh;
    const cols = fitCount(usableW, itemW, g);
    const rows = fitCount(usableH, itemH, g);
    const placements = generateGridPlacements(
      margins.leftMm,
      margins.topMm,
      cols,
      rows,
      itemW,
      itemH,
      g,
      deg,
      1
    );
    const labelMap: Record<RotationDeg, string> = {
      0: '0° Straight Grid',
      90: '90° Rotated Grid',
      180: '180° Flipped Grid',
      270: '270° (90°+180°) Grid',
    };
    strategies.push(
      buildMetricsAndOffcuts(
        labelMap[deg],
        sheetRotated,
        cutDivisionLabel,
        cutMultiplier,
        fullSheetW,
        fullSheetH,
        sheetW,
        sheetH,
        margins,
        usableW,
        usableH,
        kw,
        kh,
        fillFraction,
        placements,
        cols,
        rows,
        cols * rows,
        0,
        false
      )
    );
  }

  // 180° Contour Interlock (when silhouette allows tight nesting)
  if (allowInterlock180 && interlockProfile && interlockProfile.savesSpace) {
    if (has0Parity) {
      const vInterlock0 = generateVerticalInterlockPlacements(
        margins.leftMm,
        margins.topMm,
        usableW,
        usableH,
        kw,
        kh,
        interlockProfile,
        false
      );
      if (vInterlock0.placements.length > 0) {
        strategies.push(
          buildMetricsAndOffcuts(
            `180° Nested Rows (0°/180° · ${gapMm}mm gap)`,
            sheetRotated,
            cutDivisionLabel,
            cutMultiplier,
            fullSheetW,
            fullSheetH,
            sheetW,
            sheetH,
            margins,
            usableW,
            usableH,
            kw,
            kh,
            fillFraction,
            vInterlock0.placements,
            vInterlock0.cols,
            vInterlock0.rows,
            vInterlock0.placements.length,
            0,
            true
          )
        );
      }

      const hInterlock0 = generateHorizontalInterlockPlacements(
        margins.leftMm,
        margins.topMm,
        usableW,
        usableH,
        kw,
        kh,
        interlockProfile
      );
      if (hInterlock0.placements.length > 0) {
        strategies.push(
          buildMetricsAndOffcuts(
            `180° Nested Cols (0°/180° · ${gapMm}mm gap)`,
            sheetRotated,
            cutDivisionLabel,
            cutMultiplier,
            fullSheetW,
            fullSheetH,
            sheetW,
            sheetH,
            margins,
            usableW,
            usableH,
            kw,
            kh,
            fillFraction,
            hInterlock0.placements,
            hInterlock0.cols,
            hInterlock0.rows,
            hInterlock0.placements.length,
            0,
            true
          )
        );
      }
    }

    if (has90Parity) {
      const vInterlock90 = generateVerticalInterlockPlacements(
        margins.leftMm,
        margins.topMm,
        usableW,
        usableH,
        kw,
        kh,
        interlockProfile,
        true
      );
      if (vInterlock90.placements.length > 0) {
        strategies.push(
          buildMetricsAndOffcuts(
            `180° Nested Rows (90°/270° · ${gapMm}mm gap)`,
            sheetRotated,
            cutDivisionLabel,
            cutMultiplier,
            fullSheetW,
            fullSheetH,
            sheetW,
            sheetH,
            margins,
            usableW,
            usableH,
            kw,
            kh,
            fillFraction,
            vInterlock90.placements,
            vInterlock90.cols,
            vInterlock90.rows,
            vInterlock90.placements.length,
            0,
            true
          )
        );
      }
    }
  } else if (allowInterlock180 && explicitAlternating180) {
    // Explicit 180° row alternation option even when bounding boxes are rectangular
    if (has0Parity) {
      const cols = fitCount(usableW, kw, g);
      const rows = fitCount(usableH, kh, g);
      if (cols * rows > 0) {
        const evenDeg: RotationDeg = baseDeg === 180 ? 180 : 0;
        const oddDeg: RotationDeg = evenDeg === 0 ? 180 : 0;
        const placements = generateAlternating180GridPlacements(
          margins.leftMm,
          margins.topMm,
          cols,
          rows,
          kw,
          kh,
          g,
          evenDeg,
          oddDeg
        );
        strategies.push(
          buildMetricsAndOffcuts(
            `180° Alternating Rows (0°/180° · ${gapMm}mm gap)`,
            sheetRotated,
            cutDivisionLabel,
            cutMultiplier,
            fullSheetW,
            fullSheetH,
            sheetW,
            sheetH,
            margins,
            usableW,
            usableH,
            kw,
            kh,
            fillFraction,
            placements,
            cols,
            rows,
            cols * rows,
            0,
            false
          )
        );
      }
    }
    if (has90Parity) {
      const cols = fitCount(usableW, kh, g);
      const rows = fitCount(usableH, kw, g);
      if (cols * rows > 0) {
        const evenDeg: RotationDeg = baseDeg === 270 ? 270 : 90;
        const oddDeg: RotationDeg = evenDeg === 90 ? 270 : 90;
        const placements = generateAlternating180GridPlacements(
          margins.leftMm,
          margins.topMm,
          cols,
          rows,
          kh,
          kw,
          g,
          evenDeg,
          oddDeg
        );
        strategies.push(
          buildMetricsAndOffcuts(
            `180° Alternating Rows (90°/270° · ${gapMm}mm gap)`,
            sheetRotated,
            cutDivisionLabel,
            cutMultiplier,
            fullSheetW,
            fullSheetH,
            sheetW,
            sheetH,
            margins,
            usableW,
            usableH,
            kw,
            kh,
            fillFraction,
            placements,
            cols,
            rows,
            cols * rows,
            0,
            false
          )
        );
      }
    }
  }

  // Mixed 0° + 90° (or base + base+90°) packing
  if (allowMixed90 && has0Parity && has90Parity && Math.abs(kw - kh) > 0.5) {
    const primaryDeg: RotationDeg = allowedAngles.includes(baseDeg) ? baseDeg : allowedAngles[0];
    const secondaryDeg = ((primaryDeg + 90) % 360) as RotationDeg;
    const pIs90 = primaryDeg === 90 || primaryDeg === 270;
    const pW = pIs90 ? kh : kw;
    const pH = pIs90 ? kw : kh;
    const sW = pIs90 ? kw : kh;
    const sH = pIs90 ? kh : kw;

    const maxColsP = fitCount(usableW, pW, g);
    const maxRowsP = fitCount(usableH, pH, g);
    const maxColsS = fitCount(usableW, sW, g);
    const maxRowsS = fitCount(usableH, sH, g);

    let bestMixed: LayoutStrategyResult | null = null;

    const considerMixed = (candidate: LayoutStrategyResult) => {
      if (candidate.upsSecondary <= 0) return;
      if (
        !bestMixed ||
        candidate.totalUps > bestMixed.totalUps ||
        (candidate.totalUps === bestMixed.totalUps &&
          candidate.wastagePercent < bestMixed.wastagePercent)
      ) {
        bestMixed = candidate;
      }
    };

    for (let c1 = 1; c1 <= maxColsP; c1++) {
      const r1 = maxRowsP;
      const usedW = c1 * pW + (c1 - 1) * g;
      const remW = usableW - usedW - g;
      const c2 = fitCount(remW, sW, g);
      const r2 = maxRowsS;
      if (c2 * r2 > 0) {
        const p1 = generateGridPlacements(
          margins.leftMm,
          margins.topMm,
          c1,
          r1,
          pW,
          pH,
          g,
          primaryDeg,
          1
        );
        const p2 = generateGridPlacements(
          margins.leftMm + usedW + g,
          margins.topMm,
          c2,
          r2,
          sW,
          sH,
          g,
          secondaryDeg,
          p1.length + 1
        );
        considerMixed(
          buildMetricsAndOffcuts(
            `Mixed Vertical (${c1 * r1} @ ${primaryDeg}° + ${c2 * r2} @ ${secondaryDeg}°)`,
            sheetRotated,
            cutDivisionLabel,
            cutMultiplier,
            fullSheetW,
            fullSheetH,
            sheetW,
            sheetH,
            margins,
            usableW,
            usableH,
            kw,
            kh,
            fillFraction,
            [...p1, ...p2],
            c1,
            r1,
            c1 * r1,
            c2 * r2,
            false
          )
        );
      }
    }

    for (let r1 = 1; r1 <= maxRowsP; r1++) {
      const c1 = maxColsP;
      const usedH = r1 * pH + (r1 - 1) * g;
      const remH = usableH - usedH - g;
      const c2 = maxColsS;
      const r2 = fitCount(remH, sH, g);
      if (c2 * r2 > 0) {
        const p1 = generateGridPlacements(
          margins.leftMm,
          margins.topMm,
          c1,
          r1,
          pW,
          pH,
          g,
          primaryDeg,
          1
        );
        const p2 = generateGridPlacements(
          margins.leftMm,
          margins.topMm + usedH + g,
          c2,
          r2,
          sW,
          sH,
          g,
          secondaryDeg,
          p1.length + 1
        );
        considerMixed(
          buildMetricsAndOffcuts(
            `Mixed Horizontal (${c1 * r1} @ ${primaryDeg}° + ${c2 * r2} @ ${secondaryDeg}°)`,
            sheetRotated,
            cutDivisionLabel,
            cutMultiplier,
            fullSheetW,
            fullSheetH,
            sheetW,
            sheetH,
            margins,
            usableW,
            usableH,
            kw,
            kh,
            fillFraction,
            [...p1, ...p2],
            c1,
            r1,
            c1 * r1,
            c2 * r2,
            false
          )
        );
      }
    }

    if (bestMixed) {
      strategies.push(bestMixed);
    }
  }

  return strategies;
}

export interface SubCutOption {
  label: LayoutStrategyResult['cutDivisionLabel'];
  multiplier: number;
  w: number;
  h: number;
}

export function getSubCutOptions(fullW: number, fullH: number, cutDivision: CutDivision): SubCutOption[] {
  const options: SubCutOption[] = [];
  const addUnique = (opt: SubCutOption) => {
    if (
      !options.some(
        (o) =>
          o.multiplier === opt.multiplier &&
          Math.abs(o.w - opt.w) < 0.5 &&
          Math.abs(o.h - opt.h) < 0.5
      )
    ) {
      options.push(opt);
    }
  };

  if (cutDivision === 'auto' || cutDivision === '1/1') {
    addUnique({ label: '1/1 Full', multiplier: 1, w: fullW, h: fullH });
  }
  if (cutDivision === 'auto' || cutDivision === '1/2') {
    if (fullW >= fullH) {
      addUnique({ label: '1/2 Cut', multiplier: 2, w: fullH, h: +(fullW / 2).toFixed(2) });
      addUnique({ label: '1/2 Cut', multiplier: 2, w: +(fullW / 2).toFixed(2), h: fullH });
    } else {
      addUnique({ label: '1/2 Cut', multiplier: 2, w: fullW, h: +(fullH / 2).toFixed(2) });
      addUnique({ label: '1/2 Cut', multiplier: 2, w: +(fullH / 2).toFixed(2), h: fullW });
    }
  }
  if (cutDivision === 'auto' || cutDivision === '1/4') {
    addUnique({
      label: '1/4 Cut',
      multiplier: 4,
      w: +(fullW / 2).toFixed(2),
      h: +(fullH / 2).toFixed(2),
    });
    addUnique({
      label: '1/4 Cut',
      multiplier: 4,
      w: +(fullH / 2).toFixed(2),
      h: +(fullW / 2).toFixed(2),
    });
  }
  if (cutDivision === 'auto' || cutDivision === '1/8') {
    addUnique({
      label: '1/8 Cut',
      multiplier: 8,
      w: +(fullW / 4).toFixed(2),
      h: +(fullH / 2).toFixed(2),
    });
    addUnique({
      label: '1/8 Cut',
      multiplier: 8,
      w: +(fullW / 2).toFixed(2),
      h: +(fullH / 4).toFixed(2),
    });
  }

  return options;
}

export function evaluateSheets(
  sheets: SheetSpec[],
  keyline: KeylineData,
  margins: MarginConfig,
  gapMm: number,
  rotationPolicy: RotationPolicy,
  sheetOrientationPolicy: SheetOrientationPolicy,
  machineLimits: MachineLimits = DEFAULT_MACHINE_LIMITS,
  cutDivision: CutDivision = 'auto',
  interlockProfile?: InterlockProfile,
  itemRotation?: { baseRotationDeg?: RotationDeg; rotationMode?: KeylineRotationMode }
): SheetEvaluation[] {
  const activeSheets = sheets.filter((s) => s.enabled);
  const resolvedRot = resolveKeylineRotationConfig(
    itemRotation?.baseRotationDeg ?? 0,
    itemRotation?.rotationMode ?? 'auto',
    rotationPolicy
  );

  const evaluations: SheetEvaluation[] = activeSheets.map((sheet) => {
    const subCuts = getSubCutOptions(sheet.widthMm, sheet.heightMm, cutDivision);
    const candidates: LayoutStrategyResult[] = [];

    for (const sub of subCuts) {
      const subMachine = checkMachineFit(sub.w, sub.h, machineLimits);
      if (cutDivision === 'auto' && sub.multiplier > 1 && subMachine.status !== 'fits') {
        continue;
      }

      candidates.push(
        ...evaluateForSheetDimensions(
          sheet.widthMm,
          sheet.heightMm,
          sub.label,
          sub.multiplier,
          sub.w,
          sub.h,
          false,
          keyline,
          margins,
          gapMm,
          resolvedRot,
          interlockProfile
        )
      );

      if (sheetOrientationPolicy === 'auto' && Math.abs(sub.w - sub.h) > 0.5) {
        candidates.push(
          ...evaluateForSheetDimensions(
            sheet.widthMm,
            sheet.heightMm,
            sub.label,
            sub.multiplier,
            sub.h,
            sub.w,
            true,
            keyline,
            margins,
            gapMm,
            resolvedRot,
            interlockProfile
          )
        );
      }
    }

    if (candidates.length === 0) {
      candidates.push(
        ...evaluateForSheetDimensions(
          sheet.widthMm,
          sheet.heightMm,
          '1/1 Full',
          1,
          sheet.widthMm,
          sheet.heightMm,
          false,
          keyline,
          margins,
          gapMm,
          resolvedRot,
          interlockProfile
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

      if (b.totalBoardUps !== a.totalBoardUps) return b.totalBoardUps - a.totalBoardUps;
      if (a.cutMultiplier !== b.cutMultiplier) return a.cutMultiplier - b.cutMultiplier;
      if (a.upsSecondary !== b.upsSecondary) return a.upsSecondary - b.upsSecondary;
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
      fits: bestLayout.totalUps > 0,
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
    if (b.bestLayout.totalBoardUps !== a.bestLayout.totalBoardUps) {
      return b.bestLayout.totalBoardUps - a.bestLayout.totalBoardUps;
    }
    return a.bestLayout.sheetAreaMm2 - b.bestLayout.sheetAreaMm2;
  });

  sorted.forEach((ev, idx) => {
    ev.rank = idx + 1;
    const machineEligible =
      !machineLimits.onlyMachineCompatible || ev.machineStatus === 'fits';
    ev.isOptimal = idx === 0 && ev.fits && machineEligible;
  });

  return sorted;
}

export function formatInches(mm: number): string {
  const inches = mm / MM_PER_INCH;
  return Number.isInteger(Number(inches.toFixed(2)))
    ? inches.toFixed(0)
    : parseFloat(inches.toFixed(2)).toString();
}

export function applyPlacementOverrides(
  strategy: LayoutStrategyResult,
  overrides: Record<number, PlacementOverride> | undefined,
  margins: MarginConfig,
  maxBounds?: { widthMm: number; heightMm: number }
): LayoutStrategyResult {
  if (!overrides || Object.keys(overrides).length === 0) {
    return strategy;
  }

  const limitW = Math.max(strategy.effectiveSheetWidthMm, maxBounds?.widthMm ?? 0);
  const limitH = Math.max(strategy.effectiveSheetHeightMm, maxBounds?.heightMm ?? 0);

  const nextPlacements = strategy.placements.map((p) => {
    const ov = overrides[p.index];
    if (!ov) return p;

    const targetDeg = ov.rotationDeg !== undefined ? ov.rotationDeg : p.rotationDeg;
    const prevIs90 = p.rotationDeg === 90 || p.rotationDeg === 270;
    const nextIs90 = targetDeg === 90 || targetDeg === 270;
    let nextW = p.widthMm;
    let nextH = p.heightMm;
    let nextX = ov.xMm !== undefined ? ov.xMm : p.xMm;
    let nextY = ov.yMm !== undefined ? ov.yMm : p.yMm;

    if (prevIs90 !== nextIs90) {
      const cx = nextX + p.widthMm / 2;
      const cy = nextY + p.heightMm / 2;
      nextW = p.heightMm;
      nextH = p.widthMm;
      if (ov.xMm === undefined) {
        nextX = cx - nextW / 2;
      }
      if (ov.yMm === undefined) {
        nextY = cy - nextH / 2;
      }
    }

    nextX = Math.max(0, Math.min(limitW - nextW, nextX));
    nextY = Math.max(0, Math.min(limitH - nextH, nextY));

    return {
      ...p,
      xMm: +nextX.toFixed(2),
      yMm: +nextY.toFixed(2),
      widthMm: nextW,
      heightMm: nextH,
      rotated: nextIs90,
      rotationDeg: targetDeg,
    };
  });

  if (nextPlacements.length === 0) return strategy;

  let minLeft = Infinity;
  let minTop = Infinity;
  let maxRight = -Infinity;
  let maxBottom = -Infinity;

  for (const p of nextPlacements) {
    if (p.xMm < minLeft) minLeft = p.xMm;
    if (p.yMm < minTop) minTop = p.yMm;
    if (p.xMm + p.widthMm > maxRight) maxRight = p.xMm + p.widthMm;
    if (p.yMm + p.heightMm > maxBottom) maxBottom = p.yMm + p.heightMm;
  }

  const cutToCutWidthMm = +(maxRight - minLeft).toFixed(1);
  const cutToCutHeightMm = +(maxBottom - minTop).toFixed(1);
  const boardCuttingWidthMm = +(cutToCutWidthMm + margins.leftMm + margins.rightMm).toFixed(1);
  const boardCuttingHeightMm = +(cutToCutHeightMm + margins.topMm + margins.bottomMm).toFixed(1);

  return {
    ...strategy,
    placements: nextPlacements,
    cutToCutWidthMm,
    cutToCutHeightMm,
    boardCuttingWidthMm,
    boardCuttingHeightMm,
  };
}

export function applyPlacementRotationOverrides(
  strategy: LayoutStrategyResult,
  overrides: Record<number, RotationDeg> | undefined,
  margins: MarginConfig
): LayoutStrategyResult {
  if (!overrides) return strategy;
  const wrapped: Record<number, PlacementOverride> = {};
  for (const [k, deg] of Object.entries(overrides)) {
    wrapped[Number(k)] = { rotationDeg: deg };
  }
  return applyPlacementOverrides(strategy, wrapped, margins);
}

export function applyDirectPlacementMoves(
  placements: PlacementItem[],
  updates: Array<{ index: number; xMm: number; yMm: number }>,
  maxBounds: { widthMm: number; heightMm: number }
): PlacementItem[] {
  const map = new Map(updates.map((u) => [u.index, u]));
  return placements.map((p) => {
    const upd = map.get(p.index);
    if (!upd) return p;
    const xMm = +Math.max(0, Math.min(maxBounds.widthMm - p.widthMm, upd.xMm)).toFixed(2);
    const yMm = +Math.max(0, Math.min(maxBounds.heightMm - p.heightMm, upd.yMm)).toFixed(2);
    return { ...p, xMm, yMm };
  });
}

export function applyDirectPlacementRotations(
  placements: PlacementItem[],
  indices: number[],
  rotationDeg: RotationDeg,
  maxBounds: { widthMm: number; heightMm: number }
): PlacementItem[] {
  const indexSet = new Set(indices);
  return placements.map((p) => {
    if (!indexSet.has(p.index)) return p;
    const prevIs90 = p.rotationDeg === 90 || p.rotationDeg === 270;
    const nextIs90 = rotationDeg === 90 || rotationDeg === 270;
    let nextW = p.widthMm;
    let nextH = p.heightMm;
    let nextX = p.xMm;
    let nextY = p.yMm;
    if (prevIs90 !== nextIs90) {
      const cx = p.xMm + p.widthMm / 2;
      const cy = p.yMm + p.heightMm / 2;
      nextW = p.heightMm;
      nextH = p.widthMm;
      nextX = cx - nextW / 2;
      nextY = cy - nextH / 2;
    }
    nextX = +Math.max(0, Math.min(maxBounds.widthMm - nextW, nextX)).toFixed(2);
    nextY = +Math.max(0, Math.min(maxBounds.heightMm - nextH, nextY)).toFixed(2);
    return {
      ...p,
      xMm: nextX,
      yMm: nextY,
      widthMm: nextW,
      heightMm: nextH,
      rotated: nextIs90,
      rotationDeg,
    };
  });
}

function buildMovedStrategyCandidate(
  candLayout: LayoutStrategyResult,
  movedPlacements: PlacementItem[],
  sourceUsedKeylineAreaMm2: number,
  margins: MarginConfig,
  minLeft: number,
  minTop: number,
  maxRight: number,
  maxBottom: number,
  keepExactPositions: boolean
): LayoutStrategyResult {
  const sheetW = candLayout.effectiveSheetWidthMm;
  const sheetH = candLayout.effectiveSheetHeightMm;
  const usableW = candLayout.usableWidthMm;
  const usableH = candLayout.usableHeightMm;
  const spanW = maxRight - minLeft;
  const spanH = maxBottom - minTop;

  const fitsUsable = spanW <= usableW + 0.25 && spanH <= usableH + 0.25;
  const centeredUsableX = margins.leftMm + Math.max(0, (usableW - spanW) / 2);
  const centeredUsableY = margins.topMm + Math.max(0, (usableH - spanH) / 2);
  const offsetX = keepExactPositions
    ? 0
    : (fitsUsable ? centeredUsableX : Math.max(0, (sheetW - spanW) / 2)) - minLeft;
  const offsetY = keepExactPositions
    ? 0
    : (fitsUsable ? centeredUsableY : Math.max(0, (sheetH - spanH) / 2)) - minTop;

  const nextPlacements = movedPlacements.map((p) => {
    const rawX = p.xMm + offsetX;
    const rawY = p.yMm + offsetY;
    const clampedX = Math.max(0, Math.min(Math.max(0, sheetW - p.widthMm), rawX));
    const clampedY = Math.max(0, Math.min(Math.max(0, sheetH - p.heightMm), rawY));
    return {
      ...p,
      xMm: +clampedX.toFixed(2),
      yMm: +clampedY.toFixed(2),
    };
  });

  let nMinL = Infinity;
  let nMinT = Infinity;
  let nMaxR = -Infinity;
  let nMaxB = -Infinity;
  for (const p of nextPlacements) {
    if (p.xMm < nMinL) nMinL = p.xMm;
    if (p.yMm < nMinT) nMinT = p.yMm;
    if (p.xMm + p.widthMm > nMaxR) nMaxR = p.xMm + p.widthMm;
    if (p.yMm + p.heightMm > nMaxB) nMaxB = p.yMm + p.heightMm;
  }

  const totalUps = nextPlacements.length;
  const totalBoardUps = totalUps * candLayout.cutMultiplier;
  const sheetAreaMm2 = candLayout.sheetAreaMm2;
  const usableAreaMm2 = candLayout.usableAreaMm2;
  const usedArea = Math.min(usableAreaMm2, sourceUsedKeylineAreaMm2);
  const wastagePercent =
    sheetAreaMm2 > 0 ? Math.max(0, (1 - usedArea / sheetAreaMm2) * 100) : 100;
  const usableWastagePercent =
    usableAreaMm2 > 0 ? Math.max(0, (1 - usedArea / usableAreaMm2) * 100) : 100;

  const offcuts: OffcutZone[] = [];
  if (totalUps > 0) {
    const leftRemW = nMinL - margins.leftMm;
    const rightRemW = margins.leftMm + usableW - nMaxR;
    const topRemH = nMinT - margins.topMm;
    const bottomRemH = margins.topMm + usableH - nMaxB;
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
        xMm: nMaxR,
        yMm: margins.topMm,
        widthMm: rightRemW,
        heightMm: usableH,
        label: `${rightRemW.toFixed(1)} × ${usableH.toFixed(1)} mm`,
      });
    }
    if (topRemH >= 1) {
      offcuts.push({
        xMm: nMinL,
        yMm: margins.topMm,
        widthMm: Math.max(1, nMaxR - nMinL),
        heightMm: topRemH,
        label: `${Math.max(1, nMaxR - nMinL).toFixed(1)} × ${topRemH.toFixed(1)} mm`,
      });
    }
    if (bottomRemH >= 1) {
      offcuts.push({
        xMm: nMinL,
        yMm: nMaxB,
        widthMm: Math.max(1, nMaxR - nMinL),
        heightMm: bottomRemH,
        label: `${Math.max(1, nMaxR - nMinL).toFixed(1)} × ${bottomRemH.toFixed(1)} mm`,
      });
    }
  }

  const cutToCutWidthMm = totalUps > 0 ? +(nMaxR - nMinL).toFixed(1) : 0;
  const cutToCutHeightMm = totalUps > 0 ? +(nMaxB - nMinT).toFixed(1) : 0;
  const boardCuttingWidthMm =
    totalUps > 0
      ? +(cutToCutWidthMm + margins.leftMm + margins.rightMm).toFixed(1)
      : +sheetW.toFixed(1);
  const boardCuttingHeightMm =
    totalUps > 0
      ? +(cutToCutHeightMm + margins.topMm + margins.bottomMm).toFixed(1)
      : +sheetH.toFixed(1);

  return {
    ...candLayout,
    placements: nextPlacements,
    totalUps,
    totalBoardUps,
    usedKeylineAreaMm2: usedArea,
    wastagePercent,
    usableWastagePercent,
    offcuts,
    cutToCutWidthMm,
    cutToCutHeightMm,
    boardCuttingWidthMm,
    boardCuttingHeightMm,
  };
}

export function evaluateMovedPlacementsAcrossSheets(
  baseEvaluations: SheetEvaluation[],
  sourceSheetId: string,
  sourceStrategyIdx: number,
  movedPlacements: PlacementItem[],
  sourceUsedKeylineAreaMm2: number,
  margins: MarginConfig,
  machineLimits: MachineLimits
): SheetEvaluation[] {
  if (movedPlacements.length === 0 || baseEvaluations.length === 0) {
    return baseEvaluations;
  }

  let minLeft = Infinity;
  let minTop = Infinity;
  let maxRight = -Infinity;
  let maxBottom = -Infinity;
  for (const p of movedPlacements) {
    if (p.xMm < minLeft) minLeft = p.xMm;
    if (p.yMm < minTop) minTop = p.yMm;
    if (p.xMm + p.widthMm > maxRight) maxRight = p.xMm + p.widthMm;
    if (p.yMm + p.heightMm > maxBottom) maxBottom = p.yMm + p.heightMm;
  }

  const spanW = maxRight - minLeft;
  const spanH = maxBottom - minTop;

  const evalWithFitMode = (allowRawSheetEdge: boolean): SheetEvaluation[] => {
    return baseEvaluations.map((ev) => {
      const candidates: LayoutStrategyResult[] = [];
      for (let cIdx = 0; cIdx < ev.allLayouts.length; cIdx++) {
        const cand = ev.allLayouts[cIdx];
        const fitsUsable = spanW <= cand.usableWidthMm + 0.25 && spanH <= cand.usableHeightMm + 0.25;
        const fitsRaw =
          spanW <= cand.effectiveSheetWidthMm + 0.25 &&
          spanH <= cand.effectiveSheetHeightMm + 0.25;
        const isSourceStrat = ev.sheet.id === sourceSheetId && cIdx === sourceStrategyIdx;
        const alreadyInsideSource =
          isSourceStrat &&
          minLeft >= -0.25 &&
          minTop >= -0.25 &&
          maxRight <= cand.effectiveSheetWidthMm + 0.25 &&
          maxBottom <= cand.effectiveSheetHeightMm + 0.25;

        const qualifies = fitsUsable || (allowRawSheetEdge && (fitsRaw || alreadyInsideSource));
        if (!qualifies) continue;

        const keepExact =
          isSourceStrat &&
          minLeft >= -0.25 &&
          minTop >= -0.25 &&
          maxRight <= cand.effectiveSheetWidthMm + 0.25 &&
          maxBottom <= cand.effectiveSheetHeightMm + 0.25;

        candidates.push(
          buildMovedStrategyCandidate(
            cand,
            movedPlacements,
            sourceUsedKeylineAreaMm2,
            margins,
            minLeft,
            minTop,
            maxRight,
            maxBottom,
            keepExact
          )
        );
      }

      if (candidates.length === 0) {
        const zeroLayout: LayoutStrategyResult = {
          ...ev.bestLayout,
          placements: [],
          totalUps: 0,
          totalBoardUps: 0,
          usedKeylineAreaMm2: 0,
          wastagePercent: 100,
          usableWastagePercent: 100,
          cutToCutWidthMm: 0,
          cutToCutHeightMm: 0,
        };
        return {
          ...ev,
          bestLayout: zeroLayout,
          allLayouts: [zeroLayout],
          fits: false,
        };
      }

      candidates.sort((a, b) => {
        const aMach =
          checkMachineFit(a.effectiveSheetWidthMm, a.effectiveSheetHeightMm, machineLimits)
            .status === 'fits';
        const bMach =
          checkMachineFit(b.effectiveSheetWidthMm, b.effectiveSheetHeightMm, machineLimits)
            .status === 'fits';
        if (aMach !== bMach) return aMach ? -1 : 1;
        if (b.totalBoardUps !== a.totalBoardUps) return b.totalBoardUps - a.totalBoardUps;
        return a.wastagePercent - b.wastagePercent;
      });

      const bestLayout = candidates[0];
      const machineCheck = checkMachineFit(
        bestLayout.effectiveSheetWidthMm,
        bestLayout.effectiveSheetHeightMm,
        machineLimits
      );

      return {
        ...ev,
        bestLayout,
        allLayouts: candidates,
        fits: true,
        machineStatus: machineCheck.status,
        machineNote:
          bestLayout.cutMultiplier > 1 && machineCheck.status === 'fits'
            ? `${bestLayout.cutDivisionLabel} (${formatInches(bestLayout.effectiveSheetWidthMm)}×${formatInches(bestLayout.effectiveSheetHeightMm)} in) feeds OK`
            : machineCheck.note,
      };
    });
  };

  let updated = evalWithFitMode(false);
  if (!updated.some((e) => e.fits)) {
    updated = evalWithFitMode(true);
  }

  const sorted = [...updated].sort((a, b) => {
    if (machineLimits.onlyMachineCompatible) {
      const aMach = a.machineStatus === 'fits';
      const bMach = b.machineStatus === 'fits';
      if (aMach !== bMach) return aMach ? -1 : 1;
    }
    if (a.fits !== b.fits) return a.fits ? -1 : 1;
    if (Math.abs(a.bestLayout.wastagePercent - b.bestLayout.wastagePercent) > 0.01) {
      return a.bestLayout.wastagePercent - b.bestLayout.wastagePercent;
    }
    if (b.bestLayout.totalBoardUps !== a.bestLayout.totalBoardUps) {
      return b.bestLayout.totalBoardUps - a.bestLayout.totalBoardUps;
    }
    return a.bestLayout.sheetAreaMm2 - b.bestLayout.sheetAreaMm2;
  });

  sorted.forEach((ev, idx) => {
    ev.rank = idx + 1;
    const machineEligible =
      !machineLimits.onlyMachineCompatible || ev.machineStatus === 'fits';
    ev.isOptimal = idx === 0 && ev.fits && machineEligible;
  });

  return sorted;
}
