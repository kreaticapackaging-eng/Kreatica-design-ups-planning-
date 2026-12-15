import React, { useMemo, useState } from 'react';
import { FileDown, RotateCcw } from 'lucide-react';
import type {
  JobSpecData,
  JobSpecOverrides,
  KeylineData,
  MarginConfig,
  MaterialGroup,
  ProjectKeylineItem,
  SheetEvaluation,
} from '../types/layout';
import { computeAutoSpecFields, exportLayoutPlanningPdf } from '../utils/layoutFileExporter';

interface JobSpecPanelProps {
  jobSpec: JobSpecData;
  onChangeJobSpec: (next: JobSpecData) => void;
  evaluation: SheetEvaluation | null;
  selectedStrategyIndex: number;
  keyline: KeylineData;
  pageItems?: ProjectKeylineItem[];
  materialGroup?: MaterialGroup;
  pageTitle?: string;
  totalPages?: number;
  onExportAllPagesPdf?: () => Promise<void>;
  margins: MarginConfig;
  gapMm: number;
}

export const JobSpecPanel: React.FC<JobSpecPanelProps> = ({
  jobSpec,
  onChangeJobSpec,
  evaluation,
  selectedStrategyIndex,
  keyline,
  pageItems,
  materialGroup = 'cyber_xl',
  pageTitle,
  totalPages = 1,
  onExportAllPagesPdf,
  margins,
  gapMm,
}) => {
  const [exporting, setExporting] = useState(false);

  const strategy = evaluation
    ? evaluation.allLayouts[selectedStrategyIndex] ?? evaluation.bestLayout
    : null;

  const effectiveItems = useMemo<ProjectKeylineItem[]>(
    () =>
      pageItems && pageItems.length > 0
        ? pageItems
        : [{ id: keyline.id, keyline, materialGroup, qtyPerSet: 1 }],
    [pageItems, keyline, materialGroup]
  );

  const autoFields = useMemo(
    () =>
      computeAutoSpecFields({
        pageNumber: 1,
        totalPages,
        materialGroup,
        items: effectiveItems,
        evaluation,
        strategy,
        gapMm,
      }),
    [totalPages, materialGroup, effectiveItems, evaluation, strategy, gapMm]
  );

  const setField = (field: Exclude<keyof JobSpecData, 'specOverrides'>, value: string) => {
    onChangeJobSpec({ ...jobSpec, [field]: value });
  };

  const setOverrideField = (field: keyof JobSpecOverrides, value: string) => {
    onChangeJobSpec({
      ...jobSpec,
      specOverrides: {
        ...(jobSpec.specOverrides ?? {}),
        [field]: value,
      },
    });
  };

  const hasOverrides = Boolean(
    jobSpec.specOverrides && Object.keys(jobSpec.specOverrides).length > 0
  );

  const handleDownloadPdf = async () => {
    if (!evaluation || !strategy) return;
    setExporting(true);
    try {
      if (totalPages > 1 && onExportAllPagesPdf) {
        await onExportAllPagesPdf();
      } else {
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
      }
    } finally {
      setExporting(false);
    }
  };

  return (
    <section
      id="job-spec"
      className="no-print bg-white border border-slate-200 rounded-lg overflow-hidden"
    >
      <div className="px-4 py-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-sm font-semibold text-slate-900">
            Production Specification &amp; Layout PDF Export
          </h2>
          <p className="text-xs text-slate-500">
            Every field below is editable and populates the spec table on every generated layout PDF
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          {hasOverrides && (
            <button
              type="button"
              onClick={() => onChangeJobSpec({ ...jobSpec, specOverrides: undefined })}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-amber-800 bg-amber-50 border border-amber-200 hover:bg-amber-100 rounded-md cursor-pointer"
              title="Restore auto-calculated board and dimension fields"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Reset Auto Fields
            </button>
          )}
          <button
            type="button"
            disabled={!evaluation || !strategy || exporting}
            onClick={() => void handleDownloadPdf()}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-md cursor-pointer disabled:opacity-50"
          >
            <FileDown className="w-3.5 h-3.5" />
            {exporting
              ? 'Generating PDF...'
              : totalPages > 1
              ? `Export ${totalPages}-Page Layout PDF`
              : 'Export Layout Planning PDF'}
          </button>
        </div>
      </div>

      <div className="p-4 grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6 gap-3 text-xs">
        <div>
          <label className="block text-[11px] font-medium text-slate-600 mb-1">Date</label>
          <input
            type="text"
            value={jobSpec.date}
            onChange={(e) => setField('date', e.target.value)}
            className="w-full px-2.5 py-1.5 border border-slate-200 rounded font-mono"
          />
        </div>
        <div>
          <label className="block text-[11px] font-medium text-slate-600 mb-1">Customer Name</label>
          <input
            type="text"
            placeholder="Client / Brand"
            value={jobSpec.customerName}
            onChange={(e) => setField('customerName', e.target.value)}
            className="w-full px-2.5 py-1.5 border border-slate-200 rounded"
          />
        </div>
        <div>
          <label className="block text-[11px] font-medium text-slate-600 mb-1">Job Name</label>
          <input
            type="text"
            value={jobSpec.jobName}
            onChange={(e) => setField('jobName', e.target.value)}
            className="w-full px-2.5 py-1.5 border border-slate-200 rounded"
          />
        </div>
        <div>
          <label className="block text-[11px] font-medium text-slate-600 mb-1">Layout Section</label>
          <input
            type="text"
            value={jobSpec.specOverrides?.layoutSection ?? autoFields.layoutSection}
            onChange={(e) => setOverrideField('layoutSection', e.target.value)}
            className="w-full px-2.5 py-1.5 border border-slate-200 rounded"
          />
        </div>
        <div>
          <label className="block text-[11px] font-medium text-slate-600 mb-1">Carton Size</label>
          <input
            type="text"
            value={jobSpec.specOverrides?.cartonSize ?? autoFields.cartonSize}
            onChange={(e) => setOverrideField('cartonSize', e.target.value)}
            className="w-full px-2.5 py-1.5 border border-slate-200 rounded font-mono"
          />
        </div>
        <div>
          <label className="block text-[11px] font-medium text-slate-600 mb-1">Carton Type</label>
          <input
            type="text"
            value={jobSpec.cartonType}
            onChange={(e) => setField('cartonType', e.target.value)}
            className="w-full px-2.5 py-1.5 border border-slate-200 rounded"
          />
        </div>

        <div>
          <label className="block text-[11px] font-medium text-slate-600 mb-1">Board / Grade / GSM</label>
          <input
            type="text"
            value={jobSpec.boardGsm}
            onChange={(e) => setField('boardGsm', e.target.value)}
            className="w-full px-2.5 py-1.5 border border-slate-200 rounded"
          />
        </div>
        <div>
          <label className="block text-[11px] font-medium text-slate-600 mb-1">Flute Type</label>
          <input
            type="text"
            value={jobSpec.fluteType}
            onChange={(e) => setField('fluteType', e.target.value)}
            className="w-full px-2.5 py-1.5 border border-slate-200 rounded"
          />
        </div>
        <div>
          <label className="block text-[11px] font-medium text-slate-600 mb-1">No. of Ply</label>
          <input
            type="text"
            value={jobSpec.noPly}
            onChange={(e) => setField('noPly', e.target.value)}
            className="w-full px-2.5 py-1.5 border border-slate-200 rounded"
          />
        </div>
        <div>
          <label className="block text-[11px] font-medium text-slate-600 mb-1">Kraft GSM</label>
          <input
            type="text"
            value={jobSpec.kraftGsm}
            onChange={(e) => setField('kraftGsm', e.target.value)}
            className="w-full px-2.5 py-1.5 border border-slate-200 rounded"
          />
        </div>
        <div>
          <label className="block text-[11px] font-medium text-slate-600 mb-1">Cut to Cut</label>
          <input
            type="text"
            value={jobSpec.specOverrides?.cutToCut ?? autoFields.cutToCut}
            onChange={(e) => setOverrideField('cutToCut', e.target.value)}
            className="w-full px-2.5 py-1.5 border border-slate-200 rounded font-mono"
          />
        </div>
        <div>
          <label className="block text-[11px] font-medium text-slate-600 mb-1">Standard Size Board</label>
          <input
            type="text"
            value={jobSpec.specOverrides?.standardBoard ?? autoFields.standardBoard}
            onChange={(e) => setOverrideField('standardBoard', e.target.value)}
            className="w-full px-2.5 py-1.5 border border-slate-200 rounded font-mono"
          />
        </div>

        <div>
          <label className="block text-[11px] font-medium text-slate-600 mb-1">No. of Cut</label>
          <input
            type="text"
            value={jobSpec.specOverrides?.noOfCut ?? autoFields.noOfCut}
            onChange={(e) => setOverrideField('noOfCut', e.target.value)}
            className="w-full px-2.5 py-1.5 border border-slate-200 rounded font-mono"
          />
        </div>
        <div>
          <label className="block text-[11px] font-medium text-slate-600 mb-1">Custom Size Board</label>
          <input
            type="text"
            value={jobSpec.specOverrides?.customBoard ?? autoFields.customBoard}
            onChange={(e) => setOverrideField('customBoard', e.target.value)}
            className="w-full px-2.5 py-1.5 border border-slate-200 rounded font-mono"
          />
        </div>
        <div>
          <label className="block text-[11px] font-medium text-slate-600 mb-1">Board Cutting Size</label>
          <input
            type="text"
            value={jobSpec.specOverrides?.boardCutting ?? autoFields.boardCutting}
            onChange={(e) => setOverrideField('boardCutting', e.target.value)}
            className="w-full px-2.5 py-1.5 border border-slate-200 rounded font-mono"
          />
        </div>
        <div>
          <label className="block text-[11px] font-medium text-slate-600 mb-1">Artwork UPS Gap</label>
          <input
            type="text"
            value={jobSpec.specOverrides?.artworkGap ?? autoFields.artworkGap}
            onChange={(e) => setOverrideField('artworkGap', e.target.value)}
            className="w-full px-2.5 py-1.5 border border-slate-200 rounded font-mono"
          />
        </div>
        <div>
          <label className="block text-[11px] font-medium text-slate-600 mb-1">Sheet Wastage</label>
          <input
            type="text"
            value={jobSpec.specOverrides?.sheetWastage ?? autoFields.sheetWastage}
            onChange={(e) => setOverrideField('sheetWastage', e.target.value)}
            className="w-full px-2.5 py-1.5 border border-slate-200 rounded font-mono"
          />
        </div>
        <div>
          <label className="block text-[11px] font-medium text-slate-600 mb-1">No. of Colors</label>
          <input
            type="text"
            value={jobSpec.noOfColors}
            onChange={(e) => setField('noOfColors', e.target.value)}
            className="w-full px-2.5 py-1.5 border border-slate-200 rounded"
          />
        </div>

        <div>
          <label className="block text-[11px] font-medium text-slate-600 mb-1">Finish</label>
          <input
            type="text"
            value={jobSpec.finish}
            onChange={(e) => setField('finish', e.target.value)}
            className="w-full px-2.5 py-1.5 border border-slate-200 rounded"
          />
        </div>
        <div>
          <label className="block text-[11px] font-medium text-slate-600 mb-1">Punch (Front/Rev)</label>
          <input
            type="text"
            value={jobSpec.punch}
            onChange={(e) => setField('punch', e.target.value)}
            className="w-full px-2.5 py-1.5 border border-slate-200 rounded"
          />
        </div>
        <div>
          <label className="block text-[11px] font-medium text-slate-600 mb-1">Machine</label>
          <input
            type="text"
            value={jobSpec.machine}
            onChange={(e) => setField('machine', e.target.value)}
            className="w-full px-2.5 py-1.5 border border-slate-200 rounded"
          />
        </div>
        <div>
          <label className="block text-[11px] font-medium text-slate-600 mb-1">Stitching / Pasting</label>
          <input
            type="text"
            value={jobSpec.stitchingPasting}
            onChange={(e) => setField('stitchingPasting', e.target.value)}
            className="w-full px-2.5 py-1.5 border border-slate-200 rounded"
          />
        </div>
        <div>
          <label className="block text-[11px] font-medium text-slate-600 mb-1">Prepared By</label>
          <input
            type="text"
            placeholder="Planner name"
            value={jobSpec.preparedBy}
            onChange={(e) => setField('preparedBy', e.target.value)}
            className="w-full px-2.5 py-1.5 border border-slate-200 rounded"
          />
        </div>
        <div>
          <label className="block text-[11px] font-medium text-slate-600 mb-1">Approved By</label>
          <input
            type="text"
            placeholder="Approver name"
            value={jobSpec.approvedBy}
            onChange={(e) => setField('approvedBy', e.target.value)}
            className="w-full px-2.5 py-1.5 border border-slate-200 rounded"
          />
        </div>
      </div>
    </section>
  );
};
