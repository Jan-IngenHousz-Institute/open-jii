import { create } from "zustand";

interface SensorWriteState {
  /** The registered devices of the sensors a write is still running on. */
  writing: ReadonlySet<string>;
  hold: (deviceId: string) => void;
  release: (deviceId: string) => void;
}

/** A write goes on after its run's screen closed, so its sensor is held apart from the session. */
export const useSensorWriteStore = create<SensorWriteState>((set) => ({
  writing: new Set(),
  hold: (deviceId) => set(({ writing }) => ({ writing: new Set([...writing, deviceId]) })),
  release: (deviceId) =>
    set(({ writing }) => ({ writing: new Set([...writing].filter((id) => id !== deviceId)) })),
}));
