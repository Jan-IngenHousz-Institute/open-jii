import { create } from "zustand";

interface LastSavedState {
  /** Readings of the latest save, one per device. Empty once they have arrived on a page. */
  ids: readonly string[];
  savedAt: number | null;
  mark: (ids: readonly string[]) => void;
  clear: () => void;
}

/** Lets the next page that lists readings show the new one arriving, once. */
export const useLastSavedStore = create<LastSavedState>((set) => ({
  ids: [],
  savedAt: null,
  mark: (ids) => set({ ids, savedAt: Date.now() }),
  clear: () => set({ ids: [], savedAt: null }),
}));
