import type {
  AuthStatusResponse,
  ParsedTeacherUploadRow,
  PinnedSheetConfig,
} from '../../shared/types';

// Timetable In-charge admin bearer token lives strictly in JS memory
let adminToken: string | null = null;

export function setAdminToken(token: string | null): void {
  adminToken = token;
}

export function getAdminToken(): string | null {
  return adminToken;
}

export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

async function requestJson<T>(url: string, options: RequestInit = {}): Promise<T> {
  const headers = new Headers(options.headers || {});
  if (adminToken) {
    headers.set('Authorization', `Bearer ${adminToken}`);
  }
  if (options.body && !(options.body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  const res = await fetch(url, { ...options, headers });
  const text = await res.text();
  let data: Record<string, unknown> = {};
  if (text) {
    try {
      data = JSON.parse(text) as Record<string, unknown>;
    } catch {
      data = {};
    }
  }
  if (!res.ok) {
    const errMsg = typeof data.error === 'string' ? data.error : `Request failed (${res.status})`;
    throw new ApiError(errMsg, res.status);
  }
  return data as T;
}

export const api = {
  authStatus: () => requestJson<AuthStatusResponse>('/api/auth/status'),
  setupAdmin: (username: string, password: string) =>
    requestJson<{ token: string; username: string; expiresAt: string }>('/api/auth/setup', {
      method: 'POST',
      body: JSON.stringify({ username, password }),
    }),
  loginAdmin: (username: string, password: string) =>
    requestJson<{ token: string; username: string; expiresAt: string }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username, password }),
    }),
  logoutAdmin: async () => {
    await requestJson<{ ok: boolean }>('/api/auth/logout', { method: 'POST' });
    adminToken = null;
  },

  getSheetConfig: () => requestJson<PinnedSheetConfig>('/api/sheet-config'),
  pinSheetConfig: (spreadsheetId: string, title?: string | null) =>
    requestJson<PinnedSheetConfig>('/api/sheet-config', {
      method: 'POST',
      body: JSON.stringify({ spreadsheetId, title: title ?? null }),
    }),

  downloadTeacherTemplate: async () => {
    const headers = new Headers();
    if (adminToken) headers.set('Authorization', `Bearer ${adminToken}`);
    const res = await fetch('/api/template/teachers', { headers });
    if (!res.ok) throw new ApiError('Failed to download template.', res.status);
    const blob = await res.blob();
    const link = document.createElement('a');
    const url = URL.createObjectURL(blob);
    link.href = url;
    link.download = 'teacher-import-template.xlsx';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setTimeout(() => URL.revokeObjectURL(url), 1500);
  },

  parseTeacherUpload: (file: File) => {
    const formData = new FormData();
    formData.append('file', file);
    return requestJson<{ rows: ParsedTeacherUploadRow[] }>('/api/parse/teachers', {
      method: 'POST',
      body: formData,
    });
  },
};
