import { vi } from "vitest";

import { contract } from "@repo/api/contract";
import type { ExperimentTablesEvent } from "@repo/api/domains/experiment/data/experiment-data.schema";

import type { SpyCall } from "./mount";
import { server } from "./server";

/**
 * The store's change stream of an experiment's tables, held open until a test sends on it, ends it
 * or drops it. Each of those lets 10 ms of fake time pass, so the page reads what happened.
 */
export function mountChangeStream() {
  const encoder = new TextEncoder();
  const streams: ReadableStreamDefaultController<Uint8Array>[] = [];
  const closed = new Set<ReadableStreamDefaultController<Uint8Array>>();
  server.mount(contract.experiments.watchExperimentTables, {
    body: ({ signal }: SpyCall) => {
      let stream: ReadableStreamDefaultController<Uint8Array> | undefined;
      const markClosed = () => {
        if (stream) {
          closed.add(stream);
        }
      };
      // The client's abort reaches the handler's signal or cancels the body, whichever comes first.
      // A browser then fails the body's reads, which the mock does not, so the abort fails them.
      signal.addEventListener("abort", () => {
        markClosed();
        stream?.error(signal.reason);
      });
      return new ReadableStream<Uint8Array>({
        start: (controller) => {
          stream = controller;
          streams.push(controller);
        },
        cancel: markClosed,
      });
    },
  });

  return {
    opened: () => streams.length,
    closed: () => closed.size,
    send: async (event: ExperimentTablesEvent) => {
      const current = streams.at(-1);
      if (current && !closed.has(current)) {
        current.enqueue(encoder.encode(`event: message\ndata: ${JSON.stringify(event)}\n\n`));
      }
      await vi.advanceTimersByTimeAsync(10);
    },
    drop: async () => {
      streams.at(-1)?.error(new Error("connection lost"));
      await vi.advanceTimersByTimeAsync(10);
    },
    end: async () => {
      streams.at(-1)?.close();
      await vi.advanceTimersByTimeAsync(10);
    },
  };
}
