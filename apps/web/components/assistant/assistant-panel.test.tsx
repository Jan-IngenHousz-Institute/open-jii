import {
  PlatformHeaderDetail,
  PlatformHeaderProvider,
} from "@/components/navigation/site-header/platform-header-context";
import { mountEvents } from "@/test/assistant-events";
import {
  createAssistantStatus,
  createAssistantThread,
  createAssistantTurn,
  createExperimentAccess,
  createSession,
  createUseSessionResult,
} from "@/test/factories";
import { server } from "@/test/msw/server";
import { act, fireEvent, render, screen, userEvent, waitFor, within } from "@/test/test-utils";
import { formatDateTime } from "@/util/date";
import { QueryClient } from "@tanstack/react-query";
import { usePathname } from "next/navigation";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { contract } from "@repo/api/contract";
import type {
  AssistantTurn,
  AssistantTurnEvent,
} from "@repo/api/domains/assistant/assistant.schema";
import { useSession } from "@repo/auth/client";
import { SidebarProvider, useSidebar } from "@repo/ui/components/sidebar";
import { toast } from "@repo/ui/hooks/use-toast";

import { AssistantButton } from "./assistant-button";
import { AssistantProvider } from "./assistant-context";
import { AssistantDock } from "./assistant-dock";
import { forgetAssistantPanel, updateAssistantPanel } from "./assistant-storage";

const { assistant: routes } = contract;
const THREAD_ID = "11111111-1111-4111-8111-111111111111";
const TURN_ID = "22222222-2222-4222-8222-222222222222";
const NEXT_ID = "33333333-3333-4333-8333-333333333333";
const QUESTION = "Which line keeps the highest PSII efficiency?";

const STATUS = createAssistantStatus();

const createTurn = (overrides: Partial<AssistantTurn> = {}) =>
  createAssistantTurn({ id: TURN_ID, question: QUESTION, ...overrides });

const createThread = (...turns: AssistantTurn[]) => createAssistantThread({ id: THREAD_ID, turns });

const answered = (text: string, overrides: Partial<AssistantTurn> = {}) =>
  createTurn({ state: "succeeded", answer: [{ type: "text", text }], ...overrides });

const refusal = (code: string, details: object = {}) => ({
  defined: false,
  code: "CONFLICT",
  message: "Refused",
  data: { code, details },
});

const text = (position: number, value: string): AssistantTurnEvent => ({
  type: "text",
  text: value,
  position,
});

const signInAs = (id: string) =>
  vi
    .mocked(useSession)
    .mockReturnValue(createUseSessionResult({ data: createSession({ user: { id } }) }));

const surfaces = (userId: string, isEnabled = true) => (
  <SidebarProvider>
    <AssistantProvider userId={userId} isEnabled={isEnabled}>
      {isEnabled && <AssistantButton />}
      {isEnabled && <AssistantDock />}
    </AssistantProvider>
  </SidebarProvider>
);
const renderPlatform = () => render(surfaces("user-1"));

/** The ids that the panel gives its first question, so that the answers here can carry them. */
const withKnownIds = () =>
  vi.spyOn(crypto, "randomUUID").mockReturnValueOnce(THREAD_ID).mockReturnValueOnce(TURN_ID);

const end = (position: number): AssistantTurnEvent => ({
  type: "end",
  state: "succeeded",
  failureReason: null,
  canRetry: false,
  position,
});

const storedState = () =>
  JSON.parse(sessionStorage.getItem("openjii.assistant") ?? "null") as { threadId: string | null };

const turnIdOf = ({ body }: { body: unknown }) => (body as { turnId: string }).turnId;

function enter(question: string) {
  const box = screen.getByRole("textbox", { name: "composer.label" });
  fireEvent.change(box, { target: { value: question } });
  fireEvent.keyDown(box, { key: "Enter" });
  return box;
}

/** As a reload finds the tab: the panel open on a chat that was saved. */
function reopenChat(...turns: AssistantTurn[]) {
  const thread = server.mount(routes.getThread, { body: createThread(...turns) });
  updateAssistantPanel("user-1", { isOpen: true, threadId: THREAD_ID });
  return { thread, ...renderPlatform() };
}

async function openPanel() {
  const user = userEvent.setup();
  await user.click(screen.getByRole("button", { name: "title" }));
  return { user, box: await screen.findByRole("textbox", { name: "composer.label" }) };
}

const chat = () => screen.findByRole("region", { name: "chat" });

beforeEach(() => {
  signInAs("user-1");
  server.mount(routes.getStatus, { body: STATUS });
});

afterEach(() => {
  forgetAssistantPanel();
  sessionStorage.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.mocked(useSession).mockReturnValue(createUseSessionResult());
});

describe("asking", () => {
  it("draws the answer as it arrives and then as it was saved", async () => {
    const events = mountEvents();
    const sent = server.mount(routes.sendQuestion, { body: createTurn() });
    server.mount(routes.getThread, { body: createThread(createTurn()) });
    withKnownIds();
    renderPlatform();
    const { user, box } = await openPanel();

    await waitFor(() => expect(box).toHaveFocus());
    expect(screen.getByText("firstOpen.caution")).toBeVisible();
    expect(await screen.findByText("composer.left:34")).toBeVisible();

    await user.type(box, `${QUESTION}{Enter}`);
    expect(await within(await chat()).findByText("answer.working")).toBeVisible();
    expect(screen.getByText("answer.started")).toHaveRole("status");
    expect(sent.body).toMatchObject({ question: QUESTION, turnId: expect.any(String) as string });
    expect(box).toHaveValue("");
    expect(box).toHaveFocus();
    expect(await screen.findByRole("heading", { name: "PSII efficiency" })).toBeVisible();

    await events.send(text(1, "Line **B"), text(2, "** does 【1"), text(3, "】."));
    expect(await screen.findByText("B")).toHaveProperty("tagName", "STRONG");
    expect(await chat()).toHaveTextContent("Line B does.");

    // The next question can be written meanwhile, and Enter does not send it.
    await user.type(box, "And at low light?{Enter}");
    expect(sent.callCount).toBe(1);

    server.mount(routes.getThread, { body: createThread(answered("Line **B** does 【1】.")) });
    server.mount(routes.getStatus, { body: { ...STATUS, questionsLeft: 33 } });
    await events.send(end(4));

    expect(await screen.findByText("composer.left:33")).toBeVisible();
    expect(await chat()).toHaveTextContent("Line B does.");
    expect(screen.getByText("answer.finished")).toBeInTheDocument();
    expect(box).toHaveValue("And at low light?");
    expect(screen.getByRole("button", { name: "composer.send" })).toBeEnabled();
  });

  it("shows nothing for a kind of part it does not know, and the rest of the answer", async () => {
    const unknown = { type: "hologram", title: "From a newer server" };
    const { container } = reopenChat(
      createTurn({
        state: "succeeded",
        answer: [
          unknown as unknown as AssistantTurn["answer"][number],
          { type: "text", text: "Line B does." },
        ],
      }),
    );

    expect(await screen.findByText("Line B does.")).toBeVisible();
    expect(container).not.toHaveTextContent("newer server");
  });

  it("keeps every question and answer out of the browser's storage", async () => {
    mountEvents();
    server.mount(routes.sendQuestion, { body: createTurn() });
    server.mount(routes.getThread, { body: createThread(createTurn()) });
    renderPlatform();
    const { user, box } = await openPanel();
    await user.type(box, `${QUESTION}{Enter}`);
    await chat();
    await user.type(box, "An unsent one");

    expect(Object.keys(storedState()).sort()).toEqual(["isOpen", "threadId", "userId"]);
    const everything = JSON.stringify([{ ...sessionStorage }, { ...localStorage }]);
    expect(everything).not.toMatch(/PSII|unsent/);
  });

  it("sends a question once when Enter comes twice before the panel is drawn again", async () => {
    const sent = server.mount(routes.sendQuestion, { delay: "infinite" });
    reopenChat(answered("Line B does."));
    await chat();
    const box = screen.getByRole("textbox", { name: "composer.label" });
    fireEvent.change(box, { target: { value: "Why?" } });
    act(() => {
      fireEvent.keyDown(box, { key: "Enter" });
      fireEvent.keyDown(box, { key: "Enter" });
    });
    await waitFor(() => expect(box).toHaveAttribute("readonly"));
    await waitFor(() => expect(sent.called).toBe(true));
    expect(sent.callCount).toBe(1);
  });

  it("makes a new line with Shift+Enter", async () => {
    const sent = server.mount(routes.sendQuestion, { body: createTurn() });
    renderPlatform();
    const { user, box } = await openPanel();
    await user.type(box, "One{Shift>}{Enter}{/Shift}Two");
    expect(box).toHaveValue("One\nTwo");
    expect(sent.called).toBe(false);
  });

  it("says that a question is too long and does not send it", async () => {
    const sent = server.mount(routes.sendQuestion, { body: createTurn() });
    renderPlatform();
    const { user, box } = await openPanel();
    const spoken = screen.getAllByRole("status");
    fireEvent.change(box, { target: { value: "x".repeat(4001) } });
    await user.type(box, "{Enter}");

    const warning = screen.getByText("composer.tooLong:4001:4000");
    expect(warning).toBeVisible();
    expect(spoken).toContain(warning.parentElement);
    expect(box).toHaveValue("x".repeat(4001));
    expect(sent.called).toBe(false);
  });

  it.each([408, 503])("repeats a question with the same ids after a %d", async (status) => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const sent = server.mount(routes.sendQuestion, { status, body: {} });
      renderPlatform();
      fireEvent.click(screen.getByRole("button", { name: "title" }));
      const box = await screen.findByRole("textbox", { name: "composer.label" });
      fireEvent.change(box, { target: { value: QUESTION } });
      fireEvent.keyDown(box, { key: "Enter" });
      await waitFor(() => expect(sent.callCount).toBe(1));
      await act(() => vi.advanceTimersByTimeAsync(10_000));

      expect(await screen.findByText("refused.other.title")).toBeVisible();
      expect(box).toHaveValue(QUESTION);
      expect(sent.callCount).toBe(3);

      mountEvents();
      server.mount(routes.getThread, { body: createThread(createTurn()) });
      const again = server.mount(routes.sendQuestion, { body: createTurn() });
      fireEvent.keyDown(box, { key: "Enter" });
      await waitFor(() => expect(again.callCount).toBe(1));

      const ids = [...sent.calls, ...again.calls].map(
        (call) => `${String(call.params.id)} ${turnIdOf(call)}`,
      );
      expect(new Set(ids).size).toBe(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("asks again with a new id once the chat says that the question failed", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const sent = server.mount(routes.sendQuestion, { status: 503, body: {} });
      reopenChat(answered("Line B does."));
      await chat();
      const box = enter("Why?");
      await waitFor(() => expect(sent.callCount).toBe(1));
      const id = turnIdOf(sent);
      const failed = { state: "failed", failureReason: "interrupted", canRetry: true } as const;
      server.mount(routes.getThread, {
        body: createThread(
          answered("Line B does."),
          createTurn({ id, question: "Why?", ...failed }),
        ),
      });
      await act(() => vi.advanceTimersByTimeAsync(5_000));

      // The chat has the question, so it is no longer there to be sent.
      const retry = await screen.findByRole("button", { name: "failed.retry" });
      expect(box).toHaveValue("");
      expect(screen.queryByText("refused.other.title")).toBeNull();
      fireEvent.click(retry);
      await waitFor(() => expect(sent.callCount).toBe(4));
      expect(turnIdOf(sent)).not.toBe(id);
    } finally {
      vi.useRealTimers();
    }
  });

  it("starts another chat after New chat, though the last question was not confirmed", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const sent = server.mount(routes.sendQuestion, { status: 503, body: {} });
      reopenChat(answered("Line B does."));
      await chat();
      const box = enter("Why?");
      await waitFor(() => expect(sent.callCount).toBe(1));
      await act(() => vi.advanceTimersByTimeAsync(5_000));
      await screen.findByText("refused.other.title");

      fireEvent.click(screen.getByRole("button", { name: "newChat" }));
      fireEvent.keyDown(box, { key: "Enter" });
      await waitFor(() => expect(sent.callCount).toBe(4));
      expect(sent.params.id).not.toBe(THREAD_ID);
    } finally {
      vi.useRealTimers();
    }
  });

  it("does not repeat a question once somebody else has signed in", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const sent = server.mount(routes.sendQuestion, { status: 503, body: {} });
      const { rerender } = renderPlatform();
      fireEvent.click(screen.getByRole("button", { name: "title" }));
      await screen.findByRole("textbox", { name: "composer.label" });
      enter(QUESTION);
      await waitFor(() => expect(sent.callCount).toBe(1));
      // The first repeat is planned by now.
      await act(() => vi.advanceTimersByTimeAsync(200));

      signInAs("user-2");
      rerender(surfaces("user-1"));
      await act(() => vi.advanceTimersByTimeAsync(10_000));
      expect(sent.callCount).toBe(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("watches the next answer though the chat could not be read after the last one", async () => {
    const events = mountEvents();
    reopenChat(createTurn());
    await events.send(text(1, "Line B does."));
    server.mount(routes.getThread, { status: 503, body: {} });
    await events.send(end(2));
    await screen.findByText("answer.finished");

    server.mount(routes.sendQuestion, { body: createTurn({ id: NEXT_ID, question: "Why?" }) });
    enter("Why?");
    await waitFor(() =>
      expect(events.spy.calls.map(({ params }) => params.turnId)).toEqual([TURN_ID, NEXT_ID]),
    );
    expect(await chat()).toHaveTextContent("Line B does.");
  });

  it("gives up on a request that never gets an answer", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const sent = server.mount(routes.sendQuestion, { delay: "infinite" });
      renderPlatform();
      fireEvent.click(screen.getByRole("button", { name: "title" }));
      const box = await screen.findByRole("textbox", { name: "composer.label" });
      fireEvent.change(box, { target: { value: QUESTION } });
      fireEvent.keyDown(box, { key: "Enter" });
      await waitFor(() => expect(sent.callCount).toBe(1));
      await act(() => vi.advanceTimersByTimeAsync(60_000));

      expect(await screen.findByText("refused.other.title")).toBeVisible();
      expect(sent.callCount).toBe(3);
    } finally {
      vi.useRealTimers();
    }
  });

  it("stops the answer and keeps what arrived", async () => {
    const events = mountEvents();
    const { user } = await (async () => {
      reopenChat(createTurn());
      await events.send(text(1, "Line B does"));
      return { user: userEvent.setup() };
    })();
    const stopped = answered("Line B does", { state: "stopped" });
    const stop = server.mount(routes.stopTurn, { body: stopped });
    server.mount(routes.getThread, { body: createThread(stopped) });

    await user.click(await screen.findByRole("button", { name: "composer.stop" }));

    expect(await within(await chat()).findByText("answer.stopped")).toBeVisible();
    expect(await chat()).toHaveTextContent("Line B does");
    expect(stop.params).toMatchObject({ id: THREAD_ID, turnId: TURN_ID });
    expect(screen.getByRole("button", { name: "composer.send" })).toHaveFocus();
  });
});

describe("a stop that is refused", () => {
  it("says so once and keeps the answer running", async () => {
    mountEvents();
    reopenChat(createTurn());
    server.mount(routes.stopTurn, { status: 503, body: {} });
    await userEvent.click(await screen.findByRole("button", { name: "composer.stop" }));

    await waitFor(() => expect(toast).toHaveBeenCalled());
    expect(vi.mocked(toast).mock.calls).toEqual([
      [expect.objectContaining({ title: "answer.notStopped.title" })],
    ]);
    expect(screen.getByRole("button", { name: "composer.stop" })).toBeVisible();
    expect(screen.getByRole("article")).toHaveAttribute("aria-busy", "true");
  });
});

describe("following the answer", () => {
  /** The chat in a box 200 high, which jsdom does not lay out. */
  async function openMeasuredChat() {
    const resized: (() => void)[] = [];
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(onResize: () => void) {
          resized.push(onResize);
        }
        observe = vi.fn();
        unobserve = vi.fn();
        disconnect = vi.fn();
      },
    );
    reopenChat(answered("Line B does."));
    const region = await chat();
    const size = { height: 1200 };
    let top = 0;
    Object.defineProperties(region, {
      clientHeight: { get: () => 200, configurable: true },
      scrollHeight: { get: () => size.height },
      scrollTop: { get: () => top, set: (to: number) => (top = Math.min(to, size.height - 200)) },
    });
    const resizeTo = (height: number) => {
      size.height = height;
      act(() => resized.forEach((onResize) => onResize()));
    };
    resizeTo(1200);
    fireEvent.scroll(region);
    return { region, size, resizeTo };
  }

  it("does not take its own move to a shorter end for the researcher's", async () => {
    const { region, size, resizeTo } = await openMeasuredChat();

    // The steps fold, a chart is drawn, and only then the browser tells of the first move.
    resizeTo(900);
    size.height = 1300;
    fireEvent.scroll(region);
    expect(screen.queryByRole("button", { name: "toEnd" })).toBeNull();
    resizeTo(1300);
    expect(region.scrollTop).toBe(1100);

    region.scrollTop = 600;
    fireEvent.scroll(region);
    expect(screen.getByRole("button", { name: "toEnd" })).toBeVisible();
    resizeTo(1400);
    expect(region.scrollTop).toBe(600);
  });

  it("does not take the browser's move for the researcher's when the steps fold", async () => {
    const { region, size, resizeTo } = await openMeasuredChat();

    // The browser holds the text in place while a chart is drawn below it.
    size.height = 1300;
    region.scrollTop = 700;
    fireEvent.scroll(region);
    expect(screen.queryByRole("button", { name: "toEnd" })).toBeNull();
    resizeTo(1300);
    expect(region.scrollTop).toBe(1100);
  });

  it.each([
    ["a notch of the wheel", (region: HTMLElement) => fireEvent.wheel(region, { deltaY: -40 })],
    ["a key", (region: HTMLElement) => fireEvent.keyDown(region, { key: "ArrowUp" })],
  ])("stays where %s led while a line of the answer arrives", async (_, scrollUp) => {
    const { region, size, resizeTo } = await openMeasuredChat();

    scrollUp(region);
    size.height = 1220;
    region.scrollTop = 960;
    fireEvent.scroll(region);
    resizeTo(1220);

    expect(region.scrollTop).toBe(960);
    expect(screen.getByRole("button", { name: "toEnd" })).toBeVisible();

    region.scrollTop = 1020;
    fireEvent.scroll(region);
    expect(screen.queryByRole("button", { name: "toEnd" })).toBeNull();
    resizeTo(1240);
    expect(region.scrollTop).toBe(1040);
  });

  it("is not caught again by the end that it is just leaving", async () => {
    const { region, resizeTo } = await openMeasuredChat();

    fireEvent.wheel(region, { deltaY: -4 });
    // The browser tells of the last move to the end only now.
    fireEvent.scroll(region);
    region.scrollTop = 996;
    fireEvent.scroll(region);
    resizeTo(1220);

    expect(region.scrollTop).toBe(996);
  });

  it("comes back to where the researcher was after the panel was hidden", async () => {
    const { region, size, resizeTo } = await openMeasuredChat();
    region.scrollTop = 600;
    fireEvent.scroll(region);

    // A box that is not laid out has no height, and the browser tells of its move to the top.
    const box = vi.spyOn(region, "clientHeight", "get").mockReturnValue(0);
    size.height = 0;
    region.scrollTop = 0;
    fireEvent.scroll(region);
    resizeTo(0);
    box.mockRestore();
    resizeTo(1200);

    expect(region.scrollTop).toBe(600);
  });

  it("lets the researcher scroll up after a change that no observer told of", async () => {
    const { region, size } = await openMeasuredChat();
    size.height = 1210;
    region.scrollTop = 900;
    fireEvent.scroll(region);
    region.scrollTop = 600;
    fireEvent.scroll(region);
    expect(screen.getByRole("button", { name: "toEnd" })).toBeVisible();
  });
});

describe("on a phone", () => {
  it("has one heading and gives the focus back to the button", async () => {
    const wider = window.matchMedia("");
    vi.stubGlobal("matchMedia", (query: string) => ({
      ...wider,
      matches: query.includes("max-width: 767px"),
    }));
    renderPlatform();
    const { user } = await openPanel();
    expect(screen.getByRole("dialog", { name: "title" })).toBeVisible();
    expect(screen.getAllByRole("heading", { level: 2 })).toHaveLength(1);
    expect(screen.getAllByRole("button", { name: /close/i })).toHaveLength(1);

    await user.click(screen.getByRole("button", { name: "close" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.getByRole("button", { name: "title" })).toHaveFocus();
  });
});

describe("coming back", () => {
  it("starts afresh when the stored chat is no id", async () => {
    updateAssistantPanel("user-1", { isOpen: true, threadId: THREAD_ID });
    const broken = { userId: "user-1", isOpen: true, threadId: "../status" };
    vi.resetModules();
    sessionStorage.setItem("openjii.assistant", JSON.stringify(broken));
    const { assistantPanelState } = await import("./assistant-storage");
    expect(assistantPanelState()).toBeNull();
  });

  it("finds the first answer after a reload that came before the server's reply", async () => {
    const sent = server.mount(routes.sendQuestion, { delay: "infinite" });
    const { unmount } = renderPlatform();
    await openPanel();
    enter(QUESTION);
    await waitFor(() => expect(sent.callCount).toBe(1));
    unmount();
    expect(storedState().threadId).toBe(sent.params.id);

    // The question itself can still be on its way when the page asks for its chat.
    const { promise, resolve } = Promise.withResolvers();
    const early = server.mount(routes.getThread, { status: 404, body: {}, unblock: promise });
    renderPlatform();
    await waitFor(() => expect(early.callCount).toBe(1));
    server.mount(routes.getThread, { body: createThread(answered("Line B does.")) });
    resolve(undefined);
    expect(await chat()).toHaveTextContent("Line B does.");
    expect(screen.queryByText("refused.gone.title")).toBeNull();
  });

  it("shows the rest of a running answer after a dropped connection, with nothing doubled", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const events = mountEvents();
      reopenChat(createTurn());
      await events.send(text(7, "Line B "));
      await waitFor(async () => expect(await chat()).toHaveTextContent("Line B"));

      events.drop();
      await act(() => vi.advanceTimersByTimeAsync(2_000));
      await events.send(text(8, "does."));

      await waitFor(async () => expect(await chat()).toHaveTextContent("Line B does."));
      expect(events.spy.calls.map(({ query }) => query.after)).toEqual(["0", "7"]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("takes nothing of a running answer away when its chat is opened again", async () => {
    const events = mountEvents();
    server.mount(routes.getThread, { body: createThread(createTurn()) });
    server.mount(routes.listThreads, {
      body: {
        items: [createThread()],
        ...{ page: 1, pageSize: 20, totalPages: 1, totalCount: 1 },
      },
    });
    updateAssistantPanel("user-1", { isOpen: true, threadId: THREAD_ID });
    render(surfaces("user-1"), { queryClient: new QueryClient() });
    await events.send(text(1, "Line B"), text(2, " keeps"));
    await waitFor(async () => expect(await chat()).toHaveTextContent("Line B keeps"));

    await userEvent.click(screen.getByRole("button", { name: "newChat" }));
    await userEvent.click(screen.getByRole("button", { name: "lists.open:newChat" }));
    await userEvent.click(await screen.findByRole("button", { name: /^PSII efficiency/ }));

    await waitFor(() => expect(events.spy.callCount).toBe(2));
    expect(events.spy.calls[1].query.after).toBe("2");
    await events.send(text(3, " the most."));
    await waitFor(async () => expect(await chat()).toHaveTextContent("Line B keeps the most."));
  });

  it("keeps the unsent text while the panel is closed", async () => {
    renderPlatform();
    const { user, box } = await openPanel();
    await user.type(box, "Half a question");
    await user.keyboard("{Escape}");

    expect(box).not.toBeVisible();
    const button = screen.getByRole("button", { name: "title" });
    expect(button).toHaveFocus();
    await user.click(button);
    expect(box).toBeVisible();
    expect(box).toHaveValue("Half a question");
    expect(box).toHaveFocus();
  });

  it("starts a new chat when the saved one is gone", async () => {
    server.mount(routes.getThread, {
      status: 404,
      body: { code: "NOT_FOUND", message: "Thread not found" },
    });
    updateAssistantPanel("user-1", { isOpen: true, threadId: THREAD_ID });
    renderPlatform();

    expect(await screen.findByText("refused.gone.title")).toBeVisible();
    expect(screen.getByRole("heading", { name: "newChat" })).toBeVisible();
  });

  it("shows nothing of one person to the next one in the same tab", async () => {
    const { rerender } = reopenChat(answered("Line B does."));
    expect(await chat()).toHaveTextContent("Line B does.");
    const box = screen.getByRole("textbox", { name: "composer.label" });
    await userEvent.type(box, "Half a question");

    signInAs("user-2");
    rerender(surfaces("user-1"));
    expect(screen.queryByRole("complementary", { name: "title" })).toBeNull();
    expect(screen.queryByRole("button", { name: "title" })).toBeNull();
    expect(sessionStorage.getItem("openjii.assistant")).toBeNull();

    rerender(surfaces("user-2"));
    const next = await openPanel();
    expect(next.box).toHaveValue("");
    expect(screen.getByRole("heading", { name: "newChat" })).toBeVisible();
    expect(screen.queryByText("Line B does.")).toBeNull();
  });
});

describe("the page", () => {
  const OTHER_ID = "44444444-4444-4444-8444-444444444444";
  const pathOf = (id: string) => `/en-US/platform/experiments/${id}`;
  const onPage = (id: string, name?: string) => {
    vi.mocked(usePathname).mockReturnValue(`${pathOf(id)}/data`);
    return (
      <PlatformHeaderProvider>
        {name && <PlatformHeaderDetail href={pathOf(id)} label={name} />}
        {surfaces("user-1")}
      </PlatformHeaderProvider>
    );
  };
  const LEAVE_OUT = { name: "page.leaveOut" };

  beforeEach(() => {
    server.mount(contract.experiments.getExperimentAccess, { body: createExperimentAccess() });
  });

  it("sends the page that was open at Send, and names the next one", async () => {
    mountEvents();
    const sent = server.mount(routes.sendQuestion, { body: createTurn() });
    const { rerender } = render(onPage(NEXT_ID, "Tomato lines"));
    await openPanel();
    expect(screen.getByText("Tomato lines")).toBeVisible();

    enter(QUESTION);
    rerender(onPage(OTHER_ID, "Maize <b>trial</b>"));
    expect(await screen.findByText("Maize <b>trial</b>")).toBeVisible();
    await waitFor(() => expect(sent.callCount).toBe(1));
    expect(sent.body).toMatchObject({ page: { type: "experiment", id: NEXT_ID } });
  });

  it("leaves a page out until another one opens", async () => {
    mountEvents();
    const sent = server.mount(routes.sendQuestion, { body: createTurn() });
    const { rerender } = render(onPage(NEXT_ID, "Tomato lines"));
    const { user } = await openPanel();
    await user.click(screen.getByRole("button", LEAVE_OUT));
    expect(screen.queryByText("Tomato lines")).toBeNull();
    enter(QUESTION);
    await waitFor(() => expect(sent.callCount).toBe(1));
    expect(sent.body).not.toHaveProperty("page");

    rerender(onPage(OTHER_ID));
    expect(await screen.findByRole("button", LEAVE_OUT)).toBeVisible();
    rerender(onPage(NEXT_ID));
    expect(screen.getByRole("button", LEAVE_OUT)).toBeVisible();
  });

  it.each([
    "/en-US/platform/experiments",
    "/en-US/platform/experiments/new",
    "/en-US/platform/devices/" + OTHER_ID,
  ])("names no page on %s", async (path) => {
    vi.mocked(usePathname).mockReturnValue(path);
    renderPlatform();
    await openPanel();
    expect(screen.queryByRole("button", LEAVE_OUT)).toBeNull();
    expect(screen.getByRole("button", { name: "prompts.anywhere.first" })).toBeVisible();
  });

  it("says that a page is not available without naming it, and asks without it", async () => {
    const body = { ...refusal("ASSISTANT_PAGE_UNAVAILABLE"), code: "NOT_FOUND" };
    const refused = server.mount(routes.sendQuestion, { status: 404, body });
    server.mount(routes.getThread, { status: 404, body: {} });
    render(onPage(NEXT_ID));
    const { user, box } = await openPanel();
    expect(screen.getByText("kinds.experiment")).toBeVisible();
    enter(QUESTION);

    expect(await screen.findByText("refused.page.title")).toBeVisible();
    expect(screen.getByText("refused.page.body")).toBeVisible();
    expect(box).toHaveValue(QUESTION);
    expect(refused.callCount).toBe(1);

    mountEvents();
    const sent = server.mount(routes.sendQuestion, { body: createTurn() });
    await user.click(screen.getByRole("button", { name: "refused.page.askWithout" }));
    await waitFor(() => expect(sent.callCount).toBe(1));
    expect(sent.body).toMatchObject({ question: QUESTION });
    expect(sent.body).not.toHaveProperty("page");
    expect(screen.queryByText("refused.page.title")).toBeNull();
  });

  it("asks a failed question again about the page it was about", async () => {
    mountEvents();
    const failed = { state: "failed", failureReason: "interrupted", canRetry: true } as const;
    const page = { type: "macro", id: NEXT_ID } as const;
    server.mount(routes.getThread, { body: createThread(createTurn({ ...failed, page })) });
    updateAssistantPanel("user-1", { isOpen: true, threadId: THREAD_ID });
    render(onPage(OTHER_ID));
    const sent = server.mount(routes.sendQuestion, { body: createTurn({ id: THREAD_ID }) });
    await userEvent.click(await screen.findByRole("button", { name: "failed.retry" }));

    await waitFor(() => expect(sent.callCount).toBe(1));
    expect(sent.body).toMatchObject({ page });
  });

  it("offers to ask again without a page that is no longer available, from another page", async () => {
    const failed = { state: "failed", failureReason: "interrupted", canRetry: true } as const;
    const page = { type: "macro", id: NEXT_ID } as const;
    server.mount(routes.getThread, { body: createThread(createTurn({ ...failed, page })) });
    updateAssistantPanel("user-1", { isOpen: true, threadId: THREAD_ID });
    const { rerender } = render(onPage(OTHER_ID));
    const body = { ...refusal("ASSISTANT_PAGE_UNAVAILABLE"), code: "NOT_FOUND" };
    server.mount(routes.sendQuestion, { status: 404, body });
    await userEvent.click(await screen.findByRole("button", { name: "failed.retry" }));
    expect(await screen.findByText("refused.page.title")).toBeVisible();

    mountEvents();
    const sent = server.mount(routes.sendQuestion, { body: createTurn({ id: THREAD_ID }) });
    await userEvent.click(screen.getByRole("button", { name: "refused.page.askWithout" }));
    await waitFor(() => expect(sent.callCount).toBe(1));
    expect(sent.body).toMatchObject({ question: QUESTION });
    expect(sent.body).not.toHaveProperty("page");
    // The page that is open had no part in it, so the next question is still about it.
    rerender(onPage(OTHER_ID));
    expect(screen.getByRole("button", LEAVE_OUT)).toBeVisible();
  });

  it("still says that the page is not available once the researcher has gone to it", async () => {
    const failed = { state: "failed", failureReason: "interrupted", canRetry: true } as const;
    const page = { type: "experiment", id: NEXT_ID } as const;
    server.mount(routes.getThread, { body: createThread(createTurn({ ...failed, page })) });
    updateAssistantPanel("user-1", { isOpen: true, threadId: THREAD_ID });
    const { rerender } = render(onPage(OTHER_ID));
    const body = { ...refusal("ASSISTANT_PAGE_UNAVAILABLE"), code: "NOT_FOUND" };
    const { promise, resolve } = Promise.withResolvers();
    const refused = server.mount(routes.sendQuestion, { status: 404, body, unblock: promise });
    await userEvent.click(await screen.findByRole("button", { name: "failed.retry" }));
    await waitFor(() => expect(refused.callCount).toBe(1));

    rerender(onPage(NEXT_ID));
    resolve(undefined);

    expect(await screen.findByText("refused.page.title")).toBeVisible();
    expect(screen.getByRole("button", { name: "refused.page.askWithout" })).toBeVisible();
  });

  it("puts a question that fits the page into the box, without sending it", async () => {
    const sent = server.mount(routes.sendQuestion, { body: createTurn() });
    render(onPage(NEXT_ID));
    const { user, box } = await openPanel();
    await user.click(screen.getByRole("button", { name: "prompts.experiment.second" }));

    expect(box).toHaveValue("prompts.experiment.second");
    expect(box).toHaveFocus();
    expect(sent.called).toBe(false);
  });

  it("offers only general questions about an experiment that cannot be opened", async () => {
    server.mount(contract.experiments.getExperimentAccess, { status: 403 });
    mountEvents();
    const sent = server.mount(routes.sendQuestion, { body: createTurn() });
    render(onPage(NEXT_ID));
    const { user } = await openPanel();

    await user.click(await screen.findByRole("button", { name: "prompts.anywhere.first" }));
    expect(screen.queryByRole("button", { name: /^prompts\.experiment/ })).toBeNull();
    await user.click(screen.getByRole("button", { name: "composer.send" }));
    await waitFor(() => expect(sent.callCount).toBe(1));
    expect(sent.body).toMatchObject({ question: "prompts.anywhere.first" });
    expect(sent.body).not.toHaveProperty("page");
  });
});

describe("the lists", () => {
  it("shows the chats and the memory in place of the chat, and goes back with the draft kept", async () => {
    reopenChat(answered("Line B does."));
    await screen.findByText("Line B does.");
    const user = userEvent.setup();
    const box = screen.getByRole("textbox", { name: "composer.label" });
    await user.type(box, "And line A?");

    await user.click(screen.getByRole("button", { name: "lists.open:PSII efficiency" }));
    expect(screen.getByRole("tab", { name: "lists.chats", selected: true })).toBeVisible();
    expect(screen.getByRole("tab", { name: "lists.memory" })).toBeVisible();
    expect(screen.queryByText("Line B does.")).not.toBeInTheDocument();

    const back = screen.getByRole("button", { name: "lists.back" });
    expect(back).toHaveFocus();
    await user.click(back);
    expect(await screen.findByText("Line B does.")).toBeVisible();
    expect(screen.getByRole("textbox", { name: "composer.label" })).toHaveValue("And line A?");
    expect(screen.getByRole("textbox", { name: "composer.label" })).toHaveFocus();
  });
});

describe("why there is no answer", () => {
  it.each([
    ["ASSISTANT_PAUSED", {}, "refused.paused.title", "refused.paused.body", { isPaused: true }],
    [
      "ASSISTANT_DAILY_LIMIT",
      { limit: 40, resetsAt: STATUS.resetsAt },
      "refused.limit.title:40",
      `refused.limit.body:${formatDateTime(STATUS.resetsAt, "en-US")}`,
      { questionsLeft: 0 },
    ],
    [
      "ASSISTANT_QUESTION_TOO_LONG",
      { maxLength: 4000 },
      "refused.tooLong.title",
      "refused.tooLong.body",
      {},
    ],
    ["SOMETHING_NEW", {}, "refused.other.title", "refused.other.body", {}],
  ])(
    "says so for a question refused with %s and keeps it",
    async (code, details, title, body, status) => {
      const sent = server.mount(routes.sendQuestion, { status: 409, body: refusal(code, details) });
      const saved = server.mount(routes.getThread, { status: 404, body: {} });
      renderPlatform();
      const { user, box } = await openPanel();
      await screen.findByText("composer.left:34");
      server.mount(routes.getStatus, { body: { ...STATUS, ...status } });
      await user.type(box, `${QUESTION}{Enter}`);

      expect(await screen.findByText(title)).toBeVisible();
      expect(screen.getByText(body)).toBeVisible();
      expect(box).toHaveValue(QUESTION);
      expect(sent.callCount).toBe(1);
      // No chat was made, so there is none to read, now or after a reload.
      expect(await screen.findByText("firstOpen.title")).toBeVisible();
      expect(storedState()).toMatchObject({ threadId: null });
      expect(saved.called).toBe(false);
      expect(screen.queryByText("refused.gone.title")).toBeNull();
    },
  );

  it.each([
    ["ASSISTANT_PAUSED", {}, "refused.paused.title"],
    ["ASSISTANT_DAILY_LIMIT", { limit: 40, resetsAt: STATUS.resetsAt }, "refused.limit.title:40"],
  ])("keeps a refusal with %s when an older status arrives late", async (code, details, title) => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      reopenChat(answered("Line B does."));
      await screen.findByText("composer.left:34");
      const older = Promise.withResolvers();
      const late = server.mount(routes.getStatus, { body: STATUS, unblock: older.promise });
      await act(() => vi.advanceTimersByTimeAsync(31_000));
      act(() => {
        window.dispatchEvent(new Event("visibilitychange"));
      });
      await waitFor(() => expect(late.callCount).toBe(1));

      const refused = Promise.withResolvers();
      const sent = server.mount(routes.sendQuestion, {
        status: 409,
        body: refusal(code, details),
        unblock: refused.promise,
      });
      enter("Why?");
      await waitFor(() => expect(sent.callCount).toBe(1));
      const failing = server.mount(routes.getStatus, { status: 503, body: {} });
      refused.resolve(undefined);
      expect(await screen.findByText(title)).toBeVisible();

      older.resolve(undefined);
      await waitFor(() => expect(failing.called).toBe(true));
      await act(() => vi.advanceTimersByTimeAsync(15_000));
      expect(screen.getByText(title)).toBeVisible();
      expect(screen.getByRole("button", { name: "composer.send" })).toHaveAttribute(
        "aria-disabled",
        "true",
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it.each([
    ["ASSISTANT_PAUSED", {}, "refused.paused.title"],
    ["ASSISTANT_DAILY_LIMIT", { limit: 40, resetsAt: STATUS.resetsAt }, "refused.limit.title:40"],
  ])("sends nothing after %s while no status can be read", async (code, details, title) => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      server.mount(routes.getStatus, { status: 503, body: {} });
      const sent = server.mount(routes.sendQuestion, { status: 409, body: refusal(code, details) });
      reopenChat(answered("Line B does."));
      await chat();
      const box = enter("Why?");
      expect(await screen.findByText(title)).toBeVisible();
      fireEvent.keyDown(box, { key: "Enter" });
      await act(() => vi.advanceTimersByTimeAsync(15_000));
      expect(sent.callCount).toBe(1);

      server.mount(routes.getStatus, { body: STATUS });
      await act(() => vi.advanceTimersByTimeAsync(60_000));
      await waitFor(() => expect(screen.queryByText(title)).toBeNull());
      fireEvent.keyDown(box, { key: "Enter" });
      await waitFor(() => expect(sent.callCount).toBe(2));
    } finally {
      vi.useRealTimers();
    }
  });

  it("finds out that a question of another chat was given back", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      mountEvents();
      server.mount(routes.getStatus, { body: { ...STATUS, questionsLeft: 0 } });
      reopenChat(createTurn());
      await screen.findByText("refused.limit.title:40");
      fireEvent.click(screen.getByRole("button", { name: "newChat" }));
      await screen.findByText("firstOpen.title");

      server.mount(routes.getStatus, { body: { ...STATUS, questionsLeft: 1 } });
      await act(() => vi.advanceTimersByTimeAsync(60_000));
      expect(await screen.findByText("composer.left:1")).toBeVisible();
      expect(screen.queryByText("refused.limit.title:40")).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("takes a refusal back once the status says otherwise", async () => {
    server.mount(routes.sendQuestion, { status: 409, body: refusal("ASSISTANT_PAUSED") });
    renderPlatform();
    await openPanel();
    await screen.findByText("composer.left:34");
    server.mount(routes.getStatus, { body: { ...STATUS, questionsLeft: 33 } });
    enter(QUESTION);

    expect(await screen.findByText("composer.left:33")).toBeVisible();
    expect(screen.queryByText("refused.paused.title")).toBeNull();
  });

  it("says that access ended in the middle of an answer, and keeps what arrived", async () => {
    const events = mountEvents();
    reopenChat(createTurn());
    await events.send(text(1, "Line B does"));
    const refused = { status: 401, body: { message: "Unauthorized", statusCode: 401 } };
    for (const route of [routes.getThread, routes.watchTurn, routes.getStatus]) {
      server.mount(route, refused);
    }
    events.drop();

    expect(await screen.findByText("refused.noAccess.title")).toBeVisible();
    expect(await chat()).toHaveTextContent("Line B does");
  });

  it("asks for the allowance again when the saved chat ends the answer first", async () => {
    const events = mountEvents();
    const { promise, resolve } = Promise.withResolvers();
    const failed = createTurn({ state: "failed", failureReason: "interrupted", canRetry: true });
    server.mount(routes.getThread, { body: createThread(failed), unblock: promise });
    server.mount(routes.sendQuestion, { body: createTurn() });
    withKnownIds();
    renderPlatform();
    await openPanel();
    await screen.findByText("composer.left:34");
    server.mount(routes.getStatus, { body: { ...STATUS, questionsLeft: 0 } });
    enter(QUESTION);
    await screen.findByText("composer.left:0");
    await waitFor(() => expect(events.spy.callCount).toBe(1));

    server.mount(routes.getStatus, { body: { ...STATUS, questionsLeft: 1 } });
    resolve(undefined);
    expect(await screen.findByText("composer.left:1")).toBeVisible();
    expect(screen.getByRole("button", { name: "failed.retry" })).toBeVisible();
  });

  it.each([401, 403])("says that access ended for a question refused with %d", async (status) => {
    const body = { message: "Forbidden resource", error: "Forbidden", statusCode: status };
    server.mount(routes.sendQuestion, { status, body });
    renderPlatform();
    const { user, box } = await openPanel();
    await user.type(box, `${QUESTION}{Enter}`);

    expect(await screen.findByText("refused.noAccess.title")).toBeVisible();
    expect(screen.getByText("refused.noAccess.body")).toBeVisible();
    expect(screen.queryByText(/^refused\.other/)).toBeNull();
    expect(box).toHaveValue(QUESTION);
  });

  it("shows the answer that another tab started, and lets the question wait for it", async () => {
    const events = mountEvents();
    reopenChat(answered("Line B does."));
    await chat();
    const box = screen.getByRole("textbox", { name: "composer.label" });
    const other = createTurn({ id: NEXT_ID, question: "Why?" });
    server.mount(routes.getThread, { body: createThread(answered("Line B does."), other) });
    server.mount(routes.sendQuestion, { status: 409, body: refusal("ASSISTANT_ANSWER_RUNNING") });
    await userEvent.type(box, `${QUESTION}{Enter}`);

    expect(await screen.findByText("refused.running.title")).toBeVisible();
    expect(await screen.findByText("Why?")).toBeVisible();
    expect(box).toHaveValue(QUESTION);

    server.mount(routes.getThread, {
      body: createThread(answered("Line B does."), { ...other, ...answered("Because.") }),
    });
    await events.send(end(1));
    await waitFor(() => expect(screen.queryByText("refused.running.title")).toBeNull());
  });

  it("leaves Send off while the day's questions are used up", async () => {
    server.mount(routes.getStatus, { body: { ...STATUS, questionsLeft: 0 } });
    const sent = server.mount(routes.sendQuestion, { body: createTurn() });
    renderPlatform();
    const { user, box } = await openPanel();
    expect(await screen.findByText("refused.limit.title:40")).toBeVisible();
    await user.type(box, `${QUESTION}{Enter}`);
    expect(sent.called).toBe(false);
    expect(screen.getByRole("button", { name: "composer.send" })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
  });

  it("closes for a person who no longer has the assistant", async () => {
    server.mount(routes.getStatus, {
      status: 403,
      body: { code: "ASSISTANT_UNAVAILABLE", message: "Not available", statusCode: 403 },
    });
    renderPlatform();
    await userEvent.click(screen.getByRole("button", { name: "title" }));

    await waitFor(() =>
      expect(toast).toHaveBeenCalledWith({
        title: "unavailable",
      }),
    );
    expect(screen.queryByRole("button", { name: "title" })).toBeNull();
    expect(screen.queryByRole("complementary", { name: "title" })).toBeNull();
  });

  it.each([
    ["provider_error", "failed.provider_error.title"],
    ["provider_refused", "failed.provider_refused.title"],
    ["time_limit", "failed.time_limit.title"],
    ["interrupted", "failed.interrupted.title"],
    ["answer_too_long", "failed.answer_too_long.title"],
    ["something_new", "failed.unknown.title"],
  ])("says so for an answer that failed with %s", async (failureReason, title) => {
    reopenChat(createTurn({ state: "failed", failureReason } as Partial<AssistantTurn>));
    expect(await screen.findByText(title)).toBeVisible();
    expect(screen.getByText(/failed\.notCounted/)).toBeVisible();
    expect(screen.queryByRole("button", { name: "failed.retry" })).toBeNull();
  });

  it("asks a failed question again when that can help", async () => {
    mountEvents();
    reopenChat(
      answered("Line B", { state: "failed", failureReason: "provider_error", canRetry: true }),
    );
    const sent = server.mount(routes.sendQuestion, { body: createTurn({ id: THREAD_ID }) });
    const retry = await screen.findByRole("button", { name: "failed.retry" });
    // What arrived before the fault is an answer that counts.
    expect(screen.queryByText(/failed\.notCounted/)).toBeNull();
    await userEvent.click(retry);

    await waitFor(() => expect(sent.callCount).toBe(1));
    expect(sent.params).toMatchObject({ id: THREAD_ID });
    expect(sent.body).toMatchObject({ question: QUESTION });
    expect(turnIdOf(sent)).not.toBe(TURN_ID);
  });
});

describe("without the flag", () => {
  it("gives the sidebar its room back when the flag goes off under an open panel", async () => {
    // As wide as a window where the sidebar steps aside.
    const narrower = window.matchMedia("");
    vi.stubGlobal("matchMedia", (query: string) => ({
      ...narrower,
      matches: query.includes("1280px"),
    }));
    function Sidebar() {
      return <p>Sidebar {useSidebar().state}</p>;
    }
    const page = (isEnabled: boolean) => (
      <SidebarProvider>
        <Sidebar />
        <AssistantProvider userId="user-1" isEnabled={isEnabled}>
          {isEnabled && <AssistantDock />}
        </AssistantProvider>
      </SidebarProvider>
    );
    updateAssistantPanel("user-1", { isOpen: true });
    const { rerender } = render(page(true));
    expect(await screen.findByText("Sidebar collapsed")).toBeVisible();

    rerender(page(false));
    expect(screen.getByText("Sidebar expanded")).toBeVisible();
  });

  it("draws nothing, asks nothing and does not listen", async () => {
    const status = server.mount(routes.getStatus, { body: STATUS });
    updateAssistantPanel("user-1", { isOpen: true, threadId: THREAD_ID });
    render(surfaces("user-1", false));
    act(() => {
      window.dispatchEvent(new Event("openjii:open-assistant"));
    });
    await Promise.resolve();

    expect(screen.queryByText("title")).toBeNull();
    expect(document.querySelector("[data-assistant-panel]")).toBeNull();
    expect(status.called).toBe(false);
  });
});
