import { useCallback, useMemo, useRef, useState } from "react";

import type { OperatorPort, OperatorReading, PromptNext } from "@repo/iot";

export type OperatorRequest =
  | {
      kind: "acknowledge";
      prompt: string;
      confirm?: string;
      next?: PromptNext;
      resolve: (accepted: boolean) => void;
    }
  | {
      kind: "readValue";
      prompt: string;
      type: "number" | "text";
      next?: PromptNext;
      resolve: (value: number | string) => void;
      reject: (reason: Error) => void;
    }
  | {
      kind: "confirmReading";
      reading: OperatorReading;
      resolve: (kept: boolean) => void;
      reject: (reason: Error) => void;
    };

/** Bridges the procedure interpreter's operator port to React state; only one request is ever open. */
export function useCalibrationOperator() {
  const [pending, setPending] = useState<OperatorRequest | null>(null);
  const pendingRef = useRef<OperatorRequest | null>(null);

  const settle = useCallback(() => {
    pendingRef.current = null;
    setPending(null);
  }, []);

  const open = useCallback((request: OperatorRequest) => {
    pendingRef.current = request;
    setPending(request);
  }, []);

  const port = useMemo<OperatorPort>(
    () => ({
      acknowledge: (prompt, confirm, next) =>
        new Promise<boolean>((resolve) => {
          open({
            kind: "acknowledge",
            prompt,
            confirm,
            next,
            resolve: (accepted) => {
              settle();
              resolve(accepted);
            },
          });
        }),
      readValue: (prompt, type, next) =>
        new Promise<number | string>((resolve, reject) => {
          open({
            kind: "readValue",
            prompt,
            type,
            next,
            resolve: (value) => {
              settle();
              resolve(value);
            },
            reject: (reason) => {
              settle();
              reject(reason);
            },
          });
        }),
      confirmReading: (reading) =>
        new Promise<boolean>((resolve, reject) => {
          open({
            kind: "confirmReading",
            reading,
            resolve: (kept) => {
              settle();
              resolve(kept);
            },
            reject: (reason) => {
              settle();
              reject(reason);
            },
          });
        }),
      // Never asked: a calibration that writes the sensor's name is left to the web bench.
      confirmName: () => Promise.resolve(false),
    }),
    [open, settle],
  );

  // Leaving mid-prompt: an open acknowledge is declined and anything awaiting an answer fails,
  // so the run aborts either way rather than capturing with nobody holding the sensor.
  const cancel = useCallback(() => {
    const request = pendingRef.current;
    if (request === null) return;
    if (request.kind === "acknowledge") {
      request.resolve(false);
    } else {
      request.reject(new Error("The operator left before answering"));
    }
  }, []);

  return { port, pending, cancel };
}
