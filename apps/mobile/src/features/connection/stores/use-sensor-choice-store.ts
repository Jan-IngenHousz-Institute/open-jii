import { create } from "zustand";

interface SensorChoiceState {
  /** The device the operator said a sensor is, by the serial the sensor reports. */
  chosen: Readonly<Record<string, string>>;
  choose: (serial: string, deviceId: string) => void;
  forget: (serial: string) => void;
  clear: () => void;
}

/** Not persisted: the operator says again which device a sensor is once the app restarts. */
export const useSensorChoiceStore = create<SensorChoiceState>((set) => ({
  chosen: {},
  choose: (serial, deviceId) =>
    set(({ chosen }) => {
      // One device is one sensor, so naming it again takes it from the sensor named before.
      const others = Object.entries(chosen).filter(([, id]) => id !== deviceId);
      return { chosen: { ...Object.fromEntries(others), [serial]: deviceId } };
    }),
  forget: (serial) =>
    set(({ chosen }) => ({
      chosen: Object.fromEntries(Object.entries(chosen).filter(([key]) => key !== serial)),
    })),
  clear: () => set({ chosen: {} }),
}));
