import { useMemo, useState, type FormEvent } from 'react';
import {
  GRADES,
  LEAVE_TYPES,
  LEAVE_WEIGHTS,
  SUBSTITUTION_SOURCES,
  type LeaveType,
  type SettingsConfig,
  type SheetDataset,
  type SubstitutionSource,
  type WarningFlag,
} from '../../shared/types';
import { addLeaveToSheet, addSubstitutionToSheet, isValidIsoDate } from '../lib/googleSheetsClient';
import { ConfirmDialog } from './ConfirmDialog';
import { SearchableSelect } from './SearchableSelect';

interface AdminEntriesViewProps {
  dataset: SheetDataset;
  settings: SettingsConfig | null;
  onDataChanged: () => Promise<void>;
  onGoogleAuthError: (err: unknown) => void;
  onNotify: (msg: string, tone?: 'success' | 'error') => void;
}

function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

export function AdminEntriesView({
  dataset,
  settings,
  onDataChanged,
  onGoogleAuthError,
  onNotify,
}: AdminEntriesViewProps) {
  const [mode, setMode] = useState<'leave' | 'substitution'>('substitution');

  // Leave form state
  const [leaveTeacherId, setLeaveTeacherId] = useState('');
  const [leaveDate, setLeaveDate] = useState(todayIso());
  const [leaveType, setLeaveType] = useState<LeaveType>('Full Day Leave');
  const [leaveReason, setLeaveReason] = useState('');
  const [leaveWarnings, setLeaveWarnings] = useState<WarningFlag[] | null>(null);
  const [leaveSubmitting, setLeaveSubmitting] = useState(false);

  // Substitution form state (Subject intentionally excluded per SRS Section 8)
  const [subTeacherId, setSubTeacherId] = useState('');
  const [subDate, setSubDate] = useState(todayIso());
  const [subGrade, setSubGrade] = useState('9');
  const [subSection, setSubSection] = useState('A');
  const [subPeriod, setSubPeriod] = useState('PD 1');
  const [subGivenBy, setSubGivenBy] = useState<SubstitutionSource>('Co-Teacher');
  const [subCoTeacherName, setSubCoTeacherName] = useState('');
  const [subError, setSubError] = useState<string | null>(null);
  const [subSubmitting, setSubSubmitting] = useState(false);

  // Mandatory confirmation dialog for every Google Sheet write
  const [pendingWrite, setPendingWrite] = useState<'leave' | 'substitution' | null>(null);

  const activeTeacherOptions = useMemo(
    () =>
      dataset.teachers
        .filter((t) => t.status === 'Active')
        .sort((a, b) => a.teacherName.localeCompare(b.teacherName))
        .map((t) => ({
          value: t.teacherId,
          label: t.teacherName,
          meta: t.department,
        })),
    [dataset.teachers]
  );

  const activeSections = useMemo(() => {
    const fromSettings =
      settings?.sections.filter((s) => s.status === 'Active').map((s) => s.value) || [];
    return fromSettings.length > 0 ? fromSettings : ['A', 'B', 'C'];
  }, [settings]);

  const activePeriods = useMemo(() => {
    const fromSettings = settings?.periods.filter((p) => p.status === 'Active').map((p) => p.value) || [];
    if (fromSettings.length > 0) return fromSettings;
    return Array.from({ length: 11 }, (_, idx) => `PD ${idx}`);
  }, [settings]);

  const resolvedSection = activeSections.includes(subSection) ? subSection : activeSections[0] || 'A';
  const resolvedPeriod = activePeriods.includes(subPeriod) ? subPeriod : activePeriods[0] || 'PD 1';

  const getTeacherName = (id: string) =>
    dataset.teachers.find((t) => t.teacherId === id)?.teacherName || id;

  const handleLeaveSubmit = (e: FormEvent) => {
    e.preventDefault();
    setLeaveWarnings(null);
    const teacher = dataset.teachers.find((t) => t.teacherId === leaveTeacherId && t.status === 'Active');
    if (!teacher) {
      onNotify('Please select an active teacher.', 'error');
      return;
    }
    if (!isValidIsoDate(leaveDate)) {
      onNotify('Please enter a valid leave date.', 'error');
      return;
    }
    if (!leaveReason.trim()) {
      onNotify('Please provide a reason for the leave.', 'error');
      return;
    }

    // Check overlapping leave entries for same teacher + date
    const existing = dataset.leaves.filter(
      (l) => l.teacherId === leaveTeacherId && l.leaveDate === leaveDate
    );
    if (existing.length > 0) {
      setLeaveWarnings([
        {
          code: 'LEAVE_OVERLAP',
          message: `${teacher.teacherName} already has ${existing.length} leave entry (${existing
            .map((x) => x.leaveType)
            .join(', ')}) recorded on ${leaveDate}.`,
          existingIds: existing.map((x) => x.leaveId),
        },
      ]);
      return;
    }

    setPendingWrite('leave');
  };

  const handleSubSubmit = (e: FormEvent) => {
    e.preventDefault();
    setSubError(null);
    const teacher = dataset.teachers.find((t) => t.teacherId === subTeacherId && t.status === 'Active');
    if (!teacher) {
      setSubError('Please select an active teacher.');
      return;
    }
    if (!isValidIsoDate(subDate)) {
      setSubError('Please enter a valid date.');
      return;
    }
    if (subGivenBy === 'Co-Teacher' && !subCoTeacherName.trim()) {
      setSubError('Please enter the co-teacher name.');
      return;
    }
    const conflict = dataset.substitutions.find(
      (s) => s.teacherId === subTeacherId && s.date === subDate && s.period === resolvedPeriod
    );
    if (conflict) {
      const msg = `Duplicate blocked: ${teacher.teacherName} already has a substitution on ${subDate} during ${resolvedPeriod} (Grade ${conflict.grade}-${conflict.section}).`;
      setSubError(msg);
      onNotify(msg, 'error');
      return;
    }
    setPendingWrite('substitution');
  };

  const executePendingWrite = async () => {
    if (pendingWrite === 'leave') {
      setLeaveSubmitting(true);
      try {
        const res = await addLeaveToSheet(dataset.meta.spreadsheetId, {
          teacherId: leaveTeacherId,
          leaveDate,
          leaveType,
          reason: leaveReason.trim(),
        });
        setLeaveReason('');
        setLeaveWarnings(null);
        setPendingWrite(null);
        await onDataChanged();
        onNotify(
          `Recorded ${leaveType} (+${res.leaveCount}) for ${getTeacherName(leaveTeacherId)}.`,
          'success'
        );
      } catch (err) {
        setPendingWrite(null);
        onGoogleAuthError(err);
      } finally {
        setLeaveSubmitting(false);
      }
    } else if (pendingWrite === 'substitution') {
      setSubSubmitting(true);
      try {
        await addSubstitutionToSheet(dataset.meta.spreadsheetId, {
          teacherId: subTeacherId,
          date: subDate,
          grade: subGrade,
          section: resolvedSection,
          period: resolvedPeriod,
          givenBy: subGivenBy,
          coTeacherName: subGivenBy === 'Co-Teacher' ? subCoTeacherName.trim() : '',
        });
        const name = getTeacherName(subTeacherId);
        setSubCoTeacherName('');
        setPendingWrite(null);
        await onDataChanged();
        onNotify(`Recorded ${subGivenBy} substitution for ${name} (${resolvedPeriod}).`, 'success');
      } catch (err) {
        setPendingWrite(null);
        onGoogleAuthError(err);
      } finally {
        setSubSubmitting(false);
      }
    }
  };

  return (
    <div className="max-w-3xl space-y-6">
      <div className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-md w-fit">
        <button
          type="button"
          onClick={() => setMode('substitution')}
          className={`px-4 py-1.5 text-sm font-medium rounded transition-colors whitespace-nowrap ${
            mode === 'substitution'
              ? 'bg-white text-slate-900 shadow-sm'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          Record Substitution
        </button>
        <button
          type="button"
          onClick={() => setMode('leave')}
          className={`px-4 py-1.5 text-sm font-medium rounded transition-colors whitespace-nowrap ${
            mode === 'leave'
              ? 'bg-white text-slate-900 shadow-sm'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          Record Leave
        </button>
      </div>

      {activeTeacherOptions.length === 0 && (
        <div className="px-4 py-3 text-sm text-amber-900 bg-amber-50 border border-amber-200 rounded-md">
          Add at least one active teacher in <strong>Teacher Master</strong> before logging leaves or substitutions.
        </div>
      )}

      {mode === 'substitution' ? (
        <form
          onSubmit={handleSubSubmit}
          className="bg-white border border-slate-200 rounded-lg p-6 space-y-5"
        >
          <div>
            <h2 className="text-lg font-semibold text-slate-900">Substitution Entry</h2>
            <p className="text-sm text-slate-500 mt-1">
              Each recorded period increments the selected source counter by 1 and saves directly to{' '}
              <span className="font-mono text-slate-700">Substitution_Records</span> in your Google Sheet.
            </p>
          </div>

          {subError && (
            <div
              className="px-3.5 py-2.5 text-sm text-[#dc2626] bg-red-50 border border-red-200 rounded-md"
              role="alert"
            >
              {subError}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="sm:col-span-2">
              <label htmlFor="sub-teacher" className="block text-sm font-medium text-slate-700 mb-1">
                Substitute Teacher Name
              </label>
              <SearchableSelect
                id="sub-teacher"
                options={activeTeacherOptions}
                value={subTeacherId}
                onChange={(val) => {
                  setSubTeacherId(val);
                  setSubError(null);
                }}
                placeholder="Search active teacher..."
              />
            </div>

            <div>
              <label htmlFor="sub-date" className="block text-sm font-medium text-slate-700 mb-1">
                Date
              </label>
              <input
                id="sub-date"
                type="date"
                required
                value={subDate}
                onChange={(e) => {
                  setSubDate(e.target.value);
                  setSubError(null);
                }}
                className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#0f4c5c]/25 min-h-[40px]"
              />
            </div>

            <div>
              <label htmlFor="sub-period" className="block text-sm font-medium text-slate-700 mb-1">
                Period
              </label>
              <select
                id="sub-period"
                required
                value={resolvedPeriod}
                onChange={(e) => {
                  setSubPeriod(e.target.value);
                  setSubError(null);
                }}
                className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#0f4c5c]/25 min-h-[40px]"
              >
                {activePeriods.map((pd) => (
                  <option key={pd} value={pd}>
                    {pd}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="sub-grade" className="block text-sm font-medium text-slate-700 mb-1">
                Grade
              </label>
              <select
                id="sub-grade"
                required
                value={subGrade}
                onChange={(e) => setSubGrade(e.target.value)}
                className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#0f4c5c]/25 min-h-[40px]"
              >
                {GRADES.map((g) => (
                  <option key={g} value={g}>
                    Grade {g}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="sub-section" className="block text-sm font-medium text-slate-700 mb-1">
                Section
              </label>
              <select
                id="sub-section"
                required
                value={resolvedSection}
                onChange={(e) => setSubSection(e.target.value)}
                className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#0f4c5c]/25 min-h-[40px]"
              >
                {activeSections.map((sec) => (
                  <option key={sec} value={sec}>
                    Section {sec}
                  </option>
                ))}
              </select>
            </div>

            <div className="sm:col-span-2">
              <span className="block text-sm font-medium text-slate-700 mb-1.5">
                Substitution Given By
              </span>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {SUBSTITUTION_SOURCES.map((source) => (
                  <button
                    key={source}
                    type="button"
                    onClick={() => {
                      setSubGivenBy(source);
                      if (source !== 'Co-Teacher') {
                        setSubCoTeacherName('');
                      }
                      setSubError(null);
                    }}
                    className={`px-4 py-2.5 text-sm font-medium rounded-md border text-left transition-colors ${
                      subGivenBy === source
                        ? 'border-[#0f4c5c] bg-[#e6f0f2] text-[#0f4c5c]'
                        : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    {source}
                  </button>
                ))}
              </div>
            </div>

            {subGivenBy === 'Co-Teacher' && (
              <div className="sm:col-span-2">
                <label htmlFor="sub-co-teacher" className="block text-sm font-medium text-slate-700 mb-1">
                  Co-Teacher Name
                </label>
                <input
                  id="sub-co-teacher"
                  type="text"
                  list="active-co-teachers-list"
                  required
                  maxLength={100}
                  value={subCoTeacherName}
                  onChange={(e) => {
                    setSubCoTeacherName(e.target.value);
                    setSubError(null);
                  }}
                  placeholder="Type or select co-teacher name..."
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#0f4c5c]/25 min-h-[40px]"
                />
                <datalist id="active-co-teachers-list">
                  {activeTeacherOptions
                    .filter((opt) => opt.value !== subTeacherId)
                    .map((opt) => (
                      <option key={opt.value} value={opt.label}>
                        {opt.meta}
                      </option>
                    ))}
                </datalist>
                <p className="mt-1 text-xs text-slate-500">
                  Pick from active teachers or type any teacher name manually.
                </p>
              </div>
            )}
          </div>

          <div className="flex items-center justify-between pt-3 border-t border-slate-200">
            <span className="text-xs text-slate-500">
              Subject is excluded; same-department allocation follows manual school policy.
            </span>
            <button
              type="submit"
              disabled={
                subSubmitting ||
                !subTeacherId ||
                (subGivenBy === 'Co-Teacher' && !subCoTeacherName.trim())
              }
              className="px-5 py-2 text-sm font-medium text-white bg-[#0f4c5c] rounded-md hover:bg-[#0b3a47] disabled:opacity-50 transition-colors whitespace-nowrap"
            >
              {subSubmitting ? 'Saving...' : 'Save Substitution (+1)'}
            </button>
          </div>
        </form>
      ) : (
        <form
          onSubmit={handleLeaveSubmit}
          className="bg-white border border-slate-200 rounded-lg p-6 space-y-5"
        >
          <div>
            <h2 className="text-lg font-semibold text-slate-900">Leave Entry</h2>
            <p className="text-sm text-slate-500 mt-1">
              Leave weight is calculated automatically and saved directly to{' '}
              <span className="font-mono text-slate-700">Leave_Records</span> in your Google Sheet. Leave reasons stay hidden in Teacher View.
            </p>
          </div>

          {leaveWarnings && leaveWarnings.length > 0 && (
            <div className="px-4 py-3 text-sm bg-amber-50 border border-amber-200 rounded-md space-y-2.5">
              <div className="font-medium text-amber-900">Potential overlapping leave detected</div>
              {leaveWarnings.map((w) => (
                <p key={w.code} className="text-amber-800 text-xs">
                  {w.message}
                </p>
              ))}
              <div className="flex items-center gap-3 pt-1">
                <button
                  type="button"
                  disabled={leaveSubmitting}
                  onClick={() => setPendingWrite('leave')}
                  className="px-3 py-1.5 text-xs font-medium text-white bg-amber-700 hover:bg-amber-800 rounded"
                >
                  Save anyway
                </button>
                <button
                  type="button"
                  onClick={() => setLeaveWarnings(null)}
                  className="text-xs font-medium text-amber-900 hover:underline"
                >
                  Cancel
                </button>
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="sm:col-span-2">
              <label htmlFor="leave-teacher" className="block text-sm font-medium text-slate-700 mb-1">
                Teacher Name
              </label>
              <SearchableSelect
                id="leave-teacher"
                options={activeTeacherOptions}
                value={leaveTeacherId}
                onChange={(val) => {
                  setLeaveTeacherId(val);
                  setLeaveWarnings(null);
                }}
                placeholder="Search active teacher..."
              />
            </div>

            <div>
              <label htmlFor="leave-date" className="block text-sm font-medium text-slate-700 mb-1">
                Leave Date
              </label>
              <input
                id="leave-date"
                type="date"
                required
                value={leaveDate}
                onChange={(e) => {
                  setLeaveDate(e.target.value);
                  setLeaveWarnings(null);
                }}
                className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#0f4c5c]/25 min-h-[40px]"
              />
            </div>

            <div>
              <label htmlFor="leave-type" className="block text-sm font-medium text-slate-700 mb-1">
                Leave Type
              </label>
              <select
                id="leave-type"
                required
                value={leaveType}
                onChange={(e) => setLeaveType(e.target.value as LeaveType)}
                className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#0f4c5c]/25 min-h-[40px]"
              >
                {LEAVE_TYPES.map((lt) => (
                  <option key={lt} value={lt}>
                    {lt} (+{LEAVE_WEIGHTS[lt]})
                  </option>
                ))}
              </select>
            </div>

            <div className="sm:col-span-2">
              <label htmlFor="leave-reason" className="block text-sm font-medium text-slate-700 mb-1">
                Reason for Leave <span className="text-xs font-normal text-slate-500">· Admin only</span>
              </label>
              <textarea
                id="leave-reason"
                rows={3}
                required
                maxLength={300}
                value={leaveReason}
                onChange={(e) => setLeaveReason(e.target.value)}
                placeholder="Enter confidential reason (never exposed in teacher view or exports)..."
                className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#0f4c5c]/25"
              />
            </div>
          </div>

          <div className="flex items-center justify-between pt-3 border-t border-slate-200">
            <span className="text-xs text-slate-500">
              Calculated increment: <strong className="font-mono text-slate-900">+{LEAVE_WEIGHTS[leaveType]}</strong>
            </span>
            <button
              type="submit"
              disabled={leaveSubmitting || !leaveTeacherId || !leaveReason.trim()}
              className="px-5 py-2 text-sm font-medium text-white bg-[#0f4c5c] rounded-md hover:bg-[#0b3a47] disabled:opacity-50 transition-colors whitespace-nowrap"
            >
              {leaveSubmitting ? 'Saving...' : `Save Leave (+${LEAVE_WEIGHTS[leaveType]})`}
            </button>
          </div>
        </form>
      )}

      <ConfirmDialog
        open={pendingWrite !== null}
        title={pendingWrite === 'leave' ? 'Append Leave to Google Sheet?' : 'Append Substitution to Google Sheet?'}
        description={
          pendingWrite === 'leave'
            ? `Add ${leaveType} (+${LEAVE_WEIGHTS[leaveType]}) for ${getTeacherName(leaveTeacherId)} on ${leaveDate} to “${dataset.meta.title}”?`
            : `Add ${subGivenBy}${subGivenBy === 'Co-Teacher' ? ` (${subCoTeacherName.trim()})` : ''} substitution for ${getTeacherName(subTeacherId)} — Grade ${subGrade}-${resolvedSection}, ${resolvedPeriod} on ${subDate} to “${dataset.meta.title}”?`
        }
        confirmLabel="Save to Sheet"
        busy={leaveSubmitting || subSubmitting}
        onConfirm={executePendingWrite}
        onCancel={() => setPendingWrite(null)}
      />
    </div>
  );
}
