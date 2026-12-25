import 'dotenv/config';
import ExcelJS from 'exceljs';
import express, { type Request, type Response } from 'express';
import fs from 'fs';
import multer from 'multer';
import path from 'path';
import { createServer as createViteServer } from 'vite';
import {
  extractBearerToken,
  getOptionalAdminSession,
  getRateLimitStatus,
  isEnvConfigured,
  isSetupRequired,
  issueAdminToken,
  recordAuthAttempt,
  requireAdmin,
  revokeAdminToken,
  setupInitialAdmin,
  verifyAdminCredentials,
} from './server/auth.ts';
import {
  extractSpreadsheetIdServer,
  getPinnedSheetConfig,
  savePinnedSheetConfig,
} from './server/sheetConfig.ts';
import type { ParsedTeacherUploadRow } from './shared/types.ts';

const PORT = Number(process.env.PORT || 3000);
const isProduction = process.env.NODE_ENV === 'production';

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 },
});

function getClientIp(req: Request): string {
  const forwarded = req.headers['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.length > 0) {
    return forwarded.split(',')[0].trim();
  }
  return req.socket.remoteAddress || 'unknown';
}

function safeExportString(value: string | number): string | number {
  if (typeof value === 'number') return value;
  const s = String(value ?? '');
  if (/^[=+\-@\t\r]/.test(s)) return `'${s}`;
  return s;
}

function sanitizeCell(raw: unknown): string {
  if (raw === null || raw === undefined) return '';
  if (raw instanceof Date) return raw.toISOString().slice(0, 10);
  if (typeof raw === 'object') {
    const obj = raw as { text?: unknown; result?: unknown; richText?: Array<{ text: string }> };
    if (Array.isArray(obj.richText)) return obj.richText.map((r) => r.text).join('').trim();
    if (obj.result !== undefined) return String(obj.result).trim();
    if (obj.text !== undefined) return String(obj.text).trim();
  }
  return String(raw).trim();
}

function parseCsvText(csvText: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;
  const text = csvText.replace(/^\uFEFF/, '');
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    const next = text[i + 1];
    if (inQuotes) {
      if (ch === '"' && next === '"') {
        field += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field.trim());
      field = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && next === '\n') i++;
      row.push(field.trim());
      if (row.some((c) => c.length > 0)) rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }
  row.push(field.trim());
  if (row.some((c) => c.length > 0)) rows.push(row);
  return rows;
}

async function buildStyledXlsxBuffer(
  sheetTitle: string,
  headers: string[],
  rows: Array<Array<string | number>>,
  numericColIndices: number[] = []
): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'School Substitution Tracker';
  wb.created = new Date();
  const safeName = sheetTitle.replace(/[\\/?*[\]:]/g, ' ').trim().slice(0, 31) || 'Report';
  const ws = wb.addWorksheet(safeName, { views: [{ state: 'frozen', ySplit: 1 }] });

  const headerRow = ws.addRow(headers);
  headerRow.font = { bold: true, color: { argb: 'FFFFFFFF' }, name: 'Calibri', size: 11 };
  headerRow.fill = {
    type: 'pattern',
    pattern: 'solid',
    fgColor: { argb: 'FF0F4C5C' },
  };
  headerRow.alignment = { vertical: 'middle', horizontal: 'left' };
  headerRow.height = 24;

  rows.forEach((rowVals, idx) => {
    const cleanVals = rowVals.map((v) => safeExportString(v));
    const row = ws.addRow(cleanVals);
    row.font = { name: 'Calibri', size: 10.5, color: { argb: 'FF0F172A' } };
    if (idx % 2 === 1) {
      row.fill = {
        type: 'pattern',
        pattern: 'solid',
        fgColor: { argb: 'FFF8FAFC' },
      };
    }
    row.eachCell((cell, colNumber) => {
      cell.alignment = {
        horizontal: numericColIndices.includes(colNumber - 1) ? 'right' : 'left',
        vertical: 'middle',
      };
      cell.border = { bottom: { style: 'thin', color: { argb: 'FFE2E8F0' } } };
    });
  });

  ws.columns.forEach((column, colIdx) => {
    const headerLen = headers[colIdx]?.length || 10;
    let maxLen = headerLen + 3;
    rows.slice(0, 200).forEach((r) => {
      const val = r[colIdx];
      const len = val === undefined || val === null ? 0 : String(val).length;
      if (len + 3 > maxLen) maxLen = len + 3;
    });
    column.width = Math.min(Math.max(maxLen, 12), 44);
  });

  const arrayBuffer = await wb.xlsx.writeBuffer();
  return Buffer.from(arrayBuffer);
}

async function startServer(): Promise<void> {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '5mb' }));

  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });

  // =========================================================================
  // Timetable In-charge Admin Authentication (server-verified bearer tokens)
  // =========================================================================

  app.get('/api/auth/status', (req: Request, res: Response) => {
    const session = getOptionalAdminSession(req);
    res.json({
      authenticated: Boolean(session),
      username: session ? session.sub : null,
      setupRequired: isSetupRequired(),
      envConfigured: isEnvConfigured(),
      expiresAt: session ? new Date(session.exp).toISOString() : null,
    });
  });

  app.post('/api/auth/setup', (req: Request, res: Response) => {
    const ip = getClientIp(req);
    const limit = getRateLimitStatus(ip);
    if (!limit.allowed) {
      res.status(429).json({
        error: `Too many attempts. Please try again in ${limit.retryAfterSec} seconds.`,
      });
      return;
    }
    const username = typeof req.body?.username === 'string' ? req.body.username : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    const result = setupInitialAdmin(username, password);
    if (!result.ok) {
      recordAuthAttempt(ip, false);
      res.status(400).json({ error: result.error });
      return;
    }
    recordAuthAttempt(ip, true);
    const { token, expiresAt } = issueAdminToken(username);
    res.status(201).json({ token, username: username.trim(), expiresAt });
  });

  app.post('/api/auth/login', (req: Request, res: Response) => {
    const ip = getClientIp(req);
    const limit = getRateLimitStatus(ip);
    if (!limit.allowed) {
      res.status(429).json({
        error: `Too many failed sign-in attempts. Wait ${limit.retryAfterSec} seconds before retrying.`,
      });
      return;
    }
    if (isSetupRequired()) {
      res.status(400).json({
        error: 'Initial admin password has not been set yet.',
      });
      return;
    }
    const username = typeof req.body?.username === 'string' ? req.body.username : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    if (!verifyAdminCredentials(username, password)) {
      recordAuthAttempt(ip, false);
      res.status(401).json({ error: 'Invalid admin username or password.' });
      return;
    }
    recordAuthAttempt(ip, true);
    const { token, expiresAt } = issueAdminToken(username);
    res.json({ token, username: username.trim(), expiresAt });
  });

  app.post('/api/auth/logout', (req: Request, res: Response) => {
    revokeAdminToken(extractBearerToken(req));
    res.json({ ok: true });
  });

  // =========================================================================
  // Permanent Google Sheet Database Pointer (ID/link only — zero row data)
  // =========================================================================

  app.get('/api/sheet-config', (_req: Request, res: Response) => {
    res.json(getPinnedSheetConfig());
  });

  app.post('/api/sheet-config', (req: Request, res: Response) => {
    const current = getPinnedSheetConfig();
    if (current.lockedByEnv) {
      res.status(403).json({
        error: 'The permanent Google Sheet is locked by the GOOGLE_SHEET_ID environment variable.',
      });
      return;
    }

    const rawInput =
      typeof req.body?.spreadsheetId === 'string'
        ? req.body.spreadsheetId
        : typeof req.body?.url === 'string'
        ? req.body.url
        : '';
    const id = extractSpreadsheetIdServer(rawInput);
    if (!id) {
      res.status(400).json({ error: 'Please provide a valid Google Sheet link or Spreadsheet ID.' });
      return;
    }

    // If a different sheet is already pinned, require Timetable In-charge Admin auth to replace it
    if (current.pinned && current.spreadsheetId !== id) {
      const session = getOptionalAdminSession(req);
      if (!session) {
        res.status(401).json({
          error: 'Administrator sign-in is required to change the permanent database sheet.',
        });
        return;
      }
    }

    try {
      const title = typeof req.body?.title === 'string' ? req.body.title : null;
      const saved = savePinnedSheetConfig({ spreadsheetId: id, title });
      res.json(saved);
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed to save permanent sheet link.',
      });
    }
  });

  // =========================================================================
  // Stateless Utility Endpoints (no local data storage!)
  // =========================================================================

  // Generates a styled .xlsx download from rows already loaded from Google Sheets
  app.post('/api/export/xlsx', async (req: Request, res: Response) => {
    try {
      const sheetTitle = typeof req.body?.sheetTitle === 'string' ? req.body.sheetTitle : 'Report';
      const filename =
        typeof req.body?.filename === 'string'
          ? req.body.filename.replace(/[^a-zA-Z0-9._-]/g, '-').slice(0, 80)
          : 'report.xlsx';
      const headers = Array.isArray(req.body?.headers)
        ? req.body.headers.map((h: unknown) => String(h ?? ''))
        : [];
      const rows = Array.isArray(req.body?.rows)
        ? req.body.rows.map((r: unknown) =>
            Array.isArray(r) ? r.map((c) => (typeof c === 'number' ? c : String(c ?? ''))) : []
          )
        : [];
      const numericCols = Array.isArray(req.body?.numericCols)
        ? req.body.numericCols.filter((n: unknown) => typeof n === 'number')
        : [];

      if (headers.length === 0) {
        res.status(400).json({ error: 'Export headers are required.' });
        return;
      }

      const buffer = await buildStyledXlsxBuffer(sheetTitle, headers, rows, numericCols);
      res.setHeader(
        'Content-Type',
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
      );
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="${filename.endsWith('.xlsx') ? filename : `${filename}.xlsx`}"`
      );
      res.send(buffer);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to build Excel file.' });
    }
  });

  // Download blank teacher import template (stateless)
  app.get('/api/template/teachers', requireAdmin, async (_req: Request, res: Response) => {
    try {
      const headers = ['Teacher_ID', 'Teacher_Name', 'Department'];
      const sample = [
        ['T-201', 'Sample Teacher One', 'Maths'],
        ['T-202', 'Sample Teacher Two', 'Science'],
      ];
      const buffer = await buildStyledXlsxBuffer('Teachers_Template', headers, sample);
      res.setHeader(
        'Content-Type',
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
      );
      res.setHeader('Content-Disposition', 'attachment; filename="teacher-import-template.xlsx"');
      res.send(buffer);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to generate template.' });
    }
  });

  // Stateless Excel/CSV upload parser — returns parsed rows so frontend writes directly to Google Sheets
  app.post(
    '/api/parse/teachers',
    requireAdmin,
    upload.single('file'),
    async (req: Request, res: Response) => {
      try {
        if (!req.file) {
          res.status(400).json({ error: 'Please select an .xlsx or .csv file.' });
          return;
        }
        const lower = req.file.originalname.toLowerCase();
        let rawRows: string[][] = [];

        if (lower.endsWith('.csv')) {
          rawRows = parseCsvText(req.file.buffer.toString('utf8'));
        } else if (lower.endsWith('.xlsx')) {
          const wb = new ExcelJS.Workbook();
          await wb.xlsx.load(req.file.buffer as unknown as ArrayBuffer);
          const ws = wb.worksheets[0];
          if (!ws) {
            res.status(400).json({ error: 'Uploaded workbook has no worksheets.' });
            return;
          }
          ws.eachRow({ includeEmpty: false }, (row) => {
            const vals: string[] = [];
            for (let i = 1; i <= Math.max(row.cellCount, 4); i++) {
              vals.push(sanitizeCell(row.getCell(i).value));
            }
            if (vals.some((v) => v.length > 0)) rawRows.push(vals);
          });
        } else {
          res.status(400).json({ error: 'Only .xlsx and .csv files are supported.' });
          return;
        }

        if (rawRows.length === 0) {
          res.json({ rows: [] });
          return;
        }

        const firstRowLower = rawRows[0].map((c) => c.toLowerCase().replace(/[^a-z]/g, ''));
        let idCol = firstRowLower.findIndex((c) => c === 'teacherid' || c === 'id');
        let nameCol = firstRowLower.findIndex((c) => c === 'teachername' || c === 'name');
        let deptCol = firstRowLower.findIndex((c) => c === 'department' || c === 'dept');
        const hasHeader = idCol !== -1 || nameCol !== -1;

        if (!hasHeader) {
          idCol = 0;
          nameCol = 1;
          deptCol = 2;
        } else {
          if (idCol === -1) idCol = 0;
          if (nameCol === -1) nameCol = 1;
          if (deptCol === -1) deptCol = 2;
        }

        const dataRows = hasHeader ? rawRows.slice(1) : rawRows;
        const rows: ParsedTeacherUploadRow[] = dataRows.map((cols, idx) => ({
          rowNumber: hasHeader ? idx + 2 : idx + 1,
          teacherId: (cols[idCol] || '').trim(),
          teacherName: (cols[nameCol] || '').trim(),
          department: (cols[deptCol] || '').trim(),
        }));

        res.json({ rows });
      } catch (err) {
        res.status(400).json({
          error: err instanceof Error ? err.message : 'Failed to parse uploaded file.',
        });
      }
    }
  );

  app.use('/api/*', (_req: Request, res: Response) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  if (!isProduction) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      const indexHtml = path.join(distDir, 'index.html');
      if (fs.existsSync(indexHtml)) {
        res.sendFile(indexHtml);
      } else {
        res.status(404).send('Build output missing. Run npm run build.');
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`School Substitution Tracker (Google Sheets) running on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
