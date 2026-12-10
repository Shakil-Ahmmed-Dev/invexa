"use client";

import * as React from "react";
import type { GlobalRole, StoreRole } from "@/server/authz";
import type { SessionStoreAccess } from "@/server/session";

export interface SessionUserInfo {
  id: string;
  name: string;
  email: string;
  role: GlobalRole;
  mustChangePassword: boolean;
}

interface SessionContextValue {
  user: SessionUserInfo;
  stores: SessionStoreAccess[];
  activeStoreId: string | null;
  setActiveStoreId: (storeId: string | null) => void;
  activeStore: SessionStoreAccess | null;
  isGlobalAdmin: boolean;
  canWriteStore: (storeId?: string | null) => boolean;
  getStoreRole: (storeId?: string | null) => GlobalRole | StoreRole | null;
}

const SessionContext = React.createContext<SessionContextValue | null>(null);
const ACTIVE_STORE_KEY = "invexa-active-store";
const ACTIVE_STORE_EVENT = "invexa-active-store-change";

function subscribeStoredStore(callback: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  window.addEventListener("storage", callback);
  window.addEventListener(ACTIVE_STORE_EVENT, callback);
  return () => {
    window.removeEventListener("storage", callback);
    window.removeEventListener(ACTIVE_STORE_EVENT, callback);
  };
}

function getStoredStoreSnapshot(): string | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage.getItem(ACTIVE_STORE_KEY);
  } catch {
    return null;
  }
}

export function SessionProvider({
  user,
  stores,
  children,
}: {
  user: SessionUserInfo;
  stores: SessionStoreAccess[];
  children: React.ReactNode;
}) {
  const defaultStoreId = React.useMemo(() => {
    const firstActive = stores.find((s) => s.storeStatus === "ACTIVE");
    return firstActive?.storeId ?? stores[0]?.storeId ?? null;
  }, [stores]);

  const savedStoreId = React.useSyncExternalStore(
    subscribeStoredStore,
    getStoredStoreSnapshot,
    () => null,
  );

  const activeStoreId = React.useMemo(() => {
    if (savedStoreId && stores.some((s) => s.storeId === savedStoreId)) {
      return savedStoreId;
    }
    return defaultStoreId;
  }, [savedStoreId, stores, defaultStoreId]);

  const setActiveStoreId = React.useCallback((storeId: string | null) => {
    try {
      if (storeId) {
        window.localStorage.setItem(ACTIVE_STORE_KEY, storeId);
      } else {
        window.localStorage.removeItem(ACTIVE_STORE_KEY);
      }
    } catch {
      // Ignore storage errors.
    }
    window.dispatchEvent(new Event(ACTIVE_STORE_EVENT));
  }, []);

  const isGlobalAdmin = user.role === "OWNER" || user.role === "ADMIN";

  const activeStore = React.useMemo(
    () => stores.find((s) => s.storeId === activeStoreId) ?? null,
    [stores, activeStoreId],
  );

  const getStoreRole = React.useCallback(
    (storeId?: string | null) => {
      if (isGlobalAdmin) return user.role;
      const targetId = storeId ?? activeStoreId;
      if (!targetId) return null;
      return stores.find((s) => s.storeId === targetId)?.role ?? null;
    },
    [activeStoreId, isGlobalAdmin, stores, user.role],
  );

  const canWriteStore = React.useCallback(
    (storeId?: string | null) => {
      const targetId = storeId ?? activeStoreId;
      if (!targetId) return false;
      const store = stores.find((s) => s.storeId === targetId);
      if (!store || store.storeStatus === "ARCHIVED") return false;
      if (isGlobalAdmin) return true;
      return store.role === "STORE_MANAGER";
    },
    [activeStoreId, isGlobalAdmin, stores],
  );

  const value = React.useMemo(
    () => ({
      user,
      stores,
      activeStoreId,
      setActiveStoreId,
      activeStore,
      isGlobalAdmin,
      canWriteStore,
      getStoreRole,
    }),
    [
      user,
      stores,
      activeStoreId,
      setActiveStoreId,
      activeStore,
      isGlobalAdmin,
      canWriteStore,
      getStoreRole,
    ],
  );

  return (
    <SessionContext.Provider value={value}>{children}</SessionContext.Provider>
  );
}

export function useSession(): SessionContextValue {
  const ctx = React.useContext(SessionContext);
  if (!ctx) {
    throw new Error("useSession must be used within a SessionProvider.");
  }
  return ctx;
}
