import { useState, type FormEvent } from 'react';
import { ArrowRight, KeyRound, ShieldCheck, UserPlus } from 'lucide-react';
import { GalaxyLoginCanvas } from '../three/GalaxyLoginCanvas';
import type { AuthUser, OperatorRole } from '../types/orbital';

interface LoginScreenProps {
  onLoginSuccess: (user: AuthUser, token: string) => void;
}

export function LoginScreen({ onLoginSuccess }: LoginScreenProps) {
  const [mode, setMode] = useState<'LOGIN' | 'REGISTER'>('LOGIN');
  const [fullName, setFullName] = useState('');
  const [role, setRole] = useState<OperatorRole>('Flight Dynamics Engineer');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);

    if (mode === 'REGISTER' && !fullName.trim()) {
      setError('Operator full name is required.');
      return;
    }
    if (!email.trim() || !password.trim()) {
      setError('Operator email/ID and access key are both required.');
      return;
    }

    setLoading(true);
    try {
      const endpoint = mode === 'LOGIN' ? '/api/auth/login' : '/api/auth/register';
      const payload =
        mode === 'LOGIN'
          ? { email: email.trim(), password }
          : { fullName: fullName.trim(), email: email.trim(), password, role };

      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Authentication failed.');
        setLoading(false);
        return;
      }
      onLoginSuccess(data.user as AuthUser, String(data.token ?? ''));
    } catch {
      setError('Unable to reach NeuraSpace authentication service.');
    } finally {
      setLoading(false);
    }
  };

  const fillDemoCredentials = (demoEmail: string, demoPass: string) => {
    setMode('LOGIN');
    setEmail(demoEmail);
    setPassword(demoPass);
    setError(null);
  };

  return (
    <div className="relative flex min-h-screen w-full items-center justify-center overflow-hidden bg-[#04060b] px-4 py-10">
      <GalaxyLoginCanvas />

      <main className="relative z-10 w-full max-w-[464px]">
        <div
          className="rounded-xl border border-slate-800/90 p-8 shadow-2xl"
          style={{ backgroundColor: 'rgba(9, 13, 22, 0.93)' }}
        >
          <div className="mb-5">
            <div className="flex items-center justify-between">
              <div className="inline-flex items-center gap-2">
                <svg viewBox="0 0 28 28" fill="none" aria-hidden="true" className="h-5 w-5 shrink-0">
                  <circle cx="14" cy="14" r="4.5" stroke="#38BDF8" strokeWidth="1.6" />
                  <ellipse
                    cx="14"
                    cy="14"
                    rx="12"
                    ry="5.2"
                    transform="rotate(-28 14 14)"
                    stroke="#22D3EE"
                    strokeWidth="1.4"
                  />
                  <circle cx="22.8" cy="8.4" r="1.8" fill="#22D3EE" />
                </svg>
                <span className="font-display text-xl font-bold tracking-tight text-slate-50">
                  NEURASPACE
                </span>
              </div>
              <span className="font-mono text-[11px] uppercase tracking-wider text-cyan-400">
                LEO · MEO · GEO
              </span>
            </div>
            <h1 className="mt-3 font-display text-2xl font-semibold tracking-tight text-white [text-wrap:balance]">
              Orbital Intelligence &amp; Monitoring System
            </h1>
            <p className="mt-2 text-xs leading-relaxed text-slate-400">
              {mode === 'LOGIN'
                ? 'Space Situational Awareness & Conjunction Risk Workspace.'
                : 'Register a flight dynamics operator account.'}
            </p>
          </div>

          <div className="mb-4 grid grid-cols-2 gap-1 rounded-lg border border-slate-800 bg-[#060911] p-1">
            <button
              type="button"
              onClick={() => {
                setMode('LOGIN');
                setError(null);
              }}
              className={`rounded-md py-1.5 text-xs font-medium transition-colors ${
                mode === 'LOGIN'
                  ? 'bg-slate-800 text-cyan-300'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              Operator Sign In
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('REGISTER');
                setError(null);
              }}
              className={`rounded-md py-1.5 text-xs font-medium transition-colors ${
                mode === 'REGISTER'
                  ? 'bg-slate-800 text-cyan-300'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              Register Operator
            </button>
          </div>

          <form onSubmit={handleSubmit} className="space-y-3.5" noValidate>
            {mode === 'REGISTER' && (
              <>
                <div>
                  <label
                    htmlFor="reg-fullname"
                    className="mb-1.5 block text-xs font-medium text-slate-300"
                  >
                    Full Name
                  </label>
                  <input
                    id="reg-fullname"
                    type="text"
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    placeholder="e.g. Dr. Maya Rao"
                    className="w-full rounded-lg border border-slate-700/80 bg-[#060911] px-3.5 py-2.5 text-sm text-slate-100 placeholder-slate-500 focus:border-cyan-500 focus:outline-none"
                  />
                </div>
                <div>
                  <label
                    htmlFor="reg-role"
                    className="mb-1.5 block text-xs font-medium text-slate-300"
                  >
                    Mission Role
                  </label>
                  <select
                    id="reg-role"
                    value={role}
                    onChange={(e) => setRole(e.target.value as OperatorRole)}
                    className="w-full rounded-lg border border-slate-700/80 bg-[#060911] px-3.5 py-2.5 text-sm text-slate-100 focus:border-cyan-500 focus:outline-none"
                  >
                    <option value="Flight Dynamics Engineer">Flight Dynamics Engineer</option>
                    <option value="Conjunction Analyst">Conjunction Analyst</option>
                    <option value="Mission Commander">Mission Commander</option>
                  </select>
                </div>
              </>
            )}

            <div>
              <label
                htmlFor="login-email"
                className="mb-1.5 block text-xs font-medium text-slate-300"
              >
                Operator Email or ID
              </label>
              <input
                id="login-email"
                type="text"
                autoComplete="username"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="operator@neuraspace.io"
                className="w-full rounded-lg border border-slate-700/80 bg-[#060911] px-3.5 py-2.5 text-sm text-slate-100 placeholder-slate-500 transition-colors focus:border-cyan-500 focus:outline-none"
              />
            </div>

            <div>
              <label
                htmlFor="login-password"
                className="mb-1.5 block text-xs font-medium text-slate-300"
              >
                Access Key
              </label>
              <input
                id="login-password"
                type="password"
                autoComplete={mode === 'LOGIN' ? 'current-password' : 'new-password'}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={mode === 'LOGIN' ? 'Enter access key' : 'Minimum 6 characters'}
                className="w-full rounded-lg border border-slate-700/80 bg-[#060911] px-3.5 py-2.5 text-sm text-slate-100 placeholder-slate-500 transition-colors focus:border-cyan-500 focus:outline-none"
              />
            </div>

            {error && (
              <div
                role="alert"
                className="rounded-lg border border-rose-500/40 bg-rose-950/50 px-3.5 py-2.5 text-xs text-rose-200"
              >
                {error}
              </div>
            )}

            <div className="flex flex-col gap-2.5 pt-1">
              <button
                type="submit"
                disabled={loading}
                className="flex w-full items-center justify-center gap-2 rounded-lg bg-cyan-500 px-4 py-2.5 text-sm font-semibold text-slate-950 transition-colors hover:bg-cyan-400 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-400 disabled:opacity-60"
              >
                {mode === 'REGISTER' ? (
                  <UserPlus className="h-4 w-4" />
                ) : (
                  <ArrowRight className="h-4 w-4" />
                )}
                <span>
                  {loading
                    ? 'Authenticating...'
                    : mode === 'LOGIN'
                      ? 'Sign In to Mission Control'
                      : 'Create Operator Account'}
                </span>
              </button>

              {mode === 'LOGIN' && (
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => fillDemoCredentials('operator@neuraspace.io', 'neuraspace2026')}
                    className="flex items-center justify-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900/70 px-3 py-2 text-xs font-medium text-slate-200 transition-colors hover:border-slate-600 hover:bg-slate-800"
                  >
                    <KeyRound className="h-3.5 w-3.5 text-cyan-400" />
                    <span>Fill Operator</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => fillDemoCredentials('analyst@neuraspace.io', 'analyst2026')}
                    className="flex items-center justify-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900/70 px-3 py-2 text-xs font-medium text-slate-200 transition-colors hover:border-slate-600 hover:bg-slate-800"
                  >
                    <KeyRound className="h-3.5 w-3.5 text-amber-400" />
                    <span>Fill Analyst</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => fillDemoCredentials('commander@neuraspace.io', 'commander2026')}
                    className="flex items-center justify-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900/70 px-3 py-2 text-xs font-medium text-slate-200 transition-colors hover:border-slate-600 hover:bg-slate-800"
                  >
                    <ShieldCheck className="h-3.5 w-3.5 text-emerald-400" />
                    <span>Fill Commander</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => fillDemoCredentials('admin@neuraspace.io', 'admin2026')}
                    className="flex items-center justify-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900/70 px-3 py-2 text-xs font-medium text-slate-200 transition-colors hover:border-slate-600 hover:bg-slate-800"
                  >
                    <ShieldCheck className="h-3.5 w-3.5 text-indigo-400" />
                    <span>Fill Admin</span>
                  </button>
                </div>
              )}
            </div>
          </form>

        </div>
      </main>
    </div>
  );
}
