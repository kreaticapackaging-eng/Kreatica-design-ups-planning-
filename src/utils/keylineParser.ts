import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import type { KeylineData, MaterialGroup, NormalizedRect } from '../types/layout';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

const MM_PER_INCH = 25.4;

function parseLengthWithUnit(raw: string | null): { value: number; unit: string } | null {
  if (!raw) return null;
  const match = raw.trim().match(/^([+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)\s*([a-zA-Z%]*)$/);
  if (!match) return null;
  const value = parseFloat(match[1]);
  if (!Number.isFinite(value) || value <= 0) return null;
  return { value, unit: (match[2] || 'px').toLowerCase() };
}

function unitToMmFactor(unit: string, isIllustrator: boolean): number {
  switch (unit) {
    case 'mm':
      return 1;
    case 'cm':
      return 10;
    case 'm':
      return 1000;
    case 'in':
      return MM_PER_INCH;
    case 'pt':
      return MM_PER_INCH / 72;
    case 'pc':
      return MM_PER_INCH / 6;
    case 'px':
    case '':
      return isIllustrator ? MM_PER_INCH / 72 : MM_PER_INCH / 96;
    default:
      return MM_PER_INCH / 96;
  }
}

export function roundMm(val: number): number {
  return Math.round(val * 100) / 100;
}

export async function parseSvgKeyline(svgText: string, fileName: string): Promise<KeylineData> {
  const parser = new DOMParser();
  const doc = parser.parseFromString(svgText, 'image/svg+xml');
  const svgEl = doc.querySelector('svg');
  if (!svgEl) {
    throw new Error('No <svg> root element found in the uploaded file.');
  }

  const isIllustrator =
    /Adobe Illustrator/i.test(svgText) ||
    svgEl.hasAttribute('data-name') ||
    /xmlns:i=/.test(svgText);

  const widthAttr = parseLengthWithUnit(svgEl.getAttribute('width'));
  const heightAttr = parseLengthWithUnit(svgEl.getAttribute('height'));
  const viewBoxAttr = svgEl.getAttribute('viewBox');
  let vb: { minX: number; minY: number; width: number; height: number } | null = null;

  if (viewBoxAttr) {
    const parts = viewBoxAttr
      .trim()
      .split(/[\s,]+/)
      .map(Number);
    if (parts.length === 4 && parts.every(Number.isFinite) && parts[2] > 0 && parts[3] > 0) {
      vb = { minX: parts[0], minY: parts[1], width: parts[2], height: parts[3] };
    }
  }

  let mmPerUnitX = unitToMmFactor('px', isIllustrator);
  let mmPerUnitY = unitToMmFactor('px', isIllustrator);
  let unitNote = isIllustrator ? 'Illustrator 72 dpi scale' : '96 dpi CSS px scale';

  if (widthAttr && widthAttr.unit !== '%') {
    const physicalW = widthAttr.value * unitToMmFactor(widthAttr.unit, isIllustrator);
    if (vb) {
      mmPerUnitX = physicalW / vb.width;
    } else {
      mmPerUnitX = unitToMmFactor(widthAttr.unit, isIllustrator);
    }
    unitNote = `SVG ${widthAttr.unit || 'px'} units`;
  }
  if (heightAttr && heightAttr.unit !== '%') {
    const physicalH = heightAttr.value * unitToMmFactor(heightAttr.unit, isIllustrator);
    if (vb) {
      mmPerUnitY = physicalH / vb.height;
    } else {
      mmPerUnitY = unitToMmFactor(heightAttr.unit, isIllustrator);
    }
  }

  const cleanClone = svgEl.cloneNode(true) as SVGSVGElement;
  cleanClone.querySelectorAll('script, title, desc, metadata').forEach((el) => el.remove());

  const innerMarkup = cleanClone.innerHTML;

  let tightBox = vb ?? { minX: 0, minY: 0, width: 100, height: 100 };
  if (typeof document !== 'undefined') {
    const tempSvg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    tempSvg.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
    tempSvg.style.position = 'fixed';
    tempSvg.style.left = '-99999px';
    tempSvg.style.top = '-99999px';
    tempSvg.style.width = '1000px';
    tempSvg.style.height = '1000px';
    tempSvg.style.visibility = 'hidden';
    tempSvg.style.pointerEvents = 'none';

    const wrapperG = document.createElementNS('http://www.w3.org/2000/svg', 'g');
    wrapperG.innerHTML = innerMarkup;
    tempSvg.appendChild(wrapperG);
    document.body.appendChild(tempSvg);

    try {
      const bbox = wrapperG.getBBox();
      if (bbox && bbox.width > 0.01 && bbox.height > 0.01) {
        tightBox = {
          minX: bbox.x,
          minY: bbox.y,
          width: bbox.width,
          height: bbox.height,
        };
      }
    } catch {
      // Fallback to viewBox
    } finally {
      document.body.removeChild(tempSvg);
    }
  }

  const widthMm = roundMm(tightBox.width * mmPerUnitX);
  const heightMm = roundMm(tightBox.height * mmPerUnitY);

  return {
    id: `keyline-${Date.now()}`,
    name: fileName.replace(/\.[^.]+$/, ''),
    source: 'svg',
    widthMm: Math.max(1, widthMm),
    heightMm: Math.max(1, heightMm),
    detectedWidthMm: Math.max(1, widthMm),
    detectedHeightMm: Math.max(1, heightMm),
    svgInnerMarkup: innerMarkup,
    svgViewBox: tightBox,
    detectionNote: `Tight vector bounds measured (${unitNote}). Verify end-to-end mm if exported without physical units.`,
  };
}

export function parseDxfKeyline(dxfText: string, fileName: string): KeylineData {
  const rawLines = dxfText.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
  const pairs: Array<{ code: number; value: string }> = [];
  for (let i = 0; i + 1 < rawLines.length; i += 2) {
    const code = parseInt(rawLines[i].trim(), 10);
    const value = rawLines[i + 1].trim();
    if (!Number.isNaN(code)) {
      pairs.push({ code, value });
    }
  }

  let unitFactor = 1;
  let unitLabel = 'mm (default)';

  for (let i = 0; i < pairs.length; i++) {
    if (pairs[i].code === 9 && pairs[i].value === '$INSUNITS') {
      for (let j = i + 1; j < Math.min(i + 6, pairs.length); j++) {
        if (pairs[j].code === 70) {
          const ins = parseInt(pairs[j].value, 10);
          if (ins === 1) {
            unitFactor = MM_PER_INCH;
            unitLabel = 'inches ($INSUNITS=1)';
          } else if (ins === 4) {
            unitFactor = 1;
            unitLabel = 'mm ($INSUNITS=4)';
          } else if (ins === 5) {
            unitFactor = 10;
            unitLabel = 'cm ($INSUNITS=5)';
          } else if (ins === 6) {
            unitFactor = 1000;
            unitLabel = 'meters ($INSUNITS=6)';
          }
          break;
        }
      }
      break;
    }
  }

  let inEntities = false;
  const entities: Array<{ type: string; tags: Array<{ code: number; value: string }> }> = [];
  let currentEntity: { type: string; tags: Array<{ code: number; value: string }> } | null = null;

  for (let i = 0; i < pairs.length; i++) {
    const p = pairs[i];
    if (p.code === 2 && p.value === 'ENTITIES') {
      inEntities = true;
      continue;
    }
    if (inEntities && p.code === 0 && p.value === 'ENDSEC') {
      if (currentEntity) entities.push(currentEntity);
      break;
    }
    if (!inEntities) continue;

    if (p.code === 0) {
      if (currentEntity) entities.push(currentEntity);
      currentEntity = { type: p.value, tags: [] };
    } else if (currentEntity) {
      currentEntity.tags.push(p);
    }
  }

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  const trackPoint = (x: number, y: number) => {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
  };

  interface PathCommand {
    d: string;
    isCrease: boolean;
  }
  const svgPaths: PathCommand[] = [];

  let activePolylinePts: Array<{ x: number; y: number }> | null = null;
  let activePolylineClosed = false;
  let activePolylineCrease = false;

  const isCreaseLayer = (tags: Array<{ code: number; value: string }>): boolean => {
    const layer = tags.find((t) => t.code === 8)?.value ?? '';
    const ltype = tags.find((t) => t.code === 6)?.value ?? '';
    return /crease|fold|score|perf|dash/i.test(layer) || /dash|dot|hidden|crease/i.test(ltype);
  };

  for (const ent of entities) {
    const t = ent.type;
    const crease = isCreaseLayer(ent.tags);

    if (t === 'LINE') {
      const x1 = parseFloat(ent.tags.find((g) => g.code === 10)?.value ?? 'NaN');
      const y1 = parseFloat(ent.tags.find((g) => g.code === 20)?.value ?? 'NaN');
      const x2 = parseFloat(ent.tags.find((g) => g.code === 11)?.value ?? 'NaN');
      const y2 = parseFloat(ent.tags.find((g) => g.code === 21)?.value ?? 'NaN');
      if ([x1, y1, x2, y2].every(Number.isFinite)) {
        trackPoint(x1, y1);
        trackPoint(x2, y2);
        svgPaths.push({ d: `M ${x1} ${-y1} L ${x2} ${-y2}`, isCrease: crease });
      }
    } else if (t === 'LWPOLYLINE') {
      const flag = parseInt(ent.tags.find((g) => g.code === 70)?.value ?? '0', 10);
      const closed = (flag & 1) === 1;
      const pts: Array<{ x: number; y: number }> = [];
      let curX: number | null = null;
      for (const g of ent.tags) {
        if (g.code === 10) {
          curX = parseFloat(g.value);
        } else if (g.code === 20 && curX !== null) {
          const y = parseFloat(g.value);
          if (Number.isFinite(curX) && Number.isFinite(y)) {
            pts.push({ x: curX, y });
            trackPoint(curX, y);
          }
          curX = null;
        }
      }
      if (pts.length >= 2) {
        const d =
          pts.map((pt, idx) => `${idx === 0 ? 'M' : 'L'} ${pt.x} ${-pt.y}`).join(' ') +
          (closed ? ' Z' : '');
        svgPaths.push({ d, isCrease: crease });
      }
    } else if (t === 'POLYLINE') {
      const flag = parseInt(ent.tags.find((g) => g.code === 70)?.value ?? '0', 10);
      activePolylinePts = [];
      activePolylineClosed = (flag & 1) === 1;
      activePolylineCrease = crease;
    } else if (t === 'VERTEX' && activePolylinePts) {
      const x = parseFloat(ent.tags.find((g) => g.code === 10)?.value ?? 'NaN');
      const y = parseFloat(ent.tags.find((g) => g.code === 20)?.value ?? 'NaN');
      if (Number.isFinite(x) && Number.isFinite(y)) {
        activePolylinePts.push({ x, y });
        trackPoint(x, y);
      }
    } else if (t === 'SEQEND' && activePolylinePts) {
      if (activePolylinePts.length >= 2) {
        const d =
          activePolylinePts.map((pt, idx) => `${idx === 0 ? 'M' : 'L'} ${pt.x} ${-pt.y}`).join(' ') +
          (activePolylineClosed ? ' Z' : '');
        svgPaths.push({ d, isCrease: activePolylineCrease });
      }
      activePolylinePts = null;
    } else if (t === 'CIRCLE') {
      const cx = parseFloat(ent.tags.find((g) => g.code === 10)?.value ?? 'NaN');
      const cy = parseFloat(ent.tags.find((g) => g.code === 20)?.value ?? 'NaN');
      const r = parseFloat(ent.tags.find((g) => g.code === 40)?.value ?? 'NaN');
      if ([cx, cy, r].every(Number.isFinite) && r > 0) {
        trackPoint(cx - r, cy - r);
        trackPoint(cx + r, cy + r);
        svgPaths.push({
          d: `M ${cx - r} ${-cy} A ${r} ${r} 0 1 0 ${cx + r} ${-cy} A ${r} ${r} 0 1 0 ${cx - r} ${-cy}`,
          isCrease: crease,
        });
      }
    } else if (t === 'ARC') {
      const cx = parseFloat(ent.tags.find((g) => g.code === 10)?.value ?? 'NaN');
      const cy = parseFloat(ent.tags.find((g) => g.code === 20)?.value ?? 'NaN');
      const r = parseFloat(ent.tags.find((g) => g.code === 40)?.value ?? 'NaN');
      const startDeg = parseFloat(ent.tags.find((g) => g.code === 50)?.value ?? '0');
      const endDeg = parseFloat(ent.tags.find((g) => g.code === 51)?.value ?? '360');
      if ([cx, cy, r, startDeg, endDeg].every(Number.isFinite) && r > 0) {
        let sweep = endDeg - startDeg;
        if (sweep <= 0) sweep += 360;
        const steps = Math.max(8, Math.ceil(sweep / 15));
        const pts: Array<{ x: number; y: number }> = [];
        for (let s = 0; s <= steps; s++) {
          const rad = ((startDeg + (sweep * s) / steps) * Math.PI) / 180;
          const x = cx + r * Math.cos(rad);
          const y = cy + r * Math.sin(rad);
          pts.push({ x, y });
          trackPoint(x, y);
        }
        const d = pts.map((pt, idx) => `${idx === 0 ? 'M' : 'L'} ${pt.x} ${-pt.y}`).join(' ');
        svgPaths.push({ d, isCrease: crease });
      }
    } else if (t === 'SPLINE') {
      const pts: Array<{ x: number; y: number }> = [];
      let curX: number | null = null;
      for (const g of ent.tags) {
        if (g.code === 10 || g.code === 11) {
          curX = parseFloat(g.value);
        } else if ((g.code === 20 || g.code === 21) && curX !== null) {
          const y = parseFloat(g.value);
          if (Number.isFinite(curX) && Number.isFinite(y)) {
            pts.push({ x: curX, y });
            trackPoint(curX, y);
          }
          curX = null;
        }
      }
      if (pts.length >= 2) {
        const d = pts.map((pt, idx) => `${idx === 0 ? 'M' : 'L'} ${pt.x} ${-pt.y}`).join(' ');
        svgPaths.push({ d, isCrease: crease });
      }
    }
  }

  if (!Number.isFinite(minX) || !Number.isFinite(maxX) || maxX <= minX || maxY <= minY) {
    throw new Error('Could not find valid 2D geometry inside the DXF ENTITIES section.');
  }

  const rawW = maxX - minX;
  const rawH = maxY - minY;
  const widthMm = Math.max(1, roundMm(rawW * unitFactor));
  const heightMm = Math.max(1, roundMm(rawH * unitFactor));

  const strokeWidth = Math.max(rawW, rawH) * 0.004;
  const dashArray = `${strokeWidth * 3} ${strokeWidth * 2}`;

  const svgInnerMarkup = svgPaths
    .map(
      (p) =>
        `<path d="${p.d}" fill="none" stroke="${p.isCrease ? '#dc2626' : '#0f172a'}" stroke-width="${strokeWidth.toFixed(4)}" ${
          p.isCrease ? `stroke-dasharray="${dashArray}"` : ''
        } stroke-linecap="round" stroke-linejoin="round" />`
    )
    .join('');

  return {
    id: `keyline-${Date.now()}`,
    name: fileName.replace(/\.[^.]+$/, ''),
    source: 'dxf',
    widthMm,
    heightMm,
    detectedWidthMm: widthMm,
    detectedHeightMm: heightMm,
    svgInnerMarkup,
    svgViewBox: {
      minX,
      minY: -maxY,
      width: rawW,
      height: rawH,
    },
    detectionNote: `Parsed ${svgPaths.length} DXF vector paths using ${unitLabel}.`,
  };
}

export async function parseImageKeyline(file: File): Promise<KeylineData> {
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('Failed to read image file.'));
    reader.readAsDataURL(file);
  });

  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error('Invalid or unsupported image file.'));
    el.src = dataUrl;
  });

  const canvas = document.createElement('canvas');
  canvas.width = img.naturalWidth;
  canvas.height = img.naturalHeight;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Canvas 2D context unavailable.');
  }
  ctx.drawImage(img, 0, 0);

  const { data, width, height } = ctx.getImageData(0, 0, canvas.width, canvas.height);
  let minX = width;
  let minY = height;
  let maxX = 0;
  let maxY = 0;
  let found = false;

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = (y * width + x) * 4;
      const r = data[idx];
      const g = data[idx + 1];
      const b = data[idx + 2];
      const a = data[idx + 3];
      const isInk = a > 25 && (r < 242 || g < 242 || b < 242);
      if (isInk) {
        found = true;
        if (x < minX) minX = x;
        if (y < minY) minY = y;
        if (x > maxX) maxX = x;
        if (y > maxY) maxY = y;
      }
    }
  }

  const cropX = found ? minX : 0;
  const cropY = found ? minY : 0;
  const cropW = found ? Math.max(1, maxX - minX + 1) : width;
  const cropH = found ? Math.max(1, maxY - minY + 1) : height;

  const cropCanvas = document.createElement('canvas');
  cropCanvas.width = cropW;
  cropCanvas.height = cropH;
  const cropCtx = cropCanvas.getContext('2d', { willReadFrequently: true });
  let croppedDataUrl = dataUrl;
  if (cropCtx) {
    cropCtx.drawImage(canvas, cropX, cropY, cropW, cropH, 0, 0, cropW, cropH);
    const cropImgData = cropCtx.getImageData(0, 0, cropW, cropH);
    makeNearWhiteTransparent(cropImgData);
    cropCtx.putImageData(cropImgData, 0, 0);
    croppedDataUrl = cropCanvas.toDataURL('image/png');
  }

  const mmPerPx300 = MM_PER_INCH / 300;
  const estW = Math.max(10, roundMm(cropW * mmPerPx300));
  const estH = Math.max(10, roundMm(cropH * mmPerPx300));

  return {
    id: `keyline-${Date.now()}`,
    name: file.name.replace(/\.[^.]+$/, ''),
    source: 'image',
    widthMm: estW,
    heightMm: estH,
    detectedWidthMm: estW,
    detectedHeightMm: estH,
    imageDataUrl: croppedDataUrl,
    detectionNote: `Cropped raster keyline (${cropW}×${cropH} px, estimated at 300 DPI). Confirm exact end-to-end Width & Height in mm.`,
  };
}

function makeNearWhiteTransparent(imgData: ImageData): void {
  const { data } = imgData;
  for (let i = 0; i < data.length; i += 4) {
    const a = data[i + 3];
    if (a === 0) continue;
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    const minC = Math.min(r, g, b);
    const maxC = Math.max(r, g, b);
    if (maxC - minC > 22) continue;
    if (minC >= 245) {
      data[i + 3] = 0;
    } else if (minC >= 228) {
      data[i + 3] = Math.round(a * ((245 - minC) / 17));
    }
  }
}

export async function cropImageByNormRect(
  fullImageUrl: string,
  rect: NormalizedRect
): Promise<string> {
  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error('Failed to load rendered PDF image for cropping.'));
    el.src = fullImageUrl;
  });

  const sx = Math.max(0, Math.round(rect.x * img.naturalWidth));
  const sy = Math.max(0, Math.round(rect.y * img.naturalHeight));
  const sw = Math.max(1, Math.min(img.naturalWidth - sx, Math.round(rect.w * img.naturalWidth)));
  const sh = Math.max(1, Math.min(img.naturalHeight - sy, Math.round(rect.h * img.naturalHeight)));

  const outCanvas = document.createElement('canvas');
  outCanvas.width = sw;
  outCanvas.height = sh;
  const outCtx = outCanvas.getContext('2d', { willReadFrequently: true });
  if (!outCtx) return fullImageUrl;
  outCtx.clearRect(0, 0, sw, sh);
  outCtx.drawImage(img, sx, sy, sw, sh, 0, 0, sw, sh);
  const imgData = outCtx.getImageData(0, 0, sw, sh);
  makeNearWhiteTransparent(imgData);
  outCtx.putImageData(imgData, 0, 0);
  return outCanvas.toDataURL('image/png');
}

export async function parsePdfBufferKeyline(
  buffer: ArrayBuffer,
  fileName: string,
  pageNumber = 1
): Promise<KeylineData> {
  const loadingTask = pdfjsLib.getDocument({
    data: new Uint8Array(buffer.slice(0)),
  });
  const pdfDoc = await loadingTask.promise;
  const totalPages = pdfDoc.numPages;
  const safePage = Math.max(1, Math.min(totalPages, pageNumber));
  const page = await pdfDoc.getPage(safePage);

  const vp1 = page.getViewport({ scale: 1 });
  const ptToMm = MM_PER_INCH / 72;
  const pageWidthMm = Math.max(1, roundMm(vp1.width * ptToMm));
  const pageHeightMm = Math.max(1, roundMm(vp1.height * ptToMm));

  const renderScale = Math.min(300 / 72, 3200 / Math.max(vp1.width, vp1.height));
  const vp = page.getViewport({ scale: renderScale });

  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(vp.width));
  canvas.height = Math.max(1, Math.round(vp.height));
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) {
    throw new Error('Canvas 2D context unavailable for PDF rendering.');
  }

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  await page.render({
    canvas,
    canvasContext: ctx,
    viewport: vp,
  }).promise;

  const fullPageDataUrl = canvas.toDataURL('image/png');
  const { data, width, height } = ctx.getImageData(0, 0, canvas.width, canvas.height);
  let minX = width;
  let minY = height;
  let maxX = 0;
  let maxY = 0;
  let foundInk = false;

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = (y * width + x) * 4;
      if (data[idx] < 245 || data[idx + 1] < 245 || data[idx + 2] < 245) {
        foundInk = true;
        if (x < minX) minX = x;
        if (y < minY) minY = y;
        if (x > maxX) maxX = x;
        if (y > maxY) maxY = y;
      }
    }
  }

  const autoNorm: NormalizedRect = foundInk
    ? {
        x: minX / width,
        y: minY / height,
        w: Math.max(1, maxX - minX + 1) / width,
        h: Math.max(1, maxY - minY + 1) / height,
      }
    : { x: 0, y: 0, w: 1, h: 1 };

  const croppedDataUrl = await cropImageByNormRect(fullPageDataUrl, autoNorm);

  const widthMm = Math.max(1, roundMm(autoNorm.w * pageWidthMm));
  const heightMm = Math.max(1, roundMm(autoNorm.h * pageHeightMm));

  await loadingTask.destroy();

  return {
    id: `keyline-${Date.now()}`,
    name: fileName.replace(/\.[^.]+$/, ''),
    source: 'pdf',
    widthMm,
    heightMm,
    detectedWidthMm: widthMm,
    detectedHeightMm: heightMm,
    imageDataUrl: croppedDataUrl,
    pdfPageCount: totalPages,
    pdfActivePage: safePage,
    pdfPageWidthMm: pageWidthMm,
    pdfPageHeightMm: pageHeightMm,
    pdfFullPageImageDataUrl: fullPageDataUrl,
    pdfCropNorm: autoNorm,
    pdfAutoCropNorm: autoNorm,
    detectionNote: `PDF page ${safePage}/${totalPages} (${pageWidthMm}×${pageHeightMm} mm) · Tight artwork bounds ${widthMm}×${heightMm} mm.`,
  };
}

export async function parsePdfKeyline(file: File): Promise<KeylineData> {
  const buffer = await file.arrayBuffer();
  return parsePdfBufferKeyline(buffer, file.name, 1);
}

interface TextLabelBox {
  text: string;
  xPx: number;
  yPx: number;
  wPx: number;
  hPx: number;
  xMm: number;
  yMm: number;
  wMm: number;
  hMm: number;
  cxMm: number;
  cyMm: number;
}

interface DetectedRegion {
  minPxX: number;
  minPxY: number;
  maxPxX: number;
  maxPxY: number;
  minMmX: number;
  minMmY: number;
  maxMmX: number;
  maxMmY: number;
  widthMm: number;
  heightMm: number;
  areaMm2: number;
  cxMm: number;
  cyMm: number;
  inkPixels: number;
  nestedCount: number;
}

function multiplyAffine2d(m1: number[], m2: number[]): number[] {
  return [
    m1[0] * m2[0] + m1[2] * m2[1],
    m1[1] * m2[0] + m1[3] * m2[1],
    m1[0] * m2[2] + m1[2] * m2[3],
    m1[1] * m2[2] + m1[3] * m2[3],
    m1[0] * m2[4] + m1[2] * m2[5] + m1[4],
    m1[1] * m2[4] + m1[3] * m2[5] + m1[5],
  ];
}

function roundPointOneMm(val: number): number {
  return Math.round(val * 10) / 10;
}

function clusterBBoxesOverlap(
  a: DetectedRegion,
  b: DetectedRegion,
  toleranceMm = 1.5
): 'b_in_a' | 'a_in_b' | null {
  const aArea = Math.max(1, a.widthMm * a.heightMm);
  const bArea = Math.max(1, b.widthMm * b.heightMm);

  const bInsideA =
    b.minMmX >= a.minMmX - toleranceMm &&
    b.maxMmX <= a.maxMmX + toleranceMm &&
    b.minMmY >= a.minMmY - toleranceMm &&
    b.maxMmY <= a.maxMmY + toleranceMm;
  if (bInsideA && aArea >= bArea) return 'b_in_a';

  const aInsideB =
    a.minMmX >= b.minMmX - toleranceMm &&
    a.maxMmX <= b.maxMmX + toleranceMm &&
    a.minMmY >= b.minMmY - toleranceMm &&
    a.maxMmY <= b.maxMmY + toleranceMm;
  if (aInsideB && bArea >= aArea) return 'a_in_b';

  const ix0 = Math.max(a.minMmX, b.minMmX);
  const iy0 = Math.max(a.minMmY, b.minMmY);
  const ix1 = Math.min(a.maxMmX, b.maxMmX);
  const iy1 = Math.min(a.maxMmY, b.maxMmY);
  if (ix1 > ix0 && iy1 > iy0) {
    const interArea = (ix1 - ix0) * (iy1 - iy0);
    if (interArea / bArea >= 0.85 && aArea >= bArea) return 'b_in_a';
    if (interArea / aArea >= 0.85 && bArea >= aArea) return 'a_in_b';
  }
  return null;
}

function detectPdfPageRegions(
  imageData: ImageData,
  pageWidthMm: number,
  pageHeightMm: number,
  textLabels: TextLabelBox[]
): DetectedRegion[] {
  const { data, width, height } = imageData;
  const pxPerMmX = width / Math.max(1, pageWidthMm);
  const pxPerMmY = height / Math.max(1, pageHeightMm);
  const padPxX = Math.ceil(1.5 * pxPerMmX);
  const padPxY = Math.ceil(1.5 * pxPerMmY);

  const maskedRects = textLabels.map((t) => ({
    x0: Math.max(0, Math.floor(t.xPx - padPxX)),
    y0: Math.max(0, Math.floor(t.yPx - padPxY)),
    x1: Math.min(width - 1, Math.ceil(t.xPx + t.wPx + padPxX)),
    y1: Math.min(height - 1, Math.ceil(t.yPx + t.hPx + padPxY)),
  }));

  const isMaskedTextPixel = (x: number, y: number): boolean => {
    for (let i = 0; i < maskedRects.length; i++) {
      const r = maskedRects[i];
      if (x >= r.x0 && x <= r.x1 && y >= r.y0 && y <= r.y1) return true;
    }
    return false;
  };

  const targetScale = Math.min(2, Math.sqrt(2_200_000 / Math.max(1, pageWidthMm * pageHeightMm)));
  const cellsPerMm = Math.max(0.5, targetScale);
  const gridW = Math.max(16, Math.ceil(pageWidthMm * cellsPerMm));
  const gridH = Math.max(16, Math.ceil(pageHeightMm * cellsPerMm));
  const totalCells = gridW * gridH;

  const occupied = new Uint8Array(totalCells);
  const cellMinX = new Int32Array(totalCells).fill(width);
  const cellMinY = new Int32Array(totalCells).fill(height);
  const cellMaxX = new Int32Array(totalCells).fill(-1);
  const cellMaxY = new Int32Array(totalCells).fill(-1);
  const cellInkCount = new Int32Array(totalCells);

  for (let py = 0; py < height; py++) {
    const gy = Math.min(gridH - 1, Math.floor((py / height) * gridH));
    for (let px = 0; px < width; px++) {
      const idx = (py * width + px) * 4;
      if (data[idx] >= 244 && data[idx + 1] >= 244 && data[idx + 2] >= 244) continue;
      if (isMaskedTextPixel(px, py)) continue;

      const gx = Math.min(gridW - 1, Math.floor((px / width) * gridW));
      const cIdx = gy * gridW + gx;
      occupied[cIdx] = 1;
      cellInkCount[cIdx]++;
      if (px < cellMinX[cIdx]) cellMinX[cIdx] = px;
      if (py < cellMinY[cIdx]) cellMinY[cIdx] = py;
      if (px > cellMaxX[cIdx]) cellMaxX[cIdx] = px;
      if (py > cellMaxY[cIdx]) cellMaxY[cIdx] = py;
    }
  }

  const dilated = new Uint8Array(totalCells);
  for (let gy = 0; gy < gridH; gy++) {
    const y0 = Math.max(0, gy - 1);
    const y1 = Math.min(gridH - 1, gy + 1);
    for (let gx = 0; gx < gridW; gx++) {
      if (occupied[gy * gridW + gx] === 0) continue;
      const x0 = Math.max(0, gx - 1);
      const x1 = Math.min(gridW - 1, gx + 1);
      for (let ny = y0; ny <= y1; ny++) {
        const rowOff = ny * gridW;
        for (let nx = x0; nx <= x1; nx++) {
          dilated[rowOff + nx] = 1;
        }
      }
    }
  }

  const visited = new Uint8Array(totalCells);
  const stack = new Int32Array(totalCells);
  const rawRegions: DetectedRegion[] = [];

  for (let start = 0; start < totalCells; start++) {
    if (dilated[start] === 0 || visited[start] === 1) continue;
    let sp = 0;
    stack[sp++] = start;
    visited[start] = 1;

    let minPxX = width;
    let minPxY = height;
    let maxPxX = -1;
    let maxPxY = -1;
    let inkSum = 0;

    while (sp > 0) {
      const cur = stack[--sp];
      if (occupied[cur] === 1) {
        inkSum += cellInkCount[cur];
        if (cellMinX[cur] < minPxX) minPxX = cellMinX[cur];
        if (cellMinY[cur] < minPxY) minPxY = cellMinY[cur];
        if (cellMaxX[cur] > maxPxX) maxPxX = cellMaxX[cur];
        if (cellMaxY[cur] > maxPxY) maxPxY = cellMaxY[cur];
      }

      const cx = cur % gridW;
      const cy = (cur - cx) / gridW;
      const x0 = Math.max(0, cx - 1);
      const x1 = Math.min(gridW - 1, cx + 1);
      const y0 = Math.max(0, cy - 1);
      const y1 = Math.min(gridH - 1, cy + 1);

      for (let ny = y0; ny <= y1; ny++) {
        const rowOff = ny * gridW;
        for (let nx = x0; nx <= x1; nx++) {
          const nIdx = rowOff + nx;
          if (dilated[nIdx] === 1 && visited[nIdx] === 0) {
            visited[nIdx] = 1;
            stack[sp++] = nIdx;
          }
        }
      }
    }

    if (maxPxX < minPxX || maxPxY < minPxY || inkSum < 12) continue;

    const minMmX = (minPxX / width) * pageWidthMm;
    const minMmY = (minPxY / height) * pageHeightMm;
    const maxMmX = ((maxPxX + 1) / width) * pageWidthMm;
    const maxMmY = ((maxPxY + 1) / height) * pageHeightMm;
    const wMm = roundPointOneMm(maxMmX - minMmX);
    const hMm = roundPointOneMm(maxMmY - minMmY);

    if (wMm < 6 && hMm < 6) continue;

    rawRegions.push({
      minPxX,
      minPxY,
      maxPxX,
      maxPxY,
      minMmX,
      minMmY,
      maxMmX,
      maxMmY,
      widthMm: wMm,
      heightMm: hMm,
      areaMm2: wMm * hMm,
      cxMm: (minMmX + maxMmX) / 2,
      cyMm: (minMmY + maxMmY) / 2,
      inkPixels: inkSum,
      nestedCount: 0,
    });
  }

  if (rawRegions.length === 0) return [];

  let regions = [...rawRegions].sort((a, b) => b.areaMm2 - a.areaMm2);
  let mergedAny = true;
  while (mergedAny) {
    mergedAny = false;
    const consumed = new Array<boolean>(regions.length).fill(false);
    const nextList: DetectedRegion[] = [];

    for (let i = 0; i < regions.length; i++) {
      if (consumed[i]) continue;
      const host = { ...regions[i] };

      for (let j = i + 1; j < regions.length; j++) {
        if (consumed[j]) continue;
        const child = regions[j];
        const rel = clusterBBoxesOverlap(host, child, 1.5);
        if (rel === 'b_in_a') {
          consumed[j] = true;
          mergedAny = true;
          host.nestedCount += 1 + child.nestedCount;
          host.minPxX = Math.min(host.minPxX, child.minPxX);
          host.minPxY = Math.min(host.minPxY, child.minPxY);
          host.maxPxX = Math.max(host.maxPxX, child.maxPxX);
          host.maxPxY = Math.max(host.maxPxY, child.maxPxY);
          host.minMmX = Math.min(host.minMmX, child.minMmX);
          host.minMmY = Math.min(host.minMmY, child.minMmY);
          host.maxMmX = Math.max(host.maxMmX, child.maxMmX);
          host.maxMmY = Math.max(host.maxMmY, child.maxMmY);
          host.widthMm = roundPointOneMm(host.maxMmX - host.minMmX);
          host.heightMm = roundPointOneMm(host.maxMmY - host.minMmY);
          host.areaMm2 = host.widthMm * host.heightMm;
          host.cxMm = (host.minMmX + host.maxMmX) / 2;
          host.cyMm = (host.minMmY + host.maxMmY) / 2;
          host.inkPixels += child.inkPixels;
        }
      }
      nextList.push(host);
    }
    regions = nextList.sort((a, b) => b.areaMm2 - a.areaMm2);
  }

  const valid = regions.filter((r) => r.widthMm >= 8 && r.heightMm >= 8);

  return valid.sort((a, b) => {
    const colBucketA = Math.floor(a.minMmX / 110);
    const colBucketB = Math.floor(b.minMmX / 110);
    if (colBucketA !== colBucketB) return colBucketA - colBucketB;
    if (Math.abs(a.minMmY - b.minMmY) > 25) return a.minMmY - b.minMmY;
    return a.minMmX - b.minMmX;
  });
}

function toTitleCaseLabel(raw: string): string {
  return raw
    .replace(/\bwapper\b/gi, 'wrapper')
    .replace(/\binnner\b/gi, 'inner')
    .replace(/\bpartation\b/gi, 'partition')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

function assignNamesAndMaterialsForSplitRegions(
  regions: DetectedRegion[],
  textLabels: TextLabelBox[],
  baseName: string,
  pageNum: number,
  totalPages: number
): Array<{ region: DetectedRegion; name: string; materialGroup?: MaterialGroup; labelHint: string }> {
  const labelClaims = new Map<number, number[]>();
  const regionLabelIdx = new Array<number>(regions.length).fill(-1);

  for (let ri = 0; ri < regions.length; ri++) {
    const r = regions[ri];
    let bestIdx = -1;
    let bestScore = Infinity;

    for (let li = 0; li < textLabels.length; li++) {
      const lbl = textLabels[li];
      const lblRight = lbl.xMm + lbl.wMm;
      const horizOverlap =
        Math.min(r.maxMmX, lblRight) - Math.max(r.minMmX, lbl.xMm);
      const horizDist =
        horizOverlap >= -25
          ? 0
          : Math.max(r.minMmX - lblRight, lbl.xMm - r.maxMmX);
      const dy = r.minMmY - (lbl.yMm + lbl.hMm);

      if (dy >= -12 && dy <= 165 && horizDist <= 90) {
        const score = dy + horizDist * 2.5;
        if (score < bestScore) {
          bestScore = score;
          bestIdx = li;
        }
      }
    }

    regionLabelIdx[ri] = bestIdx;
    if (bestIdx >= 0) {
      const arr = labelClaims.get(bestIdx) ?? [];
      arr.push(ri);
      labelClaims.set(bestIdx, arr);
    }
  }

  const out: Array<{
    region: DetectedRegion;
    name: string;
    materialGroup?: MaterialGroup;
    labelHint: string;
  }> = regions.map((region, idx) => ({
    region,
    name: totalPages > 1 ? `${baseName} P.${pageNum} — Part ${idx + 1}` : `Part ${idx + 1}`,
    labelHint: regionLabelIdx[idx] >= 0 ? textLabels[regionLabelIdx[idx]].text : '',
  }));

  labelClaims.forEach((rIndices, lIdx) => {
    const labelText = textLabels[lIdx].text.trim();
    const hasKappaAndWrap = /kappa/i.test(labelText) && /wrap|wapper/i.test(labelText);

    if (rIndices.length === 1) {
      const idx = rIndices[0];
      out[idx].name = toTitleCaseLabel(labelText);
      out[idx].materialGroup = guessMaterialGroup(labelText);
      return;
    }

    if (hasKappaAndWrap && rIndices.length >= 2) {
      const sortedByX = [...rIndices].sort((a, b) => regions[a].cxMm - regions[b].cxMm);
      const pairs: number[][] = [];
      for (const idx of sortedByX) {
        const reg = regions[idx];
        const existingPair = pairs.find((pair) => {
          const rep = regions[pair[0]];
          return Math.abs(reg.cxMm - rep.cxMm) < Math.max(reg.widthMm, rep.widthMm) * 0.65;
        });
        if (existingPair) {
          existingPair.push(idx);
        } else {
          pairs.push([idx]);
        }
      }

      const isTopAndBottom = /top/i.test(labelText) && /bottom/i.test(labelText) && pairs.length >= 2;
      const isInner = /inn+er/i.test(labelText);

      pairs.forEach((pair, pairIdx) => {
        const byArea = [...pair].sort((a, b) => regions[b].areaMm2 - regions[a].areaMm2);
        const prefix = isTopAndBottom
          ? pairIdx === 0
            ? 'Top'
            : pairIdx === 1
            ? 'Bottom'
            : `Part ${pairIdx + 1}`
          : isInner
          ? 'Inner'
          : toTitleCaseLabel(labelText.replace(/kappa|and|wrap(?:per)?|wapper/gi, '').trim()) || 'Box';

        if (byArea.length >= 2) {
          const wrapperIdx = byArea[0];
          out[wrapperIdx].name = `${prefix} Wrapper`;
          out[wrapperIdx].materialGroup = 'art_card';

          for (let k = 1; k < byArea.length; k++) {
            const kIdx = byArea[k];
            out[kIdx].name = `${prefix} Kappa`;
            out[kIdx].materialGroup = 'kappa';
          }
        } else if (byArea.length === 1) {
          const singleIdx = byArea[0];
          out[singleIdx].name = `${prefix} Part`;
          out[singleIdx].materialGroup = guessMaterialGroup(labelText);
        }
      });
    } else {
      rIndices.forEach((idx, subIdx) => {
        out[idx].name = `${toTitleCaseLabel(labelText)} #${subIdx + 1}`;
        out[idx].materialGroup = guessMaterialGroup(labelText);
      });
    }
  });

  let holderCounter = 1;
  for (let i = 0; i < out.length; i++) {
    if (out[i].materialGroup) continue;
    const r = out[i].region;
    const aspect = Math.max(r.widthMm, r.heightMm) / Math.max(1, Math.min(r.widthMm, r.heightMm));
    if (aspect >= 1.6 && r.nestedCount >= 2) {
      out[i].name =
        holderCounter === 1 ? 'Product Holder Insert (2-Cutout)' : `Partition Insert #${holderCounter}`;
      out[i].materialGroup = 'partition';
      holderCounter++;
    } else if (Math.abs(r.widthMm - r.heightMm) <= 5 && Math.max(r.widthMm, r.heightMm) <= 105) {
      out[i].name = 'Product Holder Kappa';
      out[i].materialGroup = 'kappa';
    } else {
      out[i].name = `Part ${i + 1}`;
    }
  }

  return out;
}

export async function parseAllPdfPagesKeyline(
  buffer: ArrayBuffer,
  fileName: string,
  options?: { autoSplit?: boolean }
): Promise<Array<KeylineData & { suggestedMaterialGroup?: MaterialGroup }>> {
  const autoSplit = options?.autoSplit ?? true;
  const loadingTask = pdfjsLib.getDocument({
    data: new Uint8Array(buffer.slice(0)),
  });
  const pdfDoc = await loadingTask.promise;
  const totalPages = pdfDoc.numPages;
  const ptToMm = MM_PER_INCH / 72;
  const baseName = fileName.replace(/\.[^.]+$/, '');
  const results: Array<KeylineData & { suggestedMaterialGroup?: MaterialGroup }> = [];

  for (let p = 1; p <= totalPages; p++) {
    const page = await pdfDoc.getPage(p);
    const vp1 = page.getViewport({ scale: 1 });
    const pageWidthMm = Math.max(1, roundMm(vp1.width * ptToMm));
    const pageHeightMm = Math.max(1, roundMm(vp1.height * ptToMm));

    const renderScale = Math.min(300 / 72, 4200 / Math.max(vp1.width, vp1.height));
    const vp = page.getViewport({ scale: renderScale });

    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(vp.width));
    canvas.height = Math.max(1, Math.round(vp.height));
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) continue;

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    await page.render({
      canvas,
      canvasContext: ctx,
      viewport: vp,
    }).promise;

    const fullPageDataUrl = canvas.toDataURL('image/png');
    const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);

    const textLabels: TextLabelBox[] = [];
    let pageHint = '';
    try {
      const textContent = await page.getTextContent();
      const pxToMmX = pageWidthMm / canvas.width;
      const pxToMmY = pageHeightMm / canvas.height;
      const strs: string[] = [];

      for (const item of textContent.items) {
        if (!('str' in item) || !item.str.trim()) continue;
        strs.push(item.str.trim());
        const m = multiplyAffine2d(vp.transform, item.transform);
        const fontHPx = Math.max(6, Math.hypot(m[2], m[3]) || (item.height || 10) * renderScale);
        const wPx = Math.max(4, item.width * renderScale);
        const xPx = m[4];
        const yPx = m[5] - fontHPx * 1.05;
        const hPx = fontHPx * 1.35;

        const xMm = xPx * pxToMmX;
        const yMm = yPx * pxToMmY;
        const wMm = wPx * pxToMmX;
        const hMm = hPx * pxToMmY;
        textLabels.push({
          text: item.str.trim(),
          xPx,
          yPx,
          wPx,
          hPx,
          xMm,
          yMm,
          wMm,
          hMm,
          cxMm: xMm + wMm / 2,
          cyMm: yMm + hMm / 2,
        });
      }
      pageHint = strs.join(' · ').slice(0, 140);
    } catch {
      // Ignore text extraction failure on outline-only PDFs
    }

    if (autoSplit) {
      const splitRegions = detectPdfPageRegions(imgData, pageWidthMm, pageHeightMm, textLabels);
      if (splitRegions.length >= 2) {
        const named = assignNamesAndMaterialsForSplitRegions(
          splitRegions,
          textLabels,
          baseName,
          p,
          totalPages
        );

        for (let idx = 0; idx < named.length; idx++) {
          const entry = named[idx];
          const r = entry.region;
          const norm: NormalizedRect = {
            x: Math.max(0, r.minPxX / canvas.width),
            y: Math.max(0, r.minPxY / canvas.height),
            w: Math.max(0.002, (r.maxPxX - r.minPxX + 1) / canvas.width),
            h: Math.max(0.002, (r.maxPxY - r.minPxY + 1) / canvas.height),
          };
          const croppedDataUrl = await cropImageByNormRect(fullPageDataUrl, norm);

          results.push({
            id: `keyline-${Date.now()}-p${p}-k${idx + 1}`,
            name: entry.name,
            source: 'pdf',
            widthMm: r.widthMm,
            heightMm: r.heightMm,
            detectedWidthMm: r.widthMm,
            detectedHeightMm: r.heightMm,
            imageDataUrl: croppedDataUrl,
            pdfPageCount: totalPages,
            pdfActivePage: p,
            pdfPageWidthMm: pageWidthMm,
            pdfPageHeightMm: pageHeightMm,
            pdfFullPageImageDataUrl: fullPageDataUrl,
            pdfCropNorm: norm,
            pdfAutoCropNorm: norm,
            suggestedMaterialGroup: entry.materialGroup,
            detectionNote: `Auto-split p.${p} keyline #${idx + 1}/${named.length} (${r.widthMm}×${r.heightMm} mm)${
              entry.labelHint ? ` · Label: "${entry.labelHint}"` : ''
            }`,
          });
        }
        continue;
      }
    }

    const singleRegions = detectPdfPageRegions(imgData, pageWidthMm, pageHeightMm, textLabels);
    let autoNorm: NormalizedRect = { x: 0, y: 0, w: 1, h: 1 };
    if (singleRegions.length === 1) {
      const r = singleRegions[0];
      autoNorm = {
        x: Math.max(0, r.minPxX / canvas.width),
        y: Math.max(0, r.minPxY / canvas.height),
        w: Math.max(0.002, (r.maxPxX - r.minPxX + 1) / canvas.width),
        h: Math.max(0.002, (r.maxPxY - r.minPxY + 1) / canvas.height),
      };
    } else {
      const { data, width, height } = imgData;
      let minX = width;
      let minY = height;
      let maxX = 0;
      let maxY = 0;
      let foundInk = false;
      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          const idx = (y * width + x) * 4;
          if (data[idx] < 245 || data[idx + 1] < 245 || data[idx + 2] < 245) {
            foundInk = true;
            if (x < minX) minX = x;
            if (y < minY) minY = y;
            if (x > maxX) maxX = x;
            if (y > maxY) maxY = y;
          }
        }
      }
      if (foundInk) {
        autoNorm = {
          x: minX / width,
          y: minY / height,
          w: Math.max(1, maxX - minX + 1) / width,
          h: Math.max(1, maxY - minY + 1) / height,
        };
      }
    }

    const croppedDataUrl = await cropImageByNormRect(fullPageDataUrl, autoNorm);
    const widthMm = Math.max(1, roundPointOneMm(autoNorm.w * pageWidthMm));
    const heightMm = Math.max(1, roundPointOneMm(autoNorm.h * pageHeightMm));

    results.push({
      id: `keyline-${Date.now()}-p${p}`,
      name: totalPages > 1 ? `${baseName} — Page ${p}` : baseName,
      source: 'pdf',
      widthMm,
      heightMm,
      detectedWidthMm: widthMm,
      detectedHeightMm: heightMm,
      imageDataUrl: croppedDataUrl,
      pdfPageCount: totalPages,
      pdfActivePage: p,
      pdfPageWidthMm: pageWidthMm,
      pdfPageHeightMm: pageHeightMm,
      pdfFullPageImageDataUrl: fullPageDataUrl,
      pdfCropNorm: autoNorm,
      pdfAutoCropNorm: autoNorm,
      detectionNote: pageHint
        ? `PDF p.${p}/${totalPages} (${widthMm}×${heightMm} mm) · Text: ${pageHint}`
        : `PDF p.${p}/${totalPages} (${pageWidthMm}×${pageHeightMm} mm) · Tight bounds ${widthMm}×${heightMm} mm.`,
    });
  }

  await loadingTask.destroy();
  return results;
}

export function guessMaterialGroup(name: string, fallback: MaterialGroup = 'cyber_xl'): MaterialGroup {
  const s = name.toLowerCase();
  if (/part(?:i|a)tion|divider|separator|insert|slotted|joint\s*inner/i.test(s)) return 'partition';
  if (/kappa|grey|gray|rigid|top\s*box|bottom\s*box|base|lid|tray/i.test(s)) return 'kappa';
  if (/wrap|wapper|art\s*card|artcard|liner|sleeve|pasting/i.test(s)) return 'art_card';
  if (/cyber|mono|outer|carton|rti/i.test(s)) return 'cyber_xl';
  return fallback;
}

export async function parseKeylineFile(file: File): Promise<KeylineData> {
  const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
  if (ext === 'svg') {
    const text = await file.text();
    return parseSvgKeyline(text, file.name);
  }
  if (ext === 'dxf') {
    const text = await file.text();
    return parseDxfKeyline(text, file.name);
  }
  if (['png', 'jpg', 'jpeg', 'webp'].includes(ext)) {
    return parseImageKeyline(file);
  }
  if (ext === 'pdf') {
    return parsePdfKeyline(file);
  }
  throw new Error('Unsupported file type. Please upload SVG, DXF, PDF, PNG, or JPG.');
}

export const PRESET_KEYLINES: KeylineData[] = [
  {
    id: 'preset-tuck-carton',
    name: 'Reverse Tuck Carton (60×40×110 mm)',
    source: 'preset',
    widthMm: 214,
    heightMm: 178,
    detectedWidthMm: 214,
    detectedHeightMm: 178,
    svgViewBox: { minX: 0, minY: 0, width: 214, height: 178 },
    svgInnerMarkup: `
      <path d="M 14 34 L 14 144 L 54 144 L 54 178 L 114 178 L 114 144 L 214 144 L 214 34 L 154 34 L 154 0 L 94 0 L 94 34 L 14 34 Z" fill="rgba(29, 78, 216, 0.04)" stroke="#0f172a" stroke-width="0.9"/>
      <path d="M 14 38 L 0 44 L 0 134 L 14 140" fill="rgba(15, 23, 42, 0.05)" stroke="#0f172a" stroke-width="0.9"/>
      <path d="M 14 34 L 18 12 L 50 12 L 54 34 M 114 34 L 118 12 L 150 12 L 154 34" fill="none" stroke="#0f172a" stroke-width="0.9"/>
      <path d="M 14 144 L 18 166 L 50 166 L 54 144 M 154 144 L 158 166 L 210 166 L 214 144" fill="none" stroke="#0f172a" stroke-width="0.9"/>
      <path d="M 14 34 L 14 144 M 54 34 L 54 144 M 114 34 L 114 144 M 154 34 L 154 144" fill="none" stroke="#dc2626" stroke-width="0.7" stroke-dasharray="3 2"/>
      <path d="M 14 34 L 214 34 M 14 144 L 214 144 M 94 14 L 154 14 M 54 164 L 114 164" fill="none" stroke="#dc2626" stroke-width="0.7" stroke-dasharray="3 2"/>
    `,
    detectionNote: 'Standard pharmaceutical/cosmetic tuck-end folding carton keyline.',
  },
  {
    id: 'preset-cosmetic-box',
    name: 'Compact Cream Box (55×55×85 mm)',
    source: 'preset',
    widthMm: 162,
    heightMm: 138,
    detectedWidthMm: 162,
    detectedHeightMm: 138,
    svgViewBox: { minX: 0, minY: 0, width: 162, height: 138 },
    svgInnerMarkup: `
      <path d="M 12 26 L 0 32 L 0 106 L 12 112 L 12 138 L 62 138 L 62 112 L 162 112 L 162 26 L 112 26 L 112 0 L 62 0 L 62 26 Z" fill="rgba(29, 78, 216, 0.04)" stroke="#0f172a" stroke-width="0.85"/>
      <path d="M 12 26 L 16 8 L 58 8 L 62 26 M 112 26 L 116 8 L 158 8 L 162 26 M 12 112 L 16 130 L 58 130 L 62 112 M 112 112 L 116 130 L 158 130 L 162 112" fill="none" stroke="#0f172a" stroke-width="0.85"/>
      <path d="M 12 26 L 12 112 M 62 26 L 62 112 M 112 26 L 112 112 M 12 26 L 162 26 M 12 112 L 162 112 M 62 10 L 112 10 M 12 128 L 62 128" fill="none" stroke="#dc2626" stroke-width="0.65" stroke-dasharray="2.5 1.8"/>
    `,
    detectionNote: 'Compact folding carton keyline (162 × 138 mm end-to-end).',
  },
  {
    id: 'preset-bottle-label',
    name: 'Wrap-Around Bottle Label',
    source: 'preset',
    widthMm: 145,
    heightMm: 68,
    detectedWidthMm: 145,
    detectedHeightMm: 68,
    svgViewBox: { minX: 0, minY: 0, width: 145, height: 68 },
    svgInnerMarkup: `
      <rect x="0.5" y="0.5" width="144" height="67" rx="4" ry="4" fill="rgba(29, 78, 216, 0.04)" stroke="#0f172a" stroke-width="0.9"/>
      <rect x="6" y="6" width="133" height="56" rx="2" ry="2" fill="none" stroke="#dc2626" stroke-width="0.55" stroke-dasharray="3 2"/>
      <line x1="72.5" y1="2" x2="72.5" y2="66" stroke="#94a3b8" stroke-width="0.4" stroke-dasharray="2 2"/>
    `,
    detectionNote: 'Die-cut wrap label with 4 mm corner radius and 6 mm safe artwork frame.',
  },
  {
    id: 'preset-mailer-sleeve',
    name: 'E-Flute Mailer Sleeve',
    source: 'preset',
    widthMm: 310,
    heightMm: 228,
    detectedWidthMm: 310,
    detectedHeightMm: 228,
    svgViewBox: { minX: 0, minY: 0, width: 310, height: 228 },
    svgInnerMarkup: `
      <path d="M 20 40 L 0 48 L 0 180 L 20 188 L 20 228 L 155 228 L 155 188 L 310 188 L 310 40 L 155 40 L 155 0 L 20 0 Z" fill="rgba(29, 78, 216, 0.04)" stroke="#0f172a" stroke-width="1"/>
      <path d="M 20 40 L 20 188 M 155 40 L 155 188 M 290 40 L 290 188 M 20 40 L 310 40 M 20 188 L 310 188" fill="none" stroke="#dc2626" stroke-width="0.75" stroke-dasharray="4 2.5"/>
    `,
    detectionNote: 'Large E-flute sleeve keyline (310 × 228 mm end-to-end).',
  },
];

export const PRESET_MULTI_SET: Array<{
  keyline: KeylineData;
  materialGroup: MaterialGroup;
  qtyPerSet: number;
}> = [
  {
    materialGroup: 'kappa',
    qtyPerSet: 1,
    keyline: {
      id: 'preset-set-kappa-top',
      name: 'Top Kappa',
      source: 'preset',
      widthMm: 81.5,
      heightMm: 81.5,
      detectedWidthMm: 81.5,
      detectedHeightMm: 81.5,
      svgViewBox: { minX: 0, minY: 0, width: 81.5, height: 81.5 },
      svgInnerMarkup: `
        <rect x="0.4" y="0.4" width="80.7" height="80.7" fill="rgba(29, 78, 216, 0.04)" stroke="#102694" stroke-width="0.7"/>
        <rect x="15" y="15" width="51.5" height="51.5" fill="none" stroke="#ff2e17" stroke-width="0.55" stroke-dasharray="2.5 1.8"/>
      `,
      detectionNote: 'Rigid Box Top Kappa (81.5 × 81.5 mm)',
    },
  },
  {
    materialGroup: 'kappa',
    qtyPerSet: 1,
    keyline: {
      id: 'preset-set-kappa-bottom',
      name: 'Bottom Kappa',
      source: 'preset',
      widthMm: 81.5,
      heightMm: 81.5,
      detectedWidthMm: 81.5,
      detectedHeightMm: 81.5,
      svgViewBox: { minX: 0, minY: 0, width: 81.5, height: 81.5 },
      svgInnerMarkup: `
        <rect x="0.4" y="0.4" width="80.7" height="80.7" fill="rgba(16, 185, 129, 0.04)" stroke="#102694" stroke-width="0.7"/>
        <rect x="15" y="15" width="51.5" height="51.5" fill="none" stroke="#ff2e17" stroke-width="0.55" stroke-dasharray="2.5 1.8"/>
      `,
      detectionNote: 'Rigid Box Bottom Kappa (81.5 × 81.5 mm)',
    },
  },
  {
    materialGroup: 'kappa',
    qtyPerSet: 1,
    keyline: {
      id: 'preset-set-kappa-inner',
      name: 'Inner Kappa',
      source: 'preset',
      widthMm: 94,
      heightMm: 94,
      detectedWidthMm: 94,
      detectedHeightMm: 94,
      svgViewBox: { minX: 0, minY: 0, width: 94, height: 94 },
      svgInnerMarkup: `
        <rect x="0.4" y="0.4" width="93.2" height="93.2" fill="rgba(124, 58, 237, 0.04)" stroke="#102694" stroke-width="0.7"/>
        <rect x="23" y="23" width="48" height="48" fill="none" stroke="#ff2e17" stroke-width="0.55" stroke-dasharray="2.5 1.8"/>
      `,
      detectionNote: 'Center / Inner Kappa (94 × 94 mm)',
    },
  },
  {
    materialGroup: 'kappa',
    qtyPerSet: 1,
    keyline: {
      id: 'preset-set-kappa-holder',
      name: 'Product Holder Kappa',
      source: 'preset',
      widthMm: 62,
      heightMm: 62,
      detectedWidthMm: 62,
      detectedHeightMm: 62,
      svgViewBox: { minX: 0, minY: 0, width: 62, height: 62 },
      svgInnerMarkup: `
        <rect x="0.4" y="0.4" width="61.2" height="61.2" fill="rgba(217, 119, 6, 0.04)" stroke="#102694" stroke-width="0.7"/>
        <rect x="10" y="10" width="42" height="42" fill="none" stroke="#ff2e17" stroke-width="0.55" stroke-dasharray="2.5 1.8"/>
      `,
      detectionNote: 'Product Holder Kappa Tray (62 × 62 mm)',
    },
  },
  {
    materialGroup: 'art_card',
    qtyPerSet: 1,
    keyline: {
      id: 'preset-set-wrap-top',
      name: 'Top Wrapper',
      source: 'preset',
      widthMm: 122.5,
      heightMm: 120.8,
      detectedWidthMm: 122.5,
      detectedHeightMm: 120.8,
      svgViewBox: { minX: 0, minY: 0, width: 122.5, height: 120.8 },
      svgInnerMarkup: `
        <path d="M 16 0 L 106.5 0 L 122.5 16 L 122.5 104.8 L 106.5 120.8 L 16 120.8 L 0 104.8 L 0 16 Z" fill="rgba(29, 78, 216, 0.04)" stroke="#102694" stroke-width="0.75"/>
        <rect x="16.3" y="15.6" width="90" height="89.5" fill="none" stroke="#ff2e17" stroke-width="0.55" stroke-dasharray="3 2"/>
      `,
      detectionNote: 'Top Art Card Wrapper with turn-in flaps (122.5 × 120.8 mm)',
    },
  },
  {
    materialGroup: 'art_card',
    qtyPerSet: 1,
    keyline: {
      id: 'preset-set-wrap-bottom',
      name: 'Bottom Wrapper',
      source: 'preset',
      widthMm: 120,
      heightMm: 121,
      detectedWidthMm: 120,
      detectedHeightMm: 121,
      svgViewBox: { minX: 0, minY: 0, width: 120, height: 121 },
      svgInnerMarkup: `
        <path d="M 15 0 L 105 0 L 120 15 L 120 106 L 105 121 L 15 121 L 0 106 L 0 15 Z" fill="rgba(16, 185, 129, 0.04)" stroke="#102694" stroke-width="0.75"/>
        <rect x="15" y="15.7" width="90" height="89.5" fill="none" stroke="#ff2e17" stroke-width="0.55" stroke-dasharray="3 2"/>
      `,
      detectionNote: 'Bottom Art Card Wrapper with turn-in flaps (120 × 121 mm)',
    },
  },
  {
    materialGroup: 'art_card',
    qtyPerSet: 1,
    keyline: {
      id: 'preset-set-wrap-inner',
      name: 'Inner Wrapper',
      source: 'preset',
      widthMm: 138.9,
      heightMm: 140,
      detectedWidthMm: 138.9,
      detectedHeightMm: 140,
      svgViewBox: { minX: 0, minY: 0, width: 138.9, height: 140 },
      svgInnerMarkup: `
        <path d="M 18 0 L 120.9 0 L 138.9 18 L 138.9 122 L 120.9 140 L 18 140 L 0 122 L 0 18 Z" fill="rgba(124, 58, 237, 0.04)" stroke="#102694" stroke-width="0.75"/>
        <rect x="18.5" y="19.2" width="101.9" height="101.5" fill="none" stroke="#ff2e17" stroke-width="0.55" stroke-dasharray="3 2"/>
      `,
      detectionNote: 'Inner Art Card Wrapper (138.9 × 140 mm)',
    },
  },
  {
    materialGroup: 'art_card',
    qtyPerSet: 1,
    keyline: {
      id: 'preset-set-wrap-side',
      name: 'Top Inner Side Pasting Wrapper',
      source: 'preset',
      widthMm: 51,
      heightMm: 51,
      detectedWidthMm: 51,
      detectedHeightMm: 51,
      svgViewBox: { minX: 0, minY: 0, width: 51, height: 51 },
      svgInnerMarkup: `
        <rect x="0.4" y="0.4" width="50.2" height="50.2" fill="rgba(4, 120, 87, 0.05)" stroke="#102694" stroke-width="0.7"/>
      `,
      detectionNote: 'Top Inner Side Pasting Wrapper (51 × 51 mm)',
    },
  },
  {
    materialGroup: 'partition',
    qtyPerSet: 1,
    keyline: {
      id: 'preset-set-holder-insert',
      name: 'Product Holder Insert (2-Cutout)',
      source: 'preset',
      widthMm: 93,
      heightMm: 46.5,
      detectedWidthMm: 93,
      detectedHeightMm: 46.5,
      svgViewBox: { minX: 0, minY: 0, width: 93, height: 46.5 },
      svgInnerMarkup: `
        <rect x="0.4" y="0.4" width="92.2" height="45.7" fill="rgba(217, 119, 6, 0.04)" stroke="#102694" stroke-width="0.7"/>
        <circle cx="23.25" cy="23.25" r="13.25" fill="#ffffff" stroke="#102694" stroke-width="0.65"/>
        <circle cx="69.75" cy="23.25" r="13.25" fill="#ffffff" stroke="#102694" stroke-width="0.65"/>
        <line x1="46.5" y1="0.5" x2="46.5" y2="46" stroke="#ff2e17" stroke-width="0.55" stroke-dasharray="2.5 1.8"/>
      `,
      detectionNote: 'Product Holder Insert with 2 circular cutouts (93 × 46.5 mm)',
    },
  },
  {
    materialGroup: 'partition',
    qtyPerSet: 1,
    keyline: {
      id: 'preset-set-joint-inner',
      name: 'Joint Inner Wrapper',
      source: 'preset',
      widthMm: 55.5,
      heightMm: 30,
      detectedWidthMm: 55.5,
      detectedHeightMm: 30,
      svgViewBox: { minX: 0, minY: 0, width: 55.5, height: 30 },
      svgInnerMarkup: `
        <path d="M 0.4 0.4 L 55.1 0.4 L 55.1 22 L 49 29.6 L 6.5 29.6 L 0.4 22 Z" fill="rgba(190, 24, 93, 0.05)" stroke="#102694" stroke-width="0.7"/>
      `,
      detectionNote: 'Joint Inner Wrapper / Partition Pasting (55.5 × 30 mm)',
    },
  },
];
