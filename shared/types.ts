export type RecordStatus = 'Active' | 'Inactive';

export type LeaveType = 'Short Leave' | 'Half Day Leave' | 'Full Day Leave';

export type SubstitutionSource = 'Co-Teacher' | 'Timetable In-charge';

export type SettingCategory = 'Department' | 'Section' | 'Period';

export const LEAVE_WEIGHTS: Record<LeaveType, number> = {
  'Short Leave': 1,
  'Half Day Leave': 3,
  'Full Day Leave': 6,
};

export const GRADES: string[] = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '10', '11', '12'];

export const SUBSTITUTION_SOURCES: SubstitutionSource[] = [
  'Co-Teacher',
  'Timetable In-charge',
];

export const LEAVE_TYPES: LeaveType[] = [
  'Short Leave',
  'Half Day Leave',
  'Full Day Leave',
];

export const REQUIRED_SHEET_TABS = [
  'Teachers',
  'Leave_Records',
  'Substitution_Records',
  'Settings',
] as const;

export const MASTER_SHEET_TABS = ['Departments', 'Sections', 'Periods'] as const;

export type MasterSheetTab = (typeof MASTER_SHEET_TABS)[number];

export type RequiredSheetTab = (typeof REQUIRED_SHEET_TABS)[number];

export interface TeacherRecord {
  teacherId: string;
  teacherName: string;
  department: string;
  status: RecordStatus;
  createdAt: string;
  updatedAt: string;
  rowNumber?: number; // 1-based row index inside Google Sheet
}

export interface LeaveRecord {
  leaveId: string;
  teacherId: string;
  teacherName?: string;
  department?: string;
  leaveDate: string; // YYYY-MM-DD
  leaveType: LeaveType;
  leaveCount: number;
  reason?: string; // Strictly omitted from teacher view & teacher exports
  createdAt: string;
  updatedAt: string;
  rowNumber?: number;
}

export interface SubstitutionRecord {
  substitutionId: string;
  teacherId: string;
  teacherName?: string;
  department?: string;
  date: string; // YYYY-MM-DD
  grade: string;
  section: string;
  period: string;
  givenBy: SubstitutionSource;
  coTeacherName?: string;
  createdAt: string;
  updatedAt: string;
  rowNumber?: number;
}

export interface SettingItem {
  settingId: string;
  category: SettingCategory;
  value: string;
  status: RecordStatus;
  rowNumber?: number;
  sourceTab?: MasterSheetTab | 'Settings';
  singleColumn?: boolean;
}

export interface SettingsConfig {
  departments: SettingItem[];
  sections: SettingItem[];
  periods: SettingItem[];
  grades: string[];
  leaveWeights: Record<LeaveType, number>;
  sources: SubstitutionSource[];
}

export interface TeacherDashboardRow {
  teacherId: string;
  teacherName: string;
  department: string;
  status: RecordStatus;
  leave: number;
  coTeacherSubstitutions: number;
  inChargeSubstitutions: number;
  substitutionBalance: number;
}

export interface DashboardSummary {
  rows: TeacherDashboardRow[];
  totals: {
    activeTeachers: number;
    totalLeave: number;
    totalCoTeacher: number;
    totalInCharge: number;
    netBalance: number;
  };
  lastUpdatedAt: string;
}

export interface AuthStatusResponse {
  authenticated: boolean;
  username: string | null;
  setupRequired: boolean;
  envConfigured: boolean;
  expiresAt: string | null;
}

export interface ImportRowFeedback {
  rowNumber: number;
  teacherId: string;
  teacherName: string;
  department: string;
  outcome: 'added' | 'duplicate' | 'error';
  message: string;
}

export interface TeacherImportResponse {
  totalRows: number;
  added: number;
  duplicates: number;
  errors: number;
  details: ImportRowFeedback[];
}

export interface ParsedTeacherUploadRow {
  rowNumber: number;
  teacherId: string;
  teacherName: string;
  department: string;
}

export interface WarningFlag {
  code: string;
  message: string;
  existingIds: string[];
}

export interface LinkedSheetMeta {
  spreadsheetId: string;
  title: string;
  url: string;
  existingTabs: string[];
  missingTabs: RequiredSheetTab[];
  tabSheetIds: Record<string, number>;
  lastSyncedAt: string | null;
}

export interface SheetSchemaHealth {
  teachersNeedsHeaderInsert: boolean;
  leaveRecordsNeedsHeaderInsert: boolean;
  substitutionRecordsNeedsHeaderInsert: boolean;
  teachersEmpty: boolean;
  leaveRecordsEmpty: boolean;
  substitutionRecordsEmpty: boolean;
  settingsEmpty: boolean;
  missingMasterTabs: MasterSheetTab[];
}

export interface SheetDataset {
  meta: LinkedSheetMeta;
  teachers: TeacherRecord[];
  leaves: Array<LeaveRecord & { reason: string }>;
  substitutions: Array<SubstitutionRecord & { coTeacherName: string }>;
  settings: SettingItem[];
  schemaHealth?: SheetSchemaHealth;
}

export interface PinnedSheetConfig {
  pinned: boolean;
  spreadsheetId: string | null;
  title: string | null;
  url: string | null;
  pinnedAt: string | null;
  lockedByEnv: boolean;
}

