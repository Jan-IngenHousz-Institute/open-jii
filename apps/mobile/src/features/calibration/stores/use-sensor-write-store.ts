import { create } from "zustand";

interface SensorWriteState {
  /** The registered devices of the sensors a write is still sending commands to. */
  writing: ReadonlySet<string>;
  hold: (deviceId: string) => void;
  release: (deviceId: string) => void;
}

/**
 * Closing a run waits for its write. One whose screen went away by itself, as when the operator is
 * signed out, still sends the rest of its write, so its sensor is held apart from the session.
 */
export const useSensorWriteStore = create<SensorWriteState>((set) => ({
  writing: new Set(),
  hold: (deviceId) => set(({ writing }) => ({ writing: new Set([...writing, deviceId]) })),
  release: (deviceId) =>
    set(({ writing }) => ({ writing: new Set([...writing].filter((id) => id !== deviceId)) })),
}));
