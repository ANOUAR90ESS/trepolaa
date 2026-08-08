"use client";

import { createContext, ReactNode, useCallback, useContext, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import type { AuthenticatedUser, Permission } from "@wms/shared";
import { api, loadTokensFromStorage, setTokens, setUnauthorizedHandler } from "./api";

const IDLE_LOCK_MINUTES = Number(process.env.NEXT_PUBLIC_IDLE_LOCK_MINUTES ?? 10);

interface AuthContextValue {
  user: AuthenticatedUser | null;
  loading: boolean;
  isLocked: boolean;
  login: (email: string, password: string, device?: { deviceCode?: string; deviceType?: string }) => Promise<void>;
  logout: () => Promise<void>;
  switchRole: (roleId: string) => Promise<void>;
  hasPermission: (...perms: Permission[]) => boolean;
  unlock: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AuthenticatedUser | null>(null);
  const [loading, setLoading] = useState(true);
  const [isLocked, setIsLocked] = useState(false);
  const idleTimer = useRef<ReturnType<typeof setTimeout>>();
  const router = useRouter();

  const clearSensitiveState = useCallback(() => {
    // "Sensitive information must not remain accessible to the next
    // employee using the same PDA" — wipe in-memory user context and
    // persisted tokens, don't just navigate away from the screen.
    setUser(null);
    setTokens(null);
  }, []);

  const fetchMe = useCallback(async () => {
    try {
      const me = await api.get<AuthenticatedUser>("/api/auth/me");
      setUser(me);
    } catch {
      clearSensitiveState();
    } finally {
      setLoading(false);
    }
  }, [clearSensitiveState]);

  useEffect(() => {
    setUnauthorizedHandler(() => {
      clearSensitiveState();
      router.push("/login");
    });
    loadTokensFromStorage();
    fetchMe();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const resetIdleTimer = useCallback(() => {
    if (idleTimer.current) clearTimeout(idleTimer.current);
    idleTimer.current = setTimeout(() => setIsLocked(true), IDLE_LOCK_MINUTES * 60 * 1000);
  }, []);

  useEffect(() => {
    if (!user) return;
    const events = ["mousemove", "keydown", "touchstart", "click"];
    events.forEach((e) => window.addEventListener(e, resetIdleTimer));
    resetIdleTimer();
    return () => {
      events.forEach((e) => window.removeEventListener(e, resetIdleTimer));
      if (idleTimer.current) clearTimeout(idleTimer.current);
    };
  }, [user, resetIdleTimer]);

  const login = useCallback(async (email: string, password: string, device?: { deviceCode?: string; deviceType?: string }) => {
    const result = await api.post<{ accessToken: string; refreshToken: string; user: AuthenticatedUser }>(
      "/api/auth/login",
      { email, password, ...device }
    );
    setTokens({ accessToken: result.accessToken, refreshToken: result.refreshToken });
    setUser(result.user);
    setIsLocked(false);
  }, []);

  const logout = useCallback(async () => {
    try {
      await api.post("/api/auth/logout");
    } finally {
      clearSensitiveState();
      router.push("/login");
    }
  }, [clearSensitiveState, router]);

  const switchRole = useCallback(async (roleId: string) => {
    const result = await api.post<{ accessToken: string; user: AuthenticatedUser }>("/api/auth/switch-role", { roleId });
    setTokens({ accessToken: result.accessToken });
    setUser(result.user);
  }, []);

  const hasPermission = useCallback(
    (...perms: Permission[]) => {
      if (!user) return false;
      return perms.some((p) => user.permissions.includes(p));
    },
    [user]
  );

  const unlock = useCallback(() => setIsLocked(false), []);

  return (
    <AuthContext.Provider value={{ user, loading, isLocked, login, logout, switchRole, hasPermission, unlock }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used within AuthProvider");
  return ctx;
}
