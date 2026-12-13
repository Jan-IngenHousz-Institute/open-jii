"use client";

import * as React from "react";

const HINT_DURATION_MS = 1200;

export interface ShortcutHint {
  id: number;
  keys: string[];
  label: string;
  prefix: boolean;
}

// Single-slot store, kept separate from the toast store so the two never evict each other.
let current: ShortcutHint | null = null;
let counter = 0;
let timer: ReturnType<typeof setTimeout> | null = null;
const listeners = new Set<() => void>();

function emit() {
  for (const listener of listeners) listener();
}

export function showShortcutHint(hint: { keys: string[]; label: string; prefix?: boolean }) {
  counter += 1;
  current = { id: counter, keys: hint.keys, label: hint.label, prefix: hint.prefix ?? false };
  emit();
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => {
    current = null;
    timer = null;
    emit();
  }, HINT_DURATION_MS);
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useShortcutHint(): ShortcutHint | null {
  return React.useSyncExternalStore(
    subscribe,
    () => current,
    () => null,
  );
}
