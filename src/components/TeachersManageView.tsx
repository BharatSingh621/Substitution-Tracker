import { useMemo, useRef, useState, type FormEvent } from 'react';
import { Check, Download, Pencil, Plus, Search, Upload, X } from 'lucide-react';
import type {
  ImportRowFeedback,
  SettingsConfig,
  SheetDataset,
  TeacherImportResponse,
  TeacherRecord,
} from '../../shared/types';
import { api } from '../lib/api';
import {
  addTeacherToSheet,
  appendTeachersBatchToSheet,
  updateTeacherInSheet,
} from '../lib/googleSheetsClient';
import { ConfirmDialog } from './ConfirmDialog';

interface TeachersManageViewProps {
  dataset: SheetDataset;
  settings: SettingsConfig | null;
  onDataChanged: () => Promise<void>;
  onGoogleAuthError: (err: unknown) => void;
  onNotify: (msg: string, tone?: 'success' | 'error') => void;
}

type PendingTeacherAction =
  | { kind: 'add'; teacherId: string; teacherName: string; department: string }
  | { kind: 'edit'; teacher: TeacherRecord }
  | { kind: 'toggle'; teacher: TeacherRecord; nextStatus: 'Active' | 'Inactive' }
  | {
      kind: 'import';
      toAdd: Array<{ teacherId: string; teacherName: string; department: string }>;
      preview: TeacherImportResponse;
    };

export function TeachersManageView({
  dataset,
  settings,
  onDataChanged,
  onGoogleAuthError,
  onNotify,
}: TeachersManageViewProps) {
  const [search, setSearch] = useState('');
  const [deptFilter, setDeptFilter] = useState('All');

  // Add teacher form
  const [showAdd, setShowAdd] = useState(false);
  const [newId, setNewId] = useState('');
  const [newName, setNewName] = useState('');
  const [newDept, setNewDept] = useState('');
  const [submitting, setSubmitting] = useState(false);

  // Edit teacher inline
  const [editing, setEditing] = useState<TeacherRecord | null>(null);

  // Bulk import state
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [parsing, setParsing] = useState(false);
  const [importResult, setImportResult] = useState<TeacherImportResponse | null>(null);

  // Mandatory confirmation dialog
  const [pending, setPending] = useState<PendingTeacherAction | null>(null);

  const activeDepartments = useMemo(
    () => settings?.departments.filter((d) => d.status === 'Active').map((d) => d.value) || [],
    [settings]
  );

  const filteredTeachers = useMemo(() => {
    const q = search.trim().toLowerCase();
    return dataset.teachers
      .filter((t) => {
        if (deptFilter !== 'All' && t.department !== deptFilter) return false;
        if (
          q &&
          !t.teacherName.toLowerCase().includes(q) &&
          !t.teacherId.toLowerCase().includes(q) &&
          !t.department.toLowerCase().includes(q)
        ) {
          return false;
        }
        return true;
      })
      .sort((a, b) => a.teacherName.localeCompare(b.teacherName));
  }, [dataset.teachers, search, deptFilter]);

  const handleAddSubmit = (e: FormEvent) => {
    e.preventDefault();
    const id = newId.trim();
    const name = newName.trim();
    const dept = (newDept || activeDepartments[0] || '').trim();
    if (!id || !name || !dept) {
      onNotify('Teacher ID, Name, and Department are required.', 'error');
      return;
    }
    const exists = dataset.teachers.some((t) => t.teacherId.toLowerCase() === id.toLowerCase());
    if (exists) {
      onNotify(`Teacher ID "${id}" already exists in the Google Sheet.`, 'error');
      return;
    }
    setPending({ kind: 'add', teacherId: id, teacherName: name, department: dept });
  };

  const handleSaveEditClick = () => {
    if (!editing) return;
    if (!editing.teacherName.trim() || !editing.department.trim()) {
      onNotify('Teacher Name and Department are required.', 'error');
      return;
    }
    setPending({ kind: 'edit', teacher: { ...editing } });
  };

  const handleToggleStatusClick = (t: TeacherRecord) => {
    const nextStatus = t.status === 'Active' ? 'Inactive' : 'Active';
    setPending({ kind: 'toggle', teacher: t, nextStatus });
  };

  const executePending = async () => {
    if (!pending) return;
    setSubmitting(true);
    try {
      if (pending.kind === 'add') {
        await addTeacherToSheet(dataset.meta.spreadsheetId, {
          teacherId: pending.teacherId,
          teacherName: pending.teacherName,
          department: pending.department,
        });
        setNewId('');
        setNewName('');
        setShowAdd(false);
        await onDataChanged();
        onNotify(`Added ${pending.teacherName} to Google Sheet.`, 'success');
      } else if (pending.kind === 'edit') {
        await updateTeacherInSheet(dataset.meta.spreadsheetId, pending.teacher, {
          teacherName: pending.teacher.teacherName.trim(),
          department: pending.teacher.department,
          status: pending.teacher.status,
        });
        setEditing(null);
        await onDataChanged();
        onNotify('Teacher profile updated in Google Sheet (ID preserved).', 'success');
      } else if (pending.kind === 'toggle') {
        await updateTeacherInSheet(dataset.meta.spreadsheetId, pending.teacher, {
          teacherName: pending.teacher.teacherName,
          department: pending.teacher.department,
          status: pending.nextStatus,
        });
        await onDataChanged();
        onNotify(
          `${pending.teacher.teacherName} marked as ${pending.nextStatus.toLowerCase()}.`,
          'success'
        );
      } else if (pending.kind === 'import') {
        await appendTeachersBatchToSheet(dataset.meta.spreadsheetId, pending.toAdd);
        setImportResult(pending.preview);
        await onDataChanged();
        onNotify(
          `Imported ${pending.preview.added} teachers (${pending.preview.duplicates} duplicates skipped, ${pending.preview.errors} errors).`,
          'success'
        );
      }
      setPending(null);
    } catch (err) {
      setPending(null);
      onGoogleAuthError(err);
    } finally {
      setSubmitting(false);
    }
  };

  const handleDownloadTemplate = async () => {
    try {
      await api.downloadTeacherTemplate();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to download template.', 'error');
    }
  };

  const handleFileSelected = async (file: File | undefined) => {
    if (!file) return;
    setParsing(true);
    setImportResult(null);
    try {
      const { rows } = await api.parseTeacherUpload(file);
      const seenIds = new Set(dataset.teachers.map((t) => t.teacherId.toLowerCase()));
      const deptLookup = new Map(activeDepartments.map((d) => [d.toLowerCase(), d]));

      const details: ImportRowFeedback[] = [];
      const toAdd: Array<{ teacherId: string; teacherName: string; department: string }> = [];
      let duplicates = 0;
      let errors = 0;

      for (const r of rows) {
        const id = r.teacherId.trim();
        const name = r.teacherName.trim();
        const deptRaw = r.department.trim();

        if (!id || !name || !deptRaw) {
          errors++;
          details.push({
            rowNumber: r.rowNumber,
            teacherId: id,
            teacherName: name,
            department: deptRaw,
            outcome: 'error',
            message: 'Missing required Teacher_ID, Teacher_Name, or Department.',
          });
          continue;
        }
        if (seenIds.has(id.toLowerCase())) {
          duplicates++;
          details.push({
            rowNumber: r.rowNumber,
            teacherId: id,
            teacherName: name,
            department: deptRaw,
            outcome: 'duplicate',
            message: 'Teacher_ID already exists in sheet or earlier in file.',
          });
          continue;
        }
        const matchedDept = deptLookup.get(deptRaw.toLowerCase()) || deptRaw;
        seenIds.add(id.toLowerCase());
        toAdd.push({ teacherId: id, teacherName: name, department: matchedDept });
        details.push({
          rowNumber: r.rowNumber,
          teacherId: id,
          teacherName: name,
          department: matchedDept,
          outcome: 'added',
          message:
            deptLookup.has(deptRaw.toLowerCase()) || activeDepartments.length === 0
              ? 'Ready to append to Teachers tab.'
              : `Department "${deptRaw}" not yet in active Settings list (will still save).`,
        });
      }

      const preview: TeacherImportResponse = {
        totalRows: rows.length,
        added: toAdd.length,
        duplicates,
        errors,
        details,
      };

      if (toAdd.length === 0) {
        setImportResult(preview);
        onNotify(`No new teachers to import (${duplicates} duplicates, ${errors} errors).`, 'error');
      } else {
        setPending({ kind: 'import', toAdd, preview });
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to parse uploaded file.', 'error');
    } finally {
      setParsing(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const confirmInfo = (() => {
    if (!pending) return null;
    if (pending.kind === 'add') {
      return {
        title: 'Add Teacher to Google Sheet?',
        description: `Append ${pending.teacherName} (${pending.teacherId} · ${pending.department}) to the Teachers tab in “${dataset.meta.title}”?`,
        confirmLabel: 'Add Teacher',
        destructive: false,
      };
    }
    if (pending.kind === 'edit') {
      return {
        title: 'Save Teacher Changes?',
        description: `Update ${pending.teacher.teacherId} to “${pending.teacher.teacherName.trim()}” (${pending.teacher.department}) in “${dataset.meta.title}”?`,
        confirmLabel: 'Save Changes',
        destructive: false,
      };
    }
    if (pending.kind === 'toggle') {
      return {
        title: `${pending.nextStatus === 'Inactive' ? 'Deactivate' : 'Reactivate'} Teacher?`,
        description: `Change ${pending.teacher.teacherName} (${pending.teacher.teacherId}) to ${pending.nextStatus} in “${dataset.meta.title}”? Past history stays linked by Teacher_ID.`,
        confirmLabel: pending.nextStatus === 'Inactive' ? 'Deactivate' : 'Reactivate',
        destructive: pending.nextStatus === 'Inactive',
      };
    }
    return {
      title: `Import ${pending.toAdd.length} Teacher${pending.toAdd.length === 1 ? '' : 's'}?`,
      description: `Append ${pending.toAdd.length} new teacher rows to “${dataset.meta.title}” (${pending.preview.duplicates} duplicate IDs skipped, ${pending.preview.errors} rows with errors).`,
      confirmLabel: 'Import to Sheet',
      destructive: false,
    };
  })();

  return (
    <div className="space-y-6">
      {/* Toolbar */}
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
        <div className="flex flex-col sm:flex-row sm:items-center gap-3 flex-1">
          <div className="relative flex-1 max-w-xs">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search name or ID..."
              className="w-full pl-9 pr-3 py-2 text-sm bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#0f4c5c]/25 min-h-[40px]"
            />
          </div>
          <select
            value={deptFilter}
            onChange={(e) => setDeptFilter(e.target.value)}
            className="px-3 py-2 text-sm bg-white border border-slate-300 rounded-md min-h-[40px]"
          >
            <option value="All">All departments</option>
            {Array.from(
              new Set([...activeDepartments, ...dataset.teachers.map((t) => t.department)])
            )
              .filter(Boolean)
              .sort()
              .map((d) => (
                <option key={d} value={d}>
                  {d}
                </option>
              ))}
          </select>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleDownloadTemplate}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 whitespace-nowrap"
          >
            <Download className="w-4 h-4" />
            <span>Import Template</span>
          </button>

          <input
            ref={fileInputRef}
            type="file"
            accept=".xlsx,.csv"
            className="hidden"
            onChange={(e) => handleFileSelected(e.target.files?.[0])}
          />
          <button
            type="button"
            disabled={parsing}
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 whitespace-nowrap disabled:opacity-60"
          >
            <Upload className="w-4 h-4" />
            <span>{parsing ? 'Checking file...' : 'Bulk Import'}</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setNewDept(activeDepartments[0] || '');
              setShowAdd((prev) => !prev);
            }}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-sm font-medium text-white bg-[#0f4c5c] rounded-md hover:bg-[#0b3a47] whitespace-nowrap"
          >
            <Plus className="w-4 h-4" />
            <span>Add Teacher</span>
          </button>
        </div>
      </div>

      {/* Add Teacher Form */}
      {showAdd && (
        <form
          onSubmit={handleAddSubmit}
          className="bg-white border border-slate-200 rounded-lg p-5 space-y-4"
        >
          <div className="flex items-center justify-between">
            <h3 className="text-base font-semibold text-slate-900">New Teacher Profile</h3>
            <button
              type="button"
              onClick={() => setShowAdd(false)}
              className="p-1 text-slate-400 hover:text-slate-700 rounded"
              aria-label="Close form"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label htmlFor="new-teacher-id" className="block text-xs font-medium text-slate-700 mb-1">
                Teacher ID (unique, permanent)
              </label>
              <input
                id="new-teacher-id"
                type="text"
                required
                value={newId}
                onChange={(e) => setNewId(e.target.value)}
                placeholder="e.g. T-101"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#0f4c5c]/25"
              />
            </div>
            <div>
              <label htmlFor="new-teacher-name" className="block text-xs font-medium text-slate-700 mb-1">
                Teacher Name
              </label>
              <input
                id="new-teacher-name"
                type="text"
                required
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="Full name"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#0f4c5c]/25"
              />
            </div>
            <div>
              <label htmlFor="new-teacher-dept" className="block text-xs font-medium text-slate-700 mb-1">
                Department
              </label>
              <input
                id="new-teacher-dept"
                type="text"
                list="new-teacher-dept-list"
                required
                value={newDept}
                onChange={(e) => setNewDept(e.target.value)}
                placeholder="Select or type department (e.g. ICT, Maths)"
                className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#0f4c5c]/25"
              />
              <datalist id="new-teacher-dept-list">
                {Array.from(
                  new Set([...activeDepartments, ...dataset.teachers.map((t) => t.department)])
                )
                  .filter(Boolean)
                  .sort()
                  .map((d) => (
                    <option key={d} value={d} />
                  ))}
              </datalist>
            </div>
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowAdd(false)}
              className="px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="px-4 py-2 text-sm font-medium text-white bg-[#0f4c5c] rounded-md hover:bg-[#0b3a47] disabled:opacity-60"
            >
              Save Teacher
            </button>
          </div>
        </form>
      )}

      {/* Bulk Import Feedback */}
      {importResult && (
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="flex items-center justify-between px-4 py-3 bg-slate-50 border-b border-slate-200">
            <div className="text-sm text-slate-700">
              <strong className="font-semibold text-slate-900">Import summary:</strong>{' '}
              {importResult.added} added · {importResult.duplicates} duplicate IDs skipped ·{' '}
              {importResult.errors} errors
            </div>
            <button
              type="button"
              onClick={() => setImportResult(null)}
              className="text-xs text-slate-500 hover:text-slate-800"
            >
              Dismiss
            </button>
          </div>
          {importResult.details.length > 0 && (
            <div className="max-h-56 overflow-y-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead className="bg-slate-50/70 border-b border-slate-200 text-slate-600">
                  <tr>
                    <th className="py-2 px-3">Row</th>
                    <th className="py-2 px-3">Teacher ID</th>
                    <th className="py-2 px-3">Name</th>
                    <th className="py-2 px-3">Result</th>
                    <th className="py-2 px-3">Details</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {importResult.details.map((row) => (
                    <tr key={`${row.rowNumber}-${row.teacherId}`}>
                      <td className="py-2 px-3 font-mono">{row.rowNumber}</td>
                      <td className="py-2 px-3 font-mono">{row.teacherId || '—'}</td>
                      <td className="py-2 px-3">{row.teacherName || '—'}</td>
                      <td
                        className={`py-2 px-3 font-medium ${
                          row.outcome === 'added'
                            ? 'text-[#15803d]'
                            : row.outcome === 'duplicate'
                            ? 'text-amber-700'
                            : 'text-[#dc2626]'
                        }`}
                      >
                        {row.outcome === 'added'
                          ? 'Added'
                          : row.outcome === 'duplicate'
                          ? 'Duplicate'
                          : 'Error'}
                      </td>
                      <td className="py-2 px-3 text-slate-600">{row.message}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Teacher Master Table */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left min-w-[640px]">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
                <th className="py-3 px-4">Teacher ID</th>
                <th className="py-3 px-4">Teacher Name</th>
                <th className="py-3 px-4">Department</th>
                <th className="py-3 px-4">Status</th>
                <th className="py-3 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-sm">
              {filteredTeachers.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-10 text-center text-slate-500">
                    {dataset.teachers.length === 0
                      ? 'No teachers in this Google Sheet yet. Click “Add Teacher” or use “Bulk Import” above.'
                      : 'No teachers found matching your filter.'}
                  </td>
                </tr>
              ) : (
                filteredTeachers.map((t) => {
                  const isEditing = editing?.teacherId === t.teacherId;
                  return (
                    <tr key={t.teacherId} className="hover:bg-slate-50/70">
                      <td className="py-2.5 px-4 font-mono text-xs text-slate-600">{t.teacherId}</td>
                      <td className="py-2.5 px-4 font-medium text-slate-900">
                        {isEditing ? (
                          <input
                            type="text"
                            value={editing.teacherName}
                            onChange={(e) => setEditing({ ...editing, teacherName: e.target.value })}
                            className="px-2 py-1 text-sm border border-slate-300 rounded w-full max-w-xs"
                          />
                        ) : (
                          t.teacherName
                        )}
                      </td>
                      <td className="py-2.5 px-4 text-slate-600">
                        {isEditing ? (
                          <>
                            <input
                              type="text"
                              list="edit-teacher-dept-list"
                              value={editing.department}
                              onChange={(e) => setEditing({ ...editing, department: e.target.value })}
                              placeholder="Type or select department"
                              className="px-2 py-1 text-sm bg-white border border-slate-300 rounded w-full max-w-[180px]"
                            />
                            <datalist id="edit-teacher-dept-list">
                              {Array.from(
                                new Set([
                                  ...activeDepartments,
                                  ...dataset.teachers.map((item) => item.department),
                                  editing.department,
                                ])
                              )
                                .filter(Boolean)
                                .sort()
                                .map((d) => (
                                  <option key={d} value={d} />
                                ))}
                            </datalist>
                          </>
                        ) : (
                          t.department
                        )}
                      </td>
                      <td
                        className={`py-2.5 px-4 text-xs font-medium ${
                          t.status === 'Active' ? 'text-[#15803d]' : 'text-slate-400'
                        }`}
                      >
                        {t.status}
                      </td>
                      <td className="py-2.5 px-4 text-right whitespace-nowrap">
                        {isEditing ? (
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              disabled={submitting}
                              onClick={handleSaveEditClick}
                              className="p-1.5 text-[#15803d] hover:bg-green-50 rounded"
                              aria-label="Save changes"
                            >
                              <Check className="w-4 h-4" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setEditing(null)}
                              className="p-1.5 text-slate-400 hover:bg-slate-100 rounded"
                              aria-label="Cancel"
                            >
                              <X className="w-4 h-4" />
                            </button>
                          </div>
                        ) : (
                          <div className="inline-flex items-center gap-3">
                            <button
                              type="button"
                              onClick={() => setEditing({ ...t })}
                              className="inline-flex items-center gap-1 text-xs font-medium text-slate-600 hover:text-[#0f4c5c]"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                              <span>Edit</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => handleToggleStatusClick(t)}
                              className={`text-xs font-medium ${
                                t.status === 'Active'
                                  ? 'text-slate-500 hover:text-[#dc2626]'
                                  : 'text-[#15803d] hover:underline'
                              }`}
                            >
                              {t.status === 'Active' ? 'Deactivate' : 'Reactivate'}
                            </button>
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
        <div className="px-4 py-3 bg-slate-50 border-t border-slate-200 text-xs text-slate-500">
          Deactivating a teacher keeps all past leave and substitution records linked by their permanent Teacher ID while blocking new entries.
        </div>
      </div>

      {confirmInfo && (
        <ConfirmDialog
          open={pending !== null}
          title={confirmInfo.title}
          description={confirmInfo.description}
          confirmLabel={confirmInfo.confirmLabel}
          destructive={confirmInfo.destructive}
          busy={submitting}
          onConfirm={executePending}
          onCancel={() => setPending(null)}
        />
      )}
    </div>
  );
}
