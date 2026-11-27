import React, { useState } from 'react';
import { useAuth } from '../context/AuthContext';
import { ApiClientError } from '../lib/api';
import { Button, Card, Input } from '../components/ui';

export function LoginPage() {
  const { login, register, locale, setLocale, t, tError } = useAuth();
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [organizationName, setOrganizationName] = useState('');
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      if (mode === 'login') {
        await login(email, password);
      } else {
        await register({ organizationName, fullName, email, password });
      }
    } catch (err) {
      if (err instanceof ApiClientError) {
        setError(tError(err.code, err.message));
      } else {
        setError(t.common.errorOccurred);
      }
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-slate-50 dark:bg-slate-950 p-4">
      <Card className="w-full max-w-md p-6">
        <div className="flex items-center justify-between mb-6">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-lg bg-indigo-600 text-white flex items-center justify-center font-bold">
              O
            </div>
            <div>
              <h1 className="text-lg font-semibold text-slate-900 dark:text-white">{t.auth.title}</h1>
              <p className="text-xs text-slate-500">{t.auth.subtitle}</p>
            </div>
          </div>
          <div className="flex items-center rounded-lg border border-slate-200 dark:border-slate-700 p-0.5 text-xs">
            <button
              type="button"
              onClick={() => setLocale('uz')}
              className={`px-2 py-1 rounded-md font-medium ${locale === 'uz' ? 'bg-indigo-600 text-white' : 'text-slate-500'}`}
            >
              O'zb
            </button>
            <button
              type="button"
              onClick={() => setLocale('ru')}
              className={`px-2 py-1 rounded-md font-medium ${locale === 'ru' ? 'bg-indigo-600 text-white' : 'text-slate-500'}`}
            >
              Рус
            </button>
          </div>
        </div>

        <div className="flex gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg mb-5">
          <button
            type="button"
            onClick={() => setMode('login')}
            className={`flex-1 py-1.5 text-xs font-medium rounded-md transition-colors ${
              mode === 'login' ? 'bg-white dark:bg-slate-900 shadow-xs text-slate-900 dark:text-white' : 'text-slate-500'
            }`}
          >
            {t.auth.signIn}
          </button>
          <button
            type="button"
            onClick={() => setMode('register')}
            className={`flex-1 py-1.5 text-xs font-medium rounded-md transition-colors ${
              mode === 'register' ? 'bg-white dark:bg-slate-900 shadow-xs text-slate-900 dark:text-white' : 'text-slate-500'
            }`}
          >
            {t.auth.register}
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-3.5">
          {mode === 'register' && (
            <>
              <Input
                label={t.auth.orgName}
                value={organizationName}
                onChange={(e) => setOrganizationName(e.target.value)}
                required
              />
              <Input
                label={t.auth.fullName}
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                required
              />
            </>
          )}
          <Input
            label={t.auth.email}
            type="email"
            placeholder="owner@company.uz"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
          />
          <Input
            label={t.auth.password}
            type="password"
            minLength={mode === 'register' ? 8 : 1}
            placeholder={mode === 'register' ? (locale === 'ru' ? 'Минимум 8 символов' : 'Kamida 8 ta belgi') : ''}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
          />

          {error && (
            <div className="p-2.5 rounded-lg bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 text-xs text-rose-600 dark:text-rose-300">
              {error}
            </div>
          )}

          <Button type="submit" className="w-full" disabled={loading}>
            {loading ? t.auth.pleaseWait : mode === 'login' ? t.auth.signIn : t.auth.createWorkspace}
          </Button>
        </form>
      </Card>
    </div>
  );
}
