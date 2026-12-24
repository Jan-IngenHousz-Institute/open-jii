import { mountEvents } from "@/test/assistant-events";
import {
  createAssistantMemory,
  createAssistantStatus,
  createAssistantThread,
  createAssistantTurn,
  createSession,
  createUseSessionResult,
} from "@/test/factories";
import { API_URL } from "@/test/msw/mount";
import type { SpyCall } from "@/test/msw/mount";
import { server } from "@/test/msw/server";
import { act, render, screen, userEvent, waitFor, within } from "@/test/test-utils";
import { onlineManager } from "@tanstack/react-query";
import { http, HttpResponse } from "msw";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { contract } from "@repo/api/contract";
import type {
  AssistantAnswer,
  AssistantMemory,
  AssistantMemoryPart,
  AssistantTurn,
} from "@repo/api/domains/assistant/assistant.schema";
import { useSession } from "@repo/auth/client";
import { SidebarProvider } from "@repo/ui/components/sidebar";
import { toast } from "@repo/ui/hooks/use-toast";

import { AssistantProvider } from "./assistant-context";
import { AssistantDock } from "./assistant-dock";
import { forgetAssistantPanel, updateAssistantPanel } from "./assistant-storage";

const { assistant: routes } = contract;
const MEMORY_URL = `${API_URL}/api/v1/assistant/memory`;
const USER_ID = "user-1";
const CHAT = "11111111-1111-4111-8111-111111111111";
const UNITS = "22222222-2222-4222-8222-222222222222";
const SIZE = "33333333-3333-4333-8333-333333333333";

/** What the server remembers. A test changes it as an answer or another tab would. */
let memories: AssistantMemory[];
let turn: AssistantTurn;

const FROM_CHAT = { id: CHAT, title: "Longer dark adaptation" };
const createPart = (overrides: Partial<AssistantMemoryPart> = {}): AssistantMemoryPart => ({
  ...{ type: "memory", action: "added", id: UNITS, kind: "preference" },
  ...{ text: "I use metric units", previousText: null },
  ...overrides,
});
const used = (number: number, id: string, text: string): AssistantAnswer[number] => ({
  type: "source",
  number,
  source: { kind: "memory", id, text },
});

const mountDelete = () => server.mount(routes.deleteMemory, { status: 204, delay: 50 });

function renderPanel() {
  updateAssistantPanel(USER_ID, { isOpen: true, threadId: CHAT });
  return render(
    <SidebarProvider>
      <AssistantProvider userId={USER_ID} isEnabled>
        <AssistantDock />
      </AssistantProvider>
    </SidebarProvider>,
  );
}

async function openMemory() {
  const user = userEvent.setup();
  renderPanel();
  await user.click(await screen.findByRole("button", { name: /^lists\.open:/ }));
  await user.click(await screen.findByRole("tab", { name: "lists.memory" }));
  return { user, tab: await screen.findByRole("tabpanel", { name: "lists.memory" }) };
}

async function openChat(answer: AssistantAnswer) {
  turn.answer = answer;
  const user = userEvent.setup();
  renderPanel();
  await screen.findByRole("article");
  return user;
}

/** Coming back to the tab reads again what may have changed elsewhere. */
const returnToTab = () =>
  act(async () => {
    window.dispatchEvent(new Event("visibilitychange"));
    await Promise.resolve();
  });

beforeEach(() => {
  memories = [
    createAssistantMemory({ id: UNITS, text: "I use metric units", thread: FROM_CHAT }),
    createAssistantMemory({
      ...{ id: SIZE, kind: "habit", text: "I want the sample size with every mean" },
    }),
  ];
  turn = createAssistantTurn({
    ...{ question: "Which mean?", state: "succeeded", finishedAt: "2026-12-24T10:00:05.000Z" },
  });
  vi.mocked(useSession).mockReturnValue(
    createUseSessionResult({ data: createSession({ user: { id: USER_ID } }) }),
  );
  server.mount(routes.getStatus, {
    body: createAssistantStatus({ canMakeChanges: false }),
  });
  server.mount(routes.listThreads, {
    body: { items: [], page: 1, pageSize: 20, totalPages: 0, totalCount: 0 },
  });
  server.mount(routes.getThread, {
    body: () => createAssistantThread({ id: CHAT, title: "Mean Phi2", turns: [turn] }),
  });
  server.mount(routes.listMemories, { body: () => ({ items: memories }) });
});

afterEach(() => {
  onlineManager.setOnline(true);
  forgetAssistantPanel();
  sessionStorage.clear();
  vi.restoreAllMocks();
  vi.mocked(useSession).mockReturnValue(createUseSessionResult());
});

describe("the list", () => {
  it("shows each item with its kind and the chat it came from", async () => {
    const { tab } = await openMemory();

    const items = await within(tab).findAllByRole("listitem");
    expect(items.map(({ textContent }) => textContent)).toEqual([
      "I use metric unitsmemory.kinds.preference · memory.from:Longer dark adaptation",
      "I want the sample size with every meanmemory.kinds.habit · memory.fromDeleted",
    ]);
  });

  it("does not name a chat after the sentence that stands above it", async () => {
    const long = "I want every table with the sample size and the standard error of each mean";
    memories = [
      createAssistantMemory({
        text: "I use metric units.",
        thread: { id: CHAT, title: "I use metric units." },
      }),
      createAssistantMemory({
        text: long,
        thread: { id: CHAT, title: "I want every table with the…" },
      }),
    ];
    await openMemory();

    expect(screen.getAllByRole("listitem").map((item) => item.textContent)).toEqual([
      "I use metric units.memory.kinds.preference · memory.fromChat",
      `${long}memory.kinds.preference · memory.fromChat`,
    ]);
  });

  it("leads to the chat an item came from", async () => {
    const { user } = await openMemory();
    await user.click(
      await screen.findByRole("button", { name: "memory.from:Longer dark adaptation" }),
    );

    expect(await screen.findByRole("article")).toHaveTextContent("Which mean?");
    expect(screen.queryByRole("tab", { name: "lists.memory" })).not.toBeInTheDocument();
  });

  it("drops a deleted item at once and keeps the focus in the list", async () => {
    const spy = mountDelete();
    const { user, tab } = await openMemory();

    const button = await within(tab).findByRole("button", {
      name: "memory.deleteItem:I use metric units",
    });
    await user.click(button);

    expect(screen.queryByText("I use metric units")).not.toBeInTheDocument();
    expect(within(tab).getByRole("group", { name: "lists.memory" })).toHaveFocus();
    memories = [{ ...memories[1], text: "I want n with every mean" }];
    expect(await screen.findByText("I want n with every mean")).toBeVisible();
    expect(screen.queryByText("I use metric units")).not.toBeInTheDocument();
    expect(spy.calls.map(({ params }) => params.id)).toEqual([UNITS]);
  });

  it("shows an item again, with a message, when it was not deleted", async () => {
    server.mount(routes.deleteMemory, { status: 500, delay: 50 });
    const { user } = await openMemory();

    await user.click(
      await screen.findByRole("button", { name: "memory.deleteItem:I use metric units" }),
    );
    expect(screen.queryByText("I use metric units")).not.toBeInTheDocument();

    expect(await screen.findByText("I use metric units")).toBeVisible();
    expect(toast).toHaveBeenCalledWith(expect.objectContaining({ title: "memory.notDeleted" }));
  });

  it.each<[string, () => Response]>([
    ["got lost", () => HttpResponse.error()],
    ["came from a gateway", () => new HttpResponse(null, { status: 504 })],
  ])("does not say that an item is still there when the answer %s", async (_, answer) => {
    const { user } = await openMemory();
    const button = await screen.findByRole("button", {
      name: "memory.deleteItem:I use metric units",
    });
    server.use(
      http.delete(`${MEMORY_URL}/${UNITS}`, () => {
        memories = [{ ...memories[1], text: "I want n with every mean" }];
        return answer();
      }),
    );
    await user.click(button);

    // The changed one shows that the list was read again.
    expect(await screen.findByText("I want n with every mean")).toBeVisible();
    expect(screen.queryByText("I use metric units")).not.toBeInTheDocument();
    expect(toast).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ title: "memory.notCertain" }),
    );
  });

  it("says that it is an old list when it could not be read again", async () => {
    const { user } = await openMemory();
    await screen.findByText("I use metric units");
    server.mount(routes.listMemories, { status: 504 });
    await returnToTab();

    expect(await screen.findByText("memory.failed")).toBeVisible();
    expect(screen.getByText("I use metric units")).toBeVisible();
    memories = memories.slice(1);
    server.mount(routes.listMemories, { body: { items: memories } });
    await user.click(screen.getByRole("button", { name: "failed.retry" }));
    await waitFor(() => expect(screen.queryByText("memory.failed")).not.toBeInTheDocument());
    expect(screen.queryByText("I use metric units")).not.toBeInTheDocument();
  });

  it("deletes everything after a question", async () => {
    const spy = server.mount(routes.deleteAllMemories, { status: 204 });
    const { user, tab } = await openMemory();
    await user.click(await screen.findByRole("button", { name: "memory.deleteAll" }));

    const dialog = await screen.findByRole("alertdialog", {
      name: "memory.deleteAllTitle",
    });
    expect(spy.called).toBe(false);
    memories = [];
    await user.click(within(dialog).getByRole("button", { name: "chats.delete" }));

    expect(await screen.findByText("memory.empty.title")).toBeVisible();
    expect(tab).toHaveTextContent("memory.empty.body");
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    expect(within(tab).getByRole("group", { name: "lists.memory" })).toHaveFocus();
  });

  it("keeps everything when not all of it could be deleted", async () => {
    server.mount(routes.deleteAllMemories, { status: 500 });
    const { user } = await openMemory();
    await user.click(await screen.findByRole("button", { name: "memory.deleteAll" }));
    await user.click(await screen.findByRole("button", { name: "chats.delete" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("memory.notAllDeleted");
    await user.click(screen.getByRole("button", { name: "chats.cancel" }));

    expect(screen.getByRole("button", { name: "memory.deleteAll" })).toHaveFocus();
    expect(screen.getByText("I use metric units")).toBeVisible();
  });

  it("closes the question about everything for good when it is no longer offered", async () => {
    const { user } = await openMemory();
    await user.click(await screen.findByRole("button", { name: "memory.deleteAll" }));
    await screen.findByRole("alertdialog");
    const both = memories;
    memories = both.slice(0, 1);
    await returnToTab();
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());

    memories = both;
    await returnToTab();
    expect(await screen.findByRole("button", { name: "memory.deleteAll" })).toBeVisible();
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });

  it("reads the list again when the answer to deleting everything got lost", async () => {
    const { user } = await openMemory();
    await user.click(await screen.findByRole("button", { name: "memory.deleteAll" }));
    const button = await screen.findByRole("button", { name: "chats.delete" });
    server.use(
      http.delete(MEMORY_URL, () => {
        memories = [];
        return HttpResponse.error();
      }),
    );
    await user.click(button);

    expect(await screen.findByText("memory.empty.title")).toBeVisible();
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });

  it("says at once that it is not certain without a network, and lets go", async () => {
    const { user } = await openMemory();
    await user.click(await screen.findByRole("button", { name: "memory.deleteAll" }));
    server.use(http.all("*", () => HttpResponse.error()));
    act(() => onlineManager.setOnline(false));
    await user.click(await screen.findByRole("button", { name: "chats.delete" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("memory.notCertain");
    await user.click(screen.getByRole("button", { name: "chats.cancel" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
  });

  it("offers another try when it did not load", async () => {
    server.mount(routes.listMemories, { status: 403 });
    const { user } = await openMemory();
    expect(await screen.findByText("memory.failed")).toBeVisible();

    server.mount(routes.listMemories, { body: { items: memories } });
    await user.click(screen.getByRole("button", { name: "failed.retry" }));

    expect(await screen.findByText("I use metric units")).toBeVisible();
  });
});

describe("in an answer", () => {
  it("deletes what the answer saved, which is then gone from the list too", async () => {
    mountDelete();
    const user = await openChat([createPart(), { type: "text", text: "I will do that." }]);
    expect(await screen.findByText("memory.saved:I use metric units")).toBeVisible();

    await user.click(
      await screen.findByRole("button", { name: "memory.deleteItem:I use metric units" }),
    );

    const gone = await screen.findByText("memory.gone");
    expect(gone).toHaveFocus();
    memories = memories.slice(1);
    await user.click(screen.getByRole("button", { name: /^lists\.open:/ }));
    await user.click(await screen.findByRole("tab", { name: "lists.memory" }));
    await screen.findByText("I want the sample size with every mean");
    expect(screen.queryByText("I use metric units")).not.toBeInTheDocument();
  });

  it("says when another tab deleted what it saved", async () => {
    await openChat([createPart()]);
    await screen.findByRole("button", { name: "memory.deleteItem:I use metric units" });

    memories = [];
    await returnToTab();

    expect(await screen.findByText("memory.gone")).toBeVisible();
    expect(screen.queryByRole("button", { name: /^memory\.deleteItem/ })).not.toBeInTheDocument();
  });

  it("can delete what it saved when the list does not load", async () => {
    server.mount(routes.listMemories, { status: 504 });
    // Another tab was first.
    const spy = server.mount(routes.deleteMemory, { status: 404, body: {} });
    const user = await openChat([createPart()]);
    await user.click(
      await screen.findByRole("button", { name: "memory.deleteItem:I use metric units" }),
    );

    await waitFor(() => expect(spy.called).toBe(true));
    await screen.findByText("memory.gone");
    await returnToTab();
    expect(screen.getByText("memory.gone")).toBeVisible();
    expect(toast).not.toHaveBeenCalled();
  });

  it("shows the old words of what it replaced or removed", async () => {
    await openChat([
      createPart({ action: "replaced", previousText: "I use imperial units" }),
      createPart({ action: "removed", id: SIZE, text: "I work in Kelvin" }),
    ]);

    expect(await screen.findByText("memory.previous:I use imperial units")).toBeVisible();
    expect(screen.getByText("memory.removed:I work in Kelvin")).toBeVisible();
    expect(await screen.findAllByRole("button", { name: /^memory\.deleteItem/ })).toHaveLength(1);
  });

  it("names what it took from the memory and leads to the list", async () => {
    const user = await openChat([
      used(1, SIZE, "I want the sample size with every mean"),
      { type: "text", text: "0.41, n = 12【1】." },
    ]);
    expect(
      await screen.findByText("memory.quoted:I want the sample size with every mean"),
    ).toBeVisible();
    expect(screen.getByText("0.41, n = 12.")).toBeVisible();
    expect(screen.queryByRole("heading", { name: "sources.title" })).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "memory.used" }));

    expect(await screen.findByRole("tab", { name: "lists.memory" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    expect(await screen.findByText("memory.kinds.habit · memory.fromDeleted")).toBeVisible();
  });

  it("does not name an item twice when it saved and used it", async () => {
    await openChat([
      createPart(),
      used(1, UNITS, "I use metric units"),
      { type: "text", text: "Noted【1】." },
    ]);

    expect(await screen.findByText(/^memory\.saved/)).toBeVisible();
    expect(screen.queryByRole("button", { name: "memory.used" })).not.toBeInTheDocument();
  });

  describe("while it is written", () => {
    const first = { ...createPart({ id: SIZE, text: "I want the sample size" }), position: 1 };
    const second = { ...createPart(), position: 2 };
    let events: ReturnType<typeof mountEvents>;

    beforeEach(async () => {
      turn = createAssistantTurn({ question: "Which mean?" });
      memories = memories.slice(1);
      events = mountEvents();
      await openChat([]);
    });

    it("never calls an item gone that the list does not have yet", async () => {
      await events.send(first);
      await screen.findByRole("button", { name: "memory.deleteItem:I want the sample size" });

      const late = Promise.withResolvers();
      const list = server.mount(routes.listMemories, {
        body: () => ({ items: memories }),
        unblock: late.promise,
      });
      memories = [createAssistantMemory({ id: UNITS })];
      await events.send(second);
      const button = await screen.findByRole("button", {
        name: "memory.deleteItem:I use metric units",
      });
      await waitFor(() => expect(list.called).toBe(true));
      expect(screen.queryByText("memory.gone")).not.toBeInTheDocument();
      late.resolve(undefined);

      // The other one is not in this list, which shows that it arrived.
      expect(await screen.findByText("memory.gone")).toBeVisible();
      expect(button).toBeVisible();
    });

    it("reads the list again when an item is saved during a read", async () => {
      const before = memories;
      const late = Promise.withResolvers();
      const list = server.mount(routes.listMemories, {
        unblock: late.promise,
        body: (call: SpyCall) => ({ items: call === list.calls[0] ? before : memories }),
      });
      await events.send(first);
      await waitFor(() => expect(list.callCount).toBe(1));
      memories = [createAssistantMemory({ id: UNITS })];
      await events.send(second);
      const button = await screen.findByRole("button", {
        name: "memory.deleteItem:I use metric units",
      });
      late.resolve(undefined);

      // Only the later read lacks the first item.
      expect(await screen.findByText("memory.gone")).toBeVisible();
      expect(button).toBeVisible();
    });
  });
});
