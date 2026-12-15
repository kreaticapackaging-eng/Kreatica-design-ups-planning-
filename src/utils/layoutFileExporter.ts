import type {
  JobSpecData,
  KeylineData,
  LayoutStrategyResult,
  MarginConfig,
  MaterialGroup,
  PlannedLayoutPage,
  ProjectKeylineItem,
  SheetEvaluation,
} from '../types/layout';
import { formatInches } from './impositionEngine';

const PART_STROKE_COLORS = ['#1d4ed8', '#047857', '#7c3aed', '#b45309', '#be185d'];

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Failed to load image for PDF export.'));
    img.src = src;
  });
}

async function getKeylineDrawable(keyline: KeylineData): Promise<HTMLImageElement | null> {
  if (keyline.svgInnerMarkup && keyline.svgViewBox) {
    const vb = keyline.svgViewBox;
    const svgXml = `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="${Math.max(
      1,
      Math.round((800 * vb.height) / Math.max(0.1, vb.width))
    )}" viewBox="${vb.minX} ${vb.minY} ${vb.width} ${vb.height}" preserveAspectRatio="none">${keyline.svgInnerMarkup}</svg>`;
    const blob = new Blob([svgXml], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    try {
      return await loadImage(url);
    } finally {
      URL.revokeObjectURL(url);
    }
  }
  if (keyline.imageDataUrl) {
    return loadImage(keyline.imageDataUrl);
  }
  return null;
}

function getGroupTitleUpper(group: MaterialGroup): string {
  switch (group) {
    case 'kappa':
      return 'KAPPA BOARD';
    case 'art_card':
      return 'ART CARD';
    case 'cyber_xl':
      return 'CYBER XL';
    case 'partition':
      return 'PARTITION SEPARATION';
  }
}

interface RenderedPageBytes {
  jpegBytes: Uint8Array;
  pxW: number;
  pxH: number;
}

export interface AutoSpecFields {
  layoutSection: string;
  cartonSize: string;
  cutToCut: string;
  standardBoard: string;
  noOfCut: string;
  customBoard: string;
  boardCutting: string;
  artworkGap: string;
  sheetWastage: string;
}

export function computeAutoSpecFields(params: {
  pageNumber?: number;
  totalPages?: number;
  materialGroup: MaterialGroup;
  items: ProjectKeylineItem[];
  evaluation: SheetEvaluation | null;
  strategy: LayoutStrategyResult | null;
  gapMm: number;
}): AutoSpecFields {
  const {
    pageNumber = 1,
    totalPages = 1,
    materialGroup,
    items,
    evaluation,
    strategy,
    gapMm,
  } = params;
  const primaryKeyline = items[0]?.keyline;

  const layoutSection =
    totalPages > 1
      ? `${getGroupTitleUpper(materialGroup)} (P.${pageNumber}/${totalPages})`
      : getGroupTitleUpper(materialGroup);

  const cartonSize =
    items.length > 1
      ? `${items.length} COMBINED PARTS`
      : primaryKeyline
      ? `${primaryKeyline.widthMm} × ${primaryKeyline.heightMm} MM`
      : 'AS PER KLD';

  if (!evaluation || !strategy) {
    return {
      layoutSection,
      cartonSize,
      cutToCut: '-',
      standardBoard: '-',
      noOfCut: '-',
      customBoard: '-',
      boardCutting: '-',
      artworkGap: `${gapMm} MM`,
      sheetWastage: '-',
    };
  }

  const standardBoard = strategy.isCombined
    ? `${formatInches(strategy.fullSheetWidthMm)} × ${formatInches(
        strategy.fullSheetHeightMm
      )} IN — EACH ${strategy.setsPerBoard ?? strategy.totalBoardUps} SETS (${strategy.totalBoardUps} PCS)`
    : `${formatInches(strategy.fullSheetWidthMm)} × ${formatInches(
        strategy.fullSheetHeightMm
      )} IN — ${strategy.totalBoardUps} UPS`;

  const noOfCut = strategy.isCombined
    ? `${strategy.cutDivisionLabel.replace(' Cut', '')} — PER CUT ${strategy.setsPerCut ?? 0} SETS (${strategy.totalUps} PCS)`
    : strategy.cutMultiplier > 1
    ? `${strategy.cutDivisionLabel.replace(' Cut', '')} — PER CUT ${strategy.totalUps} UPS`
    : `1/1 FULL — ${strategy.totalUps} UPS`;

  return {
    layoutSection,
    cartonSize,
    cutToCut: `${strategy.cutToCutWidthMm} × ${strategy.cutToCutHeightMm} MM`,
    standardBoard,
    noOfCut,
    customBoard: evaluation.sheet.isPreset
      ? '-'
      : `${evaluation.sheet.name} (${strategy.totalBoardUps} UPS)`,
    boardCutting: `${strategy.boardCuttingWidthMm} × ${strategy.boardCuttingHeightMm} MM`,
    artworkGap: `${gapMm} MM`,
    sheetWastage: `${strategy.wastagePercent.toFixed(1)}% (${(100 - strategy.wastagePercent).toFixed(1)}% YIELD)`,
  };
}

async function renderPlanningPageJpeg(params: {
  pageTitle: string;
  pageNumber: number;
  totalPages: number;
  materialGroup: MaterialGroup;
  items: ProjectKeylineItem[];
  evaluation: SheetEvaluation;
  strategy: LayoutStrategyResult;
  margins: MarginConfig;
  gapMm: number;
  jobSpec: JobSpecData;
}): Promise<RenderedPageBytes> {
  const {
    pageTitle,
    pageNumber,
    totalPages,
    materialGroup,
    items,
    evaluation,
    strategy,
    margins,
    gapMm,
    jobSpec,
  } = params;

  const W = 2970;
  const H = 2100;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas unavailable for PDF export.');

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, W, H);

  const specPanelX = 2120;
  const specPanelW = W - specPanelX - 48;
  const drawingAreaX = 95;
  const drawingAreaY = 120;
  const drawingAreaW = specPanelX - drawingAreaX - 65;
  const drawingAreaH = H - drawingAreaY - 120;

  const primaryKeyline = items[0]?.keyline;

  ctx.fillStyle = '#0f172a';
  ctx.font = 'bold 32px sans-serif';
  ctx.fillText(
    totalPages > 1
      ? `PACKAGING LAYOUT PLAN — PAGE ${pageNumber}/${totalPages}: ${pageTitle.toUpperCase()}`
      : `PACKAGING UPS & LAYOUT PLANNING SHEET`,
    60,
    58,
    W - 120
  );

  ctx.fillStyle = '#475569';
  ctx.font = '500 19px monospace';
  const partsSummary =
    items.length > 1
      ? items.map((it) => `${it.keyline.name} (${it.keyline.widthMm}×${it.keyline.heightMm}mm)`).join(' + ')
      : `Keyline: ${primaryKeyline?.widthMm ?? 0} × ${primaryKeyline?.heightMm ?? 0} mm`;
  ctx.fillText(
    `${partsSummary} · Gap: ${gapMm} mm · Margins L${margins.leftMm}/R${margins.rightMm}/T${margins.topMm}/B${margins.bottomMm} mm`,
    60,
    90,
    specPanelX - 80
  );

  const sheetW = strategy.effectiveSheetWidthMm;
  const sheetH = strategy.effectiveSheetHeightMm;
  const scale = Math.min(drawingAreaW / Math.max(1, sheetW), drawingAreaH / Math.max(1, sheetH));
  const drawW = sheetW * scale;
  const drawH = sheetH * scale;
  const originX = drawingAreaX + (drawingAreaW - drawW) / 2;
  const originY = drawingAreaY + (drawingAreaH - drawH) / 2;

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(originX, originY, drawW, drawH);
  ctx.strokeStyle = '#0f172a';
  ctx.lineWidth = 2.4;
  ctx.strokeRect(originX, originY, drawW, drawH);

  if (margins.bottomMm > 0) {
    const gripH = margins.bottomMm * scale;
    ctx.fillStyle = 'rgba(217, 119, 6, 0.14)';
    ctx.fillRect(originX, originY + drawH - gripH, drawW, gripH);
    ctx.strokeStyle = '#d97706';
    ctx.lineWidth = 1.4;
    ctx.setLineDash([8, 6]);
    ctx.beginPath();
    ctx.moveTo(originX, originY + drawH - gripH);
    ctx.lineTo(originX + drawW, originY + drawH - gripH);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  const usableX = originX + margins.leftMm * scale;
  const usableY = originY + margins.topMm * scale;
  const usableW = strategy.usableWidthMm * scale;
  const usableH = strategy.usableHeightMm * scale;
  ctx.strokeStyle = '#1d4ed8';
  ctx.lineWidth = 1.4;
  ctx.setLineDash([10, 6]);
  ctx.strokeRect(usableX, usableY, usableW, usableH);
  ctx.setLineDash([]);

  const drawableMap = new Map<string, HTMLImageElement | null>();
  const itemIndexMap = new Map<string, number>();
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    itemIndexMap.set(it.id, i);
    drawableMap.set(it.id, await getKeylineDrawable(it.keyline));
  }

  for (const placement of strategy.placements) {
    const resolvedId = placement.keylineId ?? items[0]?.id ?? '';
    const keyImg = drawableMap.get(resolvedId) ?? null;
    const partIdx = itemIndexMap.get(resolvedId) ?? 0;
    const partColor = PART_STROKE_COLORS[partIdx % PART_STROKE_COLORS.length];

    const px = originX + placement.xMm * scale;
    const py = originY + placement.yMm * scale;
    const pw = placement.widthMm * scale;
    const ph = placement.heightMm * scale;
    const cx = px + pw / 2;
    const cy = py + ph / 2;
    const rotRad = (placement.rotationDeg * Math.PI) / 180;
    const baseW = placement.rotationDeg === 90 || placement.rotationDeg === 270 ? ph : pw;
    const baseH = placement.rotationDeg === 90 || placement.rotationDeg === 270 ? pw : ph;

    if (strategy.isCombined) {
      ctx.strokeStyle = partColor;
      ctx.lineWidth = 1.6;
      ctx.setLineDash([6, 4]);
      ctx.strokeRect(px, py, pw, ph);
      ctx.setLineDash([]);
    }

    if (keyImg) {
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(rotRad);
      ctx.globalCompositeOperation = 'multiply';
      ctx.drawImage(keyImg, -baseW / 2, -baseH / 2, baseW, baseH);
      ctx.restore();
    } else {
      ctx.strokeStyle = partColor;
      ctx.lineWidth = 1.6;
      ctx.strokeRect(px, py, pw, ph);
    }

    if (pw > 38 && ph > 24) {
      const rotSuffix =
        placement.rotationDeg !== 0 && pw > 74 ? ` ${placement.rotationDeg}°` : '';
      const labelText = strategy.isCombined
        ? `P${partIdx + 1} #${placement.index}${rotSuffix}`
        : `#${placement.index}${rotSuffix}`;
      const boxW = Math.min(pw - 6, Math.max(strategy.isCombined ? 72 : 46, labelText.length * 9 + 12));
      ctx.fillStyle = 'rgba(255,255,255,0.68)';
      ctx.fillRect(cx - boxW / 2, cy - 12, boxW, 24);
      ctx.fillStyle = strategy.isCombined ? partColor : '#0f172a';
      ctx.font = 'bold 13px monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(labelText, cx, cy);
    }
  }
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';

  ctx.strokeStyle = '#1d4ed8';
  ctx.fillStyle = '#1d4ed8';
  ctx.lineWidth = 1.6;

  ctx.beginPath();
  ctx.moveTo(originX, originY - 26);
  ctx.lineTo(originX + drawW, originY - 26);
  ctx.moveTo(originX, originY - 38);
  ctx.lineTo(originX, originY - 6);
  ctx.moveTo(originX + drawW, originY - 38);
  ctx.lineTo(originX + drawW, originY - 6);
  ctx.stroke();
  ctx.font = 'bold 24px monospace';
  ctx.textAlign = 'center';
  ctx.fillText(
    `${sheetW.toFixed(2)} mm (${formatInches(sheetW)} in)`,
    originX + drawW / 2,
    originY - 36
  );

  ctx.beginPath();
  ctx.moveTo(originX - 28, originY);
  ctx.lineTo(originX - 28, originY + drawH);
  ctx.moveTo(originX - 40, originY);
  ctx.lineTo(originX - 6, originY);
  ctx.moveTo(originX - 40, originY + drawH);
  ctx.lineTo(originX - 6, originY + drawH);
  ctx.stroke();

  ctx.save();
  ctx.translate(originX - 40, originY + drawH / 2);
  ctx.rotate(-Math.PI / 2);
  ctx.fillText(`${sheetH.toFixed(2)} mm (${formatInches(sheetH)} in)`, 0, 0);
  ctx.restore();

  ctx.fillStyle = '#0f172a';
  ctx.font = '600 20px monospace';
  ctx.fillText(
    `CUT TO CUT: ${strategy.cutToCutWidthMm} × ${strategy.cutToCutHeightMm} MM   |   BOARD CUTTING SIZE: ${strategy.boardCuttingWidthMm} × ${strategy.boardCuttingHeightMm} MM`,
    originX + drawW / 2,
    originY + drawH + 40
  );
  ctx.textAlign = 'left';

  const specTop = 120;
  ctx.strokeStyle = '#cbd5e1';
  ctx.lineWidth = 2;
  ctx.strokeRect(specPanelX, specTop, specPanelW, H - specTop - 60);

  ctx.fillStyle = '#0f172a';
  ctx.fillRect(specPanelX, specTop, specPanelW, 56);
  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 23px sans-serif';
  ctx.fillText(
    totalPages > 1 ? `SPEC — PAGE ${pageNumber}/${totalPages}` : 'PRODUCTION SPECIFICATION',
    specPanelX + 20,
    specTop + 37
  );

  const autoFields = computeAutoSpecFields({
    pageNumber,
    totalPages,
    materialGroup,
    items,
    evaluation,
    strategy,
    gapMm,
  });
  const ov = jobSpec.specOverrides;
  const pickSpec = (overrideVal: string | undefined, autoVal: string) =>
    overrideVal !== undefined ? overrideVal || '-' : autoVal || '-';

  const partBreakdown =
    strategy.isCombined && strategy.partCounts
      ? strategy.partCounts.map((pc) => `${pc.name} ×${pc.countPerCut}`).join(' + ')
      : null;

  const rows: Array<[string, string, boolean?]> = [
    ['DATE', jobSpec.date || '—'],
    ['CUSTOMER NAME', jobSpec.customerName || '—'],
    ['JOB NAME', jobSpec.jobName || primaryKeyline?.name || '—'],
    ['LAYOUT SECTION', pickSpec(ov?.layoutSection, autoFields.layoutSection), true],
    ['CARTON SIZE', pickSpec(ov?.cartonSize, autoFields.cartonSize)],
    ['CARTON TYPE', jobSpec.cartonType || '—'],
    ['BOARD / GRADE', jobSpec.boardGsm || getGroupTitleUpper(materialGroup)],
    ['FLUTE / PLY', `${jobSpec.fluteType || '-'} / ${jobSpec.noPly || '-'}`],
    ['KRAFT GSM', jobSpec.kraftGsm || '-'],
    ['CUT TO CUT', pickSpec(ov?.cutToCut, autoFields.cutToCut)],
    ['STANDARD SIZE BOARD', pickSpec(ov?.standardBoard, autoFields.standardBoard), true],
    ['NO OF CUT', pickSpec(ov?.noOfCut, autoFields.noOfCut)],
    ...(partBreakdown ? ([['COMBINED PARTS', partBreakdown, true]] as Array<[string, string, boolean?]>) : []),
    ['CUSTOM SIZE BOARD', pickSpec(ov?.customBoard, autoFields.customBoard)],
    ['BOARD CUTTING SIZE', pickSpec(ov?.boardCutting, autoFields.boardCutting)],
    ['ARTWORK UPS GAP', pickSpec(ov?.artworkGap, autoFields.artworkGap)],
    ['SHEET WASTAGE', pickSpec(ov?.sheetWastage, autoFields.sheetWastage)],
    ['NO OF COLORS', jobSpec.noOfColors || '4 COLOR'],
    ['FINISH', jobSpec.finish || '-'],
    ['PUNCH (FRONT/REV)', jobSpec.punch || 'FRONT'],
    ['MACHINE', jobSpec.machine || 'AUTO'],
    ['STITCHING / PASTING', jobSpec.stitchingPasting || '-'],
    ['PREPARED BY', jobSpec.preparedBy || '-'],
    ['APPROVED BY', jobSpec.approvedBy || '-'],
  ];

  const rowH = Math.floor((H - specTop - 60 - 56) / rows.length);
  rows.forEach(([label, val, highlight], idx) => {
    const ry = specTop + 56 + idx * rowH;
    if (idx % 2 === 1) {
      ctx.fillStyle = '#f8fafc';
      ctx.fillRect(specPanelX + 1, ry, specPanelW - 2, rowH);
    }
    ctx.strokeStyle = '#e2e8f0';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(specPanelX, ry + rowH);
    ctx.lineTo(specPanelX + specPanelW, ry + rowH);
    ctx.stroke();

    ctx.fillStyle = highlight ? '#b91c1c' : '#334155';
    ctx.font = 'bold 16px monospace';
    ctx.fillText(label, specPanelX + 16, ry + rowH * 0.62);

    ctx.fillStyle = '#0f172a';
    ctx.font = '600 17px sans-serif';
    ctx.fillText(`:  ${val.toUpperCase()}`, specPanelX + 265, ry + rowH * 0.62, specPanelW - 282);
  });

  const jpegDataUrl = canvas.toDataURL('image/jpeg', 0.93);
  const base64 = jpegDataUrl.split(',')[1];
  const rawBin = atob(base64);
  const jpegBytes = new Uint8Array(rawBin.length);
  for (let i = 0; i < rawBin.length; i++) {
    jpegBytes[i] = rawBin.charCodeAt(i);
  }

  return { jpegBytes, pxW: W, pxH: H };
}

export async function exportLayoutPlanningPdf(
  evaluation: SheetEvaluation,
  strategy: LayoutStrategyResult,
  keyline: KeylineData,
  margins: MarginConfig,
  gapMm: number,
  jobSpec: JobSpecData,
  items?: ProjectKeylineItem[],
  materialGroup: MaterialGroup = 'cyber_xl',
  pageTitle?: string
): Promise<void> {
  const effectiveItems: ProjectKeylineItem[] =
    items && items.length > 0
      ? items
      : [{ id: keyline.id, keyline, materialGroup, qtyPerSet: 1 }];

  const rendered = await renderPlanningPageJpeg({
    pageTitle: pageTitle ?? keyline.name,
    pageNumber: 1,
    totalPages: 1,
    materialGroup,
    items: effectiveItems,
    evaluation,
    strategy,
    margins,
    gapMm,
    jobSpec,
  });

  const pdfBytes = buildMultiImagePdf([rendered], 1190.55, 841.89);
  triggerPdfDownload(pdfBytes, `${jobSpec.jobName || keyline.name}_ups_planning.pdf`);
}

export async function exportMultiPageLayoutPdf(
  pages: PlannedLayoutPage[],
  selectedSheetIdsByPage: Record<string, string>,
  selectedStrategyIdxByPage: Record<string, number>,
  margins: MarginConfig,
  gapMm: number,
  jobSpec: JobSpecData
): Promise<void> {
  if (pages.length === 0) return;

  const renderedPages: RenderedPageBytes[] = [];
  for (let idx = 0; idx < pages.length; idx++) {
    const page = pages[idx];
    const selectedSheetId = selectedSheetIdsByPage[page.pageId];
    const evaluation =
      page.evaluations.find((e) => e.sheet.id === selectedSheetId) ?? page.evaluations[0];
    if (!evaluation) continue;
    const stratIdx = selectedStrategyIdxByPage[page.pageId] ?? 0;
    const strategy = evaluation.allLayouts[stratIdx] ?? evaluation.bestLayout;

    const rendered = await renderPlanningPageJpeg({
      pageTitle: page.title,
      pageNumber: idx + 1,
      totalPages: pages.length,
      materialGroup: page.materialGroup,
      items: page.items,
      evaluation,
      strategy,
      margins,
      gapMm,
      jobSpec,
    });
    renderedPages.push(rendered);
  }

  if (renderedPages.length === 0) return;
  const pdfBytes = buildMultiImagePdf(renderedPages, 1190.55, 841.89);
  const baseName = jobSpec.jobName || pages[0].items[0]?.keyline.name || 'packaging';
  triggerPdfDownload(pdfBytes, `${baseName}_multi_page_layout.pdf`);
}

function triggerPdfDownload(pdfBytes: Uint8Array, rawFileName: string) {
  const pdfBuffer = pdfBytes.buffer.slice(
    pdfBytes.byteOffset,
    pdfBytes.byteOffset + pdfBytes.byteLength
  ) as ArrayBuffer;
  const blob = new Blob([pdfBuffer], { type: 'application/pdf' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  const safeName = rawFileName
    .toLowerCase()
    .replace(/\.pdf$/i, '')
    .replace(/[^a-z0-9]+/g, '_');
  a.href = url;
  a.download = `${safeName}.pdf`;
  a.click();
  URL.revokeObjectURL(url);
}

function buildMultiImagePdf(
  pages: RenderedPageBytes[],
  pagePtW: number,
  pagePtH: number
): Uint8Array {
  const enc = new TextEncoder();
  const chunks: Uint8Array[] = [];
  const offsets: number[] = [0];
  let byteLen = 0;

  const pushStr = (s: string) => {
    const b = enc.encode(s);
    chunks.push(b);
    byteLen += b.length;
  };
  const pushBytes = (b: Uint8Array) => {
    chunks.push(b);
    byteLen += b.length;
  };

  pushStr('%PDF-1.4\n');

  offsets.push(byteLen);
  pushStr('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');

  const pageObjRefs = pages.map((_, i) => `${3 + i * 3} 0 R`).join(' ');
  offsets.push(byteLen);
  pushStr(`2 0 obj\n<< /Type /Pages /Kids [${pageObjRefs}] /Count ${pages.length} >>\nendobj\n`);

  pages.forEach((p, i) => {
    const pageId = 3 + i * 3;
    const imgId = pageId + 1;
    const contentId = pageId + 2;

    offsets.push(byteLen);
    pushStr(
      `${pageId} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pagePtW} ${pagePtH}] /Resources << /XObject << /Im${i} ${imgId} 0 R >> >> /Contents ${contentId} 0 R >>\nendobj\n`
    );

    offsets.push(byteLen);
    pushStr(
      `${imgId} 0 obj\n<< /Type /XObject /Subtype /Image /Width ${p.pxW} /Height ${p.pxH} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${p.jpegBytes.length} >>\nstream\n`
    );
    pushBytes(p.jpegBytes);
    pushStr('\nendstream\nendobj\n');

    const content = `q\n${pagePtW} 0 0 ${pagePtH} 0 0 cm\n/Im${i} Do\nQ\n`;
    offsets.push(byteLen);
    pushStr(
      `${contentId} 0 obj\n<< /Length ${content.length} >>\nstream\n${content}endstream\nendobj\n`
    );
  });

  const xrefPos = byteLen;
  pushStr(`xref\n0 ${offsets.length}\n`);
  pushStr('0000000000 65535 f \n');
  for (let i = 1; i < offsets.length; i++) {
    pushStr(`${String(offsets[i]).padStart(10, '0')} 00000 n \n`);
  }
  pushStr(
    `trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF`
  );

  const out = new Uint8Array(byteLen);
  let pos = 0;
  for (const c of chunks) {
    out.set(c, pos);
    pos += c.length;
  }
  return out;
}
