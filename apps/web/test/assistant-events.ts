import { act, waitFor } from "@testing-library/react";
import { expect } from "vitest";

import { contract } from "@repo/api/contract";
import type { AssistantTurnEvent } from "@repo/api/domains/assistant/assistant.schema";

import type { SpyCall } from "./msw/mount";
import { server } from "./msw/server";

/** The events of a running answer, held open until a test sends, ends or drops them. */
export function mountEvents() {
  const encoder = new TextEncoder();
  let stream: ReadableStreamDefaultController<Uint8Array> | undefined;
  const spy = server.mount(contract.assistant.watchTurn, {
    body: ({ signal }: SpyCall) => {
      let own: ReadableStreamDefaultController<Uint8Array> | undefined;
      signal.addEventListener("abort", () => own?.error(signal.reason));
      return new ReadableStream<Uint8Array>({
        start: (controller) => {
          own = controller;
          stream = controller;
        },
      });
    },
  });
  return {
    spy,
    send: async (...events: AssistantTurnEvent[]) => {
      await waitFor(() => expect(stream).toBeDefined());
      await act(async () => {
        for (const event of events) {
          stream?.enqueue(encoder.encode(`event: message\ndata: ${JSON.stringify(event)}\n\n`));
        }
        await Promise.resolve();
      });
    },
    drop: () => {
      stream?.error(new Error("connection lost"));
      stream = undefined;
    },
  };
}
