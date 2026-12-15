import type { InterlockProfile, KeylineData } from '../types/layout';

const GRID_RES_PX = 96;

function loadImg(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error('Image load failed'));
    el.src = src;
  });
}

async function rasterizeKeylineAlpha(
  keyline: KeylineData,
  gw: number,
  gh: number
): Promise<Uint8Array | null> {
  if (typeof document === 'undefined') return null;

  const canvas = document.createElement('canvas');
  canvas.width = gw;
  canvas.height = gh;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, gw, gh);

  try {
    if (keyline.svgInnerMarkup && keyline.svgViewBox) {
      const vb = keyline.svgViewBox;
      const svgXml = `<svg xmlns="http://www.w3.org/2000/svg" width="${gw}" height="${gh}" viewBox="${vb.minX} ${vb.minY} ${vb.width} ${vb.height}" preserveAspectRatio="none">${keyline.svgInnerMarkup}</svg>`;
      const blob = new Blob([svgXml], { type: 'image/svg+xml;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      try {
        const img = await loadImg(url);
        ctx.drawImage(img, 0, 0, gw, gh);
      } finally {
        URL.revokeObjectURL(url);
      }
    } else if (keyline.imageDataUrl) {
      const img = await loadImg(keyline.imageDataUrl);
      ctx.drawImage(img, 0, 0, gw, gh);
    } else {
      return null;
    }
  } catch {
    return null;
  }

  const { data } = ctx.getImageData(0, 0, gw, gh);
  const strokes = new Uint8Array(gw * gh);
  let inkCount = 0;

  for (let i = 0; i < gw * gh; i++) {
    const r = data[i * 4];
    const g = data[i * 4 + 1];
    const b = data[i * 4 + 2];
    if (r < 240 || g < 240 || b < 240) {
      strokes[i] = 1;
      inkCount++;
    }
  }

  if (inkCount === 0) return null;

  // Flood-fill outside background on a padded grid to recover closed die silhouette
  const pw = gw + 2;
  const ph = gh + 2;
  const outside = new Uint8Array(pw * ph);
  const stack = new Int32Array(pw * ph);
  let sp = 0;
  stack[sp++] = 0;
  outside[0] = 1;

  while (sp > 0) {
    const cur = stack[--sp];
    const x = cur % pw;
    const y = (cur - x) / pw;

    const neighbors = [
      [x - 1, y],
      [x + 1, y],
      [x, y - 1],
      [x, y + 1],
    ];
    for (const [nx, ny] of neighbors) {
      if (nx < 0 || nx >= pw || ny < 0 || ny >= ph) continue;
      const nIdx = ny * pw + nx;
      if (outside[nIdx]) continue;
      const gx = nx - 1;
      const gy = ny - 1;
      const isWall = gx >= 0 && gx < gw && gy >= 0 && gy < gh && strokes[gy * gw + gx] === 1;
      if (!isWall) {
        outside[nIdx] = 1;
        stack[sp++] = nIdx;
      }
    }
  }

  const mask = new Uint8Array(gw * gh);
  for (let y = 0; y < gh; y++) {
    for (let x = 0; x < gw; x++) {
      const isOutside = outside[(y + 1) * pw + (x + 1)] === 1;
      mask[y * gw + x] = isOutside ? 0 : 1;
    }
  }

  return mask;
}

function masksCollide(
  a: Uint8Array,
  b: Uint8Array,
  gw: number,
  gh: number,
  dxCells: number,
  dyCells: number,
  padX: number,
  padY: number
): boolean {
  for (let ay = 0; ay < gh; ay++) {
    const aOff = ay * gw;
    const byMin = ay - dyCells - padY;
    const byMax = ay - dyCells + padY;
    if (byMax < 0 || byMin >= gh) continue;

    for (let ax = 0; ax < gw; ax++) {
      if (a[aOff + ax] === 0) continue;
      const bxMin = Math.max(0, ax - dxCells - padX);
      const bxMax = Math.min(gw - 1, ax - dxCells + padX);
      if (bxMax < bxMin) continue;

      const y0 = Math.max(0, byMin);
      const y1 = Math.min(gh - 1, byMax);
      for (let by = y0; by <= y1; by++) {
        const bOff = by * gw;
        for (let bx = bxMin; bx <= bxMax; bx++) {
          if (b[bOff + bx] === 1) return true;
        }
      }
    }
  }
  return false;
}

export async function computeInterlockProfile(
  keyline: KeylineData,
  gapMm: number
): Promise<InterlockProfile | undefined> {
  const kw = Math.max(1, keyline.widthMm);
  const kh = Math.max(1, keyline.heightMm);
  const aspect = kw / kh;
  const gw = aspect >= 1 ? GRID_RES_PX : Math.max(24, Math.round(GRID_RES_PX * aspect));
  const gh = aspect >= 1 ? Math.max(24, Math.round(GRID_RES_PX / aspect)) : GRID_RES_PX;

  const mask = await rasterizeKeylineAlpha(keyline, gw, gh);
  if (!mask) return undefined;

  let filled = 0;
  const rotated180 = new Uint8Array(gw * gh);
  for (let y = 0; y < gh; y++) {
    for (let x = 0; x < gw; x++) {
      const v = mask[y * gw + x];
      if (v) filled++;
      rotated180[(gh - 1 - y) * gw + (gw - 1 - x)] = v;
    }
  }
  const fillFraction = Math.max(0.15, Math.min(1, filled / (gw * gh)));

  // Skip collision solve if silhouette is nearly a full solid rectangle
  if (fillFraction > 0.94) {
    return {
      hPairWidthMm: 2 * kw + gapMm,
      hMateXMm: kw + gapMm,
      hMateYMm: 0,
      hRowPitchMm: kh + gapMm,
      hColPitchMm: 2 * kw + 2 * gapMm,
      vPairHeightMm: 2 * kh + gapMm,
      vMateXMm: 0,
      vMateYMm: kh + gapMm,
      vRowPitchMm: 2 * kh + 2 * gapMm,
      vColPitchMm: kw + gapMm,
      savesSpace: false,
      fillFraction,
    };
  }

  const mmPerCellX = kw / gw;
  const mmPerCellY = kh / gh;
  const padX = Math.max(1, Math.ceil(gapMm / mmPerCellX));
  const padY = Math.max(1, Math.ceil(gapMm / mmPerCellY));

  // Solve minimum vertical nesting dy for 0° + 180° pair
  let bestVdy = gh + padY;
  let bestVdx = 0;
  for (let dy = Math.floor(gh * 0.2); dy <= gh + padY; dy++) {
    for (const dx of [0, -Math.round(gw * 0.15), Math.round(gw * 0.15)]) {
      if (!masksCollide(mask, rotated180, gw, gh, dx, dy, padX, padY)) {
        bestVdy = dy;
        bestVdx = dx;
        break;
      }
    }
    if (bestVdy <= gh + padY && bestVdy === dyFound(bestVdy, gh, padY)) break;
  }

  function dyFound(v: number, h: number, p: number): number {
    return v < h + p ? v : h + p;
  }

  // Re-run clean break for vertical dy
  bestVdy = gh + padY;
  bestVdx = 0;
  outerV: for (let dy = Math.floor(gh * 0.2); dy <= gh + padY; dy++) {
    for (const dx of [0, -Math.round(gw * 0.12), Math.round(gw * 0.12)]) {
      if (!masksCollide(mask, rotated180, gw, gh, dx, dy, padX, padY)) {
        bestVdy = dy;
        bestVdx = dx;
        break outerV;
      }
    }
  }

  // Solve minimum horizontal nesting dx for 0° + 180° pair
  let bestHdx = gw + padX;
  let bestHdy = 0;
  outerH: for (let dx = Math.floor(gw * 0.2); dx <= gw + padX; dx++) {
    for (const dy of [0, -Math.round(gh * 0.12), Math.round(gh * 0.12)]) {
      if (!masksCollide(mask, rotated180, gw, gh, dx, dy, padX, padY)) {
        bestHdx = dx;
        bestHdy = dy;
        break outerH;
      }
    }
  }

  const vMateYMm = +(bestVdy * mmPerCellY).toFixed(2);
  const vMateXMm = +(bestVdx * mmPerCellX).toFixed(2);
  const vPairHeightMm = Math.max(kh, vMateYMm + kh);
  const vRowPitchMm = vPairHeightMm + gapMm;
  const vColPitchMm = kw + Math.abs(vMateXMm) + gapMm;

  const hMateXMm = +(bestHdx * mmPerCellX).toFixed(2);
  const hMateYMm = +(bestHdy * mmPerCellY).toFixed(2);
  const hPairWidthMm = Math.max(kw, hMateXMm + kw);
  const hColPitchMm = hPairWidthMm + gapMm;
  const hRowPitchMm = kh + Math.abs(hMateYMm) + gapMm;

  const savesSpace =
    vPairHeightMm < 2 * kh + gapMm - 2 || hPairWidthMm < 2 * kw + gapMm - 2;

  return {
    hPairWidthMm,
    hMateXMm,
    hMateYMm,
    hRowPitchMm,
    hColPitchMm,
    vPairHeightMm,
    vMateXMm,
    vMateYMm,
    vRowPitchMm,
    vColPitchMm,
    savesSpace,
    fillFraction,
  };
}
