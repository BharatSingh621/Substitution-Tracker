import { useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Download,
  RefreshCw,
  Search,
} from 'lucide-react';
import type { DashboardSummary, SettingsConfig, TeacherDashboardRow } from '../../shared/types';
import { downloadCsv, downloadXlsx } from '../lib/exportUtils';
import { BalanceValue } from './BalanceValue';

type SortKey =
  | 'teacherName'
  | 'department'
  | 'leave'
  | 'coTeacherSubstitutions'
  | 'inChargeSubstitutions'
  | 'substitutionBalance';

interface DashboardViewProps {
  dashboard: DashboardSummary | null;
  settings: SettingsConfig | null;
  loading: boolean;
  isAdmin: boolean;
  includeInactive: boolean;
  onToggleIncludeInactive: (val: boolean) => void;
  onRefresh: () => void;
  onSelectTeacher: (teacher: TeacherDashboardRow) => void;
  onNotify: (msg: string, tone?: 'success' | 'error') => void;
}

export function DashboardView({
  dashboard,
  settings,
  loading,
  isAdmin,
  includeInactive,
  onToggleIncludeInactive,
  onRefresh,
  onSelectTeacher,
  onNotify,
}: DashboardViewProps) {
  const [departmentFilter, setDepartmentFilter] = useState<string>('All');
  const [searchQuery, setSearchQuery] = useState('');
  const [sortKey, setSortKey] = useState<SortKey>('substitutionBalance');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  const [exportOpen, setExportOpen] = useState(false);

  const departments = useMemo(() => {
    const active = settings?.departments.filter((d) => d.status === 'Active').map((d) => d.value) || [];
    const fromRows = dashboard?.rows.map((r) => r.department) || [];
    return Array.from(new Set([...active, ...fromRows])).filter(Boolean).sort();
  }, [settings, dashboard]);

  const filteredAndSortedRows = useMemo(() => {
    const base = dashboard?.rows || [];
    const q = searchQuery.trim().toLowerCase();
    const filtered = base.filter((row) => {
      if (departmentFilter !== 'All' && row.department !== departmentFilter) return false;
      if (
        q &&
        !row.teacherName.toLowerCase().includes(q) &&
        !row.teacherId.toLowerCase().includes(q) &&
        !row.department.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });

    return [...filtered].sort((a, b) => {
      let cmp = 0;
      if (sortKey === 'teacherName' || sortKey === 'department') {
        cmp = a[sortKey].localeCompare(b[sortKey]);
      } else {
        cmp = a[sortKey] - b[sortKey];
        if (cmp === 0) cmp = a.teacherName.localeCompare(b.teacherName);
      }
      return sortDir === 'asc' ? cmp : -cmp;
    });
  }, [dashboard, departmentFilter, searchQuery, sortKey, sortDir]);

  const handleSort = (key: SortKey) => {
    if (sortKey === key) {
      setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortKey(key);
      setSortDir(key === 'teacherName' || key === 'department' ? 'asc' : 'desc');
    }
  };

  const renderSortIcon = (key: SortKey) => {
    if (sortKey !== key) return <ArrowUpDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />;
    return sortDir === 'asc' ? (
      <ArrowUp className="w-3.5 h-3.5 text-[#0f4c5c] shrink-0" />
    ) : (
      <ArrowDown className="w-3.5 h-3.5 text-[#0f4c5c] shrink-0" />
    );
  };

  const handleExport = async (format: 'xlsx' | 'csv') => {
    setExportOpen(false);
    const headers = [
      'Teacher',
      'Department',
      'Leave',
      'Substitution Given by Co-Teacher',
      'Substitution Given by Timetable In-charge',
      'Substitution Balance',
    ];
    const rows = filteredAndSortedRows.map((r) => [
      r.teacherName,
      r.department,
      r.leave,
      r.coTeacherSubstitutions,
      r.inChargeSubstitutions,
      r.substitutionBalance,
    ]);
    const stamp = new Date().toISOString().slice(0, 10);
    const filename = `substitution-dashboard-${stamp}.${format}`;
    try {
      if (format === 'csv') {
        downloadCsv(filename, headers, rows);
      } else {
        await downloadXlsx('Dashboard', filename, headers, rows, [2, 3, 4, 5]);
      }
      onNotify(`Downloaded dashboard as ${format.toUpperCase()}.`, 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Export failed.', 'error');
    }
  };

  const filteredTotals = useMemo(() => {
    const leave = filteredAndSortedRows.reduce((s, r) => s + r.leave, 0);
    const co = filteredAndSortedRows.reduce((s, r) => s + r.coTeacherSubstitutions, 0);
    const inCharge = filteredAndSortedRows.reduce((s, r) => s + r.inChargeSubstitutions, 0);
    return {
      count: filteredAndSortedRows.length,
      leave,
      totalSubs: co + inCharge,
      balance: leave - (co + inCharge),
    };
  }, [filteredAndSortedRows]);

  const updatedLabel = dashboard?.lastUpdatedAt
    ? new Date(dashboard.lastUpdatedAt).toLocaleString(undefined, {
        dateStyle: 'medium',
        timeStyle: 'short',
      })
    : '—';

  return (
    <div className="space-y-6">
      {/* Summary Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 bg-white border border-slate-200 rounded-lg divide-y lg:divide-y-0 lg:divide-x divide-slate-200">
        <div className="px-5 py-4">
          <div className="text-xs font-medium text-slate-500">
            {departmentFilter === 'All' ? 'Active Teachers' : 'Matching Teachers'}
          </div>
          <div className="mt-1 text-2xl font-semibold text-slate-900 font-mono tabular-nums">
            {departmentFilter === 'All' && !searchQuery
              ? dashboard?.totals.activeTeachers ?? 0
              : filteredTotals.count}
          </div>
        </div>
        <div className="px-5 py-4">
          <div className="text-xs font-medium text-slate-500">Cumulative Leave Units</div>
          <div className="mt-1 text-2xl font-semibold text-slate-900 font-mono tabular-nums">
            {filteredTotals.leave}
          </div>
        </div>
        <div className="px-5 py-4">
          <div className="text-xs font-medium text-slate-500">Substitutions Covered</div>
          <div className="mt-1 text-2xl font-semibold text-slate-900 font-mono tabular-nums">
            {filteredTotals.totalSubs}
          </div>
        </div>
        <div className="px-5 py-4">
          <div className="text-xs font-medium text-slate-500">Net Substitution Balance</div>
          <div className="mt-1">
            <BalanceValue value={filteredTotals.balance} size="lg" showLabel />
          </div>
        </div>
      </div>

      {/* Filter & Actions Bar */}
      <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
        <div className="flex flex-col sm:flex-row sm:items-center gap-3 flex-1 min-w-0">
          <div className="relative flex-1 max-w-sm">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search teacher or department..."
              aria-label="Search teachers"
              className="w-full pl-9 pr-3 py-2 text-sm bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#0f4c5c]/25 focus:border-[#0f4c5c] min-h-[40px]"
            />
          </div>

          <select
            value={departmentFilter}
            onChange={(e) => setDepartmentFilter(e.target.value)}
            aria-label="Filter by department"
            className="px-3 py-2 text-sm bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#0f4c5c]/25 focus:border-[#0f4c5c] min-h-[40px] sm:w-52"
          >
            <option value="All">All departments</option>
            {departments.map((dept) => (
              <option key={dept} value={dept}>
                {dept}
              </option>
            ))}
          </select>

          {isAdmin && (
            <label className="inline-flex items-center gap-2 text-sm text-slate-600 whitespace-nowrap cursor-pointer select-none">
              <input
                type="checkbox"
                checked={includeInactive}
                onChange={(e) => onToggleIncludeInactive(e.target.checked)}
                className="w-4 h-4 rounded border-slate-300 text-[#0f4c5c] focus:ring-[#0f4c5c]"
              />
              <span>Show inactive</span>
            </label>
          )}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={onRefresh}
            disabled={loading}
            className="inline-flex items-center gap-2 px-3 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 transition-colors min-h-[40px] whitespace-nowrap shrink-0 disabled:opacity-60"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>

          <div className="relative">
            <button
              type="button"
              onClick={() => setExportOpen((o) => !o)}
              className="inline-flex items-center gap-2 px-3.5 py-2 text-sm font-medium text-white bg-[#0f4c5c] rounded-md hover:bg-[#0b3a47] transition-colors min-h-[40px] whitespace-nowrap shrink-0"
              aria-expanded={exportOpen}
            >
              <Download className="w-4 h-4" />
              <span>Export</span>
            </button>
            {exportOpen && (
              <>
                <div
                  className="fixed inset-0 z-20"
                  onClick={() => setExportOpen(false)}
                  aria-hidden="true"
                />
                <div className="absolute right-0 mt-1 z-30 w-44 bg-white border border-slate-200 rounded-md shadow-lg py-1">
                  <button
                    type="button"
                    onClick={() => handleExport('xlsx')}
                    className="w-full px-3 py-2 text-left text-sm text-slate-700 hover:bg-slate-50"
                  >
                    Download Excel (.xlsx)
                  </button>
                  <button
                    type="button"
                    onClick={() => handleExport('csv')}
                    className="w-full px-3 py-2 text-left text-sm text-slate-700 hover:bg-slate-50"
                  >
                    Download CSV (.csv)
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      </div>

      {/* Main Counter Table — Exact 6 columns in exact order from SRS FR-04 */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left min-w-[780px]">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200">
                <th className="py-3 px-4 text-xs font-semibold text-slate-600">
                  <button
                    type="button"
                    onClick={() => handleSort('teacherName')}
                    className="inline-flex items-center gap-1.5 hover:text-slate-900 whitespace-nowrap"
                  >
                    <span>Teacher</span>
                    {renderSortIcon('teacherName')}
                  </button>
                </th>
                <th className="py-3 px-4 text-xs font-semibold text-slate-600">
                  <button
                    type="button"
                    onClick={() => handleSort('department')}
                    className="inline-flex items-center gap-1.5 hover:text-slate-900 whitespace-nowrap"
                  >
                    <span>Department</span>
                    {renderSortIcon('department')}
                  </button>
                </th>
                <th className="py-3 px-4 text-xs font-semibold text-slate-600 text-right">
                  <button
                    type="button"
                    onClick={() => handleSort('leave')}
                    className="inline-flex items-center gap-1.5 hover:text-slate-900 whitespace-nowrap ml-auto"
                  >
                    <span>Leave</span>
                    {renderSortIcon('leave')}
                  </button>
                </th>
                <th className="py-3 px-4 text-xs font-semibold text-slate-600 text-right">
                  <button
                    type="button"
                    onClick={() => handleSort('coTeacherSubstitutions')}
                    className="inline-flex items-center gap-1.5 hover:text-slate-900 whitespace-nowrap ml-auto"
                  >
                    <span>Substitution Given by Co-Teacher</span>
                    {renderSortIcon('coTeacherSubstitutions')}
                  </button>
                </th>
                <th className="py-3 px-4 text-xs font-semibold text-slate-600 text-right">
                  <button
                    type="button"
                    onClick={() => handleSort('inChargeSubstitutions')}
                    className="inline-flex items-center gap-1.5 hover:text-slate-900 whitespace-nowrap ml-auto"
                  >
                    <span>Substitution Given by Timetable In-charge</span>
                    {renderSortIcon('inChargeSubstitutions')}
                  </button>
                </th>
                <th className="py-3 px-4 text-xs font-semibold text-slate-600 text-right">
                  <button
                    type="button"
                    onClick={() => handleSort('substitutionBalance')}
                    className="inline-flex items-center gap-1.5 hover:text-slate-900 whitespace-nowrap ml-auto"
                  >
                    <span>Substitution Balance</span>
                    {renderSortIcon('substitutionBalance')}
                  </button>
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading && !dashboard ? (
                Array.from({ length: 6 }).map((_, idx) => (
                  <tr key={idx} className="h-11">
                    <td className="px-4 py-3"><div className="h-4 w-36 bg-slate-100 rounded animate-pulse" /></td>
                    <td className="px-4 py-3"><div className="h-4 w-24 bg-slate-100 rounded animate-pulse" /></td>
                    <td className="px-4 py-3"><div className="h-4 w-10 bg-slate-100 rounded animate-pulse ml-auto" /></td>
                    <td className="px-4 py-3"><div className="h-4 w-10 bg-slate-100 rounded animate-pulse ml-auto" /></td>
                    <td className="px-4 py-3"><div className="h-4 w-10 bg-slate-100 rounded animate-pulse ml-auto" /></td>
                    <td className="px-4 py-3"><div className="h-4 w-12 bg-slate-100 rounded animate-pulse ml-auto" /></td>
                  </tr>
                ))
              ) : filteredAndSortedRows.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-12 text-center text-sm text-slate-500">
                    {(dashboard?.rows.length || 0) === 0
                      ? 'No teachers in this Google Sheet yet. Sign in as Admin to add or import teachers in Teacher Master.'
                      : 'No teachers match the selected department or search query.'}
                  </td>
                </tr>
              ) : (
                filteredAndSortedRows.map((row) => (
                  <tr
                    key={row.teacherId}
                    className="hover:bg-slate-50/80 transition-colors"
                  >
                    <td className="py-3 px-4 text-sm">
                      <button
                        type="button"
                        onClick={() => onSelectTeacher(row)}
                        className="font-medium text-[#0f4c5c] hover:underline focus:outline-none focus:underline text-left"
                      >
                        {row.teacherName}
                      </button>
                      {row.status === 'Inactive' && (
                        <span className="ml-2 text-xs text-slate-400">Inactive</span>
                      )}
                    </td>
                    <td className="py-3 px-4 text-sm text-slate-600">{row.department}</td>
                    <td className="py-3 px-4 text-sm text-slate-900 text-right font-mono tabular-nums">
                      {row.leave}
                    </td>
                    <td className="py-3 px-4 text-sm text-slate-900 text-right font-mono tabular-nums">
                      {row.coTeacherSubstitutions}
                    </td>
                    <td className="py-3 px-4 text-sm text-slate-900 text-right font-mono tabular-nums">
                      {row.inChargeSubstitutions}
                    </td>
                    <td className="py-3 px-4 text-right">
                      <BalanceValue value={row.substitutionBalance} />
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 px-4 py-3 bg-slate-50 border-t border-slate-200 text-xs text-slate-500">
          <div>
            <span>Positive balance (+) in red means leave exceeds substitutions</span>
            <span className="mx-2" aria-hidden="true">·</span>
            <span>Negative (−) in green means more substitutions than leave</span>
          </div>
          <div className="whitespace-nowrap">
            Cumulative totals · Synced {updatedLabel}
          </div>
        </div>
      </div>
    </div>
  );
}
