import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import type { PinnedSheetConfig } from '../shared/types.ts';

const DATA_DIR = path.resolve(process.cwd(), 'data');
const CONFIG_FILE = path.resolve(DATA_DIR, 'sheet_config.json');

const SPREADSHEET_ID_RE = /^[a-zA-Z0-9-_]{20,120}$/;

function assertConfinedPath(targetPath: string, baseDir: string): string {
  const resolved = path.resolve(targetPath);
  const resolvedBase = path.resolve(baseDir);
  if (!resolved.startsWith(resolvedBase + path.sep) && resolved !== resolvedBase) {
    throw new Error('Resolved path escapes base directory');
  }
  return resolved;
}

export function extractSpreadsheetIdServer(input: string): string | null {
  const trimmed = String(input || '').trim();
  if (!trimmed) return null;
  const match = trimmed.match(/\/spreadsheets\/d\/([a-zA-Z0-9-_]+)/);
  if (match?.[1] && SPREADSHEET_ID_RE.test(match[1])) return match[1];
  if (SPREADSHEET_ID_RE.test(trimmed)) return trimmed;
  return null;
}

function readStoredConfig(): {
  spreadsheetId: string;
  title: string | null;
  url: string | null;
  pinnedAt: string | null;
} | null {
  try {
    const safePath = assertConfinedPath(CONFIG_FILE, DATA_DIR);
    if (!fs.existsSync(safePath)) return null;
    const raw = fs.readFileSync(safePath, 'utf8');
    const parsed = JSON.parse(raw) as {
      spreadsheetId?: unknown;
      title?: unknown;
      url?: unknown;
      pinnedAt?: unknown;
    };
    const id = typeof parsed.spreadsheetId === 'string' ? extractSpreadsheetIdServer(parsed.spreadsheetId) : null;
    if (!id) return null;
    const url =
      typeof parsed.url === 'string' && parsed.url.startsWith('https://docs.google.com/spreadsheets/')
        ? parsed.url
        : `https://docs.google.com/spreadsheets/d/${id}/edit`;
    return {
      spreadsheetId: id,
      title: typeof parsed.title === 'string' && parsed.title.trim() ? parsed.title.trim() : null,
      url,
      pinnedAt: typeof parsed.pinnedAt === 'string' ? parsed.pinnedAt : null,
    };
  } catch {
    return null;
  }
}

export function getPinnedSheetConfig(): PinnedSheetConfig {
  const stored = readStoredConfig();
  const envRaw = process.env.GOOGLE_SHEET_ID || '';
  const envId = extractSpreadsheetIdServer(envRaw);
  if (envId) {
    const matchedTitle = stored?.spreadsheetId === envId ? stored.title : null;
    const matchedPinnedAt = stored?.spreadsheetId === envId ? stored.pinnedAt : null;
    return {
      pinned: true,
      spreadsheetId: envId,
      title: matchedTitle,
      url: `https://docs.google.com/spreadsheets/d/${envId}/edit`,
      pinnedAt: matchedPinnedAt,
      lockedByEnv: true,
    };
  }

  if (stored) {
    return {
      pinned: true,
      spreadsheetId: stored.spreadsheetId,
      title: stored.title,
      url: stored.url,
      pinnedAt: stored.pinnedAt,
      lockedByEnv: false,
    };
  }

  return {
    pinned: false,
    spreadsheetId: null,
    title: null,
    url: null,
    pinnedAt: null,
    lockedByEnv: false,
  };
}

export function savePinnedSheetConfig(input: {
  spreadsheetId: string;
  title?: string | null;
}): PinnedSheetConfig {
  const id = extractSpreadsheetIdServer(input.spreadsheetId);
  if (!id) {
    throw new Error('Invalid Google Spreadsheet ID or link.');
  }
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  const safePath = assertConfinedPath(CONFIG_FILE, DATA_DIR);
  const tmpPath = assertConfinedPath(
    `${CONFIG_FILE}.${crypto.randomBytes(6).toString('hex')}.tmp`,
    DATA_DIR
  );
  const record = {
    spreadsheetId: id,
    title:
      typeof input.title === 'string' && input.title.trim()
        ? input.title.trim().slice(0, 140)
        : null,
    url: `https://docs.google.com/spreadsheets/d/${id}/edit`,
    pinnedAt: new Date().toISOString(),
  };
  fs.writeFileSync(tmpPath, JSON.stringify(record, null, 2), { encoding: 'utf8', mode: 0o600 });
  fs.renameSync(tmpPath, safePath);
  return {
    pinned: true,
    ...record,
    lockedByEnv: false,
  };
}
