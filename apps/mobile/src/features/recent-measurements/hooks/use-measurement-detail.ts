import { useCallback, useState } from "react";
import type { ModalState } from "~/features/recent-measurements/components/measurements-modals";
import type { MeasurementItem } from "~/features/recent-measurements/hooks/use-all-measurements";
import { getMeasurement } from "~/shared/db/measurements-storage";

const CLOSED: ModalState = { kind: "none" };

/** Opens the detail or comment sheet of a list row, which holds no payload itself. */
export function useMeasurementDetail() {
  const [state, setState] = useState<ModalState>(CLOSED);
  const close = useCallback(() => setState(CLOSED), []);

  const open = useCallback(async (kind: "questions" | "comment", item: MeasurementItem) => {
    const measurement = await getMeasurement(item.key);
    if (measurement) setState({ kind, measurement, failureReason: item.failureReason });
  }, []);

  return { state, open, close };
}
