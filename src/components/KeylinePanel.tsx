import React, { useRef, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Crop,
  Lock,
  Plus,
  RotateCcw,
  Trash2,
  Unlock,
  Upload,
} from 'lucide-react';
import type {
  KeylineData,
  KeylineRotationMode,
  MarginConfig,
  MaterialGroup,
  NormalizedRect,
  ProjectKeylineItem,
  RotationDeg,
  SheetOrientationPolicy,
} from '../types/layout';
import {
  DEFAULT_MARGINS,
  MAX_ARTWORK_GAP_MM,
  MIN_ARTWORK_GAP_MM,
} from '../utils/impositionEngine';
import {
  PRESET_KEYLINES,
  PRESET_MULTI_SET,
  cropImageByNormRect,
  guessMaterialGroup,
  parseAllPdfPagesKeyline,
  parseKeylineFile,
  parsePdfBufferKeyline,
  roundMm,
} from '../utils/keylineParser';
import { PdfCropModal } from './PdfCropModal';

interface KeylinePanelProps {
  projectItems: ProjectKeylineItem[];
  selectedItemId: string;
  onSelectItem: (id: string) => void;
  onReplaceProjectItems: (items: ProjectKeylineItem[], selectId?: string) => void;
  onAddProjectItems: (items: ProjectKeylineItem[]) => void;
  onUpdateProjectItem: (id: string, patch: Partial<ProjectKeylineItem>) => void;
  onBulkUpdateProjectItems: (updater: (items: ProjectKeylineItem[]) => ProjectKeylineItem[]) => void;
  onRemoveProjectItem: (id: string) => void;
  combineSameMaterial: boolean;
  onChangeCombineSameMaterial: (combine: boolean) => void;
  defaultMaterialGroup: MaterialGroup;
  margins: MarginConfig;
  onChangeMargins: (m: MarginConfig) => void;
  gapMm: number;
  onChangeGapMm: (g: number) => void;
  sheetOrientationPolicy: SheetOrientationPolicy;
  onChangeSheetOrientationPolicy: (s: SheetOrientationPolicy) => void;
  fileInputRef: React.RefObject<HTMLInputElement | null>;
}

export const KeylinePanel: React.FC<KeylinePanelProps> = ({
  projectItems,
  selectedItemId,
  onSelectItem,
  onReplaceProjectItems,
  onAddProjectItems,
  onUpdateProjectItem,
  onBulkUpdateProjectItems,
  onRemoveProjectItem,
  combineSameMaterial,
  onChangeCombineSameMaterial,
  defaultMaterialGroup,
  margins,
  onChangeMargins,
  gapMm,
  onChangeGapMm,
  sheetOrientationPolicy,
  onChangeSheetOrientationPolicy,
  fileInputRef,
}) => {
  const activeItem =
    projectItems.find((it) => it.id === selectedItemId) ?? projectItems[0];
  const keyline = activeItem.keyline;
  const activeEnabledCount = projectItems.filter((it) => it.enabled !== false).length;

  const [isDragging, setIsDragging] = useState(false);
  const [parseError, setParseError] = useState<string | null>(null);
  const [isParsing, setIsParsing] = useState(false);
  const [lockAspect, setLockAspect] = useState(false);
  const [cropMode, setCropMode] = useState<'replace' | 'extract' | null>(null);
  const [appendUploads, setAppendUploads] = useState(false);
  const [autoSplitPdf, setAutoSplitPdf] = useState(true);

  const aspectRatioRef = useRef(keyline.widthMm / Math.max(0.1, keyline.heightMm));
  const pdfBufferRef = useRef<{ buffer: ArrayBuffer; fileName: string } | null>(null);

  const updateActiveKeyline = (next: KeylineData) => {
    onUpdateProjectItem(activeItem.id, { keyline: next });
  };

  const processPdfBuffer = async (
    buffer: ArrayBuffer,
    fileName: string,
    splitMode = autoSplitPdf
  ): Promise<ProjectKeylineItem[]> => {
    pdfBufferRef.current = { buffer, fileName };
    const pages = await parseAllPdfPagesKeyline(buffer, fileName, { autoSplit: splitMode });
    return pages.map((parsed, idx) => {
      const { suggestedMaterialGroup, ...kd } = parsed;
      const guessed =
        suggestedMaterialGroup ??
        guessMaterialGroup(`${kd.name} ${kd.detectionNote ?? ''}`, defaultMaterialGroup);
      return {
        id: `item-${Date.now()}-${Math.random().toString(36).slice(2, 6)}-${idx}`,
        keyline: kd,
        materialGroup: guessed,
        qtyPerSet: 1,
        enabled: true,
        baseRotationDeg: 0,
        rotationMode: 'auto',
      };
    });
  };

  const processFiles = async (fileList: FileList | File[]) => {
    const files = Array.from(fileList);
    if (files.length === 0) return;
    setParseError(null);
    setIsParsing(true);
    try {
      const collected: ProjectKeylineItem[] = [];
      for (const file of files) {
        const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
        if (ext === 'pdf') {
          const buffer = await file.arrayBuffer();
          const pdfItems = await processPdfBuffer(buffer, file.name, autoSplitPdf);
          collected.push(...pdfItems);
        } else {
          pdfBufferRef.current = null;
          const parsed = await parseKeylineFile(file);
          const guessed = guessMaterialGroup(parsed.name, defaultMaterialGroup);
          collected.push({
            id: `item-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            keyline: parsed,
            materialGroup: guessed,
            qtyPerSet: 1,
            enabled: true,
            baseRotationDeg: 0,
            rotationMode: 'auto',
          });
        }
      }

      if (collected.length > 0) {
        aspectRatioRef.current =
          collected[0].keyline.widthMm / Math.max(0.1, collected[0].keyline.heightMm);
        if (appendUploads) {
          onAddProjectItems(collected);
        } else {
          onReplaceProjectItems(collected, collected[0].id);
        }
      }
    } catch (err) {
      setParseError(err instanceof Error ? err.message : 'Unable to parse keyline file.');
    } finally {
      setIsParsing(false);
    }
  };

  const handleSwitchPdfPage = async (nextPage: number) => {
    if (!pdfBufferRef.current) return;
    setParseError(null);
    setIsParsing(true);
    try {
      const parsed = await parsePdfBufferKeyline(
        pdfBufferRef.current.buffer,
        pdfBufferRef.current.fileName,
        nextPage
      );
      aspectRatioRef.current = parsed.widthMm / Math.max(0.1, parsed.heightMm);
      updateActiveKeyline(parsed);
    } catch (err) {
      setParseError(err instanceof Error ? err.message : 'Unable to render PDF page.');
    } finally {
      setIsParsing(false);
    }
  };

  const handleApplyPdfCrop = async (crop: NormalizedRect) => {
    if (
      !keyline.pdfFullPageImageDataUrl ||
      !keyline.pdfPageWidthMm ||
      !keyline.pdfPageHeightMm
    ) {
      setCropMode(null);
      return;
    }
    const croppedUrl = await cropImageByNormRect(keyline.pdfFullPageImageDataUrl, crop);
    const nextW = Math.max(1, roundMm(crop.w * keyline.pdfPageWidthMm));
    const nextH = Math.max(1, roundMm(crop.h * keyline.pdfPageHeightMm));
    aspectRatioRef.current = nextW / Math.max(0.1, nextH);

    if (cropMode === 'extract') {
      const partNum = projectItems.length + 1;
      const extractedKeyline: KeylineData = {
        ...keyline,
        id: `keyline-${Date.now()}-part-${partNum}`,
        name: `${keyline.name.replace(/\s*—\s*Part\s*\d+$/i, '')} — Part ${partNum}`,
        widthMm: nextW,
        heightMm: nextH,
        detectedWidthMm: nextW,
        detectedHeightMm: nextH,
        imageDataUrl: croppedUrl,
        pdfCropNorm: crop,
        detectionNote: `Extracted PDF keyline region: ${nextW} × ${nextH} mm.`,
      };
      onAddProjectItems([
        {
          id: `item-${Date.now()}-part-${partNum}`,
          keyline: extractedKeyline,
          materialGroup: activeItem.materialGroup,
          qtyPerSet: 1,
          enabled: true,
          baseRotationDeg: 0,
          rotationMode: 'auto',
        },
      ]);
    } else {
      updateActiveKeyline({
        ...keyline,
        widthMm: nextW,
        heightMm: nextH,
        detectedWidthMm: nextW,
        detectedHeightMm: nextH,
        imageDataUrl: croppedUrl,
        pdfCropNorm: crop,
        detectionNote: `Isolated PDF keyline region: ${nextW} × ${nextH} mm.`,
      });
    }
    setCropMode(null);
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files.length > 0) {
      void processFiles(e.target.files);
      e.target.value = '';
    }
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      void processFiles(e.dataTransfer.files);
    }
  };

  const handleWidthChange = (raw: string) => {
    const val = parseFloat(raw);
    if (Number.isNaN(val) || val < 0) return;
    if (lockAspect && aspectRatioRef.current > 0) {
      updateActiveKeyline({
        ...keyline,
        widthMm: val,
        heightMm: roundMm(val / aspectRatioRef.current),
      });
    } else {
      updateActiveKeyline({ ...keyline, widthMm: val });
    }
  };

  const handleHeightChange = (raw: string) => {
    const val = parseFloat(raw);
    if (Number.isNaN(val) || val < 0) return;
    if (lockAspect && aspectRatioRef.current > 0) {
      updateActiveKeyline({
        ...keyline,
        heightMm: val,
        widthMm: roundMm(val * aspectRatioRef.current),
      });
    } else {
      updateActiveKeyline({ ...keyline, heightMm: val });
    }
  };

  const toggleAspectLock = () => {
    if (!lockAspect && keyline.heightMm > 0) {
      aspectRatioRef.current = keyline.widthMm / keyline.heightMm;
    }
    setLockAspect((v) => !v);
  };

  const isDefaultMargins =
    margins.leftMm === DEFAULT_MARGINS.leftMm &&
    margins.rightMm === DEFAULT_MARGINS.rightMm &&
    margins.topMm === DEFAULT_MARGINS.topMm &&
    margins.bottomMm === DEFAULT_MARGINS.bottomMm;

  return (
    <section
      id="keyline-setup"
      className="bg-white border border-slate-200 rounded-lg divide-y divide-slate-200"
    >
      <div className="p-4">
        <div className="flex items-center justify-between gap-2 mb-3">
          <h2 className="text-sm font-semibold text-slate-900">01. Keylines &amp; Multi-Part Set</h2>
          <select
            aria-label="Load sample packaging keyline or multi-part set"
            value={
              projectItems.length > 1 && projectItems[0]?.id.startsWith('preset-multi-')
                ? '__multi_set__'
                : projectItems.length === 1 && keyline.source === 'preset'
                ? keyline.id
                : ''
            }
            onChange={(e) => {
              const val = e.target.value;
              setParseError(null);
              if (val === '__multi_set__') {
                const items: ProjectKeylineItem[] = PRESET_MULTI_SET.map((p, idx) => ({
                  id: `preset-multi-${idx}-${p.keyline.id}`,
                  keyline: p.keyline,
                  materialGroup: p.materialGroup,
                  qtyPerSet: p.qtyPerSet,
                  enabled: true,
                  baseRotationDeg: 0,
                  rotationMode: 'auto',
                }));
                aspectRatioRef.current =
                  items[0].keyline.widthMm / Math.max(0.1, items[0].keyline.heightMm);
                onReplaceProjectItems(items, items[0].id);
                return;
              }
              const preset = PRESET_KEYLINES.find((p) => p.id === val);
              if (preset) {
                aspectRatioRef.current = preset.widthMm / preset.heightMm;
                const single: ProjectKeylineItem = {
                  id: `item-${preset.id}`,
                  keyline: preset,
                  materialGroup: defaultMaterialGroup,
                  qtyPerSet: 1,
                  enabled: true,
                  baseRotationDeg: 0,
                  rotationMode: 'auto',
                };
                onReplaceProjectItems([single], single.id);
              }
            }}
            className="text-xs border border-slate-200 rounded-md px-2 py-1 bg-slate-50 text-slate-700 focus:outline-none focus:ring-2 focus:ring-blue-600 max-w-[170px] truncate cursor-pointer"
          >
            <option value="" disabled>
              Sample keylines...
            </option>
            <option value="__multi_set__">10-Part Rigid Box Set (Kappa+Art+Part)</option>
            {PRESET_KEYLINES.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </div>

        <input
          ref={fileInputRef}
          type="file"
          multiple
          accept=".svg,.dxf,.pdf,.png,.jpg,.jpeg,.webp"
          onChange={handleFileChange}
          className="hidden"
        />

        <div
          onDragOver={(e) => {
            e.preventDefault();
            setIsDragging(true);
          }}
          onDragLeave={() => setIsDragging(false)}
          onDrop={handleDrop}
          onClick={() => fileInputRef.current?.click()}
          role="button"
          tabIndex={0}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              fileInputRef.current?.click();
            }
          }}
          className={`border border-dashed rounded-md p-3 text-center transition-colors cursor-pointer ${
            isDragging
              ? 'border-blue-600 bg-blue-50/70'
              : 'border-slate-300 bg-slate-50/70 hover:border-slate-400 hover:bg-slate-50'
          }`}
        >
          <div className="flex items-center justify-center gap-2 text-xs font-medium text-slate-800">
            <Upload className="w-4 h-4 text-blue-700 shrink-0" />
            <span>
              {isParsing
                ? 'Splitting & measuring keylines...'
                : 'Drop master CAD PDF, SVG, DXF, or multiple files'}
            </span>
          </div>
          <p className="text-[11px] text-slate-500 mt-1">
            Auto-separates multiple keylines per page &amp; groups Kappa / Art Card / Partition
          </p>
        </div>

        <div className="mt-2 space-y-1 text-[11px] text-slate-600">
          <div className="flex items-center justify-between gap-2">
            <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={autoSplitPdf}
                onChange={(e) => setAutoSplitPdf(e.target.checked)}
                className="rounded border-slate-300 text-blue-700 focus:ring-blue-600"
              />
              Auto-split multiple keylines on sheet
            </label>
            <button
              type="button"
              onClick={() => {
                setAppendUploads(true);
                fileInputRef.current?.click();
              }}
              className="inline-flex items-center gap-1 text-blue-700 font-medium hover:underline cursor-pointer shrink-0"
            >
              <Plus className="w-3 h-3" />
              Add file
            </button>
          </div>
          <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={appendUploads}
              onChange={(e) => setAppendUploads(e.target.checked)}
              className="rounded border-slate-300 text-blue-700 focus:ring-blue-600"
            />
            Add uploads to existing set
          </label>
        </div>

        {parseError && (
          <p className="mt-2 text-xs text-red-700 bg-red-50 border border-red-200 rounded px-2.5 py-1.5">
            {parseError}
          </p>
        )}

        <div className="mt-3 space-y-2">
          <div className="flex items-center justify-between gap-2 text-[11px] font-semibold text-slate-700">
            <span>
              Project Keylines ({activeEnabledCount}/{projectItems.length})
            </span>
            {projectItems.length > 1 ? (
              <div className="flex items-center gap-1 font-medium">
                <button
                  type="button"
                  onClick={() =>
                    onBulkUpdateProjectItems((items) =>
                      items.map((it) => ({ ...it, enabled: true }))
                    )
                  }
                  className={`px-1.5 py-0.5 text-[10px] rounded border cursor-pointer ${
                    activeEnabledCount === projectItems.length
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                  }`}
                  title="Include all keylines in layout planning"
                >
                  All ({projectItems.length})
                </button>
                <button
                  type="button"
                  onClick={() =>
                    onBulkUpdateProjectItems((items) =>
                      items.map((it) => ({ ...it, enabled: it.id === activeItem.id }))
                    )
                  }
                  className={`px-1.5 py-0.5 text-[10px] rounded border cursor-pointer ${
                    activeEnabledCount === 1
                      ? 'bg-blue-700 text-white border-blue-700'
                      : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                  }`}
                  title="Plan only the currently selected single keyline"
                >
                  Single Only
                </button>
              </div>
            ) : (
              <span className="text-slate-400 font-normal">Assign board &amp; rotation</span>
            )}
          </div>

          {projectItems.length > 1 && (
            <div className="flex items-center gap-1.5">
              <select
                aria-label="Select single keyline"
                value={activeItem.id}
                onChange={(e) => {
                  const chosen = projectItems.find((it) => it.id === e.target.value);
                  if (chosen) {
                    aspectRatioRef.current =
                      chosen.keyline.widthMm / Math.max(0.1, chosen.keyline.heightMm);
                    onSelectItem(chosen.id);
                    if (chosen.enabled === false) {
                      onUpdateProjectItem(chosen.id, { enabled: true });
                    }
                  }
                }}
                className="flex-1 min-w-0 px-2 py-1 text-[11px] font-medium border border-slate-200 rounded bg-slate-50 text-slate-800 focus:outline-none focus:ring-1 focus:ring-blue-600 cursor-pointer"
              >
                {projectItems.map((it, idx) => (
                  <option key={it.id} value={it.id}>
                    #{idx + 1} {it.keyline.name} ({it.keyline.widthMm}×{it.keyline.heightMm}mm)
                  </option>
                ))}
              </select>
            </div>
          )}

          <div className="space-y-1.5 max-h-[280px] overflow-y-auto pr-0.5">
            {projectItems.map((item) => {
              const isSelected = item.id === activeItem.id;
              const isEnabled = item.enabled !== false;
              const itemDeg: RotationDeg = item.baseRotationDeg ?? 0;
              const itemMode: KeylineRotationMode = item.rotationMode ?? 'auto';
              const is90Swapped = itemDeg === 90 || itemDeg === 270;

              return (
                <div
                  key={item.id}
                  onClick={() => {
                    aspectRatioRef.current =
                      item.keyline.widthMm / Math.max(0.1, item.keyline.heightMm);
                    onSelectItem(item.id);
                  }}
                  className={`rounded-md border p-2 transition-colors cursor-pointer ${
                    !isEnabled
                      ? 'border-slate-200 bg-slate-100/60 opacity-60'
                      : isSelected
                      ? 'border-blue-400 bg-blue-50/50'
                      : 'border-slate-200 bg-slate-50/40 hover:bg-slate-50'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0 flex-1">
                      {projectItems.length > 1 && (
                        <input
                          type="checkbox"
                          checked={isEnabled}
                          aria-label={`Include ${item.keyline.name}`}
                          onClick={(e) => e.stopPropagation()}
                          onChange={(e) => {
                            const nextChecked = e.target.checked;
                            if (!nextChecked && activeEnabledCount <= 1) return;
                            onUpdateProjectItem(item.id, { enabled: nextChecked });
                          }}
                          className="rounded border-slate-300 text-blue-700 focus:ring-blue-600 shrink-0 cursor-pointer"
                        />
                      )}
                      <div className="min-w-0 flex-1">
                        <div className="text-xs font-semibold text-slate-900 truncate">
                          {item.keyline.name}
                        </div>
                        <div className="text-[11px] font-mono text-slate-500 tabular-nums">
                          {is90Swapped
                            ? `${item.keyline.heightMm} × ${item.keyline.widthMm} mm`
                            : `${item.keyline.widthMm} × ${item.keyline.heightMm} mm`}
                          {(itemDeg !== 0 || itemMode !== 'auto') && (
                            <span className="text-blue-700 font-semibold">
                              {' '}
                              · {itemMode === 'fixed' ? `${itemDeg}°` : itemMode === 'both_90_180' ? '90°+180°' : itemMode === 'allow_90' ? '90°' : itemMode === 'allow_180' ? '180°' : `${itemDeg}°`}
                            </span>
                          )}
                        </div>
                      </div>
                    </div>

                    {projectItems.length > 1 && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onRemoveProjectItem(item.id);
                        }}
                        className="p-1 text-slate-400 hover:text-red-700 rounded cursor-pointer shrink-0"
                        title="Remove keyline from set"
                        aria-label={`Remove ${item.keyline.name}`}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>

                  <div
                    className="mt-1.5 flex items-center gap-1.5"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <select
                      aria-label={`Material group for ${item.keyline.name}`}
                      value={item.materialGroup}
                      onChange={(e) =>
                        onUpdateProjectItem(item.id, {
                          materialGroup: e.target.value as MaterialGroup,
                        })
                      }
                      className="flex-1 min-w-0 px-1.5 py-1 text-[11px] font-medium border border-slate-200 rounded bg-white text-slate-800 focus:outline-none focus:ring-1 focus:ring-blue-600 cursor-pointer"
                    >
                      <option value="kappa">Kappa Board</option>
                      <option value="art_card">Art Card</option>
                      <option value="cyber_xl">Cyber XL</option>
                      <option value="partition">Partition (Separate)</option>
                    </select>

                    <div className="flex items-center gap-1 shrink-0">
                      <span className="text-[10px] text-slate-500">Qty</span>
                      <input
                        type="number"
                        min={1}
                        max={20}
                        aria-label={`Qty per set for ${item.keyline.name}`}
                        value={item.qtyPerSet}
                        onChange={(e) =>
                          onUpdateProjectItem(item.id, {
                            qtyPerSet: Math.max(1, Math.min(20, parseInt(e.target.value, 10) || 1)),
                          })
                        }
                        className="w-11 px-1.5 py-1 text-[11px] font-mono tabular-nums border border-slate-200 rounded bg-white text-center focus:outline-none focus:ring-1 focus:ring-blue-600"
                      />
                    </div>
                  </div>

                  <div
                    className="mt-1.5 flex items-center justify-between gap-1.5"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <div
                      className="inline-flex items-center rounded border border-slate-200 bg-white p-0.5 shrink-0"
                      role="group"
                      aria-label={`Rotation angle for ${item.keyline.name}`}
                    >
                      {([0, 90, 180, 270] as const).map((deg) => {
                        const active = itemDeg === deg;
                        return (
                          <button
                            key={deg}
                            type="button"
                            onClick={() =>
                              onUpdateProjectItem(item.id, {
                                baseRotationDeg: deg,
                                rotationMode: deg === 0 && itemMode === 'fixed' ? 'auto' : deg === 0 ? itemMode : 'fixed',
                              })
                            }
                            className={`px-1.5 py-0.5 text-[10px] font-mono rounded-xs transition-colors cursor-pointer ${
                              active
                                ? 'bg-slate-900 text-white font-semibold'
                                : 'text-slate-600 hover:bg-slate-100'
                            }`}
                            title={
                              deg === 0
                                ? 'Reset 0° orientation'
                                : deg === 270
                                ? 'Rotate 90° + 180° (270°)'
                                : `Rotate ${deg}°`
                            }
                          >
                            {deg}°
                          </button>
                        );
                      })}
                    </div>

                    <select
                      aria-label={`Rotation mode for ${item.keyline.name}`}
                      value={itemMode}
                      onChange={(e) =>
                        onUpdateProjectItem(item.id, {
                          rotationMode: e.target.value as KeylineRotationMode,
                        })
                      }
                      className="flex-1 min-w-0 px-1.5 py-1 text-[10px] font-medium border border-slate-200 rounded bg-white text-slate-700 focus:outline-none focus:ring-1 focus:ring-blue-600 cursor-pointer"
                    >
                      <option value="auto">Rot: Auto</option>
                      <option value="both_90_180">Both 90° &amp; 180°</option>
                      <option value="allow_90">Allow 90° Only</option>
                      <option value="allow_180">Allow 180° Only</option>
                      <option value="fixed">Fixed ({itemDeg}°)</option>
                    </select>
                  </div>
                </div>
              );
            })}
          </div>

          {projectItems.length > 1 && (
            <div className="pt-1">
              <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 rounded-md border border-slate-200">
                <button
                  type="button"
                  onClick={() => onChangeCombineSameMaterial(true)}
                  className={`px-2 py-1 text-[11px] font-medium rounded transition-colors cursor-pointer ${
                    combineSameMaterial
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Combine Same Board
                </button>
                <button
                  type="button"
                  onClick={() => onChangeCombineSameMaterial(false)}
                  className={`px-2 py-1 text-[11px] font-medium rounded transition-colors cursor-pointer ${
                    !combineSameMaterial
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  All Single Keylines
                </button>
              </div>
            </div>
          )}
        </div>

        <div className="mt-3 pt-3 border-t border-slate-100 flex items-center gap-3">
          <div className="w-14 h-12 border border-slate-200 rounded bg-white flex items-center justify-center p-1 shrink-0 overflow-hidden">
            {keyline.svgInnerMarkup && keyline.svgViewBox ? (
              <svg
                viewBox={`${keyline.svgViewBox.minX} ${keyline.svgViewBox.minY} ${keyline.svgViewBox.width} ${keyline.svgViewBox.height}`}
                className="w-full h-full transition-transform"
                style={{ transform: `rotate(${activeItem.baseRotationDeg ?? 0}deg)` }}
                dangerouslySetInnerHTML={{ __html: keyline.svgInnerMarkup }}
              />
            ) : keyline.imageDataUrl ? (
              <img
                src={keyline.imageDataUrl}
                alt={keyline.name}
                referrerPolicy="no-referrer"
                className="w-full h-full object-contain transition-transform"
                style={{ transform: `rotate(${activeItem.baseRotationDeg ?? 0}deg)` }}
              />
            ) : (
              <div className="w-full h-full border border-dashed border-blue-600/60 bg-blue-50/40 flex items-center justify-center text-[10px] font-mono text-blue-800">
                W×H
              </div>
            )}
          </div>
          <div className="min-w-0 flex-1">
            <input
              type="text"
              aria-label="Selected keyline name"
              value={keyline.name}
              onChange={(e) => updateActiveKeyline({ ...keyline, name: e.target.value })}
              className="w-full text-xs font-semibold text-slate-900 bg-transparent border-b border-transparent hover:border-slate-300 focus:border-blue-600 focus:outline-none truncate"
            />
            <div className="text-[11px] font-mono text-slate-600 tabular-nums mt-0.5">
              {keyline.widthMm} × {keyline.heightMm} mm
              <span className="text-slate-400"> · </span>
              {((keyline.widthMm * keyline.heightMm) / 100).toFixed(1)} cm²
              {(activeItem.baseRotationDeg ?? 0) !== 0 && (
                <span className="text-blue-700 font-semibold">
                  {' '}
                  · {activeItem.baseRotationDeg}°
                </span>
              )}
            </div>
          </div>
        </div>

        {keyline.source === 'pdf' && keyline.pdfFullPageImageDataUrl && (
          <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 flex-wrap">
              <button
                type="button"
                onClick={() => setCropMode('replace')}
                className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-blue-800 bg-blue-50 border border-blue-200 rounded hover:bg-blue-100 transition-colors cursor-pointer"
              >
                <Crop className="w-3 h-3" />
                Isolate Box
              </button>
              <button
                type="button"
                onClick={() => setCropMode('extract')}
                className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-emerald-800 bg-emerald-50 border border-emerald-200 rounded hover:bg-emerald-100 transition-colors cursor-pointer"
                title="Crop another keyline box from this same PDF page and add it as a new part"
              >
                <Plus className="w-3 h-3" />
                Extract Part
              </button>
            </div>

            {keyline.pdfPageCount && keyline.pdfPageCount > 1 && pdfBufferRef.current && (
              <div className="inline-flex items-center gap-1 text-xs font-mono text-slate-700">
                <button
                  type="button"
                  disabled={(keyline.pdfActivePage ?? 1) <= 1 || isParsing}
                  onClick={() => void handleSwitchPdfPage((keyline.pdfActivePage ?? 1) - 1)}
                  className="p-1 rounded border border-slate-200 hover:bg-slate-50 disabled:opacity-40 cursor-pointer"
                  aria-label="Previous PDF page"
                >
                  <ChevronLeft className="w-3.5 h-3.5" />
                </button>
                <span className="px-1 tabular-nums">
                  P.{keyline.pdfActivePage}/{keyline.pdfPageCount}
                </span>
                <button
                  type="button"
                  disabled={(keyline.pdfActivePage ?? 1) >= keyline.pdfPageCount || isParsing}
                  onClick={() => void handleSwitchPdfPage((keyline.pdfActivePage ?? 1) + 1)}
                  className="p-1 rounded border border-slate-200 hover:bg-slate-50 disabled:opacity-40 cursor-pointer"
                  aria-label="Next PDF page"
                >
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      <div className="p-4">
        <div className="flex items-center justify-between gap-2 mb-2.5">
          <h3 className="text-xs font-semibold text-slate-900">
            Selected Keyline Size (mm)
          </h3>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={toggleAspectLock}
              className={`inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium rounded border transition-colors cursor-pointer ${
                lockAspect
                  ? 'bg-blue-50 text-blue-800 border-blue-200'
                  : 'bg-white text-slate-600 border-slate-200 hover:text-slate-900'
              }`}
              title="Lock width/height aspect ratio"
            >
              {lockAspect ? <Lock className="w-3 h-3" /> : <Unlock className="w-3 h-3" />}
              Ratio
            </button>
            {keyline.detectedWidthMm &&
              keyline.detectedHeightMm &&
              (Math.abs(keyline.widthMm - keyline.detectedWidthMm) > 0.05 ||
                Math.abs(keyline.heightMm - keyline.detectedHeightMm) > 0.05) && (
                <button
                  type="button"
                  onClick={() =>
                    updateActiveKeyline({
                      ...keyline,
                      widthMm: keyline.detectedWidthMm!,
                      heightMm: keyline.detectedHeightMm!,
                    })
                  }
                  className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium text-slate-600 hover:text-slate-900 border border-slate-200 rounded cursor-pointer"
                  title="Restore extracted keyline dimensions"
                >
                  <RotateCcw className="w-3 h-3" />
                  Reset
                </button>
              )}
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2.5">
          <div>
            <label htmlFor="keyline-width-mm" className="block text-[11px] font-medium text-slate-600 mb-1">
              Total Width (mm)
            </label>
            <input
              id="keyline-width-mm"
              type="number"
              min={1}
              step={0.5}
              value={keyline.widthMm}
              onChange={(e) => handleWidthChange(e.target.value)}
              className="w-full px-2.5 py-1.5 text-sm font-mono tabular-nums border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
            />
          </div>
          <div>
            <label htmlFor="keyline-height-mm" className="block text-[11px] font-medium text-slate-600 mb-1">
              Total Height (mm)
            </label>
            <input
              id="keyline-height-mm"
              type="number"
              min={1}
              step={0.5}
              value={keyline.heightMm}
              onChange={(e) => handleHeightChange(e.target.value)}
              className="w-full px-2.5 py-1.5 text-sm font-mono tabular-nums border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
            />
          </div>
        </div>

        <div className="mt-3 pt-2.5 border-t border-slate-100">
          <div className="flex items-center justify-between mb-1.5">
            <label htmlFor="knife-gap-mm" className="text-[11px] font-semibold text-slate-700">
              Artwork Ups Gap (3–6 mm)
            </label>
            <div className="flex items-center gap-1">
              {[3, 4, 5, 6].map((presetGap) => (
                <button
                  key={presetGap}
                  type="button"
                  onClick={() => onChangeGapMm(presetGap)}
                  className={`px-1.5 py-0.5 text-[10px] font-mono rounded border cursor-pointer ${
                    gapMm === presetGap
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                  }`}
                >
                  {presetGap}mm
                </button>
              ))}
            </div>
          </div>
          <div className="flex items-center gap-2.5">
            <input
              type="range"
              aria-label="Artwork Ups Gap slider"
              min={MIN_ARTWORK_GAP_MM}
              max={MAX_ARTWORK_GAP_MM}
              step={0.5}
              value={gapMm}
              onChange={(e) => onChangeGapMm(parseFloat(e.target.value))}
              className="flex-1 accent-blue-700 cursor-pointer"
            />
            <input
              id="knife-gap-mm"
              type="number"
              min={MIN_ARTWORK_GAP_MM}
              max={MAX_ARTWORK_GAP_MM}
              step={0.5}
              value={gapMm}
              onChange={(e) => {
                const v = parseFloat(e.target.value);
                if (!Number.isNaN(v)) {
                  onChangeGapMm(Math.min(MAX_ARTWORK_GAP_MM, Math.max(MIN_ARTWORK_GAP_MM, v)));
                }
              }}
              className="w-20 px-2 py-1 text-xs font-mono tabular-nums border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600 text-right"
            />
          </div>
          <p className="text-[11px] text-slate-500 mt-1">
            Min {MIN_ARTWORK_GAP_MM} mm · Max {MAX_ARTWORK_GAP_MM} mm stripping gap between Ups
          </p>
        </div>
      </div>

      <div className="p-4">
        <div className="flex items-center justify-between gap-2 mb-2.5">
          <h3 className="text-xs font-semibold text-slate-900">
            Sheet Margins &amp; Gripper (mm)
          </h3>
          {!isDefaultMargins && (
            <button
              type="button"
              onClick={() => onChangeMargins(DEFAULT_MARGINS)}
              className="text-[11px] font-medium text-blue-700 hover:underline cursor-pointer"
            >
              Reset 8 / 8 / 8 / 13
            </button>
          )}
        </div>

        <div className="grid grid-cols-2 gap-2.5">
          <div>
            <label htmlFor="margin-left" className="block text-[11px] font-medium text-slate-600 mb-1">
              Left Gap (mm)
            </label>
            <input
              id="margin-left"
              type="number"
              min={0}
              step={1}
              value={margins.leftMm}
              onChange={(e) =>
                onChangeMargins({ ...margins, leftMm: Math.max(0, Number(e.target.value) || 0) })
              }
              className="w-full px-2.5 py-1 text-xs font-mono tabular-nums border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
            />
          </div>
          <div>
            <label htmlFor="margin-right" className="block text-[11px] font-medium text-slate-600 mb-1">
              Right Gap (mm)
            </label>
            <input
              id="margin-right"
              type="number"
              min={0}
              step={1}
              value={margins.rightMm}
              onChange={(e) =>
                onChangeMargins({ ...margins, rightMm: Math.max(0, Number(e.target.value) || 0) })
              }
              className="w-full px-2.5 py-1 text-xs font-mono tabular-nums border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
            />
          </div>
          <div>
            <label htmlFor="margin-top" className="block text-[11px] font-medium text-slate-600 mb-1">
              Top Gap (mm)
            </label>
            <input
              id="margin-top"
              type="number"
              min={0}
              step={1}
              value={margins.topMm}
              onChange={(e) =>
                onChangeMargins({ ...margins, topMm: Math.max(0, Number(e.target.value) || 0) })
              }
              className="w-full px-2.5 py-1 text-xs font-mono tabular-nums border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
            />
          </div>
          <div>
            <label htmlFor="margin-bottom" className="block text-[11px] font-medium text-amber-800 mb-1">
              Bottom Gripper (mm)
            </label>
            <input
              id="margin-bottom"
              type="number"
              min={0}
              step={1}
              value={margins.bottomMm}
              onChange={(e) =>
                onChangeMargins({ ...margins, bottomMm: Math.max(0, Number(e.target.value) || 0) })
              }
              className="w-full px-2.5 py-1 text-xs font-mono tabular-nums border border-amber-300 bg-amber-50/40 rounded-md focus:outline-none focus:ring-2 focus:ring-amber-600"
            />
          </div>
        </div>
      </div>

      <div className="p-4">
        <div>
          <label className="block text-xs font-semibold text-slate-900 mb-1.5">
            Sheet Feed Orientation
          </label>
          <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 rounded-md border border-slate-200">
            <button
              type="button"
              onClick={() => onChangeSheetOrientationPolicy('fixed')}
              className={`px-2 py-1 text-[11px] font-medium rounded transition-colors whitespace-nowrap cursor-pointer ${
                sheetOrientationPolicy === 'fixed'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Fixed Bottom Edge
            </button>
            <button
              type="button"
              onClick={() => onChangeSheetOrientationPolicy('auto')}
              className={`px-2 py-1 text-[11px] font-medium rounded transition-colors whitespace-nowrap cursor-pointer ${
                sheetOrientationPolicy === 'auto'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Auto-Rotate Sheet
            </button>
          </div>
        </div>
      </div>

      {cropMode !== null &&
        keyline.pdfFullPageImageDataUrl &&
        keyline.pdfPageWidthMm &&
        keyline.pdfPageHeightMm && (
          <PdfCropModal
            imageUrl={keyline.pdfFullPageImageDataUrl}
            pageWidthMm={keyline.pdfPageWidthMm}
            pageHeightMm={keyline.pdfPageHeightMm}
            initialCrop={
              cropMode === 'extract'
                ? { x: 0.1, y: 0.1, w: 0.4, h: 0.4 }
                : keyline.pdfCropNorm ?? { x: 0, y: 0, w: 1, h: 1 }
            }
            autoCrop={keyline.pdfAutoCropNorm}
            onApply={(crop) => void handleApplyPdfCrop(crop)}
            onClose={() => setCropMode(null)}
          />
        )}
    </section>
  );
};
