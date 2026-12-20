"use client";

import { useCallback, useMemo, useRef, useState } from "react";

import type { NameChange, OperatorPort, OperatorReading, PromptNext } from "@repo/iot";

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
    }
  | {
      kind: "confirmName";
      change: NameChange;
      resolve: (accepted: boolean) => void;
    };

/** Bridges the interpreter's operator port to React state; only one request is ever open. */
export function useCalibrationOperator() {
  const [pending, setPending] = useState<OperatorRequest | null>(null);
  const pendingRef = useRef<OperatorRequest | null>(null);

  const settle = useCallback(() => {
    pendingRef.current = null;
    setPending(null);
  }, []);

  const port = useMemo<OperatorPort>(
    () => ({
      acknowledge: (prompt, confirm, next) =>
        new Promise<boolean>((resolve) => {
          const request: OperatorRequest = {
            kind: "acknowledge",
            prompt,
            confirm,
            next,
            resolve: (accepted) => {
              settle();
              resolve(accepted);
            },
          };
          pendingRef.current = request;
          setPending(request);
        }),
      readValue: (prompt, type, next) =>
        new Promise<number | string>((resolve, reject) => {
          const request: OperatorRequest = {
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
          };
          pendingRef.current = request;
          setPending(request);
        }),
      confirmReading: (reading) =>
        new Promise<boolean>((resolve, reject) => {
          const request: OperatorRequest = {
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
          };
          pendingRef.current = request;
          setPending(request);
        }),
      confirmName: (change) =>
        new Promise<boolean>((resolve) => {
          const request: OperatorRequest = {
            kind: "confirmName",
            change,
            resolve: (accepted) => {
              settle();
              resolve(accepted);
            },
          };
          pendingRef.current = request;
          setPending(request);
        }),
    }),
    [settle],
  );

  // Leaving mid-prompt: an open question is declined and anything awaiting an answer
  // fails, so the run aborts either way rather than capturing with nobody at the bench.
  const cancel = useCallback(() => {
    const request = pendingRef.current;
    if (!request) return;
    if (request.kind === "acknowledge" || request.kind === "confirmName") {
      request.resolve(false);
    } else {
      request.reject(new Error("The operator left the bench before answering"));
    }
  }, []);

  return { port, pending, cancel };
}
