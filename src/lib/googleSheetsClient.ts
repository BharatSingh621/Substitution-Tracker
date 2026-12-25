import {
  GRADES,
  LEAVE_TYPES,
  LEAVE_WEIGHTS,
  MASTER_SHEET_TABS,
  REQUIRED_SHEET_TABS,
  SUBSTITUTION_SOURCES,
  type DashboardSummary,
  type LeaveRecord,
  type LeaveType,
  type LinkedSheetMeta,
  type MasterSheetTab,
  type RecordStatus,
  type RequiredSheetTab,
  type SettingCategory,
  type SettingItem,
  type SettingsConfig,
  type SheetDataset,
  type SubstitutionRecord,
  type SubstitutionSource,
  type TeacherDashboardRow,
  type TeacherRecord,
} from '../../shared/types';
import { getGoogleAccessToken } from './googleAuth';

const SHEETS_API = 'https://sheets.googleapis.com/v4/spreadsheets';

export const TAB_HEADERS: Record<RequiredSheetTab, string[]> = {
  Teachers: ['Teacher_ID', 'Teacher_Name', 'Department', 'Status', 'Created_At', 'Updated_At'],
  Leave_Records: [
    'Leave_ID',
    'Teacher_ID',
    'Leave_Date',
    'Leave_Type',
    'Reason',
    'Leave_Count',
    'Created_At',
    'Updated_At',
  ],
  Substitution_Records: [
    'Substitution_ID',
    'Teacher_ID',
    'Date',
    'Grade',
    'Section',
    'Period',
    'Given_By',
    'Co_Teacher_Name',
    'Created_At',
    'Updated_At',
  ],
  Settings: ['Setting_ID', 'Category', 'Value', 'Status'],
};

export const MASTER_TAB_HEADERS: Record<MasterSheetTab, string[]> = {
  Departments: ['Department_ID', 'Department', 'Status'],
  Sections: ['Section_ID', 'Section', 'Status'],
  Periods: ['Period_ID', 'Period', 'Status'],
};

const CATEGORY_TO_TAB: Record<SettingCategory, MasterSheetTab> = {
  Department: 'Departments',
  Section: 'Sections',
  Period: 'Periods',
};

const DEFAULT_DEPARTMENTS = ['Maths', 'Science', 'English', 'Social Studies', 'Computer Science', 'Languages'];
const DEFAULT_SECTIONS = ['A', 'B', 'C'];
const DEFAULT_PERIODS = Array.from({ length: 11 }, (_, idx) => `PD ${idx}`);

export class GoogleApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

export function extractSpreadsheetId(input: string): string | null {
  const trimmed = input.trim();
  if (!trimmed) return null;
  const match = trimmed.match(/\/spreadsheets\/d\/([a-zA-Z0-9-_]+)/);
  if (match?.[1]) return match[1];
  if (/^[a-zA-Z0-9-_]{20,}$/.test(trimmed)) return trimmed;
  return null;
}

export function isValidIsoDate(val: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(val)) return false;
  const parsed = new Date(`${val}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime())) return false;
  return parsed.toISOString().slice(0, 10) === val;
}

function makeId(prefix: string): string {
  const stamp = Date.now().toString(36).toUpperCase();
  const rand = Math.random().toString(36).slice(2, 6).toUpperCase();
  return `${prefix}-${stamp}-${rand}`;
}

async function googleFetch<T>(url: string, options: RequestInit = {}): Promise<T> {
  const token = getGoogleAccessToken();
  if (!token) {
    throw new GoogleApiError('Please sign in with Google first.', 401);
  }
  const headers = new Headers(options.headers || {});
  headers.set('Authorization', `Bearer ${token}`);
  if (options.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const res = await fetch(url, { ...options, headers });
  const text = await res.text();
  let json: Record<string, unknown> = {};
  if (text) {
    try {
      json = JSON.parse(text) as Record<string, unknown>;
    } catch {
      json = {};
    }
  }
  if (!res.ok) {
    const errObj = json.error as { message?: string } | undefined;
    const message =
      errObj?.message ||
      (res.status === 401
        ? 'Your Google sign-in expired. Please sign in again.'
        : res.status === 403
        ? 'You do not have edit access to this Google Sheet. Make sure you shared it with your Google account.'
        : res.status === 404
        ? 'Google Sheet not found. Check the link and try again.'
        : `Google Sheets request failed (${res.status}).`);
    throw new GoogleApiError(message, res.status);
  }
  return json as T;
}

interface SpreadsheetMetadataResponse {
  spreadsheetId: string;
  spreadsheetUrl?: string;
  properties?: { title?: string };
  sheets?: Array<{
    properties?: {
      sheetId?: number;
      title?: string;
    };
  }>;
}

export async function inspectSpreadsheet(rawInput: string): Promise<LinkedSheetMeta> {
  const spreadsheetId = extractSpreadsheetId(rawInput);
  if (!spreadsheetId) {
    throw new GoogleApiError(
      'Please paste a valid Google Sheets link (e.g. https://docs.google.com/spreadsheets/d/.../edit).',
      400
    );
  }
  const url = `${SHEETS_API}/${encodeURIComponent(spreadsheetId)}?fields=spreadsheetId,spreadsheetUrl,properties.title,sheets.properties(sheetId,title)`;
  const meta = await googleFetch<SpreadsheetMetadataResponse>(url);

  const tabSheetIds: Record<string, number> = {};
  const existingTabs: string[] = [];
  for (const sh of meta.sheets || []) {
    const title = sh.properties?.title;
    const sheetId = sh.properties?.sheetId;
    if (title) {
      existingTabs.push(title);
      if (typeof sheetId === 'number') {
        tabSheetIds[title] = sheetId;
      }
    }
  }

  const missingTabs = REQUIRED_SHEET_TABS.filter((tab) => !existingTabs.includes(tab));

  return {
    spreadsheetId: meta.spreadsheetId,
    title: meta.properties?.title || 'Untitled Spreadsheet',
    url: meta.spreadsheetUrl || `https://docs.google.com/spreadsheets/d/${meta.spreadsheetId}/edit`,
    existingTabs,
    missingTabs,
    tabSheetIds,
    lastSyncedAt: new Date().toISOString(),
  };
}

function defaultSettingsRows(): string[][] {
  return [
    ['SET-DEP-01', 'Department', 'Maths', 'Active'],
    ['SET-DEP-02', 'Department', 'Science', 'Active'],
    ['SET-DEP-03', 'Department', 'English', 'Active'],
    ['SET-DEP-04', 'Department', 'Social Studies', 'Active'],
    ['SET-DEP-05', 'Department', 'Computer Science', 'Active'],
    ['SET-DEP-06', 'Department', 'Languages', 'Active'],
    ['SET-SEC-01', 'Section', 'A', 'Active'],
    ['SET-SEC-02', 'Section', 'B', 'Active'],
    ['SET-SEC-03', 'Section', 'C', 'Active'],
    ...Array.from({ length: 11 }, (_, idx) => [
      `SET-PD-${String(idx).padStart(2, '0')}`,
      'Period',
      `PD ${idx}`,
      'Active',
    ]),
  ];
}

export async function initializeMissingTabs(
  spreadsheetId: string,
  missingTabs: RequiredSheetTab[]
): Promise<LinkedSheetMeta> {
  if (missingTabs.length > 0) {
    const requests = missingTabs.map((title) => ({
      addSheet: {
        properties: {
          title,
          gridProperties: { frozenRowCount: 1 },
        },
      },
    }));
    await googleFetch(`${SHEETS_API}/${encodeURIComponent(spreadsheetId)}:batchUpdate`, {
      method: 'POST',
      body: JSON.stringify({ requests }),
    });

    const dataPayload = missingTabs.map((tab) => ({
      range: `'${tab}'!A1`,
      values:
        tab === 'Settings'
          ? [TAB_HEADERS[tab], ...defaultSettingsRows()]
          : [TAB_HEADERS[tab]],
    }));

    await googleFetch(
      `${SHEETS_API}/${encodeURIComponent(spreadsheetId)}/values:batchUpdate`,
      {
        method: 'POST',
        body: JSON.stringify({
          valueInputOption: 'USER_ENTERED',
          data: dataPayload,
        }),
      }
    );
  }
  return inspectSpreadsheet(spreadsheetId);
}

export async function createTrackerSpreadsheet(title = 'School Substitution Tracker'): Promise<LinkedSheetMeta> {
  const allTabs = [...REQUIRED_SHEET_TABS, ...MASTER_SHEET_TABS];
  const createPayload = {
    properties: { title },
    sheets: allTabs.map((tab) => ({
      properties: {
        title: tab,
        gridProperties: { frozenRowCount: 1 },
      },
    })),
  };

  const created = await googleFetch<SpreadsheetMetadataResponse>(SHEETS_API, {
    method: 'POST',
    body: JSON.stringify(createPayload),
  });

  const spreadsheetId = created.spreadsheetId;
  const headerPayload = allTabs.map((tab) => {
    if (tab === 'Departments') {
      return {
        range: `'Departments'!A1`,
        values: [
          MASTER_TAB_HEADERS.Departments,
          ...DEFAULT_DEPARTMENTS.map((name, idx) => [
            `DEP-${String(idx + 1).padStart(2, '0')}`,
            name,
            'Active',
          ]),
        ],
      };
    }
    if (tab === 'Sections') {
      return {
        range: `'Sections'!A1`,
        values: [
          MASTER_TAB_HEADERS.Sections,
          ...DEFAULT_SECTIONS.map((name, idx) => [
            `SEC-${String(idx + 1).padStart(2, '0')}`,
            name,
            'Active',
          ]),
        ],
      };
    }
    if (tab === 'Periods') {
      return {
        range: `'Periods'!A1`,
        values: [
          MASTER_TAB_HEADERS.Periods,
          ...DEFAULT_PERIODS.map((name, idx) => [
            `PD-${String(idx).padStart(2, '0')}`,
            name,
            'Active',
          ]),
        ],
      };
    }
    return {
      range: `'${tab}'!A1`,
      values:
        tab === 'Settings'
          ? [TAB_HEADERS[tab]]
          : [TAB_HEADERS[tab as RequiredSheetTab]],
    };
  });

  await googleFetch(
    `${SHEETS_API}/${encodeURIComponent(spreadsheetId)}/values:batchUpdate`,
    {
      method: 'POST',
      body: JSON.stringify({
        valueInputOption: 'USER_ENTERED',
        data: headerPayload,
      }),
    }
  );

  // Format header row styling lightly
  const meta = await inspectSpreadsheet(spreadsheetId);
  const styleRequests = allTabs
    .map((tab) => meta.tabSheetIds[tab])
    .filter((id): id is number => typeof id === 'number')
    .map((sheetId) => ({
      repeatCell: {
        range: { sheetId, startRowIndex: 0, endRowIndex: 1 },
        cell: {
          userEnteredFormat: {
            backgroundColor: { red: 15 / 255, green: 76 / 255, blue: 92 / 255 },
            textFormat: {
              bold: true,
              foregroundColor: { red: 1, green: 1, blue: 1 },
            },
          },
        },
        fields: 'userEnteredFormat(backgroundColor,textFormat)',
      },
    }));

  if (styleRequests.length > 0) {
    try {
      await googleFetch(`${SHEETS_API}/${encodeURIComponent(spreadsheetId)}:batchUpdate`, {
        method: 'POST',
        body: JSON.stringify({ requests: styleRequests }),
      });
    } catch {
      // Non-fatal cosmetic styling
    }
  }

  return meta;
}

export async function createSeparateMasterTabs(dataset: SheetDataset): Promise<LinkedSheetMeta> {
  const { meta } = dataset;
  const missingMaster = MASTER_SHEET_TABS.filter((tab) => !meta.existingTabs.includes(tab));

  if (missingMaster.length > 0) {
    const addRequests = missingMaster.map((title) => ({
      addSheet: {
        properties: {
          title,
          gridProperties: { frozenRowCount: 1 },
        },
      },
    }));
    await googleFetch(`${SHEETS_API}/${encodeURIComponent(meta.spreadsheetId)}:batchUpdate`, {
      method: 'POST',
      body: JSON.stringify({ requests: addRequests }),
    });

    // Collect existing departments from Teachers + Settings so none are missed
    const existingDepts = Array.from(
      new Set([
        ...dataset.settings.filter((s) => s.category === 'Department').map((s) => s.value),
        ...dataset.teachers.map((t) => t.department),
        ...DEFAULT_DEPARTMENTS,
      ])
    )
      .map((d) => d.trim())
      .filter(Boolean);

    const existingSections = Array.from(
      new Set([
        ...dataset.settings.filter((s) => s.category === 'Section').map((s) => s.value),
        ...DEFAULT_SECTIONS,
      ])
    )
      .map((s) => s.trim())
      .filter(Boolean);

    const existingPeriods = Array.from(
      new Set([
        ...dataset.settings.filter((s) => s.category === 'Period').map((s) => s.value),
        ...DEFAULT_PERIODS,
      ])
    )
      .map((p) => p.trim())
      .filter(Boolean);

    const dataPayload = missingMaster.map((tab) => {
      if (tab === 'Departments') {
        return {
          range: `'Departments'!A1`,
          values: [
            MASTER_TAB_HEADERS.Departments,
            ...existingDepts.map((name, idx) => [
              `DEP-${String(idx + 1).padStart(2, '0')}`,
              safeSheetText(name),
              'Active',
            ]),
          ],
        };
      }
      if (tab === 'Sections') {
        return {
          range: `'Sections'!A1`,
          values: [
            MASTER_TAB_HEADERS.Sections,
            ...existingSections.map((name, idx) => [
              `SEC-${String(idx + 1).padStart(2, '0')}`,
              safeSheetText(name),
              'Active',
            ]),
          ],
        };
      }
      return {
        range: `'Periods'!A1`,
        values: [
          MASTER_TAB_HEADERS.Periods,
          ...existingPeriods.map((name, idx) => [
            `PD-${String(idx).padStart(2, '0')}`,
            safeSheetText(name),
            'Active',
          ]),
        ],
      };
    });

    await googleFetch(
      `${SHEETS_API}/${encodeURIComponent(meta.spreadsheetId)}/values:batchUpdate`,
      {
        method: 'POST',
        body: JSON.stringify({
          valueInputOption: 'USER_ENTERED',
          data: dataPayload,
        }),
      }
    );

    const updatedMeta = await inspectSpreadsheet(meta.spreadsheetId);
    const styleRequests = missingMaster
      .map((tab) => updatedMeta.tabSheetIds[tab])
      .filter((id): id is number => typeof id === 'number')
      .map((sheetId) => ({
        repeatCell: {
          range: { sheetId, startRowIndex: 0, endRowIndex: 1 },
          cell: {
            userEnteredFormat: {
              backgroundColor: { red: 15 / 255, green: 76 / 255, blue: 92 / 255 },
              textFormat: {
                bold: true,
                foregroundColor: { red: 1, green: 1, blue: 1 },
              },
            },
          },
          fields: 'userEnteredFormat(backgroundColor,textFormat)',
        },
      }));

    if (styleRequests.length > 0) {
      try {
        await googleFetch(`${SHEETS_API}/${encodeURIComponent(meta.spreadsheetId)}:batchUpdate`, {
          method: 'POST',
          body: JSON.stringify({ requests: styleRequests }),
        });
      } catch {
        // Non-fatal cosmetic styling
      }
    }

    return updatedMeta;
  }

  return meta;
}

function normalizeHeader(h: string): string {
  return String(h || '').toLowerCase().replace(/[^a-z0-9]/g, '');
}

function makeColLookup(headerRow: string[]) {
  const map = new Map<string, number>();
  headerRow.forEach((cell, idx) => {
    map.set(normalizeHeader(cell), idx);
  });
  return (row: string[], ...aliases: string[]) => {
    for (const alias of aliases) {
      const idx = map.get(normalizeHeader(alias));
      if (idx !== undefined) {
        return String(row[idx] ?? '').trim();
      }
    }
    return '';
  };
}

function rowLooksLikeHeader(row: string[], aliases: string[]): boolean {
  const normalized = row.map((c) => normalizeHeader(c));
  const aliasSet = new Set(aliases.map((a) => normalizeHeader(a)));
  return normalized.some((cell) => cell.length > 0 && aliasSet.has(cell));
}

function resolveTabTable(
  values: string[][],
  canonicalHeaders: string[],
  headerAliases: string[]
): { startIndex: number; get: (row: string[], ...aliases: string[]) => string; hasHeader: boolean } {
  const firstRow = values[0] || [];
  const hasHeader = firstRow.length > 0 && rowLooksLikeHeader(firstRow, headerAliases);
  const headerRow = hasHeader ? firstRow : canonicalHeaders;
  return {
    startIndex: hasHeader ? 1 : 0,
    get: makeColLookup(headerRow),
    hasHeader,
  };
}

export async function initializeEmptyTabHeaders(
  meta: LinkedSheetMeta,
  tabFlags: {
    teachersNeedsHeaderInsert: boolean;
    leaveRecordsNeedsHeaderInsert: boolean;
    substitutionRecordsNeedsHeaderInsert: boolean;
    leaveRecordsEmpty: boolean;
    substitutionRecordsEmpty: boolean;
    settingsEmpty: boolean;
  }
): Promise<void> {
  const insertRequests: Array<Record<string, unknown>> = [];
  const dataUpdates: Array<{ range: string; values: string[][] }> = [];
  const styledTabNames: RequiredSheetTab[] = [];

  const queueInsertHeader = (tab: RequiredSheetTab) => {
    const sheetId = meta.tabSheetIds[tab];
    if (typeof sheetId !== 'number') return;
    insertRequests.push({
      insertDimension: {
        range: {
          sheetId,
          dimension: 'ROWS',
          startIndex: 0,
          endIndex: 1,
        },
        inheritFromBefore: false,
      },
    });
    dataUpdates.push({
      range: `'${tab}'!A1`,
      values: [TAB_HEADERS[tab]],
    });
    styledTabNames.push(tab);
  };

  if (tabFlags.teachersNeedsHeaderInsert) {
    queueInsertHeader('Teachers');
  }
  if (tabFlags.leaveRecordsNeedsHeaderInsert) {
    queueInsertHeader('Leave_Records');
  } else if (tabFlags.leaveRecordsEmpty) {
    dataUpdates.push({
      range: `'Leave_Records'!A1`,
      values: [TAB_HEADERS.Leave_Records],
    });
    styledTabNames.push('Leave_Records');
  }
  if (tabFlags.substitutionRecordsNeedsHeaderInsert) {
    queueInsertHeader('Substitution_Records');
  } else if (tabFlags.substitutionRecordsEmpty) {
    dataUpdates.push({
      range: `'Substitution_Records'!A1`,
      values: [TAB_HEADERS.Substitution_Records],
    });
    styledTabNames.push('Substitution_Records');
  }
  if (tabFlags.settingsEmpty) {
    dataUpdates.push({
      range: `'Settings'!A1`,
      values: [TAB_HEADERS.Settings, ...defaultSettingsRows()],
    });
    styledTabNames.push('Settings');
  }

  if (insertRequests.length > 0) {
    await googleFetch(`${SHEETS_API}/${encodeURIComponent(meta.spreadsheetId)}:batchUpdate`, {
      method: 'POST',
      body: JSON.stringify({ requests: insertRequests }),
    });
  }
  if (dataUpdates.length > 0) {
    await googleFetch(
      `${SHEETS_API}/${encodeURIComponent(meta.spreadsheetId)}/values:batchUpdate`,
      {
        method: 'POST',
        body: JSON.stringify({
          valueInputOption: 'USER_ENTERED',
          data: dataUpdates,
        }),
      }
    );
  }

  await styleTabHeaderRows(meta, styledTabNames);
}

async function styleTabHeaderRows(
  meta: LinkedSheetMeta,
  tabs: RequiredSheetTab[]
): Promise<void> {
  const styleRequests = tabs
    .map((tab) => ({ sheetId: meta.tabSheetIds[tab], cols: TAB_HEADERS[tab].length }))
    .filter((entry): entry is { sheetId: number; cols: number } => typeof entry.sheetId === 'number')
    .map(({ sheetId, cols }) => ({
      repeatCell: {
        range: {
          sheetId,
          startRowIndex: 0,
          endRowIndex: 1,
          startColumnIndex: 0,
          endColumnIndex: cols,
        },
        cell: {
          userEnteredFormat: {
            backgroundColor: { red: 15 / 255, green: 76 / 255, blue: 92 / 255 },
            textFormat: {
              bold: true,
              foregroundColor: { red: 1, green: 1, blue: 1 },
            },
          },
        },
        fields: 'userEnteredFormat(backgroundColor,textFormat)',
      },
    }));

  if (styleRequests.length > 0) {
    try {
      await googleFetch(`${SHEETS_API}/${encodeURIComponent(meta.spreadsheetId)}:batchUpdate`, {
        method: 'POST',
        body: JSON.stringify({ requests: styleRequests }),
      });
    } catch {
      // Non-fatal cosmetic styling
    }
  }
}

export async function resetDataTabs(
  meta: LinkedSheetMeta,
  tabs: Array<'Teachers' | 'Leave_Records' | 'Substitution_Records'>
): Promise<void> {
  const uniqueTabs = Array.from(new Set(tabs)).filter((t) => meta.existingTabs.includes(t));
  if (uniqueTabs.length === 0) return;

  await googleFetch(
    `${SHEETS_API}/${encodeURIComponent(meta.spreadsheetId)}/values:batchClear`,
    {
      method: 'POST',
      body: JSON.stringify({
        ranges: uniqueTabs.map((tab) => `'${tab}'!A1:Z10000`),
      }),
    }
  );

  await googleFetch(
    `${SHEETS_API}/${encodeURIComponent(meta.spreadsheetId)}/values:batchUpdate`,
    {
      method: 'POST',
      body: JSON.stringify({
        valueInputOption: 'USER_ENTERED',
        data: uniqueTabs.map((tab) => ({
          range: `'${tab}'!A1`,
          values: [TAB_HEADERS[tab]],
        })),
      }),
    }
  );

  await styleTabHeaderRows(meta, uniqueTabs);
}

interface BatchGetResponse {
  valueRanges?: Array<{
    range?: string;
    values?: string[][];
  }>;
}

export async function loadSheetDataset(spreadsheetId: string): Promise<SheetDataset> {
  const meta = await inspectSpreadsheet(spreadsheetId);
  if (meta.missingTabs.length > 0) {
    return {
      meta,
      teachers: [],
      leaves: [],
      substitutions: [],
      settings: [],
    };
  }

  const presentMasterTabs = MASTER_SHEET_TABS.filter((tab) => meta.existingTabs.includes(tab));
  const missingMasterTabs = MASTER_SHEET_TABS.filter((tab) => !meta.existingTabs.includes(tab));

  const requestedTabs = [
    'Teachers',
    'Leave_Records',
    'Substitution_Records',
    'Settings',
    ...presentMasterTabs,
  ];

  const ranges = requestedTabs
    .map((tab) => `ranges=${encodeURIComponent(`'${tab}'!A:Z`)}`)
    .join('&');

  const res = await googleFetch<BatchGetResponse>(
    `${SHEETS_API}/${encodeURIComponent(spreadsheetId)}/values:batchGet?${ranges}&valueRenderOption=FORMATTED_VALUE`
  );

  const vRanges = res.valueRanges || [];
  const tVals = vRanges[0]?.values || [];
  const lVals = vRanges[1]?.values || [];
  const sVals = vRanges[2]?.values || [];
  const stVals = vRanges[3]?.values || [];
  const masterValuesMap: Partial<Record<MasterSheetTab, string[][]>> = {};
  presentMasterTabs.forEach((tab, idx) => {
    masterValuesMap[tab] = vRanges[4 + idx]?.values || [];
  });

  // Teachers (supports sheets with or without header row 1!)
  const tTable = resolveTabTable(tVals, TAB_HEADERS.Teachers, [
    'Teacher_ID',
    'TeacherID',
    'Teacher_Name',
    'TeacherName',
    'Department',
  ]);
  const teachers: TeacherRecord[] = [];
  for (let i = tTable.startIndex; i < tVals.length; i++) {
    const row = tVals[i] || [];
    const teacherId = tTable.get(row, 'Teacher_ID', 'TeacherID', 'ID');
    const teacherName = tTable.get(row, 'Teacher_Name', 'TeacherName', 'Name');
    if (!teacherId && !teacherName) continue;
    teachers.push({
      teacherId: teacherId || `ROW-${i + 1}`,
      teacherName: teacherName || teacherId,
      department: tTable.get(row, 'Department', 'Dept'),
      status: tTable.get(row, 'Status').toLowerCase() === 'inactive' ? 'Inactive' : 'Active',
      createdAt: tTable.get(row, 'Created_At', 'CreatedAt'),
      updatedAt: tTable.get(row, 'Updated_At', 'UpdatedAt'),
      rowNumber: i + 1,
    });
  }

  // Leaves
  const lTable = resolveTabTable(lVals, TAB_HEADERS.Leave_Records, [
    'Leave_ID',
    'LeaveID',
    'Leave_Date',
    'LeaveDate',
    'Leave_Type',
    'LeaveType',
    'Teacher_ID',
  ]);
  const leaves: Array<LeaveRecord & { reason: string }> = [];
  for (let i = lTable.startIndex; i < lVals.length; i++) {
    const row = lVals[i] || [];
    const teacherId = lTable.get(row, 'Teacher_ID', 'TeacherID');
    const leaveDate = lTable.get(row, 'Leave_Date', 'LeaveDate', 'Date');
    if (!teacherId || !leaveDate) continue;
    const rawType = lTable.get(row, 'Leave_Type', 'LeaveType', 'Type');
    const leaveType = (
      LEAVE_TYPES.includes(rawType as LeaveType) ? rawType : 'Short Leave'
    ) as LeaveType;
    leaves.push({
      leaveId: lTable.get(row, 'Leave_ID', 'LeaveID', 'ID') || `LV-ROW-${i + 1}`,
      teacherId,
      leaveDate,
      leaveType,
      leaveCount: LEAVE_WEIGHTS[leaveType], // Always strictly derived
      reason: lTable.get(row, 'Reason', 'Reason_For_Leave'),
      createdAt: lTable.get(row, 'Created_At', 'CreatedAt'),
      updatedAt: lTable.get(row, 'Updated_At', 'UpdatedAt'),
      rowNumber: i + 1,
    });
  }

  // Substitutions
  const sTable = resolveTabTable(sVals, TAB_HEADERS.Substitution_Records, [
    'Substitution_ID',
    'SubstitutionID',
    'Teacher_ID',
    'Grade',
    'Section',
    'Period',
    'Given_By',
    'Co_Teacher_Name',
  ]);
  const substitutions: Array<SubstitutionRecord & { coTeacherName: string }> = [];
  for (let i = sTable.startIndex; i < sVals.length; i++) {
    const row = sVals[i] || [];
    const teacherId = sTable.get(row, 'Teacher_ID', 'TeacherID');
    const date = sTable.get(row, 'Date', 'Substitution_Date');
    if (!teacherId || !date) continue;
    const rawSource = sTable.get(row, 'Given_By', 'GivenBy', 'Source', 'Substitution_Given_By');
    const givenBy = (
      SUBSTITUTION_SOURCES.includes(rawSource as SubstitutionSource)
        ? rawSource
        : 'Timetable In-charge'
    ) as SubstitutionSource;
    const coTeacherName =
      givenBy === 'Co-Teacher'
        ? sTable.get(row, 'Co_Teacher_Name', 'CoTeacherName', 'Co_Teacher', 'CoTeacher')
        : '';
    substitutions.push({
      substitutionId: sTable.get(row, 'Substitution_ID', 'SubstitutionID', 'ID') || `SB-ROW-${i + 1}`,
      teacherId,
      date,
      grade: sTable.get(row, 'Grade'),
      section: sTable.get(row, 'Section'),
      period: sTable.get(row, 'Period'),
      givenBy,
      coTeacherName,
      createdAt: sTable.get(row, 'Created_At', 'CreatedAt'),
      updatedAt: sTable.get(row, 'Updated_At', 'UpdatedAt'),
      rowNumber: i + 1,
    });
  }

  // Dedicated master tabs (Departments, Sections, Periods) + legacy Settings merge
  const settings: SettingItem[] = [];
  const seenKey = new Set<string>();

  const parseDedicatedMasterTab = (
    tab: MasterSheetTab,
    category: SettingCategory,
    values: string[][] | undefined,
    idPrefix: string
  ) => {
    if (!values || values.length === 0) return;
    const canonical = MASTER_TAB_HEADERS[tab];
    const firstRow = values[0] || [];
    const headerAliases = [
      canonical[0],
      canonical[1],
      'ID',
      'Name',
      'Value',
      'Status',
      category,
      `${category}Name`,
      `${category}_Name`,
    ];
    const hasHeader = firstRow.length > 0 && rowLooksLikeHeader(firstRow, headerAliases);
    const nonEmptyColCount = (hasHeader ? firstRow : values.find((r) => r.length > 0) || []).filter(
      (c) => String(c ?? '').trim().length > 0
    ).length;

    const singleColumn = !hasHeader
      ? nonEmptyColCount <= 1
      : firstRow.length === 1 || !rowLooksLikeHeader(firstRow, [canonical[0], 'ID', 'Status']);

    const tableLookup = makeColLookup(hasHeader ? firstRow : canonical);
    const startIdx = hasHeader ? 1 : 0;

    for (let i = startIdx; i < values.length; i++) {
      const row = values[i] || [];
      let value = '';
      let settingId = '';
      let statusRaw = '';

      if (singleColumn) {
        value = String(row[0] ?? '').trim();
        settingId = `${idPrefix}-ROW-${i + 1}`;
        statusRaw = String(row[1] ?? '').trim();
      } else {
        value =
          tableLookup(row, canonical[1], 'Name', 'Value', category, `${category}_Name`, `${category}Name`) ||
          String(row[0] ?? '').trim();
        settingId = tableLookup(row, canonical[0], 'ID') || `${idPrefix}-ROW-${i + 1}`;
        statusRaw = tableLookup(row, 'Status');
        // Handle case where user typed just a value in col A of a 3-col tab
        if (value === settingId && !row[1]) {
          settingId = `${idPrefix}-ROW-${i + 1}`;
        }
      }

      if (!value) continue;
      const key = `${category}::${value.toLowerCase()}`;
      if (seenKey.has(key)) continue;
      seenKey.add(key);

      settings.push({
        settingId,
        category,
        value,
        status: statusRaw.toLowerCase() === 'inactive' ? 'Inactive' : 'Active',
        rowNumber: i + 1,
        sourceTab: tab,
        singleColumn,
      });
    }
  };

  parseDedicatedMasterTab('Departments', 'Department', masterValuesMap.Departments, 'DEP');
  parseDedicatedMasterTab('Sections', 'Section', masterValuesMap.Sections, 'SEC');
  parseDedicatedMasterTab('Periods', 'Period', masterValuesMap.Periods, 'PD');

  // Legacy Settings tab fallback/merge (never duplicates values already in dedicated tabs)
  const stTable = resolveTabTable(stVals, TAB_HEADERS.Settings, [
    'Setting_ID',
    'SettingID',
    'Category',
    'Value',
  ]);
  for (let i = stTable.startIndex; i < stVals.length; i++) {
    const row = stVals[i] || [];
    const value = stTable.get(row, 'Value');
    if (!value) continue;
    const rawCat = stTable.get(row, 'Category');
    const category = (
      rawCat === 'Section' || rawCat === 'Period' ? rawCat : 'Department'
    ) as SettingCategory;
    const key = `${category}::${value.toLowerCase()}`;
    if (seenKey.has(key)) continue;
    seenKey.add(key);
    settings.push({
      settingId: stTable.get(row, 'Setting_ID', 'SettingID', 'ID') || `SET-ROW-${i + 1}`,
      category,
      value,
      status: stTable.get(row, 'Status').toLowerCase() === 'inactive' ? 'Inactive' : 'Active',
      rowNumber: i + 1,
      sourceTab: 'Settings',
      singleColumn: false,
    });
  }

  const schemaHealth = {
    teachersNeedsHeaderInsert: tVals.length > 0 && !tTable.hasHeader,
    leaveRecordsNeedsHeaderInsert: lVals.length > 0 && !lTable.hasHeader,
    substitutionRecordsNeedsHeaderInsert: sVals.length > 0 && !sTable.hasHeader,
    teachersEmpty: tVals.length === 0,
    leaveRecordsEmpty: lVals.length === 0,
    substitutionRecordsEmpty: sVals.length === 0,
    settingsEmpty: stVals.length === 0 && missingMasterTabs.length === MASTER_SHEET_TABS.length,
    missingMasterTabs,
  };

  return {
    meta: { ...meta, lastSyncedAt: new Date().toISOString() },
    teachers,
    leaves,
    substitutions,
    settings,
    schemaHealth,
  };
}

export function buildDashboardSummary(
  dataset: SheetDataset,
  includeInactive = false
): DashboardSummary {
  const leaveTotals = new Map<string, number>();
  const coTotals = new Map<string, number>();
  const inChargeTotals = new Map<string, number>();

  for (const l of dataset.leaves) {
    leaveTotals.set(l.teacherId, (leaveTotals.get(l.teacherId) || 0) + LEAVE_WEIGHTS[l.leaveType]);
  }
  for (const s of dataset.substitutions) {
    if (s.givenBy === 'Co-Teacher') {
      coTotals.set(s.teacherId, (coTotals.get(s.teacherId) || 0) + 1);
    } else {
      inChargeTotals.set(s.teacherId, (inChargeTotals.get(s.teacherId) || 0) + 1);
    }
  }

  const allRows: TeacherDashboardRow[] = dataset.teachers.map((t) => {
    const leave = leaveTotals.get(t.teacherId) || 0;
    const coTeacherSubstitutions = coTotals.get(t.teacherId) || 0;
    const inChargeSubstitutions = inChargeTotals.get(t.teacherId) || 0;
    return {
      teacherId: t.teacherId,
      teacherName: t.teacherName,
      department: t.department,
      status: t.status,
      leave,
      coTeacherSubstitutions,
      inChargeSubstitutions,
      substitutionBalance: leave - (coTeacherSubstitutions + inChargeSubstitutions),
    };
  });

  const rows = includeInactive
    ? allRows
    : allRows.filter(
        (r) =>
          r.status === 'Active' ||
          r.leave > 0 ||
          r.coTeacherSubstitutions > 0 ||
          r.inChargeSubstitutions > 0
      );

  const activeTeachers = allRows.filter((r) => r.status === 'Active').length;
  const totalLeave = allRows.reduce((s, r) => s + r.leave, 0);
  const totalCoTeacher = allRows.reduce((s, r) => s + r.coTeacherSubstitutions, 0);
  const totalInCharge = allRows.reduce((s, r) => s + r.inChargeSubstitutions, 0);

  return {
    rows,
    totals: {
      activeTeachers,
      totalLeave,
      totalCoTeacher,
      totalInCharge,
      netBalance: totalLeave - (totalCoTeacher + totalInCharge),
    },
    lastUpdatedAt: dataset.meta.lastSyncedAt || new Date().toISOString(),
  };
}

export function buildSettingsConfig(dataset: SheetDataset): SettingsConfig {
  return {
    departments: dataset.settings.filter((s) => s.category === 'Department'),
    sections: dataset.settings.filter((s) => s.category === 'Section'),
    periods: dataset.settings.filter((s) => s.category === 'Period'),
    grades: GRADES,
    leaveWeights: LEAVE_WEIGHTS,
    sources: SUBSTITUTION_SOURCES,
  };
}

// ---------- Sheet Write Helpers ----------

async function ensureHeaderRowOnEmptyTab(
  spreadsheetId: string,
  tab: RequiredSheetTab
): Promise<void> {
  const range = encodeURIComponent(`'${tab}'!A1:A1`);
  const data = await googleFetch<{ values?: string[][] }>(
    `${SHEETS_API}/${encodeURIComponent(spreadsheetId)}/values/${range}`
  );
  if (!data.values || data.values.length === 0 || !String(data.values[0]?.[0] ?? '').trim()) {
    await updateRow(spreadsheetId, tab, 1, TAB_HEADERS[tab]);
  }
}

async function appendRows(
  spreadsheetId: string,
  tab: RequiredSheetTab | MasterSheetTab,
  rows: Array<Array<string | number>>
): Promise<void> {
  const range = encodeURIComponent(`'${tab}'!A1`);
  await googleFetch(
    `${SHEETS_API}/${encodeURIComponent(spreadsheetId)}/values/${range}:append?valueInputOption=USER_ENTERED&insertDataOption=INSERT_ROWS`,
    {
      method: 'POST',
      body: JSON.stringify({ values: rows }),
    }
  );
}

async function updateRow(
  spreadsheetId: string,
  tab: RequiredSheetTab | MasterSheetTab,
  rowNumber: number,
  values: Array<string | number>
): Promise<void> {
  const endCol = String.fromCharCode(64 + values.length);
  const range = encodeURIComponent(`'${tab}'!A${rowNumber}:${endCol}${rowNumber}`);
  await googleFetch(
    `${SHEETS_API}/${encodeURIComponent(spreadsheetId)}/values/${range}?valueInputOption=USER_ENTERED`,
    {
      method: 'PUT',
      body: JSON.stringify({ values: [values] }),
    }
  );
}

async function deleteSheetRow(
  spreadsheetId: string,
  sheetId: number,
  rowNumber: number
): Promise<void> {
  await googleFetch(`${SHEETS_API}/${encodeURIComponent(spreadsheetId)}:batchUpdate`, {
    method: 'POST',
    body: JSON.stringify({
      requests: [
        {
          deleteDimension: {
            range: {
              sheetId,
              dimension: 'ROWS',
              startIndex: rowNumber - 1,
              endIndex: rowNumber,
            },
          },
        },
      ],
    }),
  });
}

// Protect spreadsheet cells against accidental formula evaluation
function safeSheetText(value: string): string {
  const s = String(value ?? '').trim();
  if (/^[=+\-@\t\r]/.test(s)) return `'${s}`;
  return s;
}

export async function addTeacherToSheet(
  spreadsheetId: string,
  input: { teacherId: string; teacherName: string; department: string }
): Promise<void> {
  const ts = new Date().toISOString();
  await appendRows(spreadsheetId, 'Teachers', [
    [
      safeSheetText(input.teacherId),
      safeSheetText(input.teacherName),
      safeSheetText(input.department),
      'Active',
      ts,
      ts,
    ],
  ]);
}

export async function appendTeachersBatchToSheet(
  spreadsheetId: string,
  teachers: Array<{ teacherId: string; teacherName: string; department: string }>
): Promise<void> {
  if (teachers.length === 0) return;
  const ts = new Date().toISOString();
  await appendRows(
    spreadsheetId,
    'Teachers',
    teachers.map((t) => [
      safeSheetText(t.teacherId),
      safeSheetText(t.teacherName),
      safeSheetText(t.department),
      'Active',
      ts,
      ts,
    ])
  );
}

export async function updateTeacherInSheet(
  spreadsheetId: string,
  teacher: TeacherRecord,
  updates: { teacherName: string; department: string; status: RecordStatus }
): Promise<void> {
  if (!teacher.rowNumber) throw new Error('Missing row reference for teacher.');
  const ts = new Date().toISOString();
  await updateRow(spreadsheetId, 'Teachers', teacher.rowNumber, [
    safeSheetText(teacher.teacherId),
    safeSheetText(updates.teacherName),
    safeSheetText(updates.department),
    updates.status,
    teacher.createdAt || ts,
    ts,
  ]);
}

export async function addLeaveToSheet(
  spreadsheetId: string,
  input: { teacherId: string; leaveDate: string; leaveType: LeaveType; reason: string }
): Promise<{ leaveId: string; leaveCount: number }> {
  await ensureHeaderRowOnEmptyTab(spreadsheetId, 'Leave_Records');
  const ts = new Date().toISOString();
  const leaveId = makeId('LV');
  const leaveCount = LEAVE_WEIGHTS[input.leaveType];
  await appendRows(spreadsheetId, 'Leave_Records', [
    [
      leaveId,
      safeSheetText(input.teacherId),
      input.leaveDate,
      input.leaveType,
      safeSheetText(input.reason),
      leaveCount,
      ts,
      ts,
    ],
  ]);
  return { leaveId, leaveCount };
}

export async function updateLeaveInSheet(
  spreadsheetId: string,
  leave: LeaveRecord,
  updates: { leaveDate: string; leaveType: LeaveType; reason: string }
): Promise<void> {
  if (!leave.rowNumber) throw new Error('Missing row reference for leave record.');
  const ts = new Date().toISOString();
  await updateRow(spreadsheetId, 'Leave_Records', leave.rowNumber, [
    leave.leaveId,
    safeSheetText(leave.teacherId),
    updates.leaveDate,
    updates.leaveType,
    safeSheetText(updates.reason),
    LEAVE_WEIGHTS[updates.leaveType],
    leave.createdAt || ts,
    ts,
  ]);
}

export async function deleteLeaveFromSheet(
  meta: LinkedSheetMeta,
  leave: LeaveRecord
): Promise<void> {
  const sheetId = meta.tabSheetIds['Leave_Records'];
  if (typeof sheetId !== 'number' || !leave.rowNumber) {
    throw new Error('Missing sheet ID or row number.');
  }
  await deleteSheetRow(meta.spreadsheetId, sheetId, leave.rowNumber);
}

export async function addSubstitutionToSheet(
  spreadsheetId: string,
  input: {
    teacherId: string;
    date: string;
    grade: string;
    section: string;
    period: string;
    givenBy: SubstitutionSource;
    coTeacherName: string;
  }
): Promise<{ substitutionId: string }> {
  await ensureHeaderRowOnEmptyTab(spreadsheetId, 'Substitution_Records');
  const ts = new Date().toISOString();
  const substitutionId = makeId('SB');
  const coName = input.givenBy === 'Co-Teacher' ? safeSheetText(input.coTeacherName) : '';
  await appendRows(spreadsheetId, 'Substitution_Records', [
    [
      substitutionId,
      safeSheetText(input.teacherId),
      input.date,
      input.grade,
      input.section,
      input.period,
      input.givenBy,
      coName,
      ts,
      ts,
    ],
  ]);
  return { substitutionId };
}

export async function updateSubstitutionInSheet(
  spreadsheetId: string,
  sub: SubstitutionRecord,
  updates: {
    date: string;
    grade: string;
    section: string;
    period: string;
    givenBy: SubstitutionSource;
    coTeacherName: string;
  }
): Promise<void> {
  if (!sub.rowNumber) throw new Error('Missing row reference for substitution record.');
  const ts = new Date().toISOString();
  const coName = updates.givenBy === 'Co-Teacher' ? safeSheetText(updates.coTeacherName) : '';
  await updateRow(spreadsheetId, 'Substitution_Records', sub.rowNumber, [
    sub.substitutionId,
    safeSheetText(sub.teacherId),
    updates.date,
    updates.grade,
    updates.section,
    updates.period,
    updates.givenBy,
    coName,
    sub.createdAt || ts,
    ts,
  ]);
}

export async function deleteSubstitutionFromSheet(
  meta: LinkedSheetMeta,
  sub: SubstitutionRecord
): Promise<void> {
  const sheetId = meta.tabSheetIds['Substitution_Records'];
  if (typeof sheetId !== 'number' || !sub.rowNumber) {
    throw new Error('Missing sheet ID or row number.');
  }
  await deleteSheetRow(meta.spreadsheetId, sheetId, sub.rowNumber);
}

export async function addSettingToSheet(
  meta: LinkedSheetMeta,
  category: SettingCategory,
  value: string
): Promise<MasterSheetTab | 'Settings'> {
  const dedicatedTab = CATEGORY_TO_TAB[category];
  if (meta.existingTabs.includes(dedicatedTab)) {
    const prefix = category === 'Department' ? 'DEP' : category === 'Section' ? 'SEC' : 'PD';
    await appendRows(meta.spreadsheetId, dedicatedTab, [
      [makeId(prefix), safeSheetText(value), 'Active'],
    ]);
    return dedicatedTab;
  }
  await appendRows(meta.spreadsheetId, 'Settings', [
    [makeId('SET'), category, safeSheetText(value), 'Active'],
  ]);
  return 'Settings';
}

export async function updateSettingInSheet(
  meta: LinkedSheetMeta,
  item: SettingItem,
  status: RecordStatus
): Promise<void> {
  if (!item.rowNumber) throw new Error('Missing row reference for setting.');
  const targetTab = item.sourceTab || CATEGORY_TO_TAB[item.category];
  if (targetTab !== 'Settings' && meta.existingTabs.includes(targetTab)) {
    if (item.singleColumn) {
      await updateRow(meta.spreadsheetId, targetTab, item.rowNumber, [
        safeSheetText(item.value),
        status,
      ]);
    } else {
      await updateRow(meta.spreadsheetId, targetTab, item.rowNumber, [
        item.settingId,
        safeSheetText(item.value),
        status,
      ]);
    }
    return;
  }
  await updateRow(meta.spreadsheetId, 'Settings', item.rowNumber, [
    item.settingId,
    item.category,
    safeSheetText(item.value),
    status,
  ]);
}
