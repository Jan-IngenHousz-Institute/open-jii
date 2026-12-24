import { create } from "zustand";

interface OpenRunState {
  /** The runs whose screen is there, also while the Devices sheet covers it. */
  runs: ReadonlySet<string>;
  open: (runId: string) => void;
  close: (runId: string) => void;
}

/** Only which runs are open. What a run has come to is in its own session. */
export const useOpenRunStore = create<OpenRunState>((set) => ({
  runs: new Set(),
  open: (runId) => set(({ runs }) => ({ runs: new Set([...runs, runId]) })),
  close: (runId) => set(({ runs }) => ({ runs: new Set([...runs].filter((id) => id !== runId)) })),
}));
