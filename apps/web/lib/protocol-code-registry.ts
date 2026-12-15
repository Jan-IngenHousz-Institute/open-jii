import { createContext, useCallback, useSyncExternalStore } from "react";

import type { SensorFamily } from "@repo/api/domains/protocol/protocol.schema";

export const WorkbookScope = createContext("");
type Source = (text?: string) => Record<string, unknown>[] | null;
interface Owner {
  read: Source;
  family: SensorFamily;
  flush?: () => Promise<boolean>;
}
interface Entry {
  owners: Set<Owner>;
  listeners: Set<() => void>;
  text?: string;
  strict?: boolean;
  dirty: boolean;
  revision: number;
  saving?: { key: string; promise: Promise<void> };
}
const drafts = new Map<string, Entry>();
export function draftKey(scope: string, id: string) {
  return scope ? scope + "/" + id : id;
}
function entry(key: string) {
  let d = drafts.get(key);
  if (!d) {
    d = { owners: new Set(), listeners: new Set(), dirty: false, revision: 0 };
    drafts.set(key, d);
  }
  return d;
}
function release(key: string, d: Entry) {
  if (!d.owners.size && !d.listeners.size && !d.dirty && drafts.get(key) === d) drafts.delete(key);
}
export function useProtocolText(key: string) {
  const subscribe = useCallback(
    (fn: () => void) => {
      const d = entry(key);
      d.listeners.add(fn);
      return () => {
        d.listeners.delete(fn);
        release(key, d);
      };
    },
    [key],
  );
  const text = useSyncExternalStore(
    subscribe,
    () => drafts.get(key)?.text,
    () => undefined,
  );
  const strict = useSyncExternalStore(
    subscribe,
    () => drafts.get(key)?.strict ?? false,
    () => false,
  );
  function setStrict(next: boolean) {
    const d = entry(key);
    d.strict = next;
    d.revision++;
    d.listeners.forEach((fn) => fn());
  }
  const change = useCallback(
    (value: string, dirty = true) => {
      const d = entry(key);
      if (value === d.text) return;
      d.text = value;
      d.dirty ||= dirty;
      d.revision++;
      d.listeners.forEach((fn) => fn());
    },
    [key],
  );
  return { text, change, strict, setStrict };
}
export async function persistDraft(key: string, raw: string, write: () => Promise<void>) {
  const d = drafts.get(key);
  if (!d) return;
  while (d.saving) {
    if (d.saving.key === raw) return d.saving.promise;
    await d.saving.promise.catch(() => undefined);
  }
  if (drafts.get(key) !== d || d.text !== raw || !d.dirty) return;
  const promise = write();
  d.saving = { key: raw, promise };
  try {
    await promise;
    if (d.text === raw) d.dirty = false;
  } finally {
    if (d.saving.promise === promise) d.saving = undefined;
    release(key, d);
  }
}
export function markPersisted(key: string, text: string) {
  const d = drafts.get(key);
  if (d && !d.saving && d.text === text) d.dirty = false;
}
// Deletion is determined by the workbook document, independently of mounted editors.
export function pruneProtocolDrafts(scope: string, protocolIds: string[]) {
  const retained = new Set(protocolIds.map((id) => draftKey(scope, id)));
  for (const key of drafts.keys()) {
    if (key.startsWith(scope + "/") && !retained.has(key)) drafts.delete(key);
  }
}
export function registerProtocolCodeSource(
  key: string,
  read: Source,
  family: SensorFamily = "multispeq",
  flush?: () => Promise<boolean>,
) {
  const d = entry(key);
  const owner = { read, family, flush };
  d.owners.add(owner);
  return () => {
    d.owners.delete(owner);
    release(key, d);
  };
}
export function liveDraft(key: string) {
  const d = drafts.get(key);
  if (!d) return;
  const owner = [...d.owners].pop();
  return { code: owner?.read(d.text) ?? null, family: owner?.family, revision: d.revision };
}
export function getLiveProtocolCode(key: string) {
  return liveDraft(key)?.code ?? null;
}
export class UnsavedProtocolEdits extends Error {}

export async function flushProtocols(scope: string) {
  const relevant = () => [...drafts].filter(([key]) => key.startsWith(scope + "/"));
  const snapshot = relevant().map(([key, d]) => ({ key, d, revision: d.revision }));
  const ok = await Promise.all(
    snapshot.map(async ({ d }) => !d.dirty || (await [...d.owners].pop()?.flush?.())),
  );
  if (
    !ok.every(Boolean) ||
    relevant().length !== snapshot.length ||
    snapshot.some(
      ({ d, key, revision }) => drafts.get(key) !== d || d.dirty || d.revision !== revision,
    )
  )
    throw new UnsavedProtocolEdits("Unsaved protocol edits");
}
export function __resetProtocolCodeRegistry() {
  drafts.clear();
}
