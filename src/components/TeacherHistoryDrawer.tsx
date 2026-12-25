import { useEffect, useMemo, useState } from 'react';
import { Check, Download, Pencil, Trash2, X } from 'lucide-react';
import {
  GRADES,
  LEAVE_TYPES,
  LEAVE_WEIGHTS,
  SUBSTITUTION_SOURCES,
  type LeaveRecord,
  type SettingsConfig,
  type SheetDataset,
  type SubstitutionRecord,
  type TeacherDashboardRow,
} from '../../shared/types';
import { downloadCsv, downloadXlsx } from '../lib/exportUtils';
import {
  deleteLeaveFromSheet,
  deleteSubstitutionFromSheet,
  isValidIsoDate,
  updateLeaveInSheet,
  updateSubstitutionInSheet,
} from '../lib/googleSheetsClient';
import { BalanceValue } from './BalanceValue';
import { ConfirmDialog } from './ConfirmDialog';

interface TeacherHistoryDrawerProps {
  teacher: TeacherDashboardRow | null;
  dataset: SheetDataset | null;
  settings: SettingsConfig | null;
  isAdmin: boolean;
  onClose: () => void;
  onDataChanged: () => Promise<void>;
  onGoogleAuthError: (err: unknown) => void;
  onNotify: (msg: string, tone?: 'success' | 'error') => void;
}

type PendingAction =
  | { kind: 'saveLeave'; leave: LeaveRecord }
  | { kind: 'deleteLeave'; leave: LeaveRecord }
  | { kind: 'saveSub'; sub: SubstitutionRecord }
  | { kind: 'deleteSub'; sub: SubstitutionRecord };

export function TeacherHistoryDrawer({
  teacher,
  dataset,
  settings,
  isAdmin,
  onClose,
  onDataChanged,
  onGoogleAuthError,
  onNotify,
}: TeacherHistoryDrawerProps) {
  const [tab, setTab] = useState<'leaves' | 'substitutions'>('leaves');

  // Filters (affect history and exports only, never lifetime counters)
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [leaveType, setLeaveType] = useState('All');
  const [grade, setGrade] = useState('All');
  const [section, setSection] = useState('All');
  const [givenBy, setGivenBy] = useState('All');

  // Inline edit state
  const [editingLeave, setEditingLeave] = useState<LeaveRecord | null>(null);
  const [editingSub, setEditingSub] = useState<SubstitutionRecord | null>(null);
  const [pendingAction, setPendingAction] = useState<PendingAction | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!teacher) {
      setEditingLeave(null);
      setEditingSub(null);
      setPendingAction(null);
    }
  }, [teacher]);

  const currentTeacher = useMemo<TeacherDashboardRow | null>(() => {
    if (!teacher) return null;
    if (!dataset) return teacher;
    const rec = dataset.teachers.find((t) => t.teacherId === teacher.teacherId);
    const leaveTotal = dataset.leaves
      .filter((l) => l.teacherId === teacher.teacherId)
      .reduce((s, l) => s + LEAVE_WEIGHTS[l.leaveType], 0);
    const coTotal = dataset.substitutions.filter(
      (s) => s.teacherId === teacher.teacherId && s.givenBy === 'Co-Teacher'
    ).length;
    const inChargeTotal = dataset.substitutions.filter(
      (s) => s.teacherId === teacher.teacherId && s.givenBy === 'Timetable In-charge'
    ).length;
    return {
      teacherId: teacher.teacherId,
      teacherName: rec?.teacherName || teacher.teacherName,
      department: rec?.department || teacher.department,
      status: rec?.status || teacher.status,
      leave: leaveTotal,
      coTeacherSubstitutions: coTotal,
      inChargeSubstitutions: inChargeTotal,
      substitutionBalance: leaveTotal - (coTotal + inChargeTotal),
    };
  }, [teacher, dataset]);

  const filteredLeaves = useMemo(() => {
    if (!teacher || !dataset) return [];
    return dataset.leaves
      .filter((l) => l.teacherId === teacher.teacherId)
      .filter((l) => {
        if (fromDate && l.leaveDate < fromDate) return false;
        if (toDate && l.leaveDate > toDate) return false;
        if (leaveType !== 'All' && l.leaveType !== leaveType) return false;
        return true;
      })
      .sort((a, b) => b.leaveDate.localeCompare(a.leaveDate));
  }, [teacher, dataset, fromDate, toDate, leaveType]);

  const filteredSubs = useMemo(() => {
    if (!teacher || !dataset) return [];
    return dataset.substitutions
      .filter((s) => s.teacherId === teacher.teacherId)
      .filter((s) => {
        if (fromDate && s.date < fromDate) return false;
        if (toDate && s.date > toDate) return false;
        if (grade !== 'All' && s.grade !== grade) return false;
        if (section !== 'All' && s.section !== section) return false;
        if (givenBy !== 'All' && s.givenBy !== givenBy) return false;
        return true;
      })
      .sort((a, b) => b.date.localeCompare(a.date));
  }, [teacher, dataset, fromDate, toDate, grade, section, givenBy]);

  if (!teacher || !currentTeacher || !dataset) return null;

  const configuredSections =
    settings?.sections.filter((s) => s.status === 'Active').map((s) => s.value) || [];
  const activeSections = configuredSections.length > 0 ? configuredSections : ['A', 'B', 'C'];
  const configuredPeriods =
    settings?.periods.filter((p) => p.status === 'Active').map((p) => p.value) || [];
  const activePeriods =
    configuredPeriods.length > 0
      ? configuredPeriods
      : Array.from({ length: 11 }, (_, idx) => `PD ${idx}`);

  const handleExport = async (format: 'xlsx' | 'csv') => {
    const safeName = currentTeacher.teacherName.replace(/[^a-zA-Z0-9_-]+/g, '-').toLowerCase();
    const stamp = new Date().toISOString().slice(0, 10);
    try {
      if (tab === 'leaves') {
        const headers = isAdmin
          ? ['Date', 'Leave Type', 'Weighted Count', 'Reason (Admin)']
          : ['Date', 'Leave Type', 'Weighted Count'];
        const rows = filteredLeaves.map((l) =>
          isAdmin
            ? [l.leaveDate, l.leaveType, l.leaveCount, l.reason || '']
            : [l.leaveDate, l.leaveType, l.leaveCount]
        );
        const filename = `${safeName}-leaves-${stamp}.${format}`;
        if (format === 'csv') downloadCsv(filename, headers, rows);
        else await downloadXlsx('Leave History', filename, headers, rows, [2]);
      } else {
        const headers = ['Date', 'Grade', 'Section', 'Period', 'Substitution Given By', 'Co-Teacher Name'];
        const rows = filteredSubs.map((s) => [
          s.date,
          s.grade,
          s.section,
          s.period,
          s.givenBy,
          s.givenBy === 'Co-Teacher' ? s.coTeacherName || '' : '',
        ]);
        const filename = `${safeName}-substitutions-${stamp}.${format}`;
        if (format === 'csv') downloadCsv(filename, headers, rows);
        else await downloadXlsx('Substitution History', filename, headers, rows, []);
      }
      onNotify(
        `Exported ${tab === 'leaves' ? 'leave' : 'substitution'} history (${format.toUpperCase()}).`,
        'success'
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Export failed.', 'error');
    }
  };

  const requestSaveLeave = () => {
    if (!editingLeave) return;
    if (!isValidIsoDate(editingLeave.leaveDate)) {
      onNotify('Please select a valid leave date.', 'error');
      return;
    }
    if (!editingLeave.reason?.trim()) {
      onNotify('Reason for leave is required.', 'error');
      return;
    }
    setPendingAction({ kind: 'saveLeave', leave: { ...editingLeave } });
  };

  const requestSaveSub = () => {
    if (!editingSub) return;
    if (!isValidIsoDate(editingSub.date)) {
      onNotify('Please select a valid substitution date.', 'error');
      return;
    }
    if (editingSub.givenBy === 'Co-Teacher' && !editingSub.coTeacherName?.trim()) {
      onNotify('Please enter the co-teacher name.', 'error');
      return;
    }
    const conflict = dataset.substitutions.find(
      (s) =>
        s.substitutionId !== editingSub.substitutionId &&
        s.teacherId === editingSub.teacherId &&
        s.date === editingSub.date &&
        s.period === editingSub.period
    );
    if (conflict) {
      onNotify(
        `Conflict: ${currentTeacher.teacherName} already has a substitution on ${editingSub.date} during ${editingSub.period}.`,
        'error'
      );
      return;
    }
    setPendingAction({ kind: 'saveSub', sub: { ...editingSub } });
  };

  const executePendingAction = async () => {
    if (!pendingAction) return;
    setSaving(true);
    try {
      if (pendingAction.kind === 'saveLeave') {
        await updateLeaveInSheet(dataset.meta.spreadsheetId, pendingAction.leave, {
          leaveDate: pendingAction.leave.leaveDate,
          leaveType: pendingAction.leave.leaveType,
          reason: pendingAction.leave.reason || '',
        });
        setEditingLeave(null);
        await onDataChanged();
        onNotify('Leave entry updated in Google Sheet.', 'success');
      } else if (pendingAction.kind === 'deleteLeave') {
        await deleteLeaveFromSheet(dataset.meta, pendingAction.leave);
        await onDataChanged();
        onNotify('Leave entry deleted from Google Sheet.', 'success');
      } else if (pendingAction.kind === 'saveSub') {
        await updateSubstitutionInSheet(dataset.meta.spreadsheetId, pendingAction.sub, {
          date: pendingAction.sub.date,
          grade: pendingAction.sub.grade,
          section: pendingAction.sub.section,
          period: pendingAction.sub.period,
          givenBy: pendingAction.sub.givenBy,
          coTeacherName:
            pendingAction.sub.givenBy === 'Co-Teacher'
              ? pendingAction.sub.coTeacherName?.trim() || ''
              : '',
        });
        setEditingSub(null);
        await onDataChanged();
        onNotify('Substitution entry updated in Google Sheet.', 'success');
      } else if (pendingAction.kind === 'deleteSub') {
        await deleteSubstitutionFromSheet(dataset.meta, pendingAction.sub);
        await onDataChanged();
        onNotify('Substitution entry deleted from Google Sheet.', 'success');
      }
      setPendingAction(null);
    } catch (err) {
      onGoogleAuthError(err);
    } finally {
      setSaving(false);
    }
  };

  const confirmCopy = (() => {
    if (!pendingAction) return null;
    if (pendingAction.kind === 'saveLeave') {
      return {
        title: 'Save Leave Update?',
        description: `Update ${currentTeacher.teacherName}'s leave row on ${pendingAction.leave.leaveDate} to ${pendingAction.leave.leaveType} (+${LEAVE_WEIGHTS[pendingAction.leave.leaveType]}) in “${dataset.meta.title}”?`,
        confirmLabel: 'Save to Sheet',
        destructive: false,
      };
    }
    if (pendingAction.kind === 'deleteLeave') {
      return {
        title: 'Delete Leave Entry?',
        description: `Permanently delete ${currentTeacher.teacherName}'s ${pendingAction.leave.leaveType} on ${pendingAction.leave.leaveDate} from the Google Sheet “${dataset.meta.title}”? Counters will recalculate immediately.`,
        confirmLabel: 'Delete Row',
        destructive: true,
      };
    }
    if (pendingAction.kind === 'saveSub') {
      return {
        title: 'Save Substitution Update?',
        description: `Update ${currentTeacher.teacherName}'s substitution on ${pendingAction.sub.date} (${pendingAction.sub.period}) in “${dataset.meta.title}”?`,
        confirmLabel: 'Save to Sheet',
        destructive: false,
      };
    }
    return {
      title: 'Delete Substitution Entry?',
      description: `Permanently delete ${currentTeacher.teacherName}'s substitution on ${pendingAction.sub.date} (${pendingAction.sub.period}) from “${dataset.meta.title}”? Counters will recalculate immediately.`,
      confirmLabel: 'Delete Row',
      destructive: true,
    };
  })();

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-slate-900/40"
      role="dialog"
      aria-modal="true"
      aria-labelledby="teacher-history-title"
      onClick={onClose}
    >
      <div
        className="w-full max-w-3xl bg-white h-full shadow-2xl border-l border-slate-200 flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-4 px-6 py-5 border-b border-slate-200">
          <div>
            <div className="flex items-center gap-2 text-xs text-slate-500">
              <span className="font-mono">{currentTeacher.teacherId}</span>
              <span aria-hidden="true">·</span>
              <span>{currentTeacher.department}</span>
              <span aria-hidden="true">·</span>
              <span>{currentTeacher.status}</span>
            </div>
            <h2 id="teacher-history-title" className="mt-1 text-xl font-semibold text-slate-900">
              {currentTeacher.teacherName}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close teacher profile"
            className="p-2 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded-md transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Cumulative Counters Strip */}
        <div className="grid grid-cols-2 sm:grid-cols-4 border-b border-slate-200 bg-slate-50 divide-y sm:divide-y-0 sm:divide-x divide-slate-200">
          <div className="px-5 py-3.5">
            <div className="text-xs text-slate-500">Leave (Lifetime)</div>
            <div className="mt-0.5 text-xl font-semibold text-slate-900 font-mono tabular-nums">
              {currentTeacher.leave}
            </div>
          </div>
          <div className="px-5 py-3.5">
            <div className="text-xs text-slate-500">Co-Teacher Subs</div>
            <div className="mt-0.5 text-xl font-semibold text-slate-900 font-mono tabular-nums">
              {currentTeacher.coTeacherSubstitutions}
            </div>
          </div>
          <div className="px-5 py-3.5">
            <div className="text-xs text-slate-500">In-charge Subs</div>
            <div className="mt-0.5 text-xl font-semibold text-slate-900 font-mono tabular-nums">
              {currentTeacher.inChargeSubstitutions}
            </div>
          </div>
          <div className="px-5 py-3.5">
            <div className="text-xs text-slate-500">Substitution Balance</div>
            <div className="mt-0.5">
              <BalanceValue value={currentTeacher.substitutionBalance} size="lg" />
            </div>
          </div>
        </div>

        {/* Tabs & Export */}
        <div className="flex flex-wrap items-center justify-between gap-3 px-6 py-3 border-b border-slate-200">
          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-md">
            <button
              type="button"
              onClick={() => setTab('leaves')}
              className={`px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                tab === 'leaves'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Leave History ({filteredLeaves.length})
            </button>
            <button
              type="button"
              onClick={() => setTab('substitutions')}
              className={`px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                tab === 'substitutions'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Substitution History ({filteredSubs.length})
            </button>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => handleExport('xlsx')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              <span>XLSX</span>
            </button>
            <button
              type="button"
              onClick={() => handleExport('csv')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              <span>CSV</span>
            </button>
          </div>
        </div>

        {/* Filters */}
        <div className="px-6 py-3 bg-slate-50/70 border-b border-slate-200 space-y-2">
          <div className="flex flex-wrap items-center gap-2.5">
            <input
              type="date"
              value={fromDate}
              onChange={(e) => setFromDate(e.target.value)}
              aria-label="From date"
              className="px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#0f4c5c]/25"
            />
            <span className="text-xs text-slate-400">to</span>
            <input
              type="date"
              value={toDate}
              onChange={(e) => setToDate(e.target.value)}
              aria-label="To date"
              className="px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#0f4c5c]/25"
            />

            {tab === 'leaves' ? (
              <select
                value={leaveType}
                onChange={(e) => setLeaveType(e.target.value)}
                aria-label="Filter by leave type"
                className="px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#0f4c5c]/25"
              >
                <option value="All">All leave types</option>
                {LEAVE_TYPES.map((lt) => (
                  <option key={lt} value={lt}>
                    {lt}
                  </option>
                ))}
              </select>
            ) : (
              <>
                <select
                  value={grade}
                  onChange={(e) => setGrade(e.target.value)}
                  aria-label="Filter by grade"
                  className="px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#0f4c5c]/25"
                >
                  <option value="All">All grades</option>
                  {GRADES.map((g) => (
                    <option key={g} value={g}>
                      Grade {g}
                    </option>
                  ))}
                </select>
                <select
                  value={section}
                  onChange={(e) => setSection(e.target.value)}
                  aria-label="Filter by section"
                  className="px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#0f4c5c]/25"
                >
                  <option value="All">All sections</option>
                  {activeSections.map((sec) => (
                    <option key={sec} value={sec}>
                      Section {sec}
                    </option>
                  ))}
                </select>
                <select
                  value={givenBy}
                  onChange={(e) => setGivenBy(e.target.value)}
                  aria-label="Filter by assignment source"
                  className="px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#0f4c5c]/25"
                >
                  <option value="All">All sources</option>
                  {SUBSTITUTION_SOURCES.map((src) => (
                    <option key={src} value={src}>
                      {src}
                    </option>
                  ))}
                </select>
              </>
            )}

            {(fromDate || toDate || leaveType !== 'All' || grade !== 'All' || section !== 'All' || givenBy !== 'All') && (
              <button
                type="button"
                onClick={() => {
                  setFromDate('');
                  setToDate('');
                  setLeaveType('All');
                  setGrade('All');
                  setSection('All');
                  setGivenBy('All');
                }}
                className="text-xs font-medium text-[#0f4c5c] hover:underline ml-1"
              >
                Clear filters
              </button>
            )}
          </div>
          <p className="text-[11px] text-slate-500">
            Date filters affect displayed and exported records only, not the lifetime cumulative counters above.
          </p>
        </div>

        {/* History Table */}
        <div className="flex-1 overflow-y-auto px-6 py-4">
          {tab === 'leaves' ? (
            filteredLeaves.length === 0 ? (
              <div className="py-12 text-center text-sm text-slate-500">
                No leave records match the current filters.
              </div>
            ) : (
              <div className="overflow-x-auto border border-slate-200 rounded-md">
                <table className="w-full border-collapse text-left text-sm">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
                      <th className="py-2.5 px-3">Date</th>
                      <th className="py-2.5 px-3">Leave Type</th>
                      <th className="py-2.5 px-3 text-right">Count</th>
                      {isAdmin && <th className="py-2.5 px-3">Reason (Admin)</th>}
                      {isAdmin && <th className="py-2.5 px-3 text-right">Actions</th>}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredLeaves.map((l) => {
                      const isEditing = editingLeave?.leaveId === l.leaveId;
                      return (
                        <tr key={l.leaveId} className="hover:bg-slate-50/60">
                          <td className="py-2.5 px-3 font-mono text-xs tabular-nums whitespace-nowrap">
                            {isEditing ? (
                              <input
                                type="date"
                                value={editingLeave.leaveDate}
                                onChange={(e) =>
                                  setEditingLeave({ ...editingLeave, leaveDate: e.target.value })
                                }
                                className="px-2 py-1 text-xs border border-slate-300 rounded"
                              />
                            ) : (
                              l.leaveDate
                            )}
                          </td>
                          <td className="py-2.5 px-3 text-slate-700 whitespace-nowrap">
                            {isEditing ? (
                              <select
                                value={editingLeave.leaveType}
                                onChange={(e) =>
                                  setEditingLeave({
                                    ...editingLeave,
                                    leaveType: e.target.value as LeaveRecord['leaveType'],
                                  })
                                }
                                className="px-2 py-1 text-xs border border-slate-300 rounded"
                              >
                                {LEAVE_TYPES.map((lt) => (
                                  <option key={lt} value={lt}>
                                    {lt}
                                  </option>
                                ))}
                              </select>
                            ) : (
                              l.leaveType
                            )}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-900">
                            +{LEAVE_WEIGHTS[isEditing ? editingLeave.leaveType : l.leaveType]}
                          </td>
                          {isAdmin && (
                            <td className="py-2.5 px-3 text-slate-600 text-xs max-w-xs">
                              {isEditing ? (
                                <input
                                  type="text"
                                  value={editingLeave.reason || ''}
                                  onChange={(e) =>
                                    setEditingLeave({ ...editingLeave, reason: e.target.value })
                                  }
                                  className="w-full px-2 py-1 text-xs border border-slate-300 rounded"
                                />
                              ) : (
                                l.reason
                              )}
                            </td>
                          )}
                          {isAdmin && (
                            <td className="py-2.5 px-3 text-right whitespace-nowrap">
                              {isEditing ? (
                                <div className="inline-flex items-center gap-1">
                                  <button
                                    type="button"
                                    disabled={saving}
                                    onClick={requestSaveLeave}
                                    className="p-1.5 text-[#15803d] hover:bg-green-50 rounded"
                                    aria-label="Save leave changes"
                                  >
                                    <Check className="w-4 h-4" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setEditingLeave(null)}
                                    className="p-1.5 text-slate-400 hover:bg-slate-100 rounded"
                                    aria-label="Cancel edit"
                                  >
                                    <X className="w-4 h-4" />
                                  </button>
                                </div>
                              ) : (
                                <div className="inline-flex items-center gap-1">
                                  <button
                                    type="button"
                                    onClick={() => setEditingLeave({ ...l })}
                                    className="p-1.5 text-slate-500 hover:text-[#0f4c5c] hover:bg-slate-100 rounded"
                                    aria-label="Edit leave entry"
                                  >
                                    <Pencil className="w-3.5 h-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setPendingAction({ kind: 'deleteLeave', leave: l })}
                                    className="p-1.5 text-slate-500 hover:text-[#dc2626] hover:bg-red-50 rounded"
                                    aria-label="Delete leave entry"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                </div>
                              )}
                            </td>
                          )}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )
          ) : filteredSubs.length === 0 ? (
            <div className="py-12 text-center text-sm text-slate-500">
              No substitution records match the current filters.
            </div>
          ) : (
            <div className="overflow-x-auto border border-slate-200 rounded-md">
              <table className="w-full border-collapse text-left text-sm">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
                    <th className="py-2.5 px-3">Date</th>
                    <th className="py-2.5 px-3">Grade</th>
                    <th className="py-2.5 px-3">Section</th>
                    <th className="py-2.5 px-3">Period</th>
                    <th className="py-2.5 px-3">Substitution Given By</th>
                    {isAdmin && <th className="py-2.5 px-3 text-right">Actions</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredSubs.map((s) => {
                    const isEditing = editingSub?.substitutionId === s.substitutionId;
                    return (
                      <tr key={s.substitutionId} className="hover:bg-slate-50/60">
                        <td className="py-2.5 px-3 font-mono text-xs tabular-nums whitespace-nowrap">
                          {isEditing ? (
                            <input
                              type="date"
                              value={editingSub.date}
                              onChange={(e) => setEditingSub({ ...editingSub, date: e.target.value })}
                              className="px-2 py-1 text-xs border border-slate-300 rounded"
                            />
                          ) : (
                            s.date
                          )}
                        </td>
                        <td className="py-2.5 px-3 text-slate-700 font-mono tabular-nums">
                          {isEditing ? (
                            <select
                              value={editingSub.grade}
                              onChange={(e) => setEditingSub({ ...editingSub, grade: e.target.value })}
                              className="px-2 py-1 text-xs border border-slate-300 rounded"
                            >
                              {GRADES.map((g) => (
                                <option key={g} value={g}>
                                  {g}
                                </option>
                              ))}
                            </select>
                          ) : (
                            s.grade
                          )}
                        </td>
                        <td className="py-2.5 px-3 text-slate-700">
                          {isEditing ? (
                            <select
                              value={editingSub.section}
                              onChange={(e) => setEditingSub({ ...editingSub, section: e.target.value })}
                              className="px-2 py-1 text-xs border border-slate-300 rounded"
                            >
                              {Array.from(new Set([...activeSections, editingSub.section])).map((sec) => (
                                <option key={sec} value={sec}>
                                  {sec}
                                </option>
                              ))}
                            </select>
                          ) : (
                            s.section
                          )}
                        </td>
                        <td className="py-2.5 px-3 text-slate-700 font-mono whitespace-nowrap">
                          {isEditing ? (
                            <select
                              value={editingSub.period}
                              onChange={(e) => setEditingSub({ ...editingSub, period: e.target.value })}
                              className="px-2 py-1 text-xs border border-slate-300 rounded"
                            >
                              {Array.from(
                                new Set([...(activePeriods.length > 0 ? activePeriods : []), editingSub.period])
                              ).map((pd) => (
                                <option key={pd} value={pd}>
                                  {pd}
                                </option>
                              ))}
                            </select>
                          ) : (
                            s.period
                          )}
                        </td>
                        <td className="py-2.5 px-3 text-slate-700 whitespace-nowrap">
                          {isEditing ? (
                            <div className="flex flex-col gap-1.5 min-w-[160px]">
                              <select
                                value={editingSub.givenBy}
                                onChange={(e) => {
                                  const nextSource = e.target.value as SubstitutionRecord['givenBy'];
                                  setEditingSub({
                                    ...editingSub,
                                    givenBy: nextSource,
                                    coTeacherName:
                                      nextSource === 'Co-Teacher' ? editingSub.coTeacherName || '' : '',
                                  });
                                }}
                                className="px-2 py-1 text-xs border border-slate-300 rounded bg-white"
                              >
                                {SUBSTITUTION_SOURCES.map((src) => (
                                  <option key={src} value={src}>
                                    {src}
                                  </option>
                                ))}
                              </select>
                              {editingSub.givenBy === 'Co-Teacher' && (
                                <>
                                  <input
                                    type="text"
                                    list="drawer-co-teachers-list"
                                    value={editingSub.coTeacherName || ''}
                                    onChange={(e) =>
                                      setEditingSub({
                                        ...editingSub,
                                        coTeacherName: e.target.value,
                                      })
                                    }
                                    placeholder="Co-teacher name"
                                    maxLength={100}
                                    className="px-2 py-1 text-xs border border-slate-300 rounded bg-white"
                                  />
                                  <datalist id="drawer-co-teachers-list">
                                    {dataset.teachers
                                      .filter(
                                        (t) =>
                                          t.status === 'Active' &&
                                          t.teacherId !== currentTeacher.teacherId
                                      )
                                      .map((t) => (
                                        <option key={t.teacherId} value={t.teacherName}>
                                          {t.department}
                                        </option>
                                      ))}
                                  </datalist>
                                </>
                              )}
                            </div>
                          ) : s.givenBy === 'Co-Teacher' && s.coTeacherName ? (
                            <span>
                              <span>Co-Teacher</span>
                              <span className="mx-1.5 text-slate-300" aria-hidden="true">·</span>
                              <span className="text-slate-900 font-medium">{s.coTeacherName}</span>
                            </span>
                          ) : (
                            s.givenBy
                          )}
                        </td>
                        {isAdmin && (
                          <td className="py-2.5 px-3 text-right whitespace-nowrap">
                            {isEditing ? (
                              <div className="inline-flex items-center gap-1">
                                <button
                                  type="button"
                                  disabled={saving}
                                  onClick={requestSaveSub}
                                  className="p-1.5 text-[#15803d] hover:bg-green-50 rounded"
                                  aria-label="Save substitution changes"
                                >
                                  <Check className="w-4 h-4" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setEditingSub(null)}
                                  className="p-1.5 text-slate-400 hover:bg-slate-100 rounded"
                                  aria-label="Cancel edit"
                                >
                                  <X className="w-4 h-4" />
                                </button>
                              </div>
                            ) : (
                              <div className="inline-flex items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => setEditingSub({ ...s })}
                                  className="p-1.5 text-slate-500 hover:text-[#0f4c5c] hover:bg-slate-100 rounded"
                                  aria-label="Edit substitution entry"
                                >
                                  <Pencil className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setPendingAction({ kind: 'deleteSub', sub: s })}
                                  className="p-1.5 text-slate-500 hover:text-[#dc2626] hover:bg-red-50 rounded"
                                  aria-label="Delete substitution entry"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            )}
                          </td>
                        )}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      {confirmCopy && (
        <ConfirmDialog
          open={Boolean(pendingAction)}
          title={confirmCopy.title}
          description={confirmCopy.description}
          confirmLabel={confirmCopy.confirmLabel}
          destructive={confirmCopy.destructive}
          busy={saving}
          onConfirm={executePendingAction}
          onCancel={() => setPendingAction(null)}
        />
      )}
    </div>
  );
}
