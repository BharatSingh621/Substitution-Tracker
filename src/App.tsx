import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  FileSpreadsheet,
  LayoutDashboard,
  Lock,
  LogOut,
  Menu,
  PlusCircle,
  Settings,
  Users,
  X,
} from 'lucide-react';
import type { User } from 'firebase/auth';
import type {
  AuthStatusResponse,
  LinkedSheetMeta,
  PinnedSheetConfig,
  SheetDataset,
  TeacherDashboardRow,
} from '../shared/types';
import { api, setAdminToken } from './lib/api';
import {
  clearGoogleAccessToken,
  googleSignIn,
  googleSignOut,
  initGoogleAuth,
} from './lib/googleAuth';
import {
  buildDashboardSummary,
  buildSettingsConfig,
  createTrackerSpreadsheet,
  extractSpreadsheetId,
  GoogleApiError,
  initializeMissingTabs,
  loadSheetDataset,
} from './lib/googleSheetsClient';
import { AdminAuthModal } from './components/AdminAuthModal';
import { AdminEntriesView } from './components/AdminEntriesView';
import { ConfirmDialog } from './components/ConfirmDialog';
import { DashboardView } from './components/DashboardView';
import { SheetLinkScreen, SignedOutScreen } from './components/GoogleConnectScreen';
import { ReportsView } from './components/ReportsView';
import { SettingsView } from './components/SettingsView';
import { TeacherHistoryDrawer } from './components/TeacherHistoryDrawer';
import { TeachersManageView } from './components/TeachersManageView';

type ViewId = 'dashboard' | 'reports' | 'entries' | 'teachers' | 'settings';

interface ToastState {
  message: string;
  tone: 'success' | 'error';
}

const VIEW_LABELS: Record<ViewId, { title: string; subtitle: string }> = {
  dashboard: {
    title: 'Teacher Counters',
    subtitle: 'Cumulative leaves, substitutions covered, and live balance across grades 1–12.',
  },
  reports: {
    title: 'History & Reports',
    subtitle: 'Filter leave and substitution records by date range, department, grade, section, or source.',
  },
  entries: {
    title: 'Log Entry',
    subtitle: 'Record teacher leaves and period substitutions with automatic weighting and conflict checks.',
  },
  teachers: {
    title: 'Teacher Master',
    subtitle: 'Add, edit, deactivate, or bulk import faculty profiles while preserving permanent Teacher IDs.',
  },
  settings: {
    title: 'Settings & Sheet',
    subtitle: 'Manage your permanent database sheet, configure dropdown options, and review policy weights.',
  },
};

function readInitialSheetParam(): string {
  try {
    const params = new URLSearchParams(window.location.search);
    return params.get('sheet') || '';
  } catch {
    return '';
  }
}

export default function App() {
  const [activeView, setActiveView] = useState<ViewId>('dashboard');
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  // Google Workspace Auth state (strictly in memory)
  const [isCheckingAuth, setIsCheckingAuth] = useState(true);
  const [googleUser, setGoogleUser] = useState<User | null>(null);
  const [isSigningInGoogle, setIsSigningInGoogle] = useState(false);
  const [authNotice, setAuthNotice] = useState<string | null>(null);

  // Single Permanent Google Sheet DB pointer (loaded from server /api/sheet-config)
  const [pinnedConfig, setPinnedConfig] = useState<PinnedSheetConfig | null>(null);
  const [configLoaded, setConfigLoaded] = useState(false);
  const [changingPinned, setChangingPinned] = useState(false);
  const [autoConnecting, setAutoConnecting] = useState(false);

  const [initialSheetInput] = useState<string>(() => readInitialSheetParam());
  const [sheetBusy, setSheetBusy] = useState(false);
  const [sheetError, setSheetError] = useState<string | null>(null);
  const [pendingMeta, setPendingMeta] = useState<LinkedSheetMeta | null>(null);
  const [dataset, setDataset] = useState<SheetDataset | null>(null);
  const [confirmSheetAction, setConfirmSheetAction] = useState<'create' | 'initTabs' | null>(null);

  // Timetable In-charge Admin Auth state
  const [authStatus, setAuthStatus] = useState<AuthStatusResponse>({
    authenticated: false,
    username: null,
    setupRequired: false,
    envConfigured: false,
    expiresAt: null,
  });
  const [authModalOpen, setAuthModalOpen] = useState(false);

  const [includeInactive, setIncludeInactive] = useState(false);
  const [selectedTeacher, setSelectedTeacher] = useState<TeacherDashboardRow | null>(null);
  const [toast, setToast] = useState<ToastState | null>(null);

  const notify = useCallback((message: string, tone: 'success' | 'error' = 'success') => {
    setToast({ message, tone });
  }, []);

  useEffect(() => {
    if (!toast) return;
    const id = setTimeout(() => setToast(null), 4000);
    return () => clearTimeout(id);
  }, [toast]);

  const isAdmin = authStatus.authenticated;

  const dashboard = useMemo(
    () => (dataset ? buildDashboardSummary(dataset, includeInactive) : null),
    [dataset, includeInactive]
  );
  const settings = useMemo(() => (dataset ? buildSettingsConfig(dataset) : null), [dataset]);

  const loadAdminAuthStatus = useCallback(async () => {
    try {
      const status = await api.authStatus();
      setAuthStatus(status);
    } catch {
      // Keep default unauthenticated view
    }
  }, []);

  const loadPinnedSheetConfig = useCallback(async () => {
    try {
      const cfg = await api.getSheetConfig();
      setPinnedConfig(cfg);
    } catch {
      setPinnedConfig({
        pinned: false,
        spreadsheetId: null,
        title: null,
        url: null,
        pinnedAt: null,
        lockedByEnv: false,
      });
    } finally {
      setConfigLoaded(true);
    }
  }, []);

  const handleGoogleAuthError = useCallback(
    (err: unknown) => {
      if (err instanceof GoogleApiError && err.status === 401) {
        clearGoogleAccessToken();
        setGoogleUser(null);
        setAuthNotice('Your Google sign-in expired. Please sign in again to continue syncing with Google Sheets.');
      } else {
        const msg = err instanceof Error ? err.message : 'Google Sheets request failed.';
        notify(msg, 'error');
      }
    },
    [notify]
  );

  const pinSheetPermanently = useCallback(
    async (spreadsheetId: string, title: string) => {
      if (pinnedConfig?.lockedByEnv) return;
      if (pinnedConfig?.pinned && pinnedConfig.spreadsheetId === spreadsheetId && pinnedConfig.title === title) {
        return;
      }
      try {
        const saved = await api.pinSheetConfig(spreadsheetId, title);
        setPinnedConfig(saved);
      } catch (err) {
        // If replacing an already-pinned sheet failed because admin session missing, notify clearly
        if (pinnedConfig?.pinned && pinnedConfig.spreadsheetId !== spreadsheetId) {
          notify(
            err instanceof Error
              ? err.message
              : 'Admin sign-in is required to replace the permanent sheet.',
            'error'
          );
        }
      }
    },
    [pinnedConfig, notify]
  );

  const fetchAndSetDataset = useCallback(
    async (spreadsheetId: string, shouldPin = false) => {
      setSheetBusy(true);
      setSheetError(null);
      try {
        const next = await loadSheetDataset(spreadsheetId);
        if (next.meta.missingTabs.length > 0) {
          setDataset(null);
          setPendingMeta(next.meta);
          return false;
        }
        setPendingMeta(null);
        setDataset(next);
        setChangingPinned(false);
        if (shouldPin) {
          await pinSheetPermanently(next.meta.spreadsheetId, next.meta.title);
        }
        return true;
      } catch (err) {
        if (err instanceof GoogleApiError && err.status === 401) {
          clearGoogleAccessToken();
          setGoogleUser(null);
          setAuthNotice('Your Google sign-in expired. Please sign in again.');
        } else {
          const msg = err instanceof Error ? err.message : 'Could not open this Google Sheet.';
          setSheetError(msg);
          notify(msg, 'error');
        }
        return false;
      } finally {
        setSheetBusy(false);
        setAutoConnecting(false);
      }
    },
    [notify, pinSheetPermanently]
  );

  useEffect(() => {
    loadAdminAuthStatus();
    loadPinnedSheetConfig();
    const unsubscribe = initGoogleAuth(
      (user) => {
        setGoogleUser(user);
        setIsCheckingAuth(false);
        setAuthNotice(null);
      },
      () => {
        setGoogleUser(null);
        setIsCheckingAuth(false);
      }
    );
    return () => unsubscribe();
  }, [loadAdminAuthStatus, loadPinnedSheetConfig]);

  // Automatically open the ONE permanently pinned sheet after Google sign-in
  useEffect(() => {
    if (!googleUser || !configLoaded || dataset || pendingMeta || sheetBusy || changingPinned) {
      return;
    }
    const targetId =
      pinnedConfig?.spreadsheetId || extractSpreadsheetId(readInitialSheetParam());
    if (!targetId) return;

    setAutoConnecting(true);
    const pinNow = !pinnedConfig?.pinned;
    fetchAndSetDataset(targetId, pinNow);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [googleUser, configLoaded, pinnedConfig?.spreadsheetId]);

  const handleGoogleSignIn = async () => {
    setIsSigningInGoogle(true);
    setAuthNotice(null);
    setSheetError(null);
    try {
      const { user } = await googleSignIn();
      setGoogleUser(user);
    } catch (err) {
      setAuthNotice(
        err instanceof Error ? err.message : 'Could not sign in with Google. Please try again.'
      );
    } finally {
      setIsSigningInGoogle(false);
    }
  };

  const handleGoogleSignOut = async () => {
    await googleSignOut();
    setGoogleUser(null);
    setDataset(null);
    setPendingMeta(null);
    setChangingPinned(false);
    setSelectedTeacher(null);
    setActiveView('dashboard');
    setAuthNotice(null);
  };

  const handleLinkSheet = async (input: string) => {
    const id = extractSpreadsheetId(input);
    if (!id) {
      setSheetError('Please paste a valid Google Sheets link or Spreadsheet ID.');
      return;
    }
    // If replacing an existing pinned sheet, require admin sign-in before changing pointer
    if (pinnedConfig?.pinned && pinnedConfig.spreadsheetId !== id && !isAdmin) {
      setSheetError('Sign in as Timetable In-charge Admin to replace the permanent database sheet.');
      return;
    }
    const ok = await fetchAndSetDataset(id, true);
    if (ok) {
      notify('Connected and pinned as your permanent database sheet.', 'success');
    }
  };

  const handleRetryPinned = async () => {
    if (!pinnedConfig?.spreadsheetId) return;
    const ok = await fetchAndSetDataset(pinnedConfig.spreadsheetId, false);
    if (ok) {
      notify('Connected to permanent database sheet.', 'success');
    }
  };

  const executeConfirmSheetAction = async () => {
    if (confirmSheetAction === 'create') {
      if (pinnedConfig?.pinned) {
        setConfirmSheetAction(null);
        notify('A permanent database sheet is already connected.', 'error');
        return;
      }
      setSheetBusy(true);
      setSheetError(null);
      try {
        const meta = await createTrackerSpreadsheet('School Substitution Tracker');
        setConfirmSheetAction(null);
        await fetchAndSetDataset(meta.spreadsheetId, true);
        notify('Created and permanently pinned “School Substitution Tracker” in Google Drive.', 'success');
      } catch (err) {
        setConfirmSheetAction(null);
        handleGoogleAuthError(err);
      } finally {
        setSheetBusy(false);
      }
    } else if (confirmSheetAction === 'initTabs' && pendingMeta) {
      setSheetBusy(true);
      setSheetError(null);
      try {
        const updatedMeta = await initializeMissingTabs(
          pendingMeta.spreadsheetId,
          pendingMeta.missingTabs
        );
        setConfirmSheetAction(null);
        await fetchAndSetDataset(updatedMeta.spreadsheetId, true);
        notify('Added missing tabs and pinned the sheet permanently.', 'success');
      } catch (err) {
        setConfirmSheetAction(null);
        handleGoogleAuthError(err);
      } finally {
        setSheetBusy(false);
      }
    }
  };

  const handleRefreshSheet = useCallback(async () => {
    if (!dataset) return;
    await fetchAndSetDataset(dataset.meta.spreadsheetId, false);
  }, [dataset, fetchAndSetDataset]);

  const handleChangePinnedSheet = () => {
    setChangingPinned(true);
    setDataset(null);
    setPendingMeta(null);
    setSelectedTeacher(null);
    setSheetError(null);
    setActiveView('dashboard');
  };

  const handleAdminAuthenticated = async (info: { username: string; expiresAt: string }) => {
    setAuthStatus((prev) => ({
      ...prev,
      authenticated: true,
      username: info.username,
      setupRequired: false,
      expiresAt: info.expiresAt,
    }));
    setAuthModalOpen(false);
    notify(`Signed in as ${info.username}.`, 'success');
  };

  const handleAdminSignOut = async () => {
    try {
      await api.logoutAdmin();
    } catch {
      setAdminToken(null);
    }
    setAuthStatus((prev) => ({
      ...prev,
      authenticated: false,
      username: null,
      expiresAt: null,
    }));
    setIncludeInactive(false);
    if (activeView === 'entries' || activeView === 'teachers' || activeView === 'settings') {
      setActiveView('dashboard');
    }
    notify('Signed out of administrator mode.', 'success');
  };

  // Gate 1: Initial auth / pinned config check
  if (isCheckingAuth || !configLoaded) {
    return (
      <div className="min-h-screen bg-[#f8fafc] flex items-center justify-center text-sm text-slate-500">
        Loading School Substitution Tracker...
      </div>
    );
  }

  // Gate 2: Must Sign In with Google
  if (!googleUser) {
    return (
      <SignedOutScreen
        onSignIn={handleGoogleSignIn}
        isSigningIn={isSigningInGoogle}
        notice={authNotice}
        pinnedConfig={pinnedConfig}
      />
    );
  }

  // Gate 2.5: Auto-opening the permanently pinned sheet seamlessly
  if (autoConnecting && !dataset && !sheetError) {
    return (
      <div className="min-h-screen bg-[#f8fafc] flex flex-col items-center justify-center gap-2 px-4 text-center">
        <div className="text-sm font-medium text-slate-900">
          Connecting to your permanent Google Sheet…
        </div>
        {pinnedConfig?.title && (
          <div className="text-xs text-slate-500">{pinnedConfig.title}</div>
        )}
      </div>
    );
  }

  // Gate 3: One-time setup to pin the single database sheet (or retry if access error)
  if (!dataset) {
    return (
      <>
        <SheetLinkScreen
          user={googleUser}
          pinnedConfig={pinnedConfig}
          changingPinned={changingPinned}
          initialSheetInput={initialSheetInput}
          pendingMeta={pendingMeta}
          busy={sheetBusy}
          error={sheetError}
          onLinkSheet={handleLinkSheet}
          onRetryPinned={handleRetryPinned}
          onRequestInitTabs={() => setConfirmSheetAction('initTabs')}
          onRequestCreateSheet={() => setConfirmSheetAction('create')}
          onCancelPending={() => {
            setPendingMeta(null);
            setSheetError(null);
          }}
          onCancelChange={() => {
            setChangingPinned(false);
            setSheetError(null);
            if (pinnedConfig?.spreadsheetId) {
              fetchAndSetDataset(pinnedConfig.spreadsheetId, false);
            }
          }}
          onSignOut={handleGoogleSignOut}
        />

        <ConfirmDialog
          open={confirmSheetAction !== null}
          title={
            confirmSheetAction === 'create'
              ? 'Create One Permanent Google Sheet?'
              : 'Add Missing Tabs & Pin Forever?'
          }
          description={
            confirmSheetAction === 'create'
              ? 'This creates one spreadsheet titled “School Substitution Tracker” in your Google Drive and pins it permanently as the single database. You will never need to create another sheet.'
              : `This will add ${pendingMeta?.missingTabs.join(', ') || ''} with required headers to “${pendingMeta?.title || ''}” without modifying any existing tabs, and pin it permanently as your database.`
          }
          confirmLabel={confirmSheetAction === 'create' ? 'Create & Pin Forever' : 'Add Tabs & Pin Forever'}
          busy={sheetBusy}
          onConfirm={executeConfirmSheetAction}
          onCancel={() => setConfirmSheetAction(null)}
        />
      </>
    );
  }

  const navItems: Array<{
    id: ViewId;
    label: string;
    icon: typeof LayoutDashboard;
    adminOnly?: boolean;
  }> = [
    { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
    { id: 'reports', label: 'History & Reports', icon: FileSpreadsheet },
    { id: 'entries', label: 'Log Entry', icon: PlusCircle, adminOnly: true },
    { id: 'teachers', label: 'Teacher Master', icon: Users, adminOnly: true },
    { id: 'settings', label: 'Settings', icon: Settings, adminOnly: true },
  ];

  const visibleNavItems = navItems.filter((item) => !item.adminOnly || isAdmin);
  const currentMeta = VIEW_LABELS[activeView];

  const handleNavClick = (id: ViewId) => {
    setActiveView(id);
    setMobileNavOpen(false);
  };

  const sidebarContent = (
    <div className="flex flex-col h-full bg-white border-r border-slate-200">
      <div className="h-14 px-5 flex items-center justify-between border-b border-slate-200">
        <button
          type="button"
          onClick={() => handleNavClick('dashboard')}
          className="text-base font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0"
          style={{ fontFamily: 'var(--font-display)' }}
        >
          Substitution Tracker
        </button>
        <button
          type="button"
          onClick={() => setMobileNavOpen(false)}
          aria-label="Close menu"
          className="lg:hidden p-1.5 text-slate-500 hover:bg-slate-100 rounded-md"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      <nav className="flex-1 px-3 py-4 space-y-1" aria-label="Main navigation">
        {visibleNavItems.map((item) => {
          const Icon = item.icon;
          const active = activeView === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => handleNavClick(item.id)}
              className={`w-full flex items-center gap-3 px-3 py-2.5 text-sm font-medium rounded-md transition-colors whitespace-nowrap ${
                active
                  ? 'bg-[#e6f0f2] text-[#0f4c5c]'
                  : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
              }`}
            >
              <Icon className="w-4 h-4 shrink-0" />
              <span>{item.label}</span>
            </button>
          );
        })}
      </nav>

      <div className="p-4 border-t border-slate-200 space-y-3">
        <div className="text-xs text-slate-500 space-y-0.5">
          <div className="font-medium text-slate-700 truncate" title={dataset.meta.title}>
            {dataset.meta.title}
          </div>
          <div className="truncate text-[11px] text-[#15803d]">
            Permanent Database Sheet
          </div>
          <div className="truncate" title={googleUser.email || ''}>
            {googleUser.email}
          </div>
          <div className="pt-1 text-slate-500">
            {isAdmin ? `Admin: ${authStatus.username}` : 'Teacher View · Read-only'}
          </div>
        </div>

        {isAdmin ? (
          <button
            type="button"
            onClick={handleAdminSignOut}
            className="w-full inline-flex items-center justify-center gap-2 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 transition-colors"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>Exit Admin Mode</span>
          </button>
        ) : (
          <button
            type="button"
            onClick={() => {
              setMobileNavOpen(false);
              loadAdminAuthStatus();
              setAuthModalOpen(true);
            }}
            className="w-full inline-flex items-center justify-center gap-2 px-3 py-2 text-xs font-medium text-[#0f4c5c] bg-[#e6f0f2] hover:bg-[#d7e8ec] rounded-md transition-colors"
          >
            <Lock className="w-3.5 h-3.5" />
            <span>{authStatus.setupRequired ? 'Setup Admin Login' : 'Admin Sign In'}</span>
          </button>
        )}

        <div className="flex items-center justify-end text-[11px] text-slate-500 pt-1">
          <button
            type="button"
            onClick={handleGoogleSignOut}
            className="hover:text-[#dc2626]"
          >
            Sign out of Google
          </button>
        </div>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen flex bg-[#f8fafc] text-slate-900">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:block w-60 shrink-0 sticky top-0 h-screen">
        {sidebarContent}
      </aside>

      {/* Mobile Drawer Sidebar */}
      {mobileNavOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-slate-900/40"
            onClick={() => setMobileNavOpen(false)}
            aria-hidden="true"
          />
          <div className="relative w-64 max-w-[85vw] h-full z-10">{sidebarContent}</div>
        </div>
      )}

      {/* Main Column */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Slim Contextual Top Bar */}
        <header className="sticky top-0 z-30 h-14 bg-white border-b border-slate-200 px-4 sm:px-6 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              aria-label="Open menu"
              className="lg:hidden p-1.5 -ml-1 text-slate-600 hover:bg-slate-100 rounded-md shrink-0"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-2 text-sm min-w-0">
              <span className="hidden sm:inline text-slate-400 whitespace-nowrap">
                School Tracker
              </span>
              <span className="hidden sm:inline text-slate-300" aria-hidden="true">
                /
              </span>
              <span className="font-semibold text-slate-900 truncate whitespace-nowrap">
                {currentMeta.title}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {isAdmin ? (
              activeView !== 'entries' && (
                <button
                  type="button"
                  onClick={() => setActiveView('entries')}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-sm font-medium text-white bg-[#0f4c5c] rounded-md hover:bg-[#0b3a47] transition-colors whitespace-nowrap shrink-0"
                >
                  <PlusCircle className="w-4 h-4" />
                  <span>Log Entry</span>
                </button>
              )
            ) : (
              <button
                type="button"
                onClick={() => {
                  loadAdminAuthStatus();
                  setAuthModalOpen(true);
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-sm font-medium text-white bg-[#0f4c5c] rounded-md hover:bg-[#0b3a47] transition-colors whitespace-nowrap shrink-0"
              >
                <Lock className="w-3.5 h-3.5" />
                <span>Admin Sign In</span>
              </button>
            )}
          </div>
        </header>

        {/* Main Workspace Viewport */}
        <main className="flex-1 w-full max-w-[1280px] mx-auto px-4 sm:px-6 lg:px-8 py-6 space-y-6">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
              {currentMeta.title}
            </h1>
            <p className="text-sm text-slate-500 mt-1">{currentMeta.subtitle}</p>
          </div>

          {activeView === 'dashboard' && (
            <DashboardView
              dashboard={dashboard}
              settings={settings}
              loading={sheetBusy}
              isAdmin={isAdmin}
              includeInactive={includeInactive}
              onToggleIncludeInactive={setIncludeInactive}
              onRefresh={handleRefreshSheet}
              onSelectTeacher={setSelectedTeacher}
              onNotify={notify}
            />
          )}

          {activeView === 'reports' && (
            <ReportsView
              dataset={dataset}
              settings={settings}
              isAdmin={isAdmin}
              onNotify={notify}
            />
          )}

          {activeView === 'entries' && isAdmin && (
            <AdminEntriesView
              dataset={dataset}
              settings={settings}
              onDataChanged={handleRefreshSheet}
              onGoogleAuthError={handleGoogleAuthError}
              onNotify={notify}
            />
          )}

          {activeView === 'teachers' && isAdmin && (
            <TeachersManageView
              dataset={dataset}
              settings={settings}
              onDataChanged={handleRefreshSheet}
              onGoogleAuthError={handleGoogleAuthError}
              onNotify={notify}
            />
          )}

          {activeView === 'settings' && isAdmin && (
            <SettingsView
              dataset={dataset}
              settings={settings}
              pinnedConfig={pinnedConfig}
              syncing={sheetBusy}
              onSync={handleRefreshSheet}
              onChangePinnedSheet={handleChangePinnedSheet}
              onDataChanged={handleRefreshSheet}
              onGoogleAuthError={handleGoogleAuthError}
              onNotify={notify}
            />
          )}
        </main>

        <footer className="px-4 sm:px-6 lg:px-8 py-4 border-t border-slate-200 bg-white text-xs text-slate-500 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
          <span>School Substitution Tracker · Permanent Google Sheet DB</span>
          <span>Weights: Short +1 · Half Day +3 · Full Day +6</span>
        </footer>
      </div>

      {/* Teacher-wise History Drawer */}
      <TeacherHistoryDrawer
        teacher={selectedTeacher}
        dataset={dataset}
        settings={settings}
        isAdmin={isAdmin}
        onClose={() => setSelectedTeacher(null)}
        onDataChanged={handleRefreshSheet}
        onGoogleAuthError={handleGoogleAuthError}
        onNotify={notify}
      />

      {/* Admin Login / First-Run Setup Modal */}
      <AdminAuthModal
        open={authModalOpen}
        setupRequired={authStatus.setupRequired}
        onClose={() => setAuthModalOpen(false)}
        onAuthenticated={handleAdminAuthenticated}
      />

      {/* Toast Notification */}
      {toast && (
        <div
          className={`fixed bottom-5 right-5 z-50 px-4 py-3 text-sm font-medium rounded-md shadow-lg border transition-opacity ${
            toast.tone === 'error'
              ? 'bg-red-50 text-[#dc2626] border-red-200'
              : 'bg-slate-900 text-white border-slate-800'
          }`}
          role="status"
          aria-live="polite"
        >
          {toast.message}
        </div>
      )}
    </div>
  );
}
