import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { expect, it } from "vitest";
import { server } from "~/test/msw/server";

import { AssistantPanel } from "./assistant-panel";

const headers = { "content-type": "text/event-stream", "x-vercel-ai-ui-message-stream": "v1" };
function events(...chunks: unknown[]) {
  return chunks.map((chunk) => "data: " + JSON.stringify(chunk) + "\n\n").join("");
}
function ask() {
  fireEvent.change(screen.getByRole("textbox"), { target: { value: "Show my experiments" } });
  fireEvent.click(screen.getByRole("button", { name: "Send" }));
}

it.each(["nest", "databricks"])("streams a %s tool and answer", async (runtime) => {
  let body: unknown;
  server.use(
    http.post("*/assistant-spike/stream", async ({ request }) => {
      body = await request.json();
      return new HttpResponse(
        events(
          { type: "start" },
          {
            type: "tool-input-available",
            toolCallId: "read",
            toolName: "list_experiments",
            input: {},
          },
          { type: "tool-output-available", toolCallId: "read", output: { items: [] } },
          { type: "text-start", id: "a" },
          { type: "text-delta", id: "a", delta: "No experiments found." },
          { type: "text-end", id: "a" },
          { type: "data-usage", transient: true, data: { inputTokens: 15, outputTokens: 4 } },
          { type: "finish" },
        ) + "data: [DONE]\n\n",
        { headers },
      );
    }),
  );
  render(<AssistantPanel />);
  fireEvent.change(screen.getByRole("combobox"), { target: { value: runtime } });
  ask();
  expect(await screen.findByText("No experiments found.")).toBeVisible();
  expect(body).toEqual({
    runtime,
    message: "Show my experiments",
    threadId: expect.any(String) as string,
  });
  expect(screen.getByText("list_experiments")).toBeVisible();
  expect(screen.getByText("Done")).toBeVisible();
});

it("keeps the partial answer when Stop aborts the HTTP request", async () => {
  let aborted = false;
  server.use(
    http.post("*/assistant-spike/stream", ({ request }) => {
      const stream = new ReadableStream({
        start(controller) {
          controller.enqueue(
            new TextEncoder().encode(
              events(
                { type: "start" },
                { type: "text-start", id: "a" },
                { type: "text-delta", id: "a", delta: "First result" },
              ),
            ),
          );
          request.signal.addEventListener("abort", () => {
            aborted = true;
            controller.close();
          });
        },
      });
      return new HttpResponse(stream, { headers });
    }),
  );
  render(<AssistantPanel />);
  ask();
  expect(await screen.findByText("First result")).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Stop" }));
  await waitFor(() => expect(aborted).toBe(true));
  expect(screen.getByText("Stopped")).toBeVisible();
  expect(screen.getByText("First result")).toBeVisible();
  fireEvent.change(screen.getByRole("textbox"), { target: { value: "Next question" } });
  expect(screen.getByRole("button", { name: "Send" })).toBeEnabled();
});

it("shows a failed turn", async () => {
  server.use(
    http.post(
      "*/assistant-spike/stream",
      () =>
        new HttpResponse(
          events({ type: "start" }, { type: "error", errorText: "Model unavailable" }) +
            "data: [DONE]\n\n",
          { headers },
        ),
    ),
  );
  render(<AssistantPanel />);
  ask();
  expect(await screen.findByRole("alert")).toHaveTextContent("could not finish");
});

it("shows a tool failure even when the assistant finishes", async () => {
  server.use(
    http.post(
      "*/assistant-spike/stream",
      () =>
        new HttpResponse(
          events(
            { type: "start" },
            {
              type: "tool-input-available",
              toolCallId: "read",
              toolName: "list_experiments",
              input: {},
            },
            { type: "tool-output-error", toolCallId: "read", errorText: "Tool denied" },
            { type: "finish" },
          ) + "data: [DONE]\n\n",
          { headers },
        ),
    ),
  );
  render(<AssistantPanel />);
  ask();
  expect(await screen.findByText("Tool failed")).toBeVisible();
});
