import { withPrincipal } from "@/hooks/principal-query-key";
import { orpc } from "@/lib/orpc";
import { createOrganizationProfile, createRorOrganization } from "@/test/factories";
import { API_URL } from "@/test/msw/mount";
import { server } from "@/test/msw/server";
import { act, render, screen, userEvent, waitFor, within } from "@/test/test-utils";
import { QueryClient, focusManager } from "@tanstack/react-query";
import { http, HttpResponse } from "msw";
import { describe, expect, it, vi } from "vitest";
import { FRESH_FOR_MS } from "~/providers/QueryProvider";

import { contract } from "@repo/api/contract";
import type { OrganizationProfile } from "@repo/api/domains/organization/organization.schema";
import type { RorOrganization, RorSearchItem } from "@repo/api/domains/ror/ror.schema";
import { toast } from "@repo/ui/hooks/use-toast";

import { OrganizationRorFillDialog } from "./organization-ror-fill-dialog";

const EMPTY = { type: null, location: null, website: null } as const;
const SHOWN = createRorOrganization().fill;
// Shorter than the suite's own limit, so a miss names what the dialog held.
const FIND = { timeout: 2000 };
const UNREACHABLE = {
  status: 503,
  body: {
    defined: false,
    code: "SERVICE_UNAVAILABLE",
    status: 503,
    message: "ROR could not be reached",
    data: { code: "ROR_UNAVAILABLE" },
  },
};
const DIFFERENT = {
  type: "research_institute",
  location: "Bennekom, Netherlands",
  website: "https://lab.example.org/",
} as const;

/** The row a search returned: enough to name the record, none of what a link would copy. */
function searchRow(record: RorOrganization): RorSearchItem {
  return { rorId: record.rorId, name: record.name, location: record.location };
}

/** Opens the dialog for a picked row, with the record read answering `record`. */
function openDialog(
  saved: Partial<OrganizationProfile>,
  record: RorOrganization = createRorOrganization(),
  read: Parameters<typeof server.mount>[1] = { body: record },
) {
  const organization = createOrganizationProfile({ id: "org-1", ...saved });
  const onClose = vi.fn();
  const onLinked = vi.fn();
  const readSpy = server.mount(contract.ror.getRorOrganization, read);
  render(
    <OrganizationRorFillDialog
      organization={organization}
      record={searchRow(record)}
      onClose={onClose}
      onLinked={onLinked}
      disabled={false}
      returnFocus={vi.fn()}
    />,
  );
  return { dialog: screen.getByRole("dialog"), onClose, onLinked, readSpy };
}

/** The app's own freshness and no garbage collection, so a copy the web holds stays usable. */
function createAppLikeClient() {
  return new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity, staleTime: FRESH_FOR_MS } },
  });
}

type ReadAnswer = RorOrganization | { status: number; body: Record<string, unknown> };

/** Answers the record reads in turn; the last answer repeats. */
function mountReadSequence(answers: ReadAnswer[]) {
  let reads = 0;
  server.use(
    http.get(`${API_URL}/api/v1/ror/organizations/:rorId`, () => {
      const answer = answers[Math.min(reads, answers.length - 1)];
      reads += 1;
      return "status" in answer
        ? HttpResponse.json(answer.body, { status: answer.status })
        : HttpResponse.json(answer);
    }),
  );
  return { reads: () => reads };
}

/** Opens the dialog for the default record on a given client, with reads stubbed elsewhere. */
function openDialogWith(queryClient: QueryClient, saved: Partial<OrganizationProfile>) {
  const organization = createOrganizationProfile({ id: "org-1", ...saved });
  render(
    <OrganizationRorFillDialog
      organization={organization}
      record={searchRow(createRorOrganization())}
      onClose={vi.fn()}
      onLinked={vi.fn()}
      disabled={false}
      returnFocus={vi.fn()}
    />,
    { queryClient },
  );
  return { dialog: screen.getByRole("dialog") };
}

const CHANGED = {
  status: 409,
  body: {
    defined: false,
    code: "CONFLICT",
    status: 409,
    message: "ROR record 04qw24q55 has changed: website",
    data: { code: "ROR_RECORD_CHANGED" },
  },
};

/** Opens the dialog and waits for the record's rows. */
async function renderDialog(
  saved: Partial<OrganizationProfile>,
  record: RorOrganization = createRorOrganization(),
) {
  const opened = openDialog(saved, record);
  await within(opened.dialog).findByRole("table", {}, FIND);
  return opened;
}

function fillBox(dialog: HTMLElement, field: "type" | "location" | "website") {
  return within(dialog).getByRole("checkbox", {
    name: `organizations.ror.dialog.fillField:organizations.fields.${field}`,
  });
}

function mountLink(body: Partial<OrganizationProfile> = {}) {
  return server.mount(contract.organizations.linkOrganizationRor, {
    body: createOrganizationProfile({ id: "org-1", rorId: "04qw24q55", ...body }),
  });
}

describe("<OrganizationRorFillDialog />", () => {
  it("ticks every row for an organization whose three fields are empty", async () => {
    const { dialog } = await renderDialog(EMPTY);

    expect(
      within(dialog).getByRole("heading", {
        name: "organizations.ror.dialog.title:Wageningen University & Research",
      }),
    ).toBeInTheDocument();
    for (const field of ["type", "location", "website"] as const) {
      expect(fillBox(dialog, field)).toBeChecked();
      expect(fillBox(dialog, field)).toBeEnabled();
    }
    expect(
      within(dialog).getByRole("button", { name: "organizations.ror.dialog.linkAndFill:3" }),
    ).toBeInTheDocument();
  });

  it("leaves rows unticked but tickable where the organization has a different value", async () => {
    const { dialog } = await renderDialog(DIFFERENT);

    for (const field of ["type", "location", "website"] as const) {
      expect(fillBox(dialog, field)).not.toBeChecked();
      expect(fillBox(dialog, field)).toBeEnabled();
    }
    // The saved type shows by its label on both sides.
    const typeRow = fillBox(dialog, "type").closest("tr");
    if (!typeRow) throw new Error("row not found");
    expect(typeRow).toHaveTextContent("organizations.types.research_institute");
    expect(typeRow).toHaveTextContent("organizations.types.university");
    // Nothing ticked: no fill button, and Link only is the one primary action.
    expect(within(dialog).queryByRole("button", { name: /linkAndFill/u })).toBeNull();
    expect(
      within(dialog).getByRole("button", { name: "organizations.ror.dialog.linkOnly" }),
    ).toBeInTheDocument();
  });

  it("blocks a row whose value already matches", async () => {
    const { dialog } = await renderDialog({ ...EMPTY, location: "Wageningen, The Netherlands" });

    expect(fillBox(dialog, "location")).toBeDisabled();
    expect(fillBox(dialog, "location")).not.toBeChecked();
    const locationRow = fillBox(dialog, "location").closest("tr");
    if (!locationRow) throw new Error("row not found");
    expect(locationRow).toHaveTextContent("organizations.ror.dialog.alreadyMatches");
    expect(fillBox(dialog, "type")).toBeChecked();
  });

  it("blocks a row ROR has no value for", async () => {
    const { dialog } = await renderDialog(
      EMPTY,
      createRorOrganization({
        fill: { type: "university", location: "Wageningen, The Netherlands", website: null },
      }),
    );

    expect(fillBox(dialog, "website")).toBeDisabled();
    expect(fillBox(dialog, "website").closest("tr")).toHaveTextContent(
      "organizations.ror.dialog.rorHasNone",
    );
    expect(
      within(dialog).getByRole("button", { name: "organizations.ror.dialog.linkAndFill:2" }),
    ).toBeInTheDocument();
  });

  it("blocks the type row when ROR's type has no match", async () => {
    const { dialog } = await renderDialog(
      EMPTY,
      createRorOrganization({
        fill: { type: null, location: "Wageningen, The Netherlands", website: null },
      }),
    );

    expect(fillBox(dialog, "type")).toBeDisabled();
    expect(fillBox(dialog, "type").closest("tr")).toHaveTextContent(
      "organizations.ror.dialog.noMatchingType",
    );
    expect(
      within(dialog).getByRole("button", { name: "organizations.ror.dialog.linkAndFill:1" }),
    ).toBeInTheDocument();
  });

  it("sends no fields for Link only", async () => {
    const user = userEvent.setup();
    const spy = mountLink();
    const { dialog } = await renderDialog(EMPTY);

    await user.click(
      within(dialog).getByRole("button", { name: "organizations.ror.dialog.linkOnly" }),
    );

    await waitFor(() => expect(spy.called).toBe(true));
    expect(spy.params.id).toBe("org-1");
    expect(spy.body).toEqual({ rorId: "04qw24q55", fill: [], shown: SHOWN });
  });

  it("sends exactly the ticked fields, counted on the button", async () => {
    const user = userEvent.setup();
    const spy = mountLink();
    const { dialog } = await renderDialog({ ...DIFFERENT, location: null });

    // Location starts ticked as the one empty field; website is ticked by hand.
    expect(
      within(dialog).getByRole("button", { name: "organizations.ror.dialog.linkAndFill:1" }),
    ).toBeInTheDocument();
    await user.click(fillBox(dialog, "website"));
    await user.click(
      within(dialog).getByRole("button", { name: "organizations.ror.dialog.linkAndFill:2" }),
    );

    await waitFor(() => expect(spy.called).toBe(true));
    expect(spy.body).toEqual({ rorId: "04qw24q55", fill: ["location", "website"], shown: SHOWN });
  });

  it("closes, says so and hands back the saved profile on success", async () => {
    const user = userEvent.setup();
    mountLink({ location: "Wageningen, The Netherlands" });
    const { dialog, onClose, onLinked } = await renderDialog({ ...DIFFERENT, location: null });

    await user.click(
      within(dialog).getByRole("button", { name: "organizations.ror.dialog.linkAndFill:1" }),
    );

    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(onLinked).toHaveBeenCalledWith(
      expect.objectContaining({ rorId: "04qw24q55", location: "Wageningen, The Netherlands" }),
      ["location"],
    );
    expect(vi.mocked(toast)).toHaveBeenCalledWith({
      description: "organizations.ror.linked:Wageningen University & Research",
    });
  });

  it("stays open and says ROR could not be reached when the link fails on ROR", async () => {
    const user = userEvent.setup();
    server.mount(contract.organizations.linkOrganizationRor, {
      status: 503,
      body: {
        defined: false,
        code: "SERVICE_UNAVAILABLE",
        status: 503,
        message: "ROR could not be reached",
        data: { code: "ROR_UNAVAILABLE" },
      },
    });
    const { dialog, onClose } = await renderDialog(EMPTY);

    await user.click(
      within(dialog).getByRole("button", { name: "organizations.ror.dialog.linkOnly" }),
    );

    await waitFor(() =>
      expect(vi.mocked(toast)).toHaveBeenCalledWith({
        description: "organizations.ror.linkUnreachable",
        variant: "destructive",
      }),
    );
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  it("says the link could not be saved for any other failure", async () => {
    const user = userEvent.setup();
    server.mount(contract.organizations.linkOrganizationRor, { status: 500 });
    const { dialog } = await renderDialog(EMPTY);

    await user.click(
      within(dialog).getByRole("button", { name: "organizations.ror.dialog.linkOnly" }),
    );

    await waitFor(() =>
      expect(vi.mocked(toast)).toHaveBeenCalledWith({
        description: "organizations.ror.linkFailed",
        variant: "destructive",
      }),
    );
  });

  it("holds every button and cannot be dismissed while the request runs", async () => {
    const user = userEvent.setup();
    let release: (value?: unknown) => void = () => undefined;
    server.mount(contract.organizations.linkOrganizationRor, {
      body: createOrganizationProfile({ id: "org-1", rorId: "04qw24q55" }),
      unblock: new Promise((resolve) => {
        release = resolve;
      }),
    });
    const { dialog, onClose } = await renderDialog(EMPTY);

    await user.click(
      within(dialog).getByRole("button", { name: "organizations.ror.dialog.linkAndFill:3" }),
    );

    await waitFor(() =>
      expect(
        within(dialog).getByRole("button", { name: "organizations.ror.dialog.linkOnly" }),
      ).toBeDisabled(),
    );
    expect(within(dialog).getByRole("button", { name: "common.cancel" })).toBeDisabled();
    await user.keyboard("{Escape}");
    expect(onClose).not.toHaveBeenCalled();

    release();
    await waitFor(() => expect(onClose).toHaveBeenCalled());
  });

  it("reads the record when a row is picked, saying so until it answers", async () => {
    const { dialog, readSpy } = openDialog(EMPTY, createRorOrganization(), { delay: "infinite" });

    expect(within(dialog).getByText("organizations.ror.dialog.loading")).toBeVisible();
    expect(within(dialog).queryByRole("table")).toBeNull();
    expect(
      within(dialog).queryByRole("button", { name: /organizations\.ror\.dialog\.link/u }),
    ).toBeNull();
    expect(within(dialog).getByRole("button", { name: "common.cancel" })).toBeEnabled();
    await waitFor(() => expect(readSpy.called).toBe(true));
    expect(readSpy.params.rorId).toBe("04qw24q55");
  });

  it("builds its rows from the record, not from the row the search returned", async () => {
    const record = createRorOrganization({
      fill: {
        type: "university",
        location: "Ede, The Netherlands",
        website: "https://ede.example.org/",
      },
    });

    const { dialog } = await renderDialog(EMPTY, record);

    expect(fillBox(dialog, "location").closest("tr")).toHaveTextContent("Ede, The Netherlands");
    expect(fillBox(dialog, "website").closest("tr")).toHaveTextContent("https://ede.example.org/");
    expect(within(dialog).queryByText("Wageningen, The Netherlands")).toBeNull();
  });

  it.each([
    ["ROR cannot be reached", UNREACHABLE, "organizations.ror.dialog.recordUnreachable"],
    [
      "the read fails otherwise",
      { status: 500, body: {} },
      "organizations.ror.dialog.recordFailed",
    ],
  ])(
    "says so with Try again and Cancel when %s, and Try again reads it",
    async (_, failure, line) => {
      const user = userEvent.setup();
      const reads = mountReadSequence([failure, createRorOrganization()]);
      const { dialog } = openDialogWith(createAppLikeClient(), EMPTY);

      expect(await within(dialog).findByText(line, {}, FIND)).toBeVisible();
      expect(within(dialog).queryByRole("table")).toBeNull();
      expect(
        within(dialog)
          .getAllByRole("button")
          .map((button) => button.textContent),
      ).toEqual(["common.cancel", "errors.tryAgain", expect.stringContaining("Close")]);

      await user.click(within(dialog).getByRole("button", { name: "errors.tryAgain" }));

      expect(await within(dialog).findByRole("table", {}, FIND)).toBeVisible();
      // The first details to arrive, so nothing has changed.
      expect(within(dialog).queryByText("organizations.ror.dialog.changed")).toBeNull();
      expect(reads.reads()).toBe(2);
    },
  );

  describe("the record it shows", () => {
    const before = createRorOrganization();
    const after = createRorOrganization({
      fill: { ...before.fill, website: "https://changed.example.org/" },
    });
    const recordKey = withPrincipal(
      orpc.ror.getRorOrganization.queryKey({ input: { rorId: "04qw24q55" } }),
      undefined,
    );
    /**
     * Refetches the record the way the app does in the background, outside the dialog, and
     * lets React render whatever that changes.
     */
    const refetchInBackground = (queryClient: QueryClient) =>
      act(async () => {
        await queryClient.refetchQueries({ queryKey: orpc.ror.getRorOrganization.key() });
        // Observers hear of it on a later tick; give any that would re-render the time to.
        await new Promise((resolve) => setTimeout(resolve, 50));
      });

    it("does not reload the record when the window regains focus after the freshness window", async () => {
      const reads = mountReadSequence([before, after]);
      const queryClient = createAppLikeClient();
      const { dialog } = openDialogWith(queryClient, { ...DIFFERENT, location: null });
      await within(dialog).findByRole("table", {}, FIND);
      const later = Date.now() + 2 * FRESH_FOR_MS;
      const clock = vi.spyOn(Date, "now").mockReturnValue(later);

      try {
        await act(async () => {
          focusManager.setFocused(false);
          focusManager.setFocused(true);
          await new Promise((resolve) => setTimeout(resolve, 50));
        });
      } finally {
        clock.mockRestore();
        focusManager.setFocused(undefined);
      }

      expect(reads.reads()).toBe(1);
      expect(fillBox(dialog, "website").closest("tr")).toHaveTextContent(before.fill.website ?? "");
      expect(within(dialog).queryByText("organizations.ror.dialog.changed")).toBeNull();
    });

    it("starts the rows and ticks over under the changed line when another reader reloads a changed record", async () => {
      const user = userEvent.setup();
      const reads = mountReadSequence([before, after]);
      const link = mountLink({ location: before.fill.location });
      const queryClient = createAppLikeClient();
      const { dialog } = openDialogWith(queryClient, { ...DIFFERENT, location: null });
      await within(dialog).findByRole("table", {}, FIND);
      await user.click(fillBox(dialog, "website"));

      await refetchInBackground(queryClient);

      expect(reads.reads()).toBe(2);
      expect(within(dialog).getByText("organizations.ror.dialog.changed")).toBeVisible();
      expect(fillBox(dialog, "website").closest("tr")).toHaveTextContent(after.fill.website ?? "");
      expect(fillBox(dialog, "website")).not.toBeChecked();
      expect(fillBox(dialog, "location")).toBeChecked();

      await user.click(
        within(dialog).getByRole("button", { name: "organizations.ror.dialog.linkAndFill:1" }),
      );

      await waitFor(() => expect(link.called).toBe(true));
      expect(link.body).toEqual({ rorId: "04qw24q55", fill: ["location"], shown: after.fill });
    });

    it("is read again on opening, though the web holds a copy", async () => {
      const reads = mountReadSequence([after]);
      const queryClient = createAppLikeClient();
      queryClient.setQueryData(recordKey, before);

      const { dialog } = openDialogWith(queryClient, { ...DIFFERENT, location: null });

      // Reading, not the copy, until the answer lands.
      expect(within(dialog).getByText("organizations.ror.dialog.loading")).toBeVisible();
      expect(within(dialog).queryByRole("table")).toBeNull();
      await within(dialog).findByRole("table", {}, FIND);
      expect(fillBox(dialog, "website").closest("tr")).toHaveTextContent(after.fill.website ?? "");
      expect(reads.reads()).toBe(1);
    });

    it("stays on the failed reload, with Try again, when a background refetch succeeds", async () => {
      const user = userEvent.setup();
      const reads = mountReadSequence([before, UNREACHABLE, after]);
      server.mount(contract.organizations.linkOrganizationRor, CHANGED);
      const queryClient = createAppLikeClient();
      const { dialog } = openDialogWith(queryClient, { ...DIFFERENT, location: null });
      await within(dialog).findByRole("table", {}, FIND);
      await user.click(
        within(dialog).getByRole("button", { name: "organizations.ror.dialog.linkAndFill:1" }),
      );
      await within(dialog).findByText("organizations.ror.dialog.recordUnreachable", {}, FIND);

      await refetchInBackground(queryClient);

      expect(reads.reads()).toBe(3);
      expect(queryClient.getQueryState(recordKey)?.status).toBe("success");
      expect(within(dialog).getByText("organizations.ror.dialog.recordUnreachable")).toBeVisible();
      expect(within(dialog).queryByText("organizations.ror.dialog.loading")).toBeNull();
      expect(within(dialog).queryByRole("table")).toBeNull();

      await user.click(within(dialog).getByRole("button", { name: "errors.tryAgain" }));

      expect(
        await within(dialog).findByText("organizations.ror.dialog.changed", {}, FIND),
      ).toBeVisible();
      expect(fillBox(dialog, "website").closest("tr")).toHaveTextContent(after.fill.website ?? "");
      expect(reads.reads()).toBe(4);
    });
  });

  describe("when the re-read after a refused link fails", () => {
    const before = createRorOrganization();
    const after = createRorOrganization({
      fill: { ...before.fill, website: "https://changed.example.org/" },
    });

    /** Answers the record reads in turn: the record, then a failure, then the changed record. */
    function mountReads() {
      let reads = 0;
      server.use(
        http.get(`${API_URL}/api/v1/ror/organizations/:rorId`, () => {
          reads += 1;
          if (reads === 1) return HttpResponse.json(before);
          if (reads === 2) return HttpResponse.json(UNREACHABLE.body, { status: 503 });
          return HttpResponse.json(after);
        }),
      );
      return { reads: () => reads };
    }

    async function refuseLink(user: ReturnType<typeof userEvent.setup>) {
      const link = server.mount(contract.organizations.linkOrganizationRor, {
        status: 409,
        body: {
          defined: false,
          code: "CONFLICT",
          status: 409,
          message: "ROR record 04qw24q55 has changed: website",
          data: { code: "ROR_RECORD_CHANGED" },
        },
      });
      const organization = createOrganizationProfile({ id: "org-1", ...DIFFERENT, location: null });
      render(
        <OrganizationRorFillDialog
          organization={organization}
          record={searchRow(before)}
          onClose={vi.fn()}
          onLinked={vi.fn()}
          disabled={false}
          returnFocus={vi.fn()}
        />,
      );
      const dialog = screen.getByRole("dialog");
      await within(dialog).findByRole("table", {}, FIND);
      await user.click(
        within(dialog).getByRole("button", { name: "organizations.ror.dialog.linkAndFill:1" }),
      );
      await within(dialog).findByText("organizations.ror.dialog.recordUnreachable", {}, FIND);
      return { dialog, link };
    }

    it("says so with Try again, and shows no table and no link buttons", async () => {
      const user = userEvent.setup();
      const reads = mountReads();

      const { dialog, link } = await refuseLink(user);

      expect(within(dialog).queryByRole("table")).toBeNull();
      expect(within(dialog).queryByText("organizations.ror.dialog.changed")).toBeNull();
      expect(
        within(dialog).queryByRole("button", { name: /organizations\.ror\.dialog\.link/u }),
      ).toBeNull();
      expect(within(dialog).getByRole("button", { name: "errors.tryAgain" })).toBeEnabled();
      expect(within(dialog).getByRole("button", { name: "common.cancel" })).toBeEnabled();
      await new Promise((resolve) => setTimeout(resolve, 200));
      expect(link.callCount).toBe(1);
      expect(reads.reads()).toBe(2);
    });

    it("shows the new details with fresh ticks once Try again reads the record", async () => {
      const user = userEvent.setup();
      const reads = mountReads();
      const { dialog, link } = await refuseLink(user);

      await user.click(within(dialog).getByRole("button", { name: "errors.tryAgain" }));

      expect(
        await within(dialog).findByText("organizations.ror.dialog.changed", {}, FIND),
      ).toBeVisible();
      expect(fillBox(dialog, "website").closest("tr")).toHaveTextContent(
        "https://changed.example.org/",
      );
      expect(fillBox(dialog, "location")).toBeChecked();
      expect(fillBox(dialog, "website")).not.toBeChecked();
      expect(reads.reads()).toBe(3);
      expect(link.callCount).toBe(1);
    });
  });

  it("re-reads the record and shows the new details when ROR changed it before the link", async () => {
    const user = userEvent.setup();
    const before = createRorOrganization();
    const after = createRorOrganization({
      fill: { ...before.fill, website: "https://changed.example.org/" },
    });
    let reads = 0;
    const read = {
      body: () => {
        reads += 1;
        return reads === 1 ? before : after;
      },
    };
    const link = server.mount(contract.organizations.linkOrganizationRor, {
      status: 409,
      body: {
        defined: false,
        code: "CONFLICT",
        status: 409,
        message: "ROR record 04qw24q55 has changed: website",
        data: { code: "ROR_RECORD_CHANGED" },
      },
    });
    const { dialog, onClose } = openDialog({ ...DIFFERENT, location: null }, before, read);
    await within(dialog).findByRole("table", {}, FIND);
    await user.click(fillBox(dialog, "website"));

    await user.click(
      within(dialog).getByRole("button", { name: "organizations.ror.dialog.linkAndFill:2" }),
    );

    expect(
      await within(dialog).findByText("organizations.ror.dialog.changed", {}, FIND),
    ).toBeVisible();
    expect(fillBox(dialog, "website").closest("tr")).toHaveTextContent(
      "https://changed.example.org/",
    );
    // The owner's ticks start over from the new details: only the empty location again.
    expect(fillBox(dialog, "website")).not.toBeChecked();
    expect(fillBox(dialog, "location")).toBeChecked();
    expect(link.callCount).toBe(1);
    expect(link.body).toEqual({
      rorId: "04qw24q55",
      fill: ["location", "website"],
      shown: before.fill,
    });
    expect(reads).toBe(2);
    expect(onClose).not.toHaveBeenCalled();
    expect(vi.mocked(toast)).not.toHaveBeenCalled();
  });
});
