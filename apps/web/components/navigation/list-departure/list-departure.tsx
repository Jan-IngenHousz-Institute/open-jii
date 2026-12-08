"use client";

import { useRouter } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef } from "react";
import type { ReactNode } from "react";

type LeaveGuard = (href: string) => void;

interface ListDeparture {
  register: (flush: () => void) => () => void;
  flush: () => void;
  guard: (onLeave: LeaveGuard) => () => void;
  intercept: (href: string) => boolean;
}

const ListDepartureContext = createContext<ListDeparture | null>(null);

export function ListDepartureProvider({ children }: { children: ReactNode }) {
  const callbacks = useRef(new Set<() => void>());
  const register = useCallback((flush: () => void) => {
    callbacks.current.add(flush);
    return () => {
      callbacks.current.delete(flush);
    };
  }, []);
  const flush = useCallback(() => {
    for (const callback of callbacks.current) callback();
  }, []);
  const guards = useRef(new Set<LeaveGuard>());
  const guard = useCallback((onLeave: LeaveGuard) => {
    guards.current.add(onLeave);
    return () => {
      guards.current.delete(onLeave);
    };
  }, []);
  const intercept = useCallback((href: string) => {
    const next = guards.current.values().next();
    if (next.done) return false;
    next.value(href);
    return true;
  }, []);
  const value = useMemo(
    () => ({ register, flush, guard, intercept }),
    [register, flush, guard, intercept],
  );
  return <ListDepartureContext.Provider value={value}>{children}</ListDepartureContext.Provider>;
}

export function useListDeparture() {
  return useContext(ListDepartureContext);
}

export function useDepartureRouter() {
  const router = useRouter();
  const departure = useListDeparture();
  return useMemo(
    () => ({
      ...router,
      push: (...args: Parameters<typeof router.push>) => {
        if (departure?.intercept(args[0])) return;
        departure?.flush();
        router.push(...args);
      },
      replace: (...args: Parameters<typeof router.replace>) => {
        if (new URL(args[0], window.location.href).pathname !== window.location.pathname) {
          if (departure?.intercept(args[0])) return;
          departure?.flush();
        }
        router.replace(...args);
      },
    }),
    [router, departure],
  );
}

/** While `onLeave` is set, router navigation hands it the destination instead of leaving. */
export function useLeaveGuard(onLeave: LeaveGuard | null) {
  const departure = useListDeparture();
  useEffect(() => (onLeave ? departure?.guard(onLeave) : undefined), [departure, onLeave]);
}

interface NavigationEvent {
  preventDefault: () => void;
}

export function useDepartureNavigation(onNavigate?: (event: NavigationEvent) => void) {
  const departure = useListDeparture();
  return useCallback(
    (event: NavigationEvent) => {
      const navigation = { cancelled: false };
      onNavigate?.({
        preventDefault: () => {
          navigation.cancelled = true;
          event.preventDefault();
        },
      });
      if (!navigation.cancelled) departure?.flush();
    },
    [departure, onNavigate],
  );
}
