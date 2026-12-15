export type KeylineSource = 'preset' | 'svg' | 'dxf' | 'image' | 'pdf' | 'manual';

export interface NormalizedRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface KeylineData {
  id: string;
  name: string;
  source: KeylineSource;
  widthMm: number;
  heightMm: number;
  detectedWidthMm?: number;
  detectedHeightMm?: number;
  svgInnerMarkup?: string;
  svgViewBox?: {
    minX: number;
    minY: number;
    width: number;
    height: number;
  };
  imageDataUrl?: string;
  detectionNote?: string;
  pdfPageCount?: number;
  pdfActivePage?: number;
  pdfPageWidthMm?: number;
  pdfPageHeightMm?: number;
  pdfFullPageImageDataUrl?: string;
  pdfCropNorm?: NormalizedRect;
  pdfAutoCropNorm?: NormalizedRect;
}

export interface MarginConfig {
  leftMm: number;
  rightMm: number;
  topMm: number;
  bottomMm: number;
}

export type SheetUnit = 'in' | 'mm';

export interface SheetSpec {
  id: string;
  name: string;
  widthMm: number;
  heightMm: number;
  displayUnit: SheetUnit;
  isPreset: boolean;
  enabled: boolean;
}

export type RotationPolicy =
  | 'auto'
  | 'both_90_180'
  | 'mixed'
  | 'interlock'
  | '0'
  | '90'
  | '180'
  | '270';
export type KeylineRotationMode = 'auto' | 'both_90_180' | 'allow_90' | 'allow_180' | 'fixed';
export type SheetOrientationPolicy = 'fixed' | 'auto';
export type CutDivision = 'auto' | '1/1' | '1/2' | '1/4' | '1/8';
export type RotationDeg = 0 | 90 | 180 | 270;

export interface InterlockProfile {
  hPairWidthMm: number;
  hMateXMm: number;
  hMateYMm: number;
  hRowPitchMm: number;
  hColPitchMm: number;
  vPairHeightMm: number;
  vMateXMm: number;
  vMateYMm: number;
  vRowPitchMm: number;
  vColPitchMm: number;
  savesSpace: boolean;
  fillFraction: number;
}

export interface PlacementItem {
  index: number;
  xMm: number;
  yMm: number;
  widthMm: number;
  heightMm: number;
  rotated: boolean;
  rotationDeg: RotationDeg;
  keylineId?: string;
  partLabel?: string;
}

export interface PlacementOverride {
  rotationDeg?: RotationDeg;
  xMm?: number;
  yMm?: number;
}

export interface OffcutZone {
  xMm: number;
  yMm: number;
  widthMm: number;
  heightMm: number;
  label: string;
}

export interface LayoutStrategyResult {
  strategyName: string;
  sheetRotated: boolean;
  cutDivisionLabel: '1/1 Full' | '1/2 Cut' | '1/4 Cut' | '1/8 Cut';
  cutMultiplier: number;
  fullSheetWidthMm: number;
  fullSheetHeightMm: number;
  effectiveSheetWidthMm: number;
  effectiveSheetHeightMm: number;
  usableWidthMm: number;
  usableHeightMm: number;
  totalUps: number;
  totalBoardUps: number;
  colsPrimary: number;
  rowsPrimary: number;
  upsPrimary: number;
  upsSecondary: number;
  placements: PlacementItem[];
  offcuts: OffcutZone[];
  cutToCutWidthMm: number;
  cutToCutHeightMm: number;
  boardCuttingWidthMm: number;
  boardCuttingHeightMm: number;
  isInterlocked: boolean;
  isCombined?: boolean;
  setsPerCut?: number;
  setsPerBoard?: number;
  partCounts?: Array<{ keylineId: string; name: string; countPerCut: number }>;
  sheetAreaMm2: number;
  usableAreaMm2: number;
  usedKeylineAreaMm2: number;
  wastagePercent: number;
  usableWastagePercent: number;
  marginWastePercent: number;
}

export type BoardType = 'cyber_xl' | 'kappa' | 'art_card';
export type KappaColor = 'grey_back' | 'grey_grey' | 'white_grey';
export type MaterialGroup = 'kappa' | 'art_card' | 'cyber_xl' | 'partition';

export interface ProjectKeylineItem {
  id: string;
  keyline: KeylineData;
  materialGroup: MaterialGroup;
  qtyPerSet: number;
  enabled?: boolean;
  baseRotationDeg?: RotationDeg;
  rotationMode?: KeylineRotationMode;
}

export interface MachineLimits {
  minShortIn: number;
  minLongIn: number;
  maxShortIn: number;
  maxLongIn: number;
  onlyMachineCompatible: boolean;
}

export type MachineFitStatus = 'fits' | 'too_small' | 'too_large';

export interface SheetEvaluation {
  sheet: SheetSpec;
  bestLayout: LayoutStrategyResult;
  allLayouts: LayoutStrategyResult[];
  rank: number;
  isOptimal: boolean;
  fits: boolean;
  machineStatus: MachineFitStatus;
  machineNote: string;
}

export interface PlannedLayoutPage {
  pageId: string;
  pageNumber: number;
  title: string;
  materialGroup: MaterialGroup;
  items: ProjectKeylineItem[];
  evaluations: SheetEvaluation[];
  isCombined: boolean;
  combinationNote: string;
}

export interface JobSpecOverrides {
  layoutSection?: string;
  cartonSize?: string;
  cutToCut?: string;
  standardBoard?: string;
  noOfCut?: string;
  customBoard?: string;
  boardCutting?: string;
  artworkGap?: string;
  sheetWastage?: string;
}

export interface JobSpecData {
  date: string;
  customerName: string;
  jobName: string;
  cartonSize: string;
  cartonType: string;
  boardGsm: string;
  fluteType: string;
  noPly: string;
  kraftGsm: string;
  noOfColors: string;
  finish: string;
  punch: string;
  machine: string;
  stitchingPasting: string;
  preparedBy: string;
  approvedBy: string;
  specOverrides?: JobSpecOverrides;
}
