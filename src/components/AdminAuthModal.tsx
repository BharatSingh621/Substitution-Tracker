import { useState, type FormEvent } from 'react';
import { Lock, X } from 'lucide-react';
import { api, ApiError, setAdminToken } from '../lib/api';

interface AdminAuthModalProps {
  open: boolean;
  setupRequired: boolean;
  onClose: () => void;
  onAuthenticated: (info: { username: string; expiresAt: string }) => void;
}

export function AdminAuthModal({
  open,
  setupRequired,
  onClose,
  onAuthenticated,
}: AdminAuthModalProps) {
  const [username, setUsername] = useState(setupRequired ? 'admin' : '');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!open) return null;

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!username.trim() || !password) {
      setError('Username and password are required.');
      return;
    }

    if (setupRequired) {
      if (password.length < 8) {
        setError('Password must be at least 8 characters long.');
        return;
      }
      if (password !== confirmPassword) {
        setError('Passwords do not match.');
        return;
      }
    }

    setSubmitting(true);
    try {
      const res = setupRequired
        ? await api.setupAdmin(username.trim(), password)
        : await api.loginAdmin(username.trim(), password);
      setAdminToken(res.token);
      setPassword('');
      setConfirmPassword('');
      onAuthenticated({ username: res.username, expiresAt: res.expiresAt });
    } catch (err) {
      if (err instanceof ApiError) {
        setError(err.message);
      } else {
        setError('Unable to reach the server. Please try again.');
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="admin-auth-title"
    >
      <div className="w-full max-w-md bg-white border border-slate-200 rounded-lg shadow-xl">
        <div className="flex items-start justify-between gap-4 px-6 pt-6 pb-4 border-b border-slate-200">
          <div>
            <div className="flex items-center gap-2 text-xs font-medium text-[#0f4c5c] mb-1">
              <Lock className="w-3.5 h-3.5" />
              <span>{setupRequired ? 'First-time setup' : 'Timetable In-charge'}</span>
            </div>
            <h2 id="admin-auth-title" className="text-lg font-semibold text-slate-900">
              {setupRequired ? 'Create Admin Credentials' : 'Administrator Sign In'}
            </h2>
            <p className="text-sm text-slate-500 mt-1">
              {setupRequired
                ? 'Set the single admin username and password for this tracker. Teachers never need a password.'
                : 'Sign in to manage teachers, record leaves and substitutions, and view leave reasons.'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close sign in dialog"
            className="p-1.5 text-slate-400 hover:text-slate-700 rounded-md hover:bg-slate-100 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="px-6 py-5 space-y-4">
          {error && (
            <div
              className="px-3 py-2.5 text-sm text-[#dc2626] bg-red-50 border border-red-200 rounded-md"
              role="alert"
            >
              {error}
            </div>
          )}

          <div>
            <label htmlFor="admin-username" className="block text-sm font-medium text-slate-700 mb-1">
              Admin Username
            </label>
            <input
              id="admin-username"
              type="text"
              autoComplete="username"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="Enter admin username"
              required
              className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#0f4c5c]/25 focus:border-[#0f4c5c]"
            />
          </div>

          <div>
            <label htmlFor="admin-password" className="block text-sm font-medium text-slate-700 mb-1">
              {setupRequired ? 'New Password (min 8 characters)' : 'Password'}
            </label>
            <input
              id="admin-password"
              type="password"
              autoComplete={setupRequired ? 'new-password' : 'current-password'}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder={setupRequired ? 'Choose a strong password' : 'Enter password'}
              required
              className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#0f4c5c]/25 focus:border-[#0f4c5c]"
            />
          </div>

          {setupRequired && (
            <div>
              <label
                htmlFor="admin-password-confirm"
                className="block text-sm font-medium text-slate-700 mb-1"
              >
                Confirm Password
              </label>
              <input
                id="admin-password-confirm"
                type="password"
                autoComplete="new-password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder="Re-enter password"
                required
                className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#0f4c5c]/25 focus:border-[#0f4c5c]"
              />
            </div>
          )}

          <div className="flex items-center justify-end gap-3 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 transition-colors"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="px-4 py-2 text-sm font-medium text-white bg-[#0f4c5c] rounded-md hover:bg-[#0b3a47] disabled:opacity-60 transition-colors whitespace-nowrap"
            >
              {submitting
                ? setupRequired
                  ? 'Saving...'
                  : 'Signing in...'
                : setupRequired
                ? 'Save Admin Login'
                : 'Sign In'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
