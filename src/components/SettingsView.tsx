import { useState, type FormEvent } from 'react';
import { ExternalLink, FileSpreadsheet, Link2, Plus, RefreshCw, Trash2 } from 'lucide-react';
import {
  GRADES,
  LEAVE_TYPES,
  LEAVE_WEIGHTS,
  type PinnedSheetConfig,
  type SettingCategory,
  type SettingItem,
  type SettingsConfig,
  type SheetDataset,
} from '../../shared/types';
import {
  addSettingToSheet,
  createSeparateMasterTabs,
  initializeEmptyTabHeaders,
  resetDataTabs,
  updateSettingInSheet,
} from '../lib/googleSheetsClient';
import { ConfirmDialog } from './ConfirmDialog';

interface SettingsViewProps {
  dataset: SheetDataset;
  settings: SettingsConfig | null;
  pinnedConfig: PinnedSheetConfig | null;
  syncing: boolean;
  onSync: () => Promise<void>;
  onChangePinnedSheet: () => void;
  onDataChanged: () => Promise<void>;
  onGoogleAuthError: (err: unknown) => void;
  onNotify: (msg: string, tone?: 'success' | 'error') => void;
}

function CategorySection({
  title,
  description,
  category,
  items,
  placeholder,
  sourceTabLabel,
  onRequestAdd,
  onRequestToggle,
}: {
  title: string;
  description: string;
  category: SettingCategory;
  items: SettingItem[];
  placeholder: string;
  sourceTabLabel?: string;
  onRequestAdd: (category: SettingCategory, value: string, onDone: () => void) => void;
  onRequestToggle: (item: SettingItem) => void;
}) {
  const [val, setVal] = useState('');

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    const trimmed = val.trim();
    if (!trimmed) return;
    onRequestAdd(category, trimmed, () => setVal(''));
  };

  return (
    <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
      <div>
        <h3 className="text-base font-semibold text-slate-900">{title}</h3>
        <p className="text-xs text-slate-500 mt-0.5">{description}</p>
        {sourceTabLabel && (
          <p className="text-[11px] font-medium text-[#15803d] mt-1 font-mono">
            {sourceTabLabel}
          </p>
        )}
      </div>

      <form onSubmit={handleSubmit} className="flex items-center gap-2">
        <input
          type="text"
          value={val}
          onChange={(e) => setVal(e.target.value)}
          placeholder={placeholder}
          aria-label={`Add ${category}`}
          className="flex-1 px-3 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#0f4c5c]/25"
        />
        <button
          type="submit"
          disabled={!val.trim()}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 text-sm font-medium text-white bg-[#0f4c5c] rounded-md hover:bg-[#0b3a47] disabled:opacity-50 whitespace-nowrap"
        >
          <Plus className="w-4 h-4" />
          <span>Add</span>
        </button>
      </form>

      <div className="divide-y divide-slate-100 border-t border-slate-100 max-h-64 overflow-y-auto">
        {items.length === 0 ? (
          <div className="py-4 text-xs text-slate-400">No items configured yet.</div>
        ) : (
          items.map((item) => (
            <div key={item.settingId} className="flex items-center justify-between py-2 text-sm">
              <span className={item.status === 'Active' ? 'text-slate-800' : 'text-slate-400 line-through'}>
                {item.value}
              </span>
              <button
                type="button"
                onClick={() => onRequestToggle(item)}
                className={`text-xs font-medium ${
                  item.status === 'Active'
                    ? 'text-slate-500 hover:text-[#dc2626]'
                    : 'text-[#15803d] hover:underline'
                }`}
              >
                {item.status === 'Active' ? 'Deactivate' : 'Activate'}
              </button>
            </div>
          ))
        )}
      </div>
    </div>
  );
}

type PendingSettingAction =
  | { kind: 'add'; category: SettingCategory; value: string; onDone: () => void }
  | { kind: 'toggle'; item: SettingItem; nextStatus: 'Active' | 'Inactive' }
  | { kind: 'repairHeaders' }
  | { kind: 'createMasterTabs' }
  | { kind: 'switchSheet' }
  | { kind: 'resetLogs' }
  | { kind: 'resetAllData' };

export function SettingsView({
  dataset,
  settings,
  pinnedConfig,
  syncing,
  onSync,
  onChangePinnedSheet,
  onDataChanged,
  onGoogleAuthError,
  onNotify,
}: SettingsViewProps) {
  const [pending, setPending] = useState<PendingSettingAction | null>(null);
  const [busy, setBusy] = useState(false);

  const safeSheetUrl =
    dataset.meta.url && dataset.meta.url.startsWith('https://') ? dataset.meta.url : null;

  const requestAdd = (category: SettingCategory, value: string, onDone: () => void) => {
    const duplicate = dataset.settings.some(
      (s) => s.category === category && s.value.toLowerCase() === value.toLowerCase()
    );
    if (duplicate) {
      onNotify(`"${value}" already exists in ${category}s.`, 'error');
      return;
    }
    setPending({ kind: 'add', category, value, onDone });
  };

  const requestToggle = (item: SettingItem) => {
    const nextStatus = item.status === 'Active' ? 'Inactive' : 'Active';
    setPending({ kind: 'toggle', item, nextStatus });
  };

  const executePending = async () => {
    if (!pending) return;
    if (pending.kind === 'switchSheet') {
      setPending(null);
      onChangePinnedSheet();
      return;
    }
    setBusy(true);
    try {
      if (pending.kind === 'createMasterTabs') {
        await createSeparateMasterTabs(dataset);
        await onDataChanged();
        onNotify(
          'Created separate Departments, Sections, and Periods tabs in your Google Sheet.',
          'success'
        );
      } else if (pending.kind === 'repairHeaders' && dataset.schemaHealth) {
        await initializeEmptyTabHeaders(dataset.meta, {
          teachersNeedsHeaderInsert: dataset.schemaHealth.teachersNeedsHeaderInsert,
          leaveRecordsNeedsHeaderInsert: dataset.schemaHealth.leaveRecordsNeedsHeaderInsert,
          substitutionRecordsNeedsHeaderInsert:
            dataset.schemaHealth.substitutionRecordsNeedsHeaderInsert,
          leaveRecordsEmpty: dataset.schemaHealth.leaveRecordsEmpty,
          substitutionRecordsEmpty: dataset.schemaHealth.substitutionRecordsEmpty,
          settingsEmpty: dataset.schemaHealth.settingsEmpty,
        });
        await onDataChanged();
        onNotify('Inserted missing row-1 headers without altering any existing records.', 'success');
      } else if (pending.kind === 'add') {
        const tabUsed = await addSettingToSheet(dataset.meta, pending.category, pending.value);
        pending.onDone();
        await onDataChanged();
        onNotify(`Added "${pending.value}" to ${tabUsed} tab.`, 'success');
      } else if (pending.kind === 'resetLogs') {
        await resetDataTabs(dataset.meta, ['Leave_Records', 'Substitution_Records']);
        await onDataChanged();
        onNotify('Cleared leave and substitution logs and restored styled row-1 headers.', 'success');
      } else if (pending.kind === 'resetAllData') {
        await resetDataTabs(dataset.meta, ['Teachers', 'Leave_Records', 'Substitution_Records']);
        await onDataChanged();
        onNotify('Cleared teachers, leaves, and substitutions; master tabs and headers preserved.', 'success');
      } else if (pending.kind === 'toggle') {
        await updateSettingInSheet(dataset.meta, pending.item, pending.nextStatus);
        await onDataChanged();
        onNotify(`"${pending.item.value}" set to ${pending.nextStatus}.`, 'success');
      }
      setPending(null);
    } catch (err) {
      setPending(null);
      onGoogleAuthError(err);
    } finally {
      setBusy(false);
    }
  };

  const confirmInfo = (() => {
    if (!pending) return null;
    if (pending.kind === 'switchSheet') {
      return {
        title: 'Change Permanent Database Sheet?',
        description: `Replace “${dataset.meta.title}” as the permanent database sheet? Your existing sheet in Google Drive will stay untouched and will not be deleted.`,
        confirmLabel: 'Change Sheet',
        destructive: false,
      };
    }
    if (pending.kind === 'createMasterTabs') {
      const missing = dataset.schemaHealth?.missingMasterTabs || ['Departments', 'Sections', 'Periods'];
      return {
        title: 'Create Separate Tabs in Google Sheet?',
        description: `Add separate tabs (${missing.join(', ')}) to “${dataset.meta.title}” with starter rows (including your existing teacher departments like BST & ICT, Sections A–C, and Periods PD 0–PD 10). Existing data tabs will not be altered.`,
        confirmLabel: 'Create Separate Tabs',
        destructive: false,
      };
    }
    if (pending.kind === 'repairHeaders') {
      const missingTabs = [
        dataset.schemaHealth?.teachersNeedsHeaderInsert ? 'Teachers' : null,
        dataset.schemaHealth?.leaveRecordsNeedsHeaderInsert ||
        dataset.schemaHealth?.leaveRecordsEmpty
          ? 'Leave_Records'
          : null,
        dataset.schemaHealth?.substitutionRecordsNeedsHeaderInsert ||
        dataset.schemaHealth?.substitutionRecordsEmpty
          ? 'Substitution_Records'
          : null,
        dataset.schemaHealth?.settingsEmpty ? 'Settings' : null,
      ].filter(Boolean);
      return {
        title: 'Insert Missing Row-1 Headers?',
        description: `This inserts styled row-1 column headers into ${missingTabs.join(', ')} above any existing rows (preserving all existing teacher, leave, and substitution records).`,
        confirmLabel: 'Fix Sheet Headers',
        destructive: false,
      };
    }
    if (pending.kind === 'resetLogs') {
      return {
        title: 'Clear All Leave & Substitution Logs?',
        description: `This permanently deletes all rows from Leave_Records (${dataset.leaves.length}) and Substitution_Records (${dataset.substitutions.length}) in “${dataset.meta.title}” and restores styled row-1 headers. Teachers, Departments, Sections, and Periods are kept intact.`,
        confirmLabel: 'Clear Logs',
        destructive: true,
      };
    }
    if (pending.kind === 'resetAllData') {
      return {
        title: 'Reset All Test Data (Keep Master Lists)?',
        description: `This permanently deletes all rows from Teachers (${dataset.teachers.length}), Leave_Records (${dataset.leaves.length}), and Substitution_Records (${dataset.substitutions.length}) in “${dataset.meta.title}” and restores styled row-1 headers. Departments, Sections, Periods, and Settings are kept intact.`,
        confirmLabel: 'Reset Data Tabs',
        destructive: true,
      };
    }
    if (pending.kind === 'add') {
      const targetTab =
        pending.category === 'Department'
          ? dataset.meta.existingTabs.includes('Departments')
            ? 'Departments'
            : 'Settings'
          : pending.category === 'Section'
          ? dataset.meta.existingTabs.includes('Sections')
            ? 'Sections'
            : 'Settings'
          : dataset.meta.existingTabs.includes('Periods')
          ? 'Periods'
          : 'Settings';
      return {
        title: `Add ${pending.category} Option?`,
        description: `Append “${pending.value}” to the “${targetTab}” tab in “${dataset.meta.title}”?`,
        confirmLabel: 'Add Option',
        destructive: false,
      };
    }
    return {
      title: `${pending.nextStatus === 'Inactive' ? 'Deactivate' : 'Activate'} Option?`,
      description: `Set “${pending.item.value}” (${pending.item.category}) to ${pending.nextStatus} in “${dataset.meta.title}”?`,
      confirmLabel: pending.nextStatus === 'Inactive' ? 'Deactivate' : 'Activate',
      destructive: pending.nextStatus === 'Inactive',
    };
  })();

  return (
    <div className="space-y-6">
      {/* Linked Google Sheet Card */}
      <div className="bg-white border border-slate-200 rounded-lg p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2 text-xs font-medium text-[#15803d]">
              <FileSpreadsheet className="w-4 h-4" />
              <span>
                {pinnedConfig?.lockedByEnv
                  ? 'Permanent Database Sheet (Locked via GOOGLE_SHEET_ID)'
                  : 'Permanent Database Sheet (Pinned)'}
              </span>
            </div>
            <h3 className="text-lg font-semibold text-slate-900">{dataset.meta.title}</h3>
            <p className="text-sm text-slate-600 max-w-2xl">
              Every visit automatically connects to this single Google Sheet as your database—no new sheet is ever created. All teachers, leaves, substitutions, and settings are stored exclusively in this sheet.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onSync}
              disabled={syncing}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 whitespace-nowrap disabled:opacity-60"
            >
              <RefreshCw className={`w-4 h-4 ${syncing ? 'animate-spin' : ''}`} />
              <span>{syncing ? 'Syncing...' : 'Sync Now'}</span>
            </button>
            {safeSheetUrl && (
              <a
                href={safeSheetUrl}
                target="_blank"
                rel="noreferrer noopener"
                className="inline-flex items-center gap-1.5 px-3 py-2 text-sm font-medium text-white bg-[#0f4c5c] rounded-md hover:bg-[#0b3a47] whitespace-nowrap"
              >
                <ExternalLink className="w-4 h-4" />
                <span>Open in Google Sheets</span>
              </a>
            )}
          </div>
        </div>

        <div className="pt-4 border-t border-slate-100 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 text-xs text-slate-600">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span>
              Spreadsheet ID:{' '}
              <span className="font-mono text-slate-900 break-all">{dataset.meta.spreadsheetId}</span>
            </span>
            {dataset.meta.lastSyncedAt && (
              <>
                <span aria-hidden="true">·</span>
                <span>
                  Last synced{' '}
                  {new Date(dataset.meta.lastSyncedAt).toLocaleString(undefined, {
                    dateStyle: 'medium',
                    timeStyle: 'short',
                  })}
                </span>
              </>
            )}
          </div>
          {pinnedConfig?.lockedByEnv ? (
            <span className="text-xs text-slate-500 whitespace-nowrap">
              Locked by environment config
            </span>
          ) : (
            <button
              type="button"
              onClick={() => setPending({ kind: 'switchSheet' })}
              className="inline-flex items-center gap-1.5 text-slate-600 hover:text-[#0f4c5c] font-medium whitespace-nowrap"
            >
              <Link2 className="w-3.5 h-3.5" />
              <span>Change Permanent Sheet</span>
            </button>
          )}
        </div>
      </div>

      {/* Schema Health Banner (only shown if a tab is missing headers or Settings is empty) */}
      {dataset.schemaHealth &&
        (dataset.schemaHealth.teachersNeedsHeaderInsert ||
          dataset.schemaHealth.leaveRecordsNeedsHeaderInsert ||
          dataset.schemaHealth.substitutionRecordsNeedsHeaderInsert ||
          dataset.schemaHealth.leaveRecordsEmpty ||
          dataset.schemaHealth.substitutionRecordsEmpty ||
          dataset.schemaHealth.settingsEmpty) && (
          <div className="bg-amber-50 border border-amber-200 rounded-lg p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
            <div className="space-y-1">
              <h3 className="text-sm font-semibold text-amber-950">
                Missing column headers detected
              </h3>
              <p className="text-xs text-amber-900 leading-relaxed">
                {[
                  dataset.schemaHealth.teachersNeedsHeaderInsert
                    ? 'Teachers tab is missing row-1 headers'
                    : null,
                  dataset.schemaHealth.leaveRecordsNeedsHeaderInsert
                    ? 'Leave_Records tab is missing row-1 headers'
                    : dataset.schemaHealth.leaveRecordsEmpty
                    ? 'Leave_Records tab is empty'
                    : null,
                  dataset.schemaHealth.substitutionRecordsNeedsHeaderInsert
                    ? 'Substitution_Records tab is missing row-1 headers'
                    : dataset.schemaHealth.substitutionRecordsEmpty
                    ? 'Substitution_Records tab is empty'
                    : null,
                  dataset.schemaHealth.settingsEmpty ? 'Settings tab is empty' : null,
                ]
                  .filter(Boolean)
                  .join(' · ')}
                . Click to insert missing row-1 headers safely above your existing records without removing any data.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setPending({ kind: 'repairHeaders' })}
              className="px-4 py-2 text-sm font-medium text-white bg-amber-800 rounded-md hover:bg-amber-900 whitespace-nowrap shrink-0"
            >
              Fix Sheet Headers
            </button>
          </div>
        )}

      {/* Separate Master Tabs Creator */}
      {dataset.schemaHealth && dataset.schemaHealth.missingMasterTabs.length > 0 && (
        <div className="bg-[#e6f0f2]/70 border border-[#0f4c5c]/25 rounded-lg p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div className="space-y-1">
            <h3 className="text-sm font-semibold text-[#0f4c5c]">
              Create separate tabs for Departments, Sections & Periods
            </h3>
            <p className="text-xs text-slate-700 leading-relaxed">
              Missing tabs:{' '}
              <span className="font-mono font-medium">
                {dataset.schemaHealth.missingMasterTabs.join(', ')}
              </span>
              . Create them in one click so you can easily type departments, sections, and periods directly inside their own Google Sheet tabs (even just one column) and click <strong>Sync Now</strong> to reflect them in the app.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setPending({ kind: 'createMasterTabs' })}
            className="px-4 py-2 text-sm font-medium text-white bg-[#0f4c5c] rounded-md hover:bg-[#0b3a47] whitespace-nowrap shrink-0"
          >
            Create Separate Tabs
          </button>
        </div>
      )}

      {/* Configurable Lists */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        <CategorySection
          title="Departments"
          description="Used in Teacher Master profiles and dashboard filters."
          category="Department"
          items={settings?.departments || []}
          placeholder="e.g. Fine Arts"
          sourceTabLabel={
            dataset.meta.existingTabs.includes('Departments')
              ? 'Synced with "Departments" tab'
              : 'Uses "Settings" tab (click Create Separate Tabs above)'
          }
          onRequestAdd={requestAdd}
          onRequestToggle={requestToggle}
        />

        <CategorySection
          title="Sections"
          description="Class sections available for substitution entry (default: A, B, C)."
          category="Section"
          items={settings?.sections || []}
          placeholder="e.g. D"
          sourceTabLabel={
            dataset.meta.existingTabs.includes('Sections')
              ? 'Synced with "Sections" tab'
              : 'Uses "Settings" tab (click Create Separate Tabs above)'
          }
          onRequestAdd={requestAdd}
          onRequestToggle={requestToggle}
        />

        <CategorySection
          title="Periods"
          description="Timetable periods available for substitution entry (default: PD 0–PD 10)."
          category="Period"
          items={settings?.periods || []}
          placeholder="e.g. PD 11"
          sourceTabLabel={
            dataset.meta.existingTabs.includes('Periods')
              ? 'Synced with "Periods" tab'
              : 'Uses "Settings" tab (click Create Separate Tabs above)'
          }
          onRequestAdd={requestAdd}
          onRequestToggle={requestToggle}
        />
      </div>

      {/* Policy Reference & Backup Guidance */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
          <div>
            <h3 className="text-base font-semibold text-slate-900">School Policy Rules</h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Fixed scoring weights and grade ranges used across all counters.
            </p>
          </div>
          <div className="divide-y divide-slate-100 text-sm">
            {LEAVE_TYPES.map((lt) => (
              <div key={lt} className="flex items-center justify-between py-2">
                <span className="text-slate-700">{lt}</span>
                <span className="font-mono tabular-nums text-slate-900 font-medium">
                  +{LEAVE_WEIGHTS[lt]} leave unit{LEAVE_WEIGHTS[lt] > 1 ? 's' : ''}
                </span>
              </div>
            ))}
            <div className="flex items-center justify-between py-2">
              <span className="text-slate-700">Grades covered</span>
              <span className="font-mono tabular-nums text-slate-900">
                Grades {GRADES[0]}–{GRADES[GRADES.length - 1]}
              </span>
            </div>
            <div className="flex items-center justify-between py-2">
              <span className="text-slate-700">Balance formula</span>
              <span className="font-mono text-xs text-slate-700">
                Leave − (Co-Teacher + In-charge)
              </span>
            </div>
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-5 flex flex-col justify-between gap-4">
          <div className="space-y-2">
            <h3 className="text-base font-semibold text-slate-900">Full Workbook Export & History</h3>
            <p className="text-sm text-slate-600">
              Google Drive automatically keeps version history for all worksheet tabs (
              <span className="font-mono text-xs">
                {dataset.meta.existingTabs.join(', ')}
              </span>
              ).
            </p>
            <p className="text-xs text-slate-500">
              To download the complete Excel workbook backup, open the sheet in Google Sheets and choose <strong>File → Download → Microsoft Excel (.xlsx)</strong>.
            </p>
          </div>
          {safeSheetUrl && (
            <div>
              <a
                href={safeSheetUrl}
                target="_blank"
                rel="noreferrer noopener"
                className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-[#0f4c5c] bg-[#e6f0f2] rounded-md hover:bg-[#d7e8ec] transition-colors"
              >
                <ExternalLink className="w-4 h-4" />
                <span>Open Sheet in Drive</span>
              </a>
            </div>
          )}
        </div>
      </div>

      {/* Data Maintenance (Production Reset Controls) */}
      <div className="bg-white border border-slate-200 rounded-lg p-5 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div className="space-y-1">
          <h3 className="text-sm font-semibold text-slate-900">Data Maintenance</h3>
          <p className="text-xs text-slate-500 leading-relaxed">
            Clear testing entries before go-live. Row-1 column headers are automatically restored and your Departments, Sections, and Periods tabs remain untouched.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            disabled={busy || (dataset.leaves.length === 0 && dataset.substitutions.length === 0 && !dataset.schemaHealth?.leaveRecordsNeedsHeaderInsert && !dataset.schemaHealth?.substitutionRecordsNeedsHeaderInsert)}
            onClick={() => setPending({ kind: 'resetLogs' })}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-[#dc2626] bg-white border border-red-200 rounded-md hover:bg-red-50 disabled:opacity-50 whitespace-nowrap"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>Clear Leave & Sub Logs</span>
          </button>
          <button
            type="button"
            disabled={busy || (dataset.teachers.length === 0 && dataset.leaves.length === 0 && dataset.substitutions.length === 0)}
            onClick={() => setPending({ kind: 'resetAllData' })}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-[#dc2626] rounded-md hover:bg-red-700 disabled:opacity-50 whitespace-nowrap"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>Reset Teachers & Logs</span>
          </button>
        </div>
      </div>

      {confirmInfo && (
        <ConfirmDialog
          open={pending !== null}
          title={confirmInfo.title}
          description={confirmInfo.description}
          confirmLabel={confirmInfo.confirmLabel}
          destructive={confirmInfo.destructive}
          busy={busy}
          onConfirm={executePending}
          onCancel={() => setPending(null)}
        />
      )}
    </div>
  );
}
