import { useState, type FormEvent } from 'react';
import {
  ChevronDown,
  ChevronUp,
  ExternalLink,
  FileSpreadsheet,
  Link2,
  LogOut,
  Plus,
  RefreshCw,
} from 'lucide-react';
import type { User } from 'firebase/auth';
import type { LinkedSheetMeta, PinnedSheetConfig } from '../../shared/types';

interface GoogleSignInButtonProps {
  onClick: () => void;
  disabled?: boolean;
  label?: string;
}

export function GoogleSignInButton({
  onClick,
  disabled = false,
  label = 'Sign in with Google',
}: GoogleSignInButtonProps) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className="inline-flex items-center justify-center gap-3 px-5 py-2.5 bg-white border border-[#747775] rounded-full text-sm font-medium text-[#1f1f1f] hover:bg-slate-50 hover:shadow-sm active:bg-slate-100 disabled:opacity-60 transition-all min-h-[44px] whitespace-nowrap"
    >
      <svg
        xmlns="http://www.w3.org/2000/svg"
        viewBox="0 0 48 48"
        className="w-5 h-5 shrink-0"
        aria-hidden="true"
      >
        <path
          fill="#EA4335"
          d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
        />
        <path
          fill="#4285F4"
          d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
        />
        <path
          fill="#FBBC05"
          d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
        />
        <path
          fill="#34A853"
          d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
        />
      </svg>
      <span>{disabled ? 'Connecting...' : label}</span>
    </button>
  );
}

interface SignedOutScreenProps {
  onSignIn: () => void;
  isSigningIn: boolean;
  notice: string | null;
  pinnedConfig: PinnedSheetConfig | null;
}

export function SignedOutScreen({
  onSignIn,
  isSigningIn,
  notice,
  pinnedConfig,
}: SignedOutScreenProps) {
  return (
    <div className="min-h-screen bg-[#f8fafc] flex flex-col items-center justify-center px-4 py-12">
      <div className="w-full max-w-lg bg-white border border-slate-200 rounded-xl p-8 space-y-6">
        <div className="space-y-2">
          <div className="inline-flex items-center gap-2 text-xs font-medium text-[#0f4c5c]">
            <FileSpreadsheet className="w-4 h-4" />
            <span>Single Google Sheet Database</span>
          </div>
          <h1
            className="text-2xl font-semibold tracking-tight text-slate-900"
            style={{ fontFamily: 'var(--font-display)' }}
          >
            School Substitution Tracker
          </h1>
          <p className="text-sm text-slate-600 leading-relaxed">
            {pinnedConfig?.pinned
              ? `Sign in with Google to open your permanently linked database sheet${pinnedConfig.title ? ` “${pinnedConfig.title}”` : ''}. Every update reads and writes directly to that same sheet.`
              : 'Sign in with Google once to connect a single Google Sheet as your permanent database. All teacher profiles, leaves, substitutions, and settings stay in that one sheet with zero local data storage.'}
          </p>
        </div>

        {pinnedConfig?.pinned && (
          <div className="border-t border-b border-slate-100 py-3.5 text-xs text-slate-600 space-y-1">
            <div className="font-medium text-slate-900">
              Permanent database sheet connected
            </div>
            <div className="font-mono text-slate-500 break-all">
              {pinnedConfig.title ? `${pinnedConfig.title} · ` : ''}
              {pinnedConfig.spreadsheetId}
            </div>
          </div>
        )}

        {notice && (
          <div
            className="px-3.5 py-2.5 text-sm text-[#dc2626] bg-red-50 border border-red-200 rounded-md"
            role="alert"
          >
            {notice}
          </div>
        )}

        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 pt-1">
          <GoogleSignInButton onClick={onSignIn} disabled={isSigningIn} />
          <span className="text-xs text-slate-500">Grades 1–12 · No local database</span>
        </div>
      </div>
    </div>
  );
}

interface SheetLinkScreenProps {
  user: User;
  pinnedConfig: PinnedSheetConfig | null;
  changingPinned: boolean;
  initialSheetInput?: string;
  pendingMeta: LinkedSheetMeta | null;
  busy: boolean;
  error: string | null;
  onLinkSheet: (input: string) => void;
  onRetryPinned: () => void;
  onRequestInitTabs: () => void;
  onRequestCreateSheet: () => void;
  onCancelPending: () => void;
  onCancelChange: () => void;
  onSignOut: () => void;
}

export function SheetLinkScreen({
  user,
  pinnedConfig,
  changingPinned,
  initialSheetInput = '',
  pendingMeta,
  busy,
  error,
  onLinkSheet,
  onRetryPinned,
  onRequestInitTabs,
  onRequestCreateSheet,
  onCancelPending,
  onCancelChange,
  onSignOut,
}: SheetLinkScreenProps) {
  const [sheetUrl, setSheetUrl] = useState(initialSheetInput);
  const [showCreateOption, setShowCreateOption] = useState(false);

  const isRetryMode = Boolean(pinnedConfig?.pinned && !changingPinned && !pendingMeta);

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    onLinkSheet(sheetUrl);
  };

  return (
    <div className="min-h-screen bg-[#f8fafc] flex flex-col items-center justify-center px-4 py-12">
      <div className="w-full max-w-xl bg-white border border-slate-200 rounded-xl p-8 space-y-6">
        <div className="flex items-start justify-between gap-4">
          <div className="space-y-1">
            <div className="text-xs font-medium text-[#0f4c5c]">
              Signed in as {user.email || user.displayName}
            </div>
            <h1
              className="text-2xl font-semibold tracking-tight text-slate-900"
              style={{ fontFamily: 'var(--font-display)' }}
            >
              {isRetryMode
                ? 'Open Permanent Database Sheet'
                : changingPinned
                ? 'Replace Permanent Database Sheet'
                : 'Connect One Permanent Google Sheet'}
            </h1>
            <p className="text-sm text-slate-600">
              {isRetryMode
                ? 'This app is permanently connected to the sheet below. Make sure your Google account has access to it.'
                : 'Link your single Google Sheet once—it will be pinned forever as the database for every visit.'}
            </p>
          </div>
          <button
            type="button"
            onClick={onSignOut}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 border border-slate-200 rounded-md hover:bg-slate-50 whitespace-nowrap shrink-0"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>Sign out</span>
          </button>
        </div>

        {error && (
          <div
            className="px-3.5 py-2.5 text-sm text-[#dc2626] bg-red-50 border border-red-200 rounded-md"
            role="alert"
          >
            {error}
          </div>
        )}

        {pendingMeta && pendingMeta.missingTabs.length > 0 ? (
          <div className="bg-amber-50 border border-amber-200 rounded-lg p-5 space-y-4">
            <div className="space-y-1">
              <h2 className="text-sm font-semibold text-amber-950">
                Missing required tabs in “{pendingMeta.title}”
              </h2>
              <p className="text-xs text-amber-900 leading-relaxed">
                This sheet is missing:{' '}
                <strong className="font-mono">{pendingMeta.missingTabs.join(', ')}</strong>.
                We can add those tabs with required headers (and default Sections A–C and Periods PD 0–PD 10 in Settings) without touching any existing tabs, then pin this sheet permanently.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                disabled={busy}
                onClick={onRequestInitTabs}
                className="px-4 py-2 text-sm font-medium text-white bg-[#0f4c5c] rounded-md hover:bg-[#0b3a47] disabled:opacity-60"
              >
                {busy ? 'Initializing...' : 'Add Missing Tabs & Pin Forever'}
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={onCancelPending}
                className="px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50"
              >
                Cancel
              </button>
            </div>
          </div>
        ) : isRetryMode && pinnedConfig ? (
          <div className="space-y-4">
            <div className="p-4 bg-slate-50 border border-slate-200 rounded-lg space-y-1.5 text-sm">
              <div className="font-semibold text-slate-900">
                {pinnedConfig.title || 'Pinned Google Sheet'}
              </div>
              <div className="font-mono text-xs text-slate-600 break-all">
                ID: {pinnedConfig.spreadsheetId}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                disabled={busy}
                onClick={onRetryPinned}
                className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-medium text-white bg-[#0f4c5c] rounded-md hover:bg-[#0b3a47] disabled:opacity-50"
              >
                <RefreshCw className={`w-4 h-4 ${busy ? 'animate-spin' : ''}`} />
                <span>{busy ? 'Opening sheet...' : 'Retry Opening Sheet'}</span>
              </button>
              {pinnedConfig.url && pinnedConfig.url.startsWith('https://') && (
                <a
                  href={pinnedConfig.url}
                  target="_blank"
                  rel="noreferrer noopener"
                  className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50"
                >
                  <ExternalLink className="w-4 h-4" />
                  <span>Open in Google Sheets</span>
                </a>
              )}
            </div>
          </div>
        ) : (
          <div className="space-y-5">
            <form onSubmit={handleSubmit} className="space-y-4">
              <div>
                <label htmlFor="google-sheet-url" className="block text-sm font-medium text-slate-700 mb-1.5">
                  Paste your one Google Sheet link (or Spreadsheet ID)
                </label>
                <div className="relative">
                  <Link2 className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    id="google-sheet-url"
                    type="text"
                    required
                    value={sheetUrl}
                    onChange={(e) => setSheetUrl(e.target.value)}
                    placeholder="https://docs.google.com/spreadsheets/d/..."
                    className="w-full pl-9 pr-3 py-2.5 text-sm bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#0f4c5c]/25 focus:border-[#0f4c5c]"
                  />
                </div>
                <p className="mt-1.5 text-xs text-slate-500">
                  Required tabs: <span className="font-mono">Teachers</span>,{' '}
                  <span className="font-mono">Leave_Records</span>,{' '}
                  <span className="font-mono">Substitution_Records</span>, and{' '}
                  <span className="font-mono">Settings</span>.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-3 pt-1">
                <button
                  type="submit"
                  disabled={busy || !sheetUrl.trim()}
                  className="inline-flex items-center justify-center gap-2 px-5 py-2.5 text-sm font-medium text-white bg-[#0f4c5c] rounded-md hover:bg-[#0b3a47] disabled:opacity-50 whitespace-nowrap"
                >
                  <Link2 className="w-4 h-4" />
                  <span>{busy ? 'Connecting...' : 'Connect & Pin Forever'}</span>
                </button>
                {changingPinned && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={onCancelChange}
                    className="px-4 py-2.5 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50"
                  >
                    Keep current sheet
                  </button>
                )}
              </div>
            </form>

            {/* One-time creation option tucked away so users never create duplicate sheets */}
            {!pinnedConfig?.pinned && (
              <div className="pt-4 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setShowCreateOption((v) => !v)}
                  className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 hover:text-slate-800"
                >
                  {showCreateOption ? (
                    <ChevronUp className="w-3.5 h-3.5" />
                  ) : (
                    <ChevronDown className="w-3.5 h-3.5" />
                  )}
                  <span>Don’t have a Google Sheet yet? Set up one blank database sheet once</span>
                </button>
                {showCreateOption && (
                  <div className="mt-3 p-4 bg-slate-50 border border-slate-200 rounded-lg space-y-3">
                    <p className="text-xs text-slate-600 leading-relaxed">
                      Only use this once if you do not already have a sheet. The newly created sheet will be pinned permanently as your single database—this app will never create another sheet after that.
                    </p>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={onRequestCreateSheet}
                      className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-100 disabled:opacity-50"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>Create One Blank Sheet & Pin Forever</span>
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
