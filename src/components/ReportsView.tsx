import { useMemo, useState } from 'react';
import { Download, Search } from 'lucide-react';
import {
  GRADES,
  LEAVE_TYPES,
  LEAVE_WEIGHTS,
  SUBSTITUTION_SOURCES,
  type SettingsConfig,
  type SheetDataset,
} from '../../shared/types';
import { downloadCsv, downloadXlsx } from '../lib/exportUtils';

interface ReportsViewProps {
  dataset: SheetDataset | null;
  settings: SettingsConfig | null;
  isAdmin: boolean;
  onNotify: (msg: string, tone?: 'success' | 'error') => void;
}

export function ReportsView({ dataset, settings, isAdmin, onNotify }: ReportsViewProps) {
  const [tab, setTab] = useState<'leaves' | 'substitutions'>('leaves');
  const [department, setDepartment] = useState('All');
  const [search, setSearch] = useState('');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [leaveType, setLeaveType] = useState('All');
  const [grade, setGrade] = useState('All');
  const [section, setSection] = useState('All');
  const [givenBy, setGivenBy] = useState('All');

  const teacherMap = useMemo(() => {
    const map = new Map<string, { teacherName: string; department: string }>();
    for (const t of dataset?.teachers || []) {
      map.set(t.teacherId, { teacherName: t.teacherName, department: t.department });
    }
    return map;
  }, [dataset]);

  const activeDepartments = useMemo(() => {
    const configured = settings?.departments.filter((d) => d.status === 'Active').map((d) => d.value) || [];
    const fromTeachers = (dataset?.teachers || []).map((t) => t.department);
    return Array.from(new Set([...configured, ...fromTeachers])).filter(Boolean).sort();
  }, [settings, dataset]);

  const configuredSections =
    settings?.sections.filter((s) => s.status === 'Active').map((s) => s.value) || [];
  const activeSections = configuredSections.length > 0 ? configuredSections : ['A', 'B', 'C'];

  const leaves = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (dataset?.leaves || [])
      .map((l) => {
        const meta = teacherMap.get(l.teacherId);
        return {
          ...l,
          leaveCount: LEAVE_WEIGHTS[l.leaveType],
          teacherName: meta?.teacherName || l.teacherId,
          department: meta?.department || '',
        };
      })
      .filter((l) => {
        if (department !== 'All' && l.department !== department) return false;
        if (fromDate && l.leaveDate < fromDate) return false;
        if (toDate && l.leaveDate > toDate) return false;
        if (leaveType !== 'All' && l.leaveType !== leaveType) return false;
        if (
          q &&
          !l.teacherName.toLowerCase().includes(q) &&
          !l.teacherId.toLowerCase().includes(q) &&
          !l.department.toLowerCase().includes(q)
        ) {
          return false;
        }
        return true;
      })
      .sort((a, b) => b.leaveDate.localeCompare(a.leaveDate));
  }, [dataset, teacherMap, department, search, fromDate, toDate, leaveType]);

  const substitutions = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (dataset?.substitutions || [])
      .map((s) => {
        const meta = teacherMap.get(s.teacherId);
        return {
          ...s,
          teacherName: meta?.teacherName || s.teacherId,
          department: meta?.department || '',
        };
      })
      .filter((s) => {
        if (department !== 'All' && s.department !== department) return false;
        if (fromDate && s.date < fromDate) return false;
        if (toDate && s.date > toDate) return false;
        if (grade !== 'All' && s.grade !== grade) return false;
        if (section !== 'All' && s.section !== section) return false;
        if (givenBy !== 'All' && s.givenBy !== givenBy) return false;
        if (
          q &&
          !s.teacherName.toLowerCase().includes(q) &&
          !s.teacherId.toLowerCase().includes(q) &&
          !s.department.toLowerCase().includes(q) &&
          !(s.coTeacherName || '').toLowerCase().includes(q)
        ) {
          return false;
        }
        return true;
      })
      .sort((a, b) => b.date.localeCompare(a.date));
  }, [dataset, teacherMap, department, search, fromDate, toDate, grade, section, givenBy]);

  const handleExport = async (format: 'xlsx' | 'csv') => {
    const stamp = new Date().toISOString().slice(0, 10);
    try {
      if (tab === 'leaves') {
        const headers = isAdmin
          ? ['Date', 'Teacher', 'Department', 'Leave Type', 'Weighted Count', 'Reason (Admin Only)']
          : ['Date', 'Teacher', 'Department', 'Leave Type', 'Weighted Count'];
        const rows = leaves.map((l) =>
          isAdmin
            ? [l.leaveDate, l.teacherName, l.department, l.leaveType, l.leaveCount, l.reason || '']
            : [l.leaveDate, l.teacherName, l.department, l.leaveType, l.leaveCount]
        );
        const filename = `leave-records-${stamp}.${format}`;
        if (format === 'csv') downloadCsv(filename, headers, rows);
        else await downloadXlsx('Leave Records', filename, headers, rows, [4]);
      } else {
        const headers = [
          'Date',
          'Teacher',
          'Department',
          'Grade',
          'Section',
          'Period',
          'Substitution Given By',
          'Co-Teacher Name',
        ];
        const rows = substitutions.map((s) => [
          s.date,
          s.teacherName,
          s.department,
          s.grade,
          s.section,
          s.period,
          s.givenBy,
          s.givenBy === 'Co-Teacher' ? s.coTeacherName || '' : '',
        ]);
        const filename = `substitution-records-${stamp}.${format}`;
        if (format === 'csv') downloadCsv(filename, headers, rows);
        else await downloadXlsx('Substitution Records', filename, headers, rows, []);
      }
      onNotify(`Exported ${tab} report (${format.toUpperCase()}).`, 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Export failed.', 'error');
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-md w-fit">
          <button
            type="button"
            onClick={() => setTab('leaves')}
            className={`px-3.5 py-1.5 text-sm font-medium rounded transition-colors whitespace-nowrap ${
              tab === 'leaves'
                ? 'bg-white text-slate-900 shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Leave Records ({leaves.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('substitutions')}
            className={`px-3.5 py-1.5 text-sm font-medium rounded transition-colors whitespace-nowrap ${
              tab === 'substitutions'
                ? 'bg-white text-slate-900 shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Substitution Records ({substitutions.length})
          </button>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => handleExport('xlsx')}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-sm font-medium text-white bg-[#0f4c5c] rounded-md hover:bg-[#0b3a47] transition-colors whitespace-nowrap"
          >
            <Download className="w-4 h-4" />
            <span>Export XLSX</span>
          </button>
          <button
            type="button"
            onClick={() => handleExport('csv')}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 transition-colors whitespace-nowrap"
          >
            <Download className="w-4 h-4" />
            <span>Export CSV</span>
          </button>
        </div>
      </div>

      {/* Filters */}
      <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-3">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search teacher or co-teacher..."
              aria-label="Search teacher"
              className="w-full pl-9 pr-3 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#0f4c5c]/25"
            />
          </div>

          <select
            value={department}
            onChange={(e) => setDepartment(e.target.value)}
            aria-label="Filter by department"
            className="px-3 py-2 text-sm bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#0f4c5c]/25"
          >
            <option value="All">All departments</option>
            {activeDepartments.map((d) => (
              <option key={d} value={d}>
                {d}
              </option>
            ))}
          </select>

          <input
            type="date"
            value={fromDate}
            onChange={(e) => setFromDate(e.target.value)}
            aria-label="Start date"
            className="px-3 py-2 text-sm bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#0f4c5c]/25"
          />

          <input
            type="date"
            value={toDate}
            onChange={(e) => setToDate(e.target.value)}
            aria-label="End date"
            className="px-3 py-2 text-sm bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#0f4c5c]/25"
          />
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <div className="flex flex-wrap items-center gap-2.5">
            {tab === 'leaves' ? (
              <select
                value={leaveType}
                onChange={(e) => setLeaveType(e.target.value)}
                aria-label="Filter by leave type"
                className="px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-md"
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
                  className="px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-md"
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
                  className="px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-md"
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
                  aria-label="Filter by source"
                  className="px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-md"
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
          </div>
          <p className="text-xs text-slate-500">
            {isAdmin
              ? 'Admin export includes leave reasons.'
              : 'Leave reasons are hidden and excluded from teacher exports.'}
          </p>
        </div>
      </div>

      {/* Table */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="overflow-x-auto">
          {tab === 'leaves' ? (
            <table className="w-full border-collapse text-left min-w-[680px]">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
                  <th className="py-3 px-4">Date</th>
                  <th className="py-3 px-4">Teacher</th>
                  <th className="py-3 px-4">Department</th>
                  <th className="py-3 px-4">Leave Type</th>
                  <th className="py-3 px-4 text-right">Weighted Count</th>
                  {isAdmin && <th className="py-3 px-4">Reason (Admin Only)</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {leaves.length === 0 ? (
                  <tr>
                    <td colSpan={isAdmin ? 6 : 5} className="py-10 text-center text-slate-500">
                      No leave records match these filters.
                    </td>
                  </tr>
                ) : (
                  leaves.map((l) => (
                    <tr key={l.leaveId} className="hover:bg-slate-50/70">
                      <td className="py-2.5 px-4 font-mono text-xs tabular-nums whitespace-nowrap text-slate-700">
                        {l.leaveDate}
                      </td>
                      <td className="py-2.5 px-4 font-medium text-slate-900">{l.teacherName}</td>
                      <td className="py-2.5 px-4 text-slate-600">{l.department}</td>
                      <td className="py-2.5 px-4 text-slate-700">{l.leaveType}</td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-900">
                        +{l.leaveCount}
                      </td>
                      {isAdmin && (
                        <td className="py-2.5 px-4 text-xs text-slate-600 max-w-xs">{l.reason}</td>
                      )}
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          ) : (
            <table className="w-full border-collapse text-left min-w-[700px]">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
                  <th className="py-3 px-4">Date</th>
                  <th className="py-3 px-4">Teacher</th>
                  <th className="py-3 px-4">Department</th>
                  <th className="py-3 px-4">Grade</th>
                  <th className="py-3 px-4">Section</th>
                  <th className="py-3 px-4">Period</th>
                  <th className="py-3 px-4">Substitution Given By</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {substitutions.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="py-10 text-center text-slate-500">
                      No substitution records match these filters.
                    </td>
                  </tr>
                ) : (
                  substitutions.map((s) => (
                    <tr key={s.substitutionId} className="hover:bg-slate-50/70">
                      <td className="py-2.5 px-4 font-mono text-xs tabular-nums whitespace-nowrap text-slate-700">
                        {s.date}
                      </td>
                      <td className="py-2.5 px-4 font-medium text-slate-900">{s.teacherName}</td>
                      <td className="py-2.5 px-4 text-slate-600">{s.department}</td>
                      <td className="py-2.5 px-4 font-mono tabular-nums text-slate-700">{s.grade}</td>
                      <td className="py-2.5 px-4 text-slate-700">{s.section}</td>
                      <td className="py-2.5 px-4 font-mono text-slate-700 whitespace-nowrap">
                        {s.period}
                      </td>
                      <td className="py-2.5 px-4 text-slate-700 whitespace-nowrap">
                        {s.givenBy === 'Co-Teacher' && s.coTeacherName ? (
                          <span>
                            <span>Co-Teacher</span>
                            <span className="mx-1.5 text-slate-300" aria-hidden="true">·</span>
                            <span className="text-slate-900 font-medium">{s.coTeacherName}</span>
                          </span>
                        ) : (
                          s.givenBy
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </div>
  );
}
