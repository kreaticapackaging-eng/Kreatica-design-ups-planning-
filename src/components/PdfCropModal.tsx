import React, { useRef, useState } from 'react';
import { Check, RotateCcw, X } from 'lucide-react';
import type { NormalizedRect } from '../types/layout';

interface PdfCropModalProps {
  imageUrl: string;
  pageWidthMm: number;
  pageHeightMm: number;
  initialCrop: NormalizedRect;
  autoCrop?: NormalizedRect;
  onApply: (crop: NormalizedRect) => void;
  onClose: () => void;
}

export const PdfCropModal: React.FC<PdfCropModalProps> = ({
  imageUrl,
  pageWidthMm,
  pageHeightMm,
  initialCrop,
  autoCrop,
  onApply,
  onClose,
}) => {
  const [crop, setCrop] = useState<NormalizedRect>(initialCrop);
  const [dragStart, setDragStart] = useState<{ x: number; y: number } | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);

  const toNorm = (clientX: number, clientY: number) => {
    const el = containerRef.current;
    if (!el) return { x: 0, y: 0 };
    const rect = el.getBoundingClientRect();
    return {
      x: Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width))),
      y: Math.max(0, Math.min(1, (clientY - rect.top) / Math.max(1, rect.height))),
    };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    const pt = toNorm(e.clientX, e.clientY);
    setDragStart(pt);
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragStart) return;
    const pt = toNorm(e.clientX, e.clientY);
    const x = Math.min(dragStart.x, pt.x);
    const y = Math.min(dragStart.y, pt.y);
    const w = Math.max(0.01, Math.abs(pt.x - dragStart.x));
    const h = Math.max(0.01, Math.abs(pt.y - dragStart.y));
    setCrop({ x, y, w, h });
  };

  const handlePointerUp = () => {
    setDragStart(null);
  };

  const selWmm = (crop.w * pageWidthMm).toFixed(1);
  const selHmm = (crop.h * pageHeightMm).toFixed(1);

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4">
      <div className="bg-white border border-slate-200 rounded-lg max-w-4xl w-full flex flex-col max-h-[90vh] overflow-hidden shadow-xl">
        <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between gap-4">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">
              Isolate or Extract Keyline Box from PDF Page
            </h3>
            <p className="text-xs text-slate-500">
              Drag a box tightly around one keyline contour · Selected:{' '}
              <span className="font-mono font-semibold text-blue-700 tabular-nums">
                {selWmm} × {selHmm} mm
              </span>
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 text-slate-400 hover:text-slate-700 rounded cursor-pointer"
            aria-label="Close modal"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-auto p-4 bg-slate-100 flex items-center justify-center">
          <div
            ref={containerRef}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            className="relative inline-block border border-slate-300 bg-white select-none cursor-crosshair max-w-full"
          >
            <img
              src={imageUrl}
              alt="PDF full page"
              draggable={false}
              className="max-h-[62vh] w-auto block pointer-events-none"
            />
            <div
              style={{
                left: `${crop.x * 100}%`,
                top: `${crop.y * 100}%`,
                width: `${crop.w * 100}%`,
                height: `${crop.h * 100}%`,
              }}
              className="absolute border-2 border-blue-600 bg-blue-500/15 pointer-events-none"
            />
          </div>
        </div>

        <div className="px-4 py-3 border-t border-slate-200 bg-white flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={() => setCrop(autoCrop ?? { x: 0, y: 0, w: 1, h: 1 })}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 border border-slate-200 rounded-md hover:bg-slate-50 cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Reset Auto Box
          </button>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-3 py-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => onApply(crop)}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-md cursor-pointer"
            >
              <Check className="w-3.5 h-3.5" />
              Apply Selection ({selWmm} × {selHmm} mm)
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
