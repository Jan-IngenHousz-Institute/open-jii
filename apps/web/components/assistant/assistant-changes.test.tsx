import { mountEvents } from "@/test/assistant-events";
import {
  createAssistantChange,
  createAssistantStatus,
  createAssistantThread,
  createAssistantTurn,
  createSession,
  createUseSessionResult,
} from "@/test/factories";
import type { SpyCall } from "@/test/msw/mount";
import { server } from "@/test/msw/server";
import { act, fireEvent, render, screen, userEvent, waitFor, within } from "@/test/test-utils";
import { formatDateTime } from "@/util/date";
import { QueryClient, useQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { I18nextProvider } from "react-i18next";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { contract } from "@repo/api/contract";
import type {
  AssistantChange,
  AssistantChangeState,
  AssistantPreferences,
  AssistantTurn,
  AssistantUndo,
} from "@repo/api/domains/assistant/assistant.schema";
import { useSession } from "@repo/auth/client";
import { createInstance } from "@repo/i18n/client";
import enAssistant from "@repo/i18n/locales/en-US/assistant.json";
import enCommon from "@repo/i18n/locales/en-US/common.json";
import { SidebarProvider } from "@repo/ui/components/sidebar";
import { toast } from "@repo/ui/hooks/use-toast";

import { AssistantProvider } from "./assistant-context";
import { AssistantDock } from "./assistant-dock";
import { forgetAssistantPanel, updateAssistantPanel } from "./assistant-storage";

// What the researcher reads is what these tests are about.
vi.unmock("@repo/i18n");
vi.unmock("@repo/i18n/client");

const i18n = createInstance({
  lng: "en-US",
  resources: { "en-US": { assistant: enAssistant, common: enCommon } },
  defaultNS: "common",
  interpolation: { escapeValue: false },
});
await i18n.init();

const { assistant: routes } = contract;
const USER_ID = "user-1";
const CHAT = crypto.randomUUID();
const TURN = crypto.randomUUID();
const KIM = crypto.randomUUID();
const SAVED = { state: "done", undo: "available" } as const;
const BACK = { state: "undone", undo: "never" } as const;

/** What the server holds. A test changes them as another tab would. */
let changes: AssistantChange[];
let allowChanges: boolean;
let turnState: AssistantTurn["state"];
let queryClient: QueryClient;
const stored = ({ params }: SpyCall) => changes.find(({ id }) => id === params.changeId);
const becomes = (changeId: string, now: Partial<AssistantChange>) => {
  changes = changes.map((change) =>
    change.id === changeId ? { ...change, expiresAt: null, ...now } : change,
  );
};
const decided = (call: SpyCall, now: Partial<AssistantChange>) => {
  becomes(String(call.params.changeId), now);
  return stored(call);
};

const mountApply = (unblock?: Promise<unknown>) =>
  server.mount(routes.applyChange, {
    body: (call: SpyCall) => decided(call, SAVED),
    ...(unblock ? { unblock } : { delay: 50 }),
  });
const mountUndo = (
  now: Partial<AssistantChange> = BACK,
  refusal: AssistantUndo["refusal"] = null,
) =>
  server.mount(routes.undoChange, {
    body: (call: SpyCall) => ({ change: decided(call, now), refusal }),
    delay: 50,
  });

/** Something on the page behind the chat, with how often it was read. */
function createPage() {
  const read = vi.fn(() => Promise.resolve("page"));
  const Page = () => useQuery({ queryKey: ["page"], queryFn: read }).data;
  return { read, page: <Page /> };
}

function openChat(shown: Partial<AssistantChange>[], page?: ReactNode) {
  changes = shown.map((change) => createAssistantChange({ turnId: TURN, ...change }));
  // Keeps what no card shows for a while, as the platform does.
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  updateAssistantPanel(USER_ID, { isOpen: true, threadId: CHAT });
  render(
    <I18nextProvider i18n={i18n}>
      <SidebarProvider>
        <AssistantProvider userId={USER_ID} isEnabled>
          {page}
          <AssistantDock />
        </AssistantProvider>
      </SidebarProvider>
    </I18nextProvider>,
    { queryClient },
  );
}

async function openCard(shown: Partial<AssistantChange>, title = "Update experiment") {
  openChat([shown]);
  return cardOf(title);
}

const cardOf = async (name: string) => within(await screen.findByRole("region", { name }));
/** The value that is shown for a field. */
const valuesOf = (card: { getAllByRole: typeof screen.getAllByRole }) =>
  card.getAllByRole("definition").map((value) => value.textContent);
/** Nothing is being read or saved any more, so nothing can still ask for another read. */
const untilIdle = () =>
  waitFor(() => expect(queryClient.isFetching() + queryClient.isMutating()).toBe(0));
const untilAnswered = () => screen.findByText("The answer is complete");

const returnToTab = () =>
  act(async () => {
    window.dispatchEvent(new Event("visibilitychange"));
    await Promise.resolve();
  });

beforeEach(() => {
  changes = [];
  allowChanges = false;
  turnState = "succeeded";
  vi.mocked(useSession).mockReturnValue(
    createUseSessionResult({ data: createSession({ user: { id: USER_ID } }) }),
  );
  server.mount(routes.getStatus, { body: createAssistantStatus() });
  server.mount(routes.getPreferences, { body: () => ({ allowChanges }) });
  server.mount(routes.getThread, {
    body: () =>
      createAssistantThread({
        id: CHAT,
        turns: [
          createAssistantTurn({
            id: TURN,
            state: turnState,
            // What a running answer says comes with its events.
            answer:
              turnState === "running"
                ? []
                : changes.map(({ id }) => ({ type: "change", changeId: id })),
          }),
        ],
      }),
  });
  server.mount(routes.getChange, { body: stored });
  server.mount(routes.listThreads, {
    body: { items: [], page: 1, pageSize: 20, totalCount: 0, totalPages: 1 },
  });
});

afterEach(() => {
  forgetAssistantPanel();
  sessionStorage.clear();
  vi.restoreAllMocks();
  vi.mocked(useSession).mockReturnValue(createUseSessionResult());
});

describe("a change that waits for a yes", () => {
  it("names the item, every field with its old value, and until when", async () => {
    const card = await openCard({
      fields: [
        { name: "name", before: "Old name", after: "New name" },
        { name: "embargoUntil", after: "2027-03-01T10:00:00.000Z" },
        { name: "anonymizeContributors", before: false, after: true },
        { name: "description", before: "", after: "Leaves" },
      ],
    });

    expect(card.getByRole("status")).toHaveTextContent("Needs your yes");
    expect(card.getByRole("link", { name: "Tomato heat trial" })).toHaveAttribute(
      "href",
      `/en-US${changes[0].item?.path}`,
    );
    // Nothing is said to be so now before it is saved.
    expect(valuesOf(card)).toEqual([
      "Tomato heat trial",
      "From Old name → to New name",
      formatDateTime("2027-03-01T10:00:00.000Z", "en-US"),
      "From No → to Yes",
      "From empty → to Leaves",
    ]);
    expect(card.getByText("Anonymize contributors")).toBeVisible();
    expect(
      card.getByText(`Open until ${formatDateTime(changes[0].expiresAt ?? "", "en-US")}`),
    ).toBeVisible();
    expect(card.queryByText("This cannot be undone.")).not.toBeInTheDocument();
    expect(card.getByRole("button", { name: "Update experiment" })).toBeEnabled();
  });

  it("sends one yes for what the card showed, however fast the clicks come", async () => {
    const applied = mountApply();
    const card = await openCard({ inputDigest: "b".repeat(64) });
    const yes = card.getByRole("button", { name: "Update experiment" });
    const no = card.getByRole("button", { name: "Reject" });

    for (let click = 0; click < 10; click++) fireEvent.click(yes);
    await waitFor(() => expect(yes).toBeDisabled());
    expect(no).toBeDisabled();
    // Nothing says that it was saved before the server did.
    expect(card.getByRole("status")).toHaveTextContent("Needs your yes");

    await waitFor(() => expect(card.getByRole("status")).toHaveTextContent("Saved"));
    expect(applied.callCount).toBe(1);
    expect(applied.body).toEqual({ inputDigest: "b".repeat(64) });
    expect(yes).not.toBeInTheDocument();
    expect(no).not.toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Update experiment" })).toHaveFocus();
  });

  it("reads the open page again once it is saved, and not after a no", async () => {
    mountApply();
    server.mount(routes.rejectChange, {
      body: (call: SpyCall) => decided(call, { state: "rejected" }),
    });
    const { read, page } = createPage();
    openChat([{ description: "First" }, { description: "Second" }], page);
    const user = userEvent.setup();
    const decide = async (title: string, name: string, badge: string) => {
      const card = await cardOf(title);
      await user.click(card.getByRole("button", { name }));
      await waitFor(() => expect(card.getByRole("status")).toHaveTextContent(badge));
    };

    await decide("First", "Reject", "Rejected");
    expect(read).toHaveBeenCalledTimes(1);
    await decide("Second", "Second", "Saved");
    await untilIdle();
    expect(read).toHaveBeenCalledTimes(2);
  });

  it("goes on while the list of chats is open", async () => {
    const answer = Promise.withResolvers();
    const applied = mountApply(answer.promise);
    const { read, page } = createPage();
    openChat([{}], page);
    const user = userEvent.setup();
    const yes = () => screen.findByRole("button", { name: "Update experiment" });
    const toChats = () => user.click(screen.getByRole("button", { name: /^Chats:/ }));
    const back = async () =>
      user.click(await screen.findByRole("button", { name: "Back to the chat" }));

    await user.click(await yes());
    await waitFor(() => expect(applied.called).toBe(true));
    await toChats();
    await back();
    // The card is a new one, and still knows that a yes is on its way.
    expect(await yes()).toBeDisabled();
    await user.click(await yes());

    await toChats();
    answer.resolve(undefined);
    await waitFor(() => expect(read).toHaveBeenCalledTimes(2));
    await back();
    expect(await screen.findByText("Saved")).toBeVisible();
    await untilIdle();
    expect(applied.callCount).toBe(1);
    expect(read).toHaveBeenCalledTimes(2);
  });

  it("shows that it was saved when only the answer got lost", async () => {
    server.mount(routes.applyChange, {
      status: 500,
      body: (call: SpyCall) => {
        decided(call, SAVED);
        return { message: "No" };
      },
    });
    const { read, page } = createPage();
    openChat([{}], page);
    const card = await cardOf("Update experiment");
    await userEvent.setup().click(card.getByRole("button", { name: "Update experiment" }));
    expect(await card.findByText("Saved")).toBeVisible();
    expect(card.queryByRole("alert")).not.toBeInTheDocument();
    await waitFor(() => expect(read).toHaveBeenCalledTimes(2));
  });

  it("is closed by a no", async () => {
    const rejected = server.mount(routes.rejectChange, {
      body: (call: SpyCall) => decided(call, { state: "rejected" }),
    });
    const applied = mountApply();
    const card = await openCard({});
    await userEvent.setup().click(card.getByRole("button", { name: "Reject" }));

    expect(await card.findByText("You said no, so nothing was changed.")).toBeVisible();
    expect(card.queryByRole("button")).not.toBeInTheDocument();
    expect([rejected.callCount, applied.callCount]).toEqual([1, 0]);
  });

  it.each([
    [500, "No answer came back. You can choose again, it is made at most once."],
    [403, "openJII does not take this answer from you right now. Reload the page and try again."],
  ])("can be decided again after a %i", async (status, text) => {
    server.mount(routes.applyChange, { status, body: { message: "No" } });
    const card = await openCard({});
    const user = userEvent.setup();
    await user.click(card.getByRole("button", { name: "Update experiment" }));

    expect(await card.findByRole("alert")).toHaveTextContent(text);
    expect(card.getByRole("status")).toHaveTextContent("Needs your yes");
    mountApply();
    await user.click(card.getByRole("button", { name: "Update experiment" }));
    await waitFor(() => expect(card.getByRole("status")).toHaveTextContent("Saved"));
  });

  it("says that a new item goes to the personal workspace", async () => {
    const card = await openCard({ item: null, fields: [{ name: "organizationId", after: null }] });
    expect(card.getByText("Organization")).toBeVisible();
    expect(card.getByText("Personal workspace")).toBeVisible();
  });

  it("keeps the kind of an id that has no name", async () => {
    const card = await openCard({
      fields: [
        { name: "granteeType", after: "user" },
        { name: "granteeId", after: KIM },
      ],
    });
    expect(card.getByText("Kind")).toBeVisible();
    expect(card.queryByRole("heading", { name: "Proposed" })).not.toBeInTheDocument();
  });

  it("does not take Enter in the composer for a yes, or the focus from it", async () => {
    const applied = mountApply();
    const card = await openCard({});
    const box = screen.getByRole("textbox", { name: "Question" });
    await userEvent.setup().type(box, "{Enter}");

    expect(box).toHaveFocus();
    expect(applied.callCount).toBe(0);
    expect(card.getByRole("status")).toHaveTextContent("Needs your yes");
  });

  it("shows what another tab decided", async () => {
    const card = await openCard({});
    becomes(changes[0].id, { state: "done" });
    await returnToTab();
    await waitFor(() => expect(card.getByRole("status")).toHaveTextContent("Saved"));
  });

  it("ends another card of the same item with a plain reason", async () => {
    openChat([{}, { description: "Rename experiment" }]);
    const other = await cardOf("Rename experiment");
    server.mount(routes.applyChange, {
      body: (call: SpyCall) => {
        becomes(changes[1].id, { state: "expired", problem: "changed_since" });
        return decided(call, SAVED);
      },
    });
    const card = await cardOf("Update experiment");
    await userEvent.setup().click(card.getByRole("button", { name: "Update experiment" }));

    expect(
      await other.findByText(/^The item changed since this was prepared, so this was not saved/),
    ).toBeVisible();
    expect(other.queryByRole("button")).not.toBeInTheDocument();
  });

  it.each([
    ["Make public", { kind: "visibility", fields: [{ name: "visibility", after: "public" }] }],
    ["Delete protocol", { kind: "delete", description: "Delete protocol" }],
  ] as [string, Partial<AssistantChange>][])(
    "says that %s cannot be undone",
    async (title, change) => {
      const card = await openCard(change, title);
      expect(card.getByText("This cannot be undone.")).toBeVisible();
      expect(card.getByRole("button", { name: title })).toBeEnabled();
    },
  );

  it("names the person who gets access, and when a new experiment opens", async () => {
    const publicAt = "2027-03-01T10:00:00.000Z";
    const card = await openCard(
      {
        kind: "share",
        fields: [
          { name: "granteeType", after: "user" },
          { name: "granteeId", after: KIM },
        ],
        names: { [KIM]: "Kim Meadow" },
        publicAt,
      },
      "Give Kim Meadow access",
    );
    expect(card.getByText("Kim Meadow (User)")).toBeVisible();
    expect(card.queryByText(KIM)).not.toBeInTheDocument();
    expect(card.queryByText("Kind")).not.toBeInTheDocument();
    expect(card.getByText(`by itself on ${formatDateTime(publicAt, "en-US")}`)).toBeVisible();
  });

  it("tells a team from an organization of the same name", async () => {
    const shareWith = (granteeType: string): Partial<AssistantChange> => ({
      kind: "share",
      fields: [
        { name: "granteeType", after: granteeType },
        { name: "granteeId", after: KIM },
      ],
      names: { [KIM]: "Research" },
    });
    openChat([shareWith("team"), shareWith("organization")]);
    expect(await screen.findByText("Research (Team)")).toBeVisible();
    expect(await screen.findByText("Research (Organization)")).toBeVisible();
  });

  it("shows a short list in one line, and anything deeper as it is sent", async () => {
    const card = await openCard({
      item: null,
      fields: [
        { name: "tags", after: ["heat", 4, true] },
        { name: "people", after: [] },
        { name: "settings", after: { depth: 2 } },
      ],
    });
    expect(valuesOf(card).slice(0, 2)).toEqual(["heat, 4, Yes", "empty"]);
    expect(card.getByText(/"depth": 2/)).toBeVisible();
  });

  it("shows only the lines around a change in long code, and folds them once it is saved", async () => {
    const code = (value: number) =>
      Array.from({ length: 400 }, (_, line) => `line ${line === 200 ? value : line}`).join("\n");
    const card = await openCard({ fields: [{ name: "code", before: code(-1), after: code(-2) }] });

    expect(card.getByText("line -1")).toBeVisible();
    expect(card.getByText("line -2")).toBeVisible();
    expect(card.getByText("line 197")).toBeVisible();
    expect(card.queryByText("line 196")).not.toBeInTheDocument();
    expect(card.queryByText("line 204")).not.toBeInTheDocument();

    becomes(changes[0].id, { state: "done" });
    await returnToTab();
    await waitFor(() => expect(card.getByText("line -2")).not.toBeVisible());
    expect(card.getByText("Compare old and new")).toBeVisible();
  });
});

describe("a change that Auto stopped", () => {
  it("says why in the words of the check, and offers the no first", async () => {
    const card = await openCard({
      stopped: { reason: "not_asked", sentence: "You did not ask for a new name." },
    });
    expect(card.getByRole("status")).toHaveTextContent("Stopped before it was made");
    expect(card.getByText("You did not ask for a new name.")).toBeVisible();
    expect(card.getAllByRole("button").map((button) => button.textContent)).toEqual([
      "Reject",
      "Update experiment",
    ]);
  });

  it.each([
    ["not_asked", "You did not ask for this in the chat. Say yes only if you want it."],
    ["other_item", "This is about another item than the one you asked about."],
    ["other_value", "This saves something else than you asked for."],
    ["more_than_asked", "This does more than you asked for."],
    ["unclear", "It is not clear that you asked for this."],
    [
      "unchecked",
      "openJII could not compare this change with your question, so it waits for your yes.",
    ],
  ] as const)("has a text of its own for %s", async (reason, text) => {
    const card = await openCard({ stopped: { reason, sentence: null } });
    expect(card.getByText(text)).toBeVisible();
  });

  it("does not repeat it once it is saved", async () => {
    const card = await openCard({
      state: "done",
      stopped: { reason: "unclear", sentence: "Not clear." },
    });
    expect(card.getByRole("status")).toHaveTextContent("Saved");
    expect(card.queryByText("Not clear.")).not.toBeInTheDocument();
  });
});

describe("while the answer is written", () => {
  /** The running answer, which tells of a change as soon as it is made or proposed. */
  function openRunning() {
    const { send } = mountEvents();
    turnState = "running";
    const { read, page } = createPage();
    openChat([], page);
    const tell = (position: number, change: Partial<AssistantChange>) => {
      const made = createAssistantChange({ turnId: TURN, ...change });
      changes = [...changes, made];
      return send({ type: "change", changeId: made.id, position });
    };
    const end = () => {
      turnState = "succeeded";
      return send({
        ...{ type: "end", state: "succeeded", failureReason: null, canRetry: false, position: 9 },
      });
    };
    return { read, send, tell, end };
  }

  it("does not read the open page again for a change that only waits", async () => {
    const { read, tell, end } = openRunning();
    await tell(1, {});
    expect(await screen.findByText("Needs your yes")).toBeVisible();
    await end();
    await untilAnswered();
    await untilIdle();
    expect(read).toHaveBeenCalledTimes(1);
  });

  it("reads the open page again as soon as a change is made", async () => {
    const { read, tell } = openRunning();
    await tell(1, SAVED);
    expect(await screen.findByText("Saved")).toBeVisible();
    await waitFor(() => expect(read).toHaveBeenCalledTimes(2));
  });

  it("reads the open page again when the change was not read yet", async () => {
    const { read, tell, end } = openRunning();
    await userEvent.setup().click(await screen.findByRole("button", { name: /^Chats:/ }));
    await screen.findByRole("button", { name: "Back to the chat" });
    const answer = Promise.withResolvers();
    server.mount(routes.getChange, {
      body: (call: SpyCall) => ({ ...stored(call), state: "running" }),
      unblock: answer.promise,
    });
    await tell(1, SAVED);
    await end();
    await waitFor(() => expect(read).toHaveBeenCalledTimes(2));
    answer.resolve(undefined);
  });

  it("reads the open page again when the change came with the whole answer", async () => {
    const { read, send, end } = openRunning();
    changes = [createAssistantChange({ turnId: TURN, ...SAVED })];
    await send({ type: "answer", answer: [{ type: "change", changeId: changes[0].id }] });
    await end();
    expect(await screen.findByText("Saved")).toBeVisible();
    await untilAnswered();
    await untilIdle();
    expect(read).toHaveBeenCalledTimes(2);
  });

  it("reads the open page again when the change did not load", async () => {
    const { read, tell, end } = openRunning();
    server.mount(routes.getChange, { status: 504, body: { message: "No" } });
    await tell(1, SAVED);
    expect(await screen.findByText("This change did not load")).toBeVisible();
    await end();
    await waitFor(() => expect(read).toHaveBeenCalledTimes(2));

    server.mount(routes.getChange, { body: stored });
    await userEvent.setup().click(await screen.findByRole("button", { name: "Try again" }));
    expect(await screen.findByText("Saved")).toBeVisible();
  });

  it("reads the open page again when a new read of the chat says that it is over", async () => {
    const { read, tell } = openRunning();
    await tell(1, { state: "running" });
    expect(await screen.findByText("Being made")).toBeVisible();
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: /^Chats:/ }));
    turnState = "succeeded";
    await user.click(await screen.findByRole("button", { name: "Back to the chat" }));
    await waitFor(() => expect(read).toHaveBeenCalledTimes(2));
    await untilIdle();
    expect(read).toHaveBeenCalledTimes(2);
  });

  it("reads the open page again for a change that ends while the list of chats is open", async () => {
    const { read, tell, end } = openRunning();
    await tell(1, { state: "running" });
    expect(await screen.findByText("Being made")).toBeVisible();
    await userEvent.setup().click(screen.getByRole("button", { name: /^Chats:/ }));
    await screen.findByRole("button", { name: "Back to the chat" });
    expect(read).toHaveBeenCalledTimes(1);

    becomes(changes[0].id, SAVED);
    await end();
    await waitFor(() => expect(read).toHaveBeenCalledTimes(2));
  });
});

describe("undo", () => {
  it("takes one click, and shows the earlier value as the one that counts", async () => {
    const undone = mountUndo();
    const { read, page } = createPage();
    openChat(
      [{ ...SAVED, fields: [{ name: "name", before: "Old name", after: "New name" }] }],
      page,
    );
    const region = await screen.findByRole("region", { name: "Update experiment" });
    const card = within(region);
    expect(valuesOf(card)).toContain("Was Old name → now New name");
    const button = card.getByRole("button", { name: "Undo" });
    expect(button).toHaveAccessibleDescription("Update experiment");

    for (let click = 0; click < 10; click++) fireEvent.click(button);
    await waitFor(() => expect(button).toBeDisabled());
    // Nothing says that it is undone before the server did.
    expect(card.getByRole("status")).toHaveTextContent("Saved");

    expect(await card.findByText("The earlier values are back.")).toBeVisible();
    expect(card.getByRole("status")).toHaveTextContent("Undone");
    expect(valuesOf(card)).toContain("Was New name → now Old name");
    expect(card.queryByRole("button")).not.toBeInTheDocument();
    expect(region).toHaveFocus();
    expect(undone.callCount).toBe(1);
    expect(undone.params).toEqual({ id: CHAT, changeId: changes[0].id });
    await untilIdle();
    expect(read).toHaveBeenCalledTimes(2);
  });

  it("works from the keyboard", async () => {
    mountUndo();
    const card = await openCard(SAVED);
    card.getByRole("button", { name: "Undo" }).focus();
    await userEvent.setup().keyboard("{Enter}");
    expect(await card.findByText("The earlier values are back.")).toBeVisible();
  });

  it.each([
    ["changed_since", "changed_since", /^The item changed again after this/, false],
    ["no_access", "no_access", /^This cannot be undone, because the item is gone/, false],
    ["cannot_undo", "never", /^openJII cannot undo this change/, false],
    ["new_item", "new_item", /^This made something new/, false],
    ["name_taken", "available", /^Another item has the earlier name now/, true],
  ] as const)("says why it stays: %s", async (refusal, way, text, canTryAgain) => {
    mountUndo({ undo: way }, refusal);
    const card = await openCard(SAVED);
    await userEvent.setup().click(card.getByRole("button", { name: "Undo" }));

    expect(await card.findByRole("alert")).toHaveTextContent(text);
    expect(card.getByRole("status")).toHaveTextContent("Saved");
    expect(card.queryAllByRole("button", { name: "Undo" })).toHaveLength(canTryAgain ? 1 : 0);
  });

  it.each([
    ["changed_since", "other", /^The item changed again after this/],
    ["no_access", "other", /^This cannot be undone, because the item/],
    ["never", "share", /^openJII cannot undo this change/],
    ["never", "delete", /^This cannot be undone\.$/],
  ] as const)("has a line in place of a button: %s, %s", async (undo, kind, text) => {
    const card = await openCard({ ...SAVED, undo, kind });
    expect(card.getByText(text)).toBeVisible();
    expect(card.queryByRole("button")).not.toBeInTheDocument();
  });

  it.each([
    [500, "No answer came back. You can undo again, it is done at most once."],
    [403, "openJII does not take this answer from you right now. Reload the page and try again."],
  ])("can be tried again after a %i", async (status, text) => {
    server.mount(routes.undoChange, { status, body: { message: "No" } });
    const card = await openCard(SAVED);
    const user = userEvent.setup();
    await user.click(card.getByRole("button", { name: "Undo" }));
    expect(await card.findByRole("alert")).toHaveTextContent(text);

    mountUndo();
    await user.click(card.getByRole("button", { name: "Undo" }));
    expect(await card.findByText("The earlier values are back.")).toBeVisible();
  });

  it("says nothing about undo on the card of a new item", async () => {
    const card = await openCard({ ...SAVED, undo: "new_item" });
    expect(card.getByRole("status")).toHaveTextContent("Saved");
    expect(card.queryByText(/This made something new|undo/i)).not.toBeInTheDocument();
    expect(card.queryByRole("button")).not.toBeInTheDocument();
  });

  it("makes room for the undo of an earlier change, also after that was refused", async () => {
    openChat([
      { ...SAVED, description: "First" },
      { ...SAVED, description: "Second" },
    ]);
    const first = await cardOf("First");
    const second = await cardOf("Second");
    const user = userEvent.setup();
    mountUndo({ undo: "changed_since" }, "changed_since");
    await user.click(first.getByRole("button", { name: "Undo" }));
    expect(await first.findByRole("alert")).toHaveTextContent(/^The item changed again/);
    expect(first.queryByRole("button", { name: "Undo" })).not.toBeInTheDocument();

    server.mount(routes.undoChange, {
      body: (call: SpyCall) => {
        changes[0] = { ...changes[0], undo: "available" };
        return { change: decided(call, BACK), refusal: null };
      },
    });
    await user.click(second.getByRole("button", { name: "Undo" }));
    expect(await first.findByRole("button", { name: "Undo" })).toBeVisible();
    expect(first.queryByText(/^The item changed again/)).not.toBeInTheDocument();
  });
});

describe("undo of a whole answer", () => {
  const all = () => screen.queryByRole("button", { name: "Undo all" });

  /** The server undoes what it can, the last change first. */
  const mountUndoAll = (refusals: Partial<Record<string, AssistantUndo["refusal"]>> = {}) =>
    server.mount(routes.undoTurn, {
      body: () => {
        changes = changes.map((change) =>
          change.state === "waiting" || refusals[change.description]
            ? change
            : { ...change, ...BACK },
        );
        return changes
          .filter(({ state }) => state !== "waiting")
          .reverse()
          .map((change) => ({ change, refusal: refusals[change.description] ?? null }));
      },
      delay: 50,
    });

  it("undoes every change with one click", async () => {
    const undone = mountUndoAll();
    openChat([
      { ...SAVED, undo: "changed_since", description: "First" },
      { ...SAVED, description: "Second" },
    ]);
    const button = await screen.findByRole("button", { name: "Undo all" });
    for (let click = 0; click < 10; click++) fireEvent.click(button);

    expect(await screen.findByText("All changes of this answer are undone.")).toBeVisible();
    expect(screen.getAllByText("The earlier values are back.")).toHaveLength(2);
    expect(screen.getByRole("group", { name: "Undo all" })).toHaveFocus();
    expect(all()).not.toBeInTheDocument();
    expect(undone.callCount).toBe(1);
    expect(undone.params).toEqual({ id: CHAT, turnId: TURN });
  });

  it("no longer says so once another change of the answer is made", async () => {
    mountUndoAll();
    mountApply();
    openChat([
      { ...SAVED, description: "First" },
      { ...SAVED, description: "Second" },
      { description: "Third" },
    ]);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Undo all" }));
    expect(await screen.findByText("All changes of this answer are undone.")).toBeVisible();

    await user.click(screen.getByRole("button", { name: "Third" }));
    expect(await screen.findByText("Saved")).toBeVisible();
    expect(screen.queryByText("All changes of this answer are undone.")).not.toBeInTheDocument();
  });

  it("names each change that stays, and why", async () => {
    mountUndoAll({ First: "name_taken", Third: "cannot_undo" });
    openChat([
      { ...SAVED, description: "First" },
      { ...SAVED, description: "Second" },
      { ...SAVED, state: "partial", undo: "never", description: "Third" },
    ]);
    await userEvent.setup().click(await screen.findByRole("button", { name: "Undo all" }));

    expect(await screen.findByText("Not everything could be undone:")).toBeVisible();
    const reasons = screen.getAllByRole("listitem").map((item) => item.textContent);
    expect(reasons.filter((text) => text.startsWith("Tomato heat trial: "))).toEqual([
      "Tomato heat trial: openJII cannot undo this change. Open the item to change it yourself.",
      expect.stringMatching(/Another item has the earlier name now/) as string,
    ]);
  });

  it("can be tried again when no answer came back", async () => {
    server.mount(routes.undoTurn, { status: 500, body: { message: "No" } });
    openChat([SAVED, SAVED]);
    await userEvent.setup().click(await screen.findByRole("button", { name: "Undo all" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/^No answer came back/);
    expect(all()).toBeEnabled();
  });

  it.each([
    ["one change", [SAVED]],
    ["only one that can be undone", [SAVED, { ...SAVED, undo: "new_item" }]],
    ["none that can be undone now", Array(2).fill({ ...SAVED, undo: "changed_since" })],
    ["one that still waits", [SAVED, { state: "waiting" }]],
  ] as [string, Partial<AssistantChange>[]][])("is not offered for %s", async (_, shown) => {
    openChat(shown);
    await waitFor(() =>
      expect(screen.getAllByRole("region", { name: "Update experiment" })).toHaveLength(
        shown.length,
      ),
    );
    expect(all()).not.toBeInTheDocument();
  });
});

describe("a change that is over", () => {
  /** Whether the card says that its values were only proposed. */
  const isProposal: Record<AssistantChangeState, boolean> = {
    ...{ waiting: false, running: false, done: false, partial: false, unknown: false },
    ...{ undone: false, rejected: true, expired: true, failed: true },
  };

  it.each([
    ["done", null, "Saved", null],
    ["partial", null, "Saved in part", /^Only a part of this was saved/],
    ["unknown", null, "Not confirmed", /^openJII could not confirm whether this was saved/],
    ["rejected", null, "Rejected", /^You said no, so nothing was changed/],
    ["expired", null, "Expired", /^Nobody said yes within 24 hours/],
    ["expired", "changed_since", "Expired", /^The item changed since this was prepared/],
    ["expired", "asked_again", "Expired", /^You asked for this again/],
    ["expired", "no_access", "Expired", /^The item is gone or you no longer have access/],
    ["failed", null, "Not saved", /^This was not saved and nothing was changed/],
    ["failed", "refused", "Not saved", /^openJII did not accept this change/],
    ["undone", null, "Undone", /^The earlier values are back/],
  ] as const)("says what became of it: %s, %s", async (state, problem, badge, text) => {
    const card = await openCard({ state, problem });
    expect(card.getByRole("status")).toHaveTextContent(badge);
    if (text) expect(card.getByText(text)).toBeVisible();
    const proposed = card.queryAllByRole("heading", { name: "Proposed" });
    expect(proposed).toHaveLength(isProposal[state] ? 1 : 0);
    expect(card.queryByRole("button")).not.toBeInTheDocument();
  });

  it("is read again until it is no longer being made", async () => {
    const card = await openCard({ state: "running" });
    expect(card.getByRole("status")).toHaveTextContent("Being made");
    becomes(changes[0].id, { state: "done" });
    await waitFor(() => expect(card.getByRole("status")).toHaveTextContent("Saved"), {
      timeout: 3_000,
    });
  });

  it("can be loaded again when it did not arrive", async () => {
    server.mount(routes.getChange, { status: 404, body: { message: "Not found" } });
    openChat([{ state: "done" }]);
    expect(await screen.findByText("This change did not load")).toBeVisible();

    server.mount(routes.getChange, { body: stored });
    await userEvent.setup().click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("region", { name: "Update experiment" })).toBeVisible();
  });
});

describe("the mode", () => {
  const button = (mode: string) => screen.findByRole("button", { name: `Changes: ${mode}` });

  /** Saves as the server does, and answers when a test lets it. */
  const mountSave = (unblock?: Promise<unknown>) =>
    server.mount(routes.updatePreferences, {
      body: ({ body }: SpyCall) => {
        ({ allowChanges } = body as AssistantPreferences);
        return body;
      },
      unblock,
    });

  async function choose(name: RegExp) {
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: /^Changes: / }));
    await user.click(await screen.findByRole("menuitemradio", { name }));
  }

  it("is saved for every tab, and another tab sees it on return", async () => {
    const saved = mountSave();
    openChat([]);
    expect(await button("Ask first")).toBeVisible();
    await choose(/^Auto/);
    expect(await button("Auto")).toBeVisible();
    await waitFor(() => expect(saved.body).toEqual({ allowChanges: true }));

    allowChanges = false;
    await returnToTab();
    expect(await button("Ask first")).toBeVisible();
  });

  it("goes back and says so when it was not saved", async () => {
    server.mount(routes.updatePreferences, { status: 500, body: { message: "No" } });
    openChat([]);
    await choose(/^Auto/);
    expect(await button("Ask first")).toBeVisible();
    await waitFor(() =>
      expect(toast).toHaveBeenCalledWith({
        title: "Your choice was not saved. Try again.",
        variant: "destructive",
      }),
    );
  });

  it("shows the saved mode, and says that the new one is being saved", async () => {
    allowChanges = true;
    const answer = Promise.withResolvers();
    const write = mountSave(answer.promise);
    openChat([]);
    await choose(/^Ask first/);
    await waitFor(() => expect(write.called).toBe(true));
    expect(await screen.findByText("Saving")).toBeVisible();
    expect(await button("Auto")).toBeVisible();

    answer.resolve(undefined);
    expect(await button("Ask first")).toBeVisible();
    await waitFor(() => expect(screen.queryByText("Saving")).not.toBeInTheDocument());
  });

  it.each([
    ["Auto", "Ask first", true],
    ["Ask first", "Auto", false],
  ])("is not put back from %s by a read that began earlier", async (next, before, isAuto) => {
    allowChanges = !isAuto;
    openChat([]);
    await button(before);
    const answer = Promise.withResolvers();
    const read = server.mount(routes.getPreferences, {
      body: { allowChanges: !isAuto },
      unblock: answer.promise,
    });
    await returnToTab();
    await waitFor(() => expect(read.called).toBe(true));
    server.mount(routes.getPreferences, { body: () => ({ allowChanges }) });
    mountSave();
    await choose(new RegExp(`^${next}`));
    expect(await button(next)).toBeVisible();

    // Nobody listens for the earlier read any more when its answer comes.
    await waitFor(() => expect(read.calls[0].signal.aborted).toBe(true));
    answer.resolve(undefined);
    await untilIdle();
    expect(await button(next)).toBeVisible();
  });

  it("is what another tab saved while the answer to this one was on its way", async () => {
    allowChanges = true;
    const [answer, later] = [Promise.withResolvers(), Promise.withResolvers()];
    const write = mountSave(answer.promise);
    openChat([]);
    await choose(/^Ask first/);
    await waitFor(() => expect(write.called).toBe(true));
    // The other tab chose Auto after this one was saved, and this tab reads that first.
    const read = server.mount(routes.getPreferences, {
      body: { allowChanges: true },
      unblock: later.promise,
    });
    await returnToTab();
    await waitFor(() => expect(read.called).toBe(true));
    answer.resolve(undefined);
    // The answer to the save asks for the mode once more.
    await waitFor(() => expect(read.callCount).toBe(2));
    later.resolve(undefined);
    expect(await button("Auto")).toBeVisible();
  });

  it.each([
    ["the first time", false],
    ["on return, when another tab can have changed it", true],
  ])("says that it did not load %s, and reads it again on request", async (_, wasRead) => {
    if (wasRead) {
      openChat([]);
      await button("Ask first");
    }
    allowChanges = true;
    server.mount(routes.getPreferences, { status: 504 });
    if (wasRead) await returnToTab();
    else openChat([]);
    const failed = await screen.findByRole("button", { name: "Mode did not load. Try again." });

    const answer = Promise.withResolvers();
    const read = server.mount(routes.getPreferences, {
      body: { allowChanges },
      unblock: answer.promise,
    });
    await userEvent.click(failed);
    await waitFor(() => expect(read.called).toBe(true));
    expect(failed).toBeVisible();
    expect(screen.queryByRole("button", { name: /^Changes: / })).not.toBeInTheDocument();
    answer.resolve(undefined);
    expect(await button("Auto")).toBeVisible();
    expect(failed).not.toBeInTheDocument();
  });

  it("is not offered while openJII takes no changes", async () => {
    server.mount(routes.getStatus, { body: createAssistantStatus({ canMakeChanges: false }) });
    openChat([]);
    expect(await screen.findByText(/34 questions left/)).toBeVisible();
    expect(screen.queryByRole("button", { name: /^Changes: / })).not.toBeInTheDocument();
  });
});
