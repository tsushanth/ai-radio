'use client';

import { createContext, useContext, useState, useEffect, useCallback, ReactNode } from 'react';
import { User, UserPreferences } from '@/types';
import { clearAppStorage } from '@/lib/account';
import { setSessionProvider } from '@/lib/api/session-token';
import { supabase } from '@/lib/supabase';

interface AuthContextType {
  user: User | null;
  preferences: UserPreferences;
  isLoading: boolean;
  signIn: (email: string, name?: string) => void;
  signOut: () => void;
  /** Wipes everything this app stored in the browser (user, preferences) and resets in-memory state. */
  clearLocalData: () => void;
  updatePreferences: (updates: Partial<UserPreferences>) => void;
  toggleBookmark: (topicId: string) => void;
  hideTopic: (topicId: string) => void;
  unhideTopic: (topicId: string) => void;
}

// The backend's per-user routes want the signed-in user's Supabase session token (see lib/api/session-token.ts). Registered when this
// module loads, so it is in place before any child component makes its first call. getSession() refreshes the token when it is about
// to expire. Nobody has a session until the app offers a sign-in, so for now every call goes out without a token, as before.
setSessionProvider(async () => {
  const { data } = await supabase.auth.getSession();
  const s = data.session;
  return s ? { email: s.user?.email, accessToken: s.access_token } : null;
});

const AuthContext = createContext<AuthContextType | undefined>(undefined);

const USER_STORAGE_KEY = 'audexa-user';
/** Written by versions with Gmail linking and the Daily Brief; removed on load. */
const OLD_KEYS = ['audexa-linked-accounts', 'audexa-daily-brief'];
const PREFERENCES_KEY = 'audexa-preferences';

const DEFAULT_PREFERENCES: UserPreferences = {
  language: 'en',
  bookmarkedTopicIds: [],
  hiddenTopicIds: [],
};

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [preferences, setPreferences] = useState<UserPreferences>(DEFAULT_PREFERENCES);
  const [isLoading, setIsLoading] = useState(true);

  // Load from localStorage on mount
  useEffect(() => {
    const storedUser = localStorage.getItem(USER_STORAGE_KEY);
    const storedPrefs = localStorage.getItem(PREFERENCES_KEY);

    if (storedUser) {
      try {
        setUser(JSON.parse(storedUser));
      } catch {
        localStorage.removeItem(USER_STORAGE_KEY);
      }
    }

    if (storedPrefs) {
      try {
        setPreferences({ ...DEFAULT_PREFERENCES, ...JSON.parse(storedPrefs) });
      } catch {
        localStorage.removeItem(PREFERENCES_KEY);
      }
    }

    OLD_KEYS.forEach((k) => localStorage.removeItem(k));
    setIsLoading(false);
  }, []);

  const signIn = useCallback((email: string, name?: string) => {
    const newUser: User = {
      id: email,
      email,
      name: name || email.split('@')[0],
    };
    setUser(newUser);
    localStorage.setItem(USER_STORAGE_KEY, JSON.stringify(newUser));
  }, []);

  const signOut = useCallback(() => {
    setUser(null);
    localStorage.removeItem(USER_STORAGE_KEY);
  }, []);

  const clearLocalData = useCallback(() => {
    clearAppStorage(localStorage);
    setUser(null);
    setPreferences(DEFAULT_PREFERENCES);
  }, []);

  const updatePreferences = useCallback((updates: Partial<UserPreferences>) => {
    setPreferences((prev) => {
      const newPrefs = { ...prev, ...updates };
      localStorage.setItem(PREFERENCES_KEY, JSON.stringify(newPrefs));
      return newPrefs;
    });
  }, []);

  const toggleBookmark = useCallback((topicId: string) => {
    setPreferences((prev) => {
      const isBookmarked = prev.bookmarkedTopicIds.includes(topicId);
      const newBookmarks = isBookmarked
        ? prev.bookmarkedTopicIds.filter((id) => id !== topicId)
        : [...prev.bookmarkedTopicIds, topicId];
      const newPrefs = { ...prev, bookmarkedTopicIds: newBookmarks };
      localStorage.setItem(PREFERENCES_KEY, JSON.stringify(newPrefs));
      return newPrefs;
    });
  }, []);

  const hideTopic = useCallback((topicId: string) => {
    setPreferences((prev) => {
      if (prev.hiddenTopicIds.includes(topicId)) return prev;
      const newPrefs = { ...prev, hiddenTopicIds: [...prev.hiddenTopicIds, topicId] };
      localStorage.setItem(PREFERENCES_KEY, JSON.stringify(newPrefs));
      return newPrefs;
    });
  }, []);

  const unhideTopic = useCallback((topicId: string) => {
    setPreferences((prev) => {
      const newPrefs = { ...prev, hiddenTopicIds: prev.hiddenTopicIds.filter((id) => id !== topicId) };
      localStorage.setItem(PREFERENCES_KEY, JSON.stringify(newPrefs));
      return newPrefs;
    });
  }, []);

  return (
    <AuthContext.Provider
      value={{
        user,
        preferences,
        isLoading,
        signIn,
        signOut,
        clearLocalData,
        updatePreferences,
        toggleBookmark,
        hideTopic,
        unhideTopic,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (context === undefined) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
}
