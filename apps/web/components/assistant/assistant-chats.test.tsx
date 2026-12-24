import {
  createAssistantStatus,
  createAssistantThread,
  createAssistantTurn,
  createSession,
  createUseSessionResult,
} from "@/test/factories";
import type { SpyCall } from "@/test/msw/mount";
import { server } from "@/test/msw/server";
import { act, render, screen, userEvent, waitFor, within } from "@/test/test-utils";
import { focusManager, onlineManager, QueryClient } from "@tanstack/react-query";
import { http, HttpResponse } from "msw";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FRESH_FOR_MS } from "~/providers/QueryProvider";

import { contract } from "@repo/api/contract";
import type { AssistantThread, AssistantTurn } from "@repo/api/domains/assistant/assistant.schema";
import { useSession } from "@repo/auth/client";
import { SidebarProvider } from "@repo/ui/components/sidebar";
import { toast } from "@repo/ui/hooks/use-toast";

import { AssistantProvider } from "./assistant-context";
import { AssistantDock } from "./assistant-dock";
import {
  assistantPanelState,
  forgetAssistantPanel,
  updateAssistantPanel,
} from "./assistant-storage";

const { assistant: routes } = contract;
const USER_ID = "user-1";
const PSII = "11111111-1111-4111-8111-111111111111";
const NPQ = "22222222-2222-4222-8222-222222222222";

const createTurn = (overrides: Partial<AssistantTurn> = {}) =>
  createAssistantTurn({
    ...{ question: "Which macro computes NPQ?", state: "succeeded" },
    answer: [{ type: "text", text: "The one called NPQ." }],
    finishedAt: "2026-12-24T10:00:05.000Z",
    ...overrides,
  });
const createThread = (id: string, title: string) =>
  createAssistantThread({ id, title, turns: [createTurn()] });

/** The server's chats. A test changes them as another tab would. */
let threads: AssistantThread[];

const idOf = ({ params }: SpyCall) => String(params.id);

const mountList = (pageSize = 20) =>
  server.mount(routes.listThreads, {
    body: ({ query }: SpyCall) => {
      const page = Number(query.page);
      return {
        items: threads.slice((page - 1) * pageSize, page * pageSize),
        page,
        pageSize,
        totalPages: Math.ceil(threads.length / pageSize),
        totalCount: threads.length,
      };
    },
  });

function mountChats(pageSize?: number) {
  mountList(pageSize);
  server.mount(routes.getThread, {
    body: (call: SpyCall) => threads.find(({ id }) => id === idOf(call)),
  });
}

/** As a reload finds the tab: the panel open on a chat, or on a new one. */
function renderPanel(threadId: string | null = PSII, queryClient?: QueryClient) {
  updateAssistantPanel(USER_ID, { isOpen: true, threadId });
  return render(
    <SidebarProvider>
      <AssistantProvider userId={USER_ID} isEnabled>
        <AssistantDock />
      </AssistantProvider>
    </SidebarProvider>,
    { queryClient },
  );
}

async function openList(threadId: string | null = PSII) {
  const user = userEvent.setup();
  renderPanel(threadId);
  await user.click(await screen.findByRole("button", { name: /^lists\.open:/ }));
  return { user, tab: await screen.findByRole("tabpanel", { name: "lists.chats" }) };
}

const chatButtons = () =>
  within(screen.getByRole("list"))
    .getAllByRole("button")
    .filter((button) => !button.hasAttribute("aria-haspopup"))
    .map((button) => button.firstChild?.textContent);

const pick = async (
  user: ReturnType<typeof userEvent.setup>,
  title: string,
  action: "rename" | "delete",
) => {
  await user.click(await screen.findByRole("button", { name: `chats.actions:${title}` }));
  await user.click(await screen.findByRole("menuitem", { name: `chats.${action}` }));
};

beforeEach(() => {
  threads = [createThread(PSII, "PSII efficiency"), createThread(NPQ, "NPQ macro")];
  vi.mocked(useSession).mockReturnValue(
    createUseSessionResult({ data: createSession({ user: { id: USER_ID } }) }),
  );
  server.mount(routes.getStatus, {
    body: createAssistantStatus({ canMakeChanges: false }),
  });
});

/** As without a network: nothing arrives, and the browser says so. */
function goOffline() {
  server.use(http.all("*", () => HttpResponse.error()));
  act(() => onlineManager.setOnline(false));
}

afterEach(() => {
  onlineManager.setOnline(true);
  focusManager.setFocused(undefined);
  forgetAssistantPanel();
  sessionStorage.clear();
  vi.restoreAllMocks();
  vi.mocked(useSession).mockReturnValue(createUseSessionResult());
});

describe("the list", () => {
  it("opens another chat, and marks the one that is open", async () => {
    mountChats();
    const { user } = await openList();
    expect(await screen.findByRole("button", { name: /^PSII efficiency/ })).toHaveAttribute(
      "aria-current",
      "true",
    );

    await user.click(screen.getByRole("button", { name: /^NPQ macro/ }));

    expect(await screen.findByText("The one called NPQ.")).toBeVisible();
    expect(await screen.findByRole("button", { name: "lists.open:NPQ macro" })).toBeVisible();
    expect(screen.getByRole("textbox", { name: "composer.label" })).toHaveFocus();
    expect(assistantPanelState()?.threadId).toBe(NPQ);
  });

  it("marks a chat that waits for a yes and one whose last answer failed", async () => {
    threads[0].isWaitingForYes = true;
    threads[1].didLastAnswerFail = true;
    mountChats();
    await openList();
    expect(await screen.findByRole("button", { name: /^PSII efficiency/ })).toHaveTextContent(
      /· chats\.waiting$/,
    );
    expect(screen.getByRole("button", { name: /^NPQ macro/ })).toHaveTextContent(
      /· chats\.lastFailed$/,
    );
  });

  it("shows further chats on request and moves the focus to the first of them", async () => {
    threads = Array.from({ length: 5 }, (_, index) =>
      createThread(crypto.randomUUID(), `Chat ${index + 1}`),
    );
    mountList(2);
    const { user } = await openList(null);
    await screen.findByRole("button", { name: /^Chat 2/ });
    // A chat used in another tab moves to the top, and the last one of page 1 to page 2.
    threads = [threads[4], ...threads.slice(0, 4)];

    await user.click(screen.getByRole("button", { name: "chats.more" }));
    await waitFor(() => expect(screen.getByRole("button", { name: /^Chat 3/ })).toHaveFocus());
    expect(chatButtons()).toEqual(["Chat 1", "Chat 2", "Chat 3"]);

    await user.click(screen.getByRole("button", { name: "chats.more" }));
    // It stood on no page, so all of them are read again.
    await waitFor(() =>
      expect(chatButtons()).toEqual(["Chat 5", "Chat 1", "Chat 2", "Chat 3", "Chat 4"]),
    );
    expect(screen.queryByRole("button", { name: "chats.more" })).not.toBeInTheDocument();
  });

  it("keeps the chats it has when the next ones do not load", async () => {
    mountChats(1);
    const { user } = await openList();
    await screen.findByRole("button", { name: /^PSII efficiency/ });
    server.mount(routes.listThreads, { status: 400 });

    await user.click(screen.getByRole("button", { name: "chats.more" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("chats.moreFailed");
    expect(chatButtons()).toEqual(["PSII efficiency"]);
    mountChats(1);
    await user.click(screen.getByRole("button", { name: "chats.more" }));
    expect(await screen.findByRole("button", { name: /^NPQ macro/ })).toBeVisible();
  });

  it("says what to do without any chat", async () => {
    threads = [];
    mountList();
    const { tab } = await openList(null);
    expect(await within(tab).findByText("chats.empty.title")).toBeVisible();
    expect(tab).toHaveTextContent("chats.empty.body");
  });

  it("can be asked for again after it did not load", async () => {
    server.mount(routes.listThreads, { status: 400 });
    const { user } = await openList(null);
    expect(await screen.findByText("chats.failed")).toBeVisible();

    mountList();
    await user.click(screen.getByRole("button", { name: "failed.retry" }));
    expect(await screen.findByRole("button", { name: /^NPQ macro/ })).toBeVisible();
  });

  it("says that it is an old list when it could not be read again", async () => {
    mountChats();
    const { user } = await openList();
    await screen.findByRole("button", { name: /^NPQ macro/ });
    server.mount(routes.listThreads, { status: 504 });
    await act(async () => {
      focusManager.setFocused(false);
      focusManager.setFocused(true);
      await Promise.resolve();
    });

    expect(await screen.findByText("chats.failed")).toBeVisible();
    expect(chatButtons()).toEqual(["PSII efficiency", "NPQ macro"]);
    threads = threads.slice(0, 1);
    mountList();
    await user.click(screen.getByRole("button", { name: "failed.retry" }));
    expect(screen.getByRole("group", { name: "lists.chats" })).toHaveFocus();
    await waitFor(() => expect(screen.queryByText("chats.failed")).not.toBeInTheDocument());
    expect(chatButtons()).toEqual(["PSII efficiency"]);
  });

  it("does not go back to a chat that was deleted elsewhere", async () => {
    mountChats();
    const { user } = await openList();
    await screen.findByRole("button", { name: /^PSII efficiency/ });
    const gone = server.mount(routes.getThread, { status: 404, body: {} });

    await user.click(screen.getByRole("button", { name: "lists.back" }));

    expect(await screen.findByText("refused.gone.title")).toBeVisible();
    expect(screen.getByRole("button", { name: "lists.open:newChat" })).toBeVisible();
    expect(gone.callCount).toBe(1);
  });

  describe("while an older read of the chat is still on its way", () => {
    async function openChatWithLateRead() {
      const [old] = threads;
      mountChats();
      const user = userEvent.setup();
      renderPanel();
      await screen.findByRole("region", { name: "chat" });
      const showList = () =>
        user.click(screen.getByRole("button", { name: "lists.open:PSII efficiency" }));
      const goBack = () => user.click(screen.getByRole("button", { name: "lists.back" }));
      await showList();
      const late = Promise.withResolvers();
      const read = server.mount(routes.getThread, { body: old, unblock: late.promise });
      await goBack();
      await waitFor(() => expect(read.called).toBe(true));
      /** The old answer comes after all. Nobody may still be listening for it. */
      const release = async () => {
        await waitFor(() => expect(read.calls[0].signal.aborted).toBe(true));
        late.resolve(undefined);
      };
      return { user, showList, goBack, release };
    }

    it("keeps a question that was accepted while the list was open", async () => {
      const { user, showList, goBack, release } = await openChatWithLateRead();
      const accepted = Promise.withResolvers();
      const sent = server.mount(routes.sendQuestion, {
        body: ({ body }: SpyCall) => {
          const { turnId: id, question } = body as { turnId: string; question: string };
          const turn = createTurn({ id, question });
          threads = [{ ...threads[0], turns: [...threads[0].turns, turn] }, threads[1]];
          return turn;
        },
        unblock: accepted.promise,
      });
      await user.type(screen.getByRole("textbox", { name: "composer.label" }), "And Phi2?{Enter}");
      await waitFor(() => expect(sent.called).toBe(true));
      await showList();
      mountChats();
      accepted.resolve(undefined);
      await waitFor(() => expect(screen.getByRole("button", { name: /^NPQ macro/ })).toBeEnabled());

      await goBack();
      await release();

      expect(screen.getByRole("region", { name: "chat" })).toHaveTextContent("And Phi2?");
      expect(screen.getByRole("textbox", { name: "composer.label" })).toHaveValue("");
    });

    it("does not bring back a chat that was deleted elsewhere", async () => {
      const { showList, goBack, release } = await openChatWithLateRead();
      threads = [threads[1]];
      mountChats();
      server.mount(routes.getThread, { status: 404, body: {} });
      await showList();
      await screen.findByRole("button", { name: /^NPQ macro/ });
      expect(screen.queryByRole("button", { name: /^PSII efficiency/ })).toBeNull();

      await goBack();
      await release();

      expect(await screen.findByText("refused.gone.title")).toBeVisible();
      expect(screen.queryByRole("region", { name: "chat" })).toBeNull();
    });
  });

  it("lets no other chat in while a question is on its way", async () => {
    mountChats();
    server.mount(routes.sendQuestion, { delay: "infinite" });
    const user = userEvent.setup();
    renderPanel();
    await screen.findByRole("region", { name: "chat" });
    await user.type(screen.getByRole("textbox", { name: "composer.label" }), "And Phi2?{Enter}");
    await user.click(screen.getByRole("button", { name: "lists.open:PSII efficiency" }));

    expect(await screen.findByRole("button", { name: /^NPQ macro/ })).toBeDisabled();
    expect(screen.getByRole("button", { name: /^PSII efficiency/ })).toBeEnabled();
  });
});

describe("renaming", () => {
  it("saves the new name for the list and the open chat, and gives the focus back", async () => {
    mountChats();
    const renamed = server.mount(routes.renameThread, {
      body: ({ body }: SpyCall) => {
        const { title } = body as { title: string };
        threads = threads.map((thread) => (thread.id === PSII ? { ...thread, title } : thread));
        return threads[0];
      },
    });
    const { user } = await openList();
    await pick(user, "PSII efficiency", "rename");

    const box = await screen.findByRole("textbox", { name: "chats.renameTitle" });
    expect(box).toHaveValue("PSII efficiency");
    await user.clear(box);
    expect(screen.getByRole("button", { name: "chats.save" })).toBeDisabled();
    await user.type(box, "Drought lines{Enter}");

    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(renamed.params).toEqual({ id: PSII });
    expect(chatButtons()).toEqual(["Drought lines", "NPQ macro"]);
    expect(screen.getByRole("button", { name: "chats.actions:Drought lines" })).toHaveFocus();
    await user.click(screen.getByRole("button", { name: "lists.back" }));
    expect(screen.getByRole("button", { name: "lists.open:Drought lines" })).toBeVisible();
  });

  it("keeps the new name when the chat was still being read", async () => {
    const old = threads[0];
    mountChats();
    const late = Promise.withResolvers();
    const read = server.mount(routes.getThread, { body: old, unblock: late.promise });
    server.mount(routes.renameThread, {
      body: () => {
        threads = [{ ...old, title: "Drought lines" }, threads[1]];
        return threads[0];
      },
    });
    const { user } = await openList();
    await waitFor(() => expect(read.called).toBe(true));
    await pick(user, "PSII efficiency", "rename");
    const box = await screen.findByRole("textbox", { name: "chats.renameTitle" });
    await user.clear(box);
    await user.type(box, "Drought lines{Enter}");
    await screen.findByRole("button", { name: /^Drought lines/ });

    mountChats();
    late.resolve(undefined);
    await user.click(screen.getByRole("button", { name: "lists.back" }));
    expect(await screen.findByRole("button", { name: "lists.open:Drought lines" })).toBeVisible();
  });

  it("says at once that it was not saved without a network, and lets go", async () => {
    mountChats();
    const { user } = await openList();
    await pick(user, "NPQ macro", "rename");
    goOffline();
    await user.type(
      await screen.findByRole("textbox", { name: "chats.renameTitle" }),
      " v2{Enter}",
    );

    expect(await screen.findByRole("alert")).toHaveTextContent("chats.renameFailed");
    await user.click(screen.getByRole("button", { name: "chats.cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });

  it("keeps the dialog and the typed name when it was not saved", async () => {
    mountChats();
    server.mount(routes.renameThread, { status: 500 });
    const { user } = await openList();
    await pick(user, "NPQ macro", "rename");
    await user.type(
      await screen.findByRole("textbox", { name: "chats.renameTitle" }),
      " v2{Enter}",
    );

    expect(await screen.findByRole("alert")).toHaveTextContent("chats.renameFailed");
    expect(screen.getByRole("textbox", { name: "chats.renameTitle" })).toHaveValue("NPQ macro v2");
    // The dialog's Escape is not the panel's.
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(chatButtons()).toEqual(["PSII efficiency", "NPQ macro"]);
  });
});

describe("deleting", () => {
  /** Says yes, with a server that has already let go of the chat when the list is read again. */
  async function confirmDelete(user: ReturnType<typeof userEvent.setup>, gone: string) {
    const button = await screen.findByRole("button", { name: "chats.delete" });
    threads = threads.filter(({ id }) => id !== gone);
    await user.click(button);
  }

  it("asks first, and does nothing on Cancel", async () => {
    mountChats();
    const removed = server.mount(routes.deleteThread);
    const { user } = await openList();
    await pick(user, "NPQ macro", "delete");

    const dialog = await screen.findByRole("alertdialog", { name: "chats.deleteTitle" });
    expect(dialog).toHaveTextContent("chats.deleteBody:NPQ macro");
    await user.click(within(dialog).getByRole("button", { name: "chats.cancel" }));
    await waitFor(() => expect(dialog).not.toBeInTheDocument());
    expect(removed.called).toBe(false);
    expect(screen.getByRole("button", { name: "chats.actions:NPQ macro" })).toHaveFocus();
  });

  it.each([
    ["deletes a chat", 204],
    ["takes a chat away that another tab deleted", 404],
  ])("%s, and keeps the open one", async (_, status) => {
    mountChats();
    const removed = server.mount(routes.deleteThread, { status });
    const { user } = await openList();
    await pick(user, "NPQ macro", "delete");
    await confirmDelete(user, NPQ);

    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    expect(removed.params).toEqual({ id: NPQ });
    expect(chatButtons()).toEqual(["PSII efficiency"]);
    await waitFor(() => expect(screen.getByRole("group", { name: "lists.chats" })).toHaveFocus());
    expect(assistantPanelState()?.threadId).toBe(PSII);
  });

  it("leaves a new chat behind when the open one is deleted, though its answer was running", async () => {
    threads[0].turns = [createTurn({ state: "running", answer: [], finishedAt: null })];
    mountChats();
    server.mount(routes.deleteThread);
    server.mount(routes.watchTurn, { body: () => new ReadableStream() });
    const { user } = await openList();
    await pick(user, "PSII efficiency", "delete");
    await confirmDelete(user, PSII);

    await waitFor(() => expect(chatButtons()).toEqual(["NPQ macro"]));
    expect(assistantPanelState()?.threadId).toBeNull();
    await user.click(screen.getByRole("button", { name: "lists.back" }));
    expect(await screen.findByText("firstOpen.title")).toBeVisible();
    expect(screen.queryByText("refused.gone.title")).not.toBeInTheDocument();
    expect(screen.queryByText("feedback.question")).not.toBeInTheDocument();
  });

  it("says at once that it was not deleted without a network, and lets go for good", async () => {
    mountChats();
    const { user } = await openList();
    await pick(user, "NPQ macro", "delete");
    goOffline();
    await user.click(await screen.findByRole("button", { name: "chats.delete" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("chats.deleteFailed");
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());

    mountChats();
    const removed = server.mount(routes.deleteThread);
    const list = server.mount(routes.listThreads, { status: 400 });
    act(() => onlineManager.setOnline(true));
    await waitFor(() => expect(list.called).toBe(true));
    expect(removed.called).toBe(false);
  });

  it("keeps the chat and says so when the server did not delete it", async () => {
    mountChats();
    server.mount(routes.deleteThread, { status: 500 });
    const { user } = await openList();
    await pick(user, "NPQ macro", "delete");
    await user.click(await screen.findByRole("button", { name: "chats.delete" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("chats.deleteFailed");
    await user.click(screen.getByRole("button", { name: "chats.cancel" }));
    await waitFor(() => expect(chatButtons()).toEqual(["PSII efficiency", "NPQ macro"]));
  });
});

describe("whether the last chat was helpful", () => {
  const QUESTION = "feedback.question";
  const mountFeedback = (status = 200) =>
    server.mount(routes.recordFeedback, {
      status,
      body: ({ body }: SpyCall) => {
        const { answer, improvement = null } = body as { answer: "no"; improvement?: string };
        const feedback = { answer, improvement, answeredAt: "2026-12-24T10:01:00.000Z" };
        threads = threads.map((thread) => ({ ...thread, feedback }));
        return feedback;
      },
    });
  async function startNewChat() {
    const user = userEvent.setup();
    renderPanel();
    await screen.findByRole("button", { name: "lists.open:PSII efficiency" });
    await user.click(screen.getByRole("button", { name: "newChat" }));
    return user;
  }

  it("asks once, with the new chat ready for its question", async () => {
    mountChats();
    const saved = mountFeedback();
    const user = await startNewChat();
    expect(screen.getByText(QUESTION)).toBeVisible();
    expect(screen.getByText("PSII efficiency")).toBeVisible();
    expect(screen.getByRole("textbox", { name: "composer.label" })).toHaveFocus();

    await user.click(screen.getByRole("button", { name: "feedback.yes" }));
    expect(screen.queryByText(QUESTION)).not.toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "composer.label" })).toHaveFocus();
    await waitFor(() => expect(saved.body).toEqual({ answer: "yes" }));

    await user.click(screen.getByRole("button", { name: "lists.open:newChat" }));
    await user.click(await screen.findByRole("button", { name: /^PSII efficiency/ }));
    await user.click(await screen.findByRole("button", { name: "newChat" }));
    expect(screen.queryByText(QUESTION)).not.toBeInTheDocument();
    expect(saved.callCount).toBe(1);
  });

  it("does not ask again while the answer is still being saved", async () => {
    mountChats();
    server.mount(routes.recordFeedback, { delay: "infinite" });
    const user = await startNewChat();
    await user.click(screen.getByRole("button", { name: "feedback.yes" }));

    await user.click(screen.getByRole("button", { name: "lists.open:newChat" }));
    await user.click(await screen.findByRole("button", { name: /^PSII efficiency/ }));
    await screen.findByRole("button", { name: "lists.open:PSII efficiency" });
    await user.click(screen.getByRole("button", { name: "newChat" }));
    expect(screen.getByText("firstOpen.title")).toBeVisible();
    expect(screen.queryByText(QUESTION)).not.toBeInTheDocument();
  });

  it("does not ask what another tab was told", async () => {
    mountChats();
    const user = userEvent.setup();
    renderPanel(
      PSII,
      new QueryClient({ defaultOptions: { queries: { staleTime: FRESH_FOR_MS } } }),
    );
    await screen.findByRole("button", { name: "lists.open:PSII efficiency" });

    act(() => focusManager.setFocused(false));
    const answeredAt = "2026-12-24T10:01:00.000Z";
    const feedback = { answer: "yes" as const, improvement: null, answeredAt };
    // The name comes with the same read, and shows that it arrived.
    threads[0] = { ...threads[0], title: "Drought lines", feedback };
    act(() => focusManager.setFocused(true));
    await screen.findByRole("button", { name: "lists.open:Drought lines" });

    await user.click(screen.getByRole("button", { name: "newChat" }));
    expect(screen.getByText("firstOpen.title")).toBeVisible();
    expect(screen.queryByText(QUESTION)).not.toBeInTheDocument();
  });

  it("keeps the line that was typed after No while the chats are looked at", async () => {
    mountChats();
    const user = await startNewChat();
    await user.click(screen.getByRole("button", { name: "feedback.no" }));
    await user.type(screen.getByRole("textbox", { name: "feedback.missing" }), "The sample size");

    await user.click(screen.getByRole("button", { name: "lists.open:newChat" }));
    await user.click(screen.getByRole("button", { name: "lists.back" }));
    expect(screen.getByRole("textbox", { name: "feedback.missing" })).toHaveValue(
      "The sample size",
    );
  });

  it("takes one line after No, in the same answer", async () => {
    mountChats();
    const saved = mountFeedback();
    const user = await startNewChat();
    await user.click(screen.getByRole("button", { name: "feedback.no" }));
    const line = screen.getByRole("textbox", { name: "feedback.missing" });
    expect(line).toHaveFocus();
    expect(saved.called).toBe(false);

    await user.type(line, "The sample size{Enter}");
    await waitFor(() =>
      expect(saved.body).toEqual({ answer: "no", improvement: "The sample size" }),
    );
    expect(line).not.toBeInTheDocument();
  });

  it.each([
    ["nothing was said", false, "dismissed"],
    ["No was said without a line", true, "no"],
  ])("closes the question when the next one is asked and %s", async (_, saysNo, answer) => {
    mountChats();
    const saved = mountFeedback();
    server.mount(routes.sendQuestion, { delay: "infinite" });
    const user = await startNewChat();
    if (saysNo) await user.click(screen.getByRole("button", { name: "feedback.no" }));
    await user.type(
      screen.getByRole("textbox", { name: "composer.label" }),
      "What is Phi2?{Enter}",
    );

    await waitFor(() => expect(saved.body).toEqual({ answer }));
    expect(screen.queryByText(QUESTION)).not.toBeInTheDocument();
  });

  it.each<[string, Partial<AssistantThread>]>([
    [
      "that was asked about before",
      { feedback: { answer: "yes", improvement: null, answeredAt: "2026-12-24T10:01:00.000Z" } },
    ],
    [
      "without an answer",
      {
        turns: [
          createTurn({ ...{ state: "failed", failureReason: "provider_error" }, answer: [] }),
        ],
      },
    ],
  ])("is not asked about a chat %s", async (_, overrides) => {
    threads[0] = { ...threads[0], ...overrides };
    mountChats();
    await startNewChat();
    expect(screen.getByText("firstOpen.title")).toBeVisible();
    expect(screen.queryByText(QUESTION)).not.toBeInTheDocument();
  });

  it("says when an answer was not saved", async () => {
    mountChats();
    mountFeedback(500);
    const user = await startNewChat();
    await user.click(screen.getByRole("button", { name: "feedback.yes" }));
    await waitFor(() => expect(toast).toHaveBeenCalledWith({ title: "feedback.notSaved" }));
  });
});
