import React, { createContext, useContext, useEffect, useState } from 'react';
import {
  getDictionary,
  translateErrorCode,
  type AppLocale,
  type TranslationDict,
} from '@ombor/shared';
import { apiRequest, getAccessToken, setTokens } from '../lib/api';

interface UserProfile {
  user: { id: string; email: string; fullName: string; phone?: string; preferredLocale?: AppLocale };
  organization: { id: string; name: string; defaultCurrency: string; locale: string };
  role: { id: string; name: string };
  branch?: { id: string; name: string } | null;
  permissions: string[];
}

interface AuthContextValue {
  profile: UserProfile | null;
  loading: boolean;
  darkMode: boolean;
  toggleDarkMode: () => void;
  locale: AppLocale;
  setLocale: (loc: AppLocale) => Promise<void>;
  t: TranslationDict;
  tError: (code?: string, fallback?: string) => string;
  login: (email: string, password: string) => Promise<void>;
  register: (payload: {
    organizationName: string;
    fullName: string;
    email: string;
    password: string;
  }) => Promise<void>;
  logout: () => Promise<void>;
  hasPermission: (perm: string) => boolean;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [loading, setLoading] = useState(true);
  const [darkMode, setDarkMode] = useState(() => localStorage.getItem('ombor_theme') === 'dark');
  const [locale, setLocaleState] = useState<AppLocale>(() => {
    const saved = localStorage.getItem('ombor_locale');
    return saved === 'ru' ? 'ru' : 'uz';
  });

  useEffect(() => {
    document.documentElement.classList.toggle('dark', darkMode);
    localStorage.setItem('ombor_theme', darkMode ? 'dark' : 'light');
  }, [darkMode]);

  useEffect(() => {
    localStorage.setItem('ombor_locale', locale);
    document.documentElement.lang = locale;
  }, [locale]);

  useEffect(() => {
    async function load() {
      if (!getAccessToken()) {
        setLoading(false);
        return;
      }
      try {
        const data = await apiRequest<UserProfile>('/auth/me');
        setProfile(data);
        if (data.user.preferredLocale === 'ru' || data.user.preferredLocale === 'uz') {
          setLocaleState(data.user.preferredLocale);
        }
      } catch {
        setTokens(null, null);
      } finally {
        setLoading(false);
      }
    }
    load();
  }, []);

  const setLocale = async (next: AppLocale) => {
    setLocaleState(next);
    localStorage.setItem('ombor_locale', next);
    if (getAccessToken()) {
      try {
        await apiRequest('/auth/locale', {
          method: 'PATCH',
          body: JSON.stringify({ locale: next }),
        });
      } catch {
        // Keep local preference even if offline
      }
    }
  };

  const login = async (email: string, password: string) => {
    const res = await apiRequest<{
      accessToken: string;
      refreshToken: string;
      user: UserProfile['user'];
      organization: UserProfile['organization'];
      role: UserProfile['role'];
      permissions: string[];
    }>('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    });
    setTokens(res.accessToken, res.refreshToken);
    if (res.user.preferredLocale === 'ru' || res.user.preferredLocale === 'uz') {
      setLocaleState(res.user.preferredLocale);
    }
    setProfile({
      user: res.user,
      organization: res.organization,
      role: res.role,
      permissions: res.permissions,
    });
  };

  const register = async (payload: {
    organizationName: string;
    fullName: string;
    email: string;
    password: string;
  }) => {
    const res = await apiRequest<{
      accessToken: string;
      refreshToken: string;
      user: UserProfile['user'];
      organization: UserProfile['organization'];
      permissions: string[];
    }>('/auth/register', {
      method: 'POST',
      body: JSON.stringify({ ...payload, locale }),
    });
    setTokens(res.accessToken, res.refreshToken);
    setProfile({
      user: res.user,
      organization: res.organization,
      role: { id: 'owner', name: locale === 'ru' ? 'Владелец' : 'Tashkilot egasi' },
      permissions: res.permissions,
    });
  };

  const logout = async () => {
    const refreshToken = localStorage.getItem('ombor_refresh_token');
    try {
      await apiRequest('/auth/logout', {
        method: 'POST',
        body: JSON.stringify({ refreshToken }),
      });
    } catch {
      // Ignore logout errors
    }
    setTokens(null, null);
    setProfile(null);
  };

  const hasPermission = (perm: string) => profile?.permissions.includes(perm) ?? false;
  const t = getDictionary(locale) as TranslationDict;
  const tError = (code?: string, fallback?: string) => translateErrorCode(locale, code, fallback);

  return (
    <AuthContext.Provider
      value={{
        profile,
        loading,
        darkMode,
        toggleDarkMode: () => setDarkMode((d) => !d),
        locale,
        setLocale,
        t,
        tError,
        login,
        register,
        logout,
        hasPermission,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
