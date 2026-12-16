import {
  createOrcidImportPreview,
  createOrcidImportRecord,
  createUserProfileResponse,
} from "@/test/factories";
import { API_URL } from "@/test/msw/mount";
import { server } from "@/test/msw/server";
import { render, screen, userEvent, waitFor, within } from "@/test/test-utils";
import { http, HttpResponse } from "msw";
import { describe, expect, it, vi } from "vitest";

import { contract } from "@repo/api/contract";
import type { OrcidImportPreview } from "@repo/api/domains/user/orcid-import.schema";
import { toast } from "@repo/ui/hooks/use-toast";

import { OrcidImportDialog } from "./orcid-import-dialog";
import type { SavedProfile } from "./orcid-import-rows";

// Shorter than the suite's own limit, so a miss names what the dialog held.
const FIND = { timeout: 2000 };
const ORCID_ID = "0000-0002-1825-0097";

const SAVED: SavedProfile = createUserProfileResponse({
  firstName: "Amara",
  lastName: "Mensah",
  position: "PhD candidate",
  affiliation: "KNUST",
  country: "GH",
  links: [{ label: "Lab website", url: "https://lab.example.org" }],
  researchInterests: ["cowpea"],
});

const apiError = (status: number, code: string, appCode: string) => ({
  status,
  body: { defined: false, code, status, message: appCode, data: { code: appCode } },
});
const UNREACHABLE = apiError(503, "SERVICE_UNAVAILABLE", "ORCID_UNAVAILABLE");
const CHANGED = apiError(409, "CONFLICT", "ORCID_RECORD_CHANGED");
const LIST_CHANGED = {
  status: 409,
  body: {
    defined: false,
    code: "CONFLICT",
    status: 409,
    message: "The list was changed since this edit started, so the change was not saved",
    data: { code: "CONFLICT" },
  },
};

type ReadAnswer = OrcidImportPreview | { status: number; body: Record<string, unknown> };

/** Opens the dialog, with the preview reads answering `answers` in turn; the last repeats. */
function openDialog(
  saved: SavedProfile = SAVED,
  answers: ReadAnswer[] = [createOrcidImportPreview()],
) {
  let reads = 0;
  server.use(
    http.get(`${API_URL}/api/v1/users/me/orcid-import`, () => {
      const answer = answers[Math.min(reads, answers.length - 1)];
      reads += 1;
      return "status" in answer
        ? HttpResponse.json(answer.body, { status: answer.status })
        : HttpResponse.json(answer);
    }),
  );
  const onClose = vi.fn();
  const returnFocus = vi.fn();
  const dialogWith = (profile: SavedProfile) => (
    <OrcidImportDialog
      orcidId={ORCID_ID}
      profile={profile}
      onClose={onClose}
      returnFocus={returnFocus}
    />
  );
  const { rerender } = render(dialogWith(saved));
  return {
    dialog: screen.getByRole("dialog"),
    onClose,
    returnFocus,
    reads: () => reads,
    /** The profile query answering again, as after an edit in another tab. */
    refreshProfile: (profile: SavedProfile) => rerender(dialogWith(profile)),
  };
}

async function openReady(saved: SavedProfile = SAVED, preview = createOrcidImportPreview()) {
  const opened = openDialog(saved, [preview]);
  await within(opened.dialog).findByRole("table", {}, FIND);
  return opened;
}

function box(dialog: HTMLElement, field: string) {
  return within(dialog).getByRole("checkbox", {
    name: `settings.OrcidImport.importRow:settings.OrcidImport.fields.${field}`,
  });
}

function rowOf(dialog: HTMLElement, field: string) {
  const row = box(dialog, field).closest("tr");
  if (!row) throw new Error(`no row for ${field}`);
  return row;
}

function mountImport(answer: Parameters<typeof server.mount>[1] = {}) {
  return server.mount(contract.users.importFromOrcid, {
    body: { importedAt: "2026-12-15T10:00:00.000Z", fields: ["bio"] },
    ...answer,
  });
}

describe("<OrcidImportDialog />", () => {
  it("says it is reading until the record answers", async () => {
    const { dialog } = openDialog();

    expect(within(dialog).getByText("settings.OrcidImport.reading")).toBeInTheDocument();
    expect(await within(dialog).findByRole("table", {}, FIND)).toBeInTheDocument();
    expect(within(dialog).queryByText("settings.OrcidImport.reading")).toBeNull();
  });

  it("titles itself and links the record's iD on the description's line", async () => {
    const { dialog } = await openReady();

    expect(
      within(dialog).getByRole("heading", { name: "settings.OrcidImport.title" }),
    ).toBeInTheDocument();
    const link = within(dialog).getByRole("link", { name: /orcid\.org/ });
    expect(link).toHaveAttribute("href", `https://orcid.org/${ORCID_ID}`);
    expect(link).not.toHaveClass("inline-flex");
  });

  describe("the import's body, as the server received it", () => {
    it("names one row and sends what was shown", async () => {
      const user = userEvent.setup();
      const spy = mountImport();
      const preview = createOrcidImportPreview();
      const { dialog } = await openReady(SAVED, preview);
      await user.click(box(dialog, "identifiers"));

      await user.click(
        within(dialog).getByRole("button", { name: "settings.OrcidImport.importFields:1" }),
      );

      await waitFor(() => expect(spy.called).toBe(true));
      expect(spy.body).toEqual({ fields: ["bio"], shown: preview.record });
    });

    it("sends the saved links with Links and Other identifiers", async () => {
      const user = userEvent.setup();
      const spy = mountImport();
      const preview = createOrcidImportPreview();
      const { dialog } = await openReady(SAVED, preview);
      await user.click(box(dialog, "bio"));
      await user.click(box(dialog, "links"));

      await user.click(
        within(dialog).getByRole("button", { name: "settings.OrcidImport.importFields:2" }),
      );

      await waitFor(() => expect(spy.called).toBe(true));
      expect(spy.body).toEqual({
        fields: ["links", "identifiers"],
        shown: preview.record,
        expectedLinks: SAVED.links,
      });
    });

    it("sends the empty saved links with Other identifiers alone", async () => {
      const user = userEvent.setup();
      const spy = mountImport();
      const preview = createOrcidImportPreview();
      const { dialog } = await openReady({ ...SAVED, bio: "Kept", links: [] }, preview);
      await user.click(box(dialog, "links"));
      expect(box(dialog, "identifiers")).toBeChecked();

      await user.click(
        within(dialog).getByRole("button", { name: "settings.OrcidImport.importFields:1" }),
      );

      await waitFor(() => expect(spy.called).toBe(true));
      expect(spy.body).toEqual({
        fields: ["identifiers"],
        shown: preview.record,
        expectedLinks: [],
      });
    });

    it("sends the saved interests with Research interests, an empty list included", async () => {
      const user = userEvent.setup();
      const spy = mountImport();
      const preview = createOrcidImportPreview();
      const { dialog } = await openReady({ ...SAVED, researchInterests: [] }, preview);
      await user.click(box(dialog, "bio"));
      await user.click(box(dialog, "identifiers"));
      expect(box(dialog, "researchInterests")).toBeChecked();

      await user.click(
        within(dialog).getByRole("button", { name: "settings.OrcidImport.importFields:1" }),
      );

      await waitFor(() => expect(spy.called).toBe(true));
      expect(spy.body).toEqual({
        fields: ["researchInterests"],
        shown: preview.record,
        expectedResearchInterests: [],
      });
    });
  });

  describe("a profile that changes while the dialog is open", () => {
    it("starts the rows over from the new values, and sends what it then shows", async () => {
      const user = userEvent.setup();
      const spy = mountImport();
      const preview = createOrcidImportPreview();
      const before = { ...SAVED, researchInterests: [] };
      const { dialog, refreshProfile } = await openReady(before, preview);
      expect(box(dialog, "researchInterests")).toBeChecked();

      refreshProfile({ ...before, researchInterests: ["sorghum"] });

      expect(
        await within(dialog).findByText("settings.OrcidImport.profileChanged", {}, FIND),
      ).toBeInTheDocument();
      expect(box(dialog, "researchInterests")).not.toBeChecked();
      expect(rowOf(dialog, "researchInterests")).toHaveTextContent("sorghum");

      await user.click(box(dialog, "researchInterests"));
      await user.click(box(dialog, "bio"));
      await user.click(box(dialog, "identifiers"));
      await user.click(
        within(dialog).getByRole("button", { name: "settings.OrcidImport.importFields:1" }),
      );

      await waitFor(() => expect(spy.called).toBe(true));
      expect(spy.body).toEqual({
        fields: ["researchInterests"],
        shown: preview.record,
        expectedResearchInterests: ["sorghum"],
      });
    });

    it("keeps its ticks when the profile answers again with the same values", async () => {
      const user = userEvent.setup();
      const { dialog, refreshProfile } = await openReady();
      await user.click(box(dialog, "bio"));

      refreshProfile({ ...SAVED, links: SAVED.links.map((link) => ({ ...link })) });

      expect(box(dialog, "bio")).not.toBeChecked();
      expect(within(dialog).queryByText("settings.OrcidImport.profileChanged")).toBeNull();
    });
  });

  it("closes and counts the rows in its toast on success", async () => {
    const user = userEvent.setup();
    mountImport();
    const { dialog, onClose } = await openReady();

    await user.click(
      within(dialog).getByRole("button", { name: "settings.OrcidImport.importFields:2" }),
    );

    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(vi.mocked(toast)).toHaveBeenCalledWith({
      description: "settings.OrcidImport.imported:2",
    });
  });

  it("re-reads, says so and starts the rows over when the record changed", async () => {
    const user = userEvent.setup();
    const before = createOrcidImportPreview();
    const after = createOrcidImportPreview({
      record: createOrcidImportRecord({ bio: "An edited biography." }),
    });
    const spy = mountImport(CHANGED);
    const { dialog, onClose, reads } = openDialog(SAVED, [before, after]);
    await within(dialog).findByRole("table", {}, FIND);
    await user.click(box(dialog, "identifiers"));

    await user.click(
      within(dialog).getByRole("button", { name: "settings.OrcidImport.importFields:1" }),
    );

    expect(await within(dialog).findByText("settings.OrcidImport.changed", {}, FIND)).toBeVisible();
    expect(rowOf(dialog, "bio")).toHaveTextContent("An edited biography.");
    // The ticks start over from the new record: the unticked identifiers are ticked again.
    expect(box(dialog, "identifiers")).toBeChecked();
    expect(spy.callCount).toBe(1);
    expect(spy.body).toEqual({ fields: ["bio"], shown: before.record });
    expect(reads()).toBe(2);
    expect(onClose).not.toHaveBeenCalled();
    expect(vi.mocked(toast)).not.toHaveBeenCalled();
  });

  it("closes onto the refreshed profile when the links changed elsewhere", async () => {
    const user = userEvent.setup();
    mountImport(LIST_CHANGED);
    const { dialog, onClose } = await openReady();

    await user.click(
      within(dialog).getByRole("button", { name: "settings.OrcidImport.importFields:2" }),
    );

    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(vi.mocked(toast)).toHaveBeenCalledWith({
      description: "settings.saveConflict",
      variant: "destructive",
    });
  });

  it.each([
    ["ORCID could not be reached", UNREACHABLE, "settings.OrcidImport.importUnreachable"],
    ["any other failure", { status: 500, body: {} }, "settings.OrcidImport.importFailed"],
  ])("stays open and says why when %s", async (_, answer, message) => {
    const user = userEvent.setup();
    mountImport(answer);
    const { dialog, onClose } = await openReady();

    await user.click(
      within(dialog).getByRole("button", { name: "settings.OrcidImport.importFields:2" }),
    );

    await waitFor(() =>
      expect(vi.mocked(toast)).toHaveBeenCalledWith({
        description: message,
        variant: "destructive",
      }),
    );
    expect(onClose).not.toHaveBeenCalled();
    expect(within(dialog).getByRole("table")).toBeInTheDocument();
  });

  it("holds every button and cannot be dismissed while the import runs", async () => {
    const user = userEvent.setup();
    let release: (value?: unknown) => void = () => undefined;
    mountImport({
      unblock: new Promise((resolve) => {
        release = resolve;
      }),
    });
    const { dialog, onClose } = await openReady();

    await user.click(
      within(dialog).getByRole("button", { name: "settings.OrcidImport.importFields:2" }),
    );

    await waitFor(() =>
      expect(within(dialog).getByRole("button", { name: "settings.cancel" })).toBeDisabled(),
    );
    expect(
      within(dialog).getByRole("button", { name: "settings.OrcidImport.importFields:2" }),
    ).toBeDisabled();
    expect(box(dialog, "bio")).toBeDisabled();
    await user.keyboard("{Escape}");
    expect(onClose).not.toHaveBeenCalled();

    release();
    await waitFor(() => expect(onClose).toHaveBeenCalled());
  });

  describe("when the record has nothing public", () => {
    const bare = createOrcidImportPreview({
      record: createOrcidImportRecord({
        position: null,
        bio: null,
        affiliation: null,
        affiliationRor: null,
        country: null,
        links: [],
        identifiers: [],
        researchInterests: [],
      }),
    });

    it("explains what to make public, with orcid.org and Try again", async () => {
      const user = userEvent.setup();
      const { dialog, reads } = openDialog(SAVED, [bare, createOrcidImportPreview()]);

      expect(
        await within(dialog).findByText("settings.OrcidImport.nothingPublicTitle", {}, FIND),
      ).toBeInTheDocument();
      expect(within(dialog).queryByRole("table")).toBeNull();
      const open = within(dialog).getByRole("link", { name: "settings.OrcidImport.openOrcid" });
      expect(open).toHaveAttribute("href", "https://orcid.org");
      expect(open).toHaveAttribute("target", "_blank");

      await user.click(
        within(dialog).getByRole("button", { name: "settings.OrcidImport.tryAgain" }),
      );

      expect(await within(dialog).findByRole("table", {}, FIND)).toBeInTheDocument();
      expect(reads()).toBe(2);
    });

    it("shows the table for a record whose only content is a role too long to import", async () => {
      const { dialog } = openDialog(SAVED, [
        {
          ...bare,
          notes: [{ field: "position", reason: "too_long", onOrcid: "x".repeat(121) }],
        },
      ]);

      expect(await within(dialog).findByRole("table", {}, FIND)).toBeInTheDocument();
      expect(box(dialog, "position")).toBeDisabled();
      expect(
        within(dialog).getByRole("button", { name: "settings.OrcidImport.importFields:0" }),
      ).toBeDisabled();
    });
  });

  it("says ORCID could not be reached, and Try again reads again", async () => {
    const user = userEvent.setup();
    const { dialog, reads } = openDialog(SAVED, [UNREACHABLE, createOrcidImportPreview()]);

    expect(
      await within(dialog).findByText("settings.OrcidImport.unreachable", {}, FIND),
    ).toBeInTheDocument();
    expect(within(dialog).queryByText("settings.OrcidImport.nothingPublicTitle")).toBeNull();
    expect(within(dialog).queryByRole("table")).toBeNull();

    await user.click(within(dialog).getByRole("button", { name: "settings.OrcidImport.tryAgain" }));

    expect(await within(dialog).findByRole("table", {}, FIND)).toBeInTheDocument();
    expect(reads()).toBe(2);
  });

  it("says the record could not be read for a failure other than ORCID's", async () => {
    const { dialog } = openDialog(SAVED, [{ status: 500, body: {} }]);

    expect(
      await within(dialog).findByText("settings.OrcidImport.readFailed", {}, FIND),
    ).toBeInTheDocument();
    expect(
      within(dialog).getByRole("button", { name: "settings.OrcidImport.tryAgain" }),
    ).toBeInTheDocument();
  });

  it("captures nothing for analytics inside it", async () => {
    const { dialog } = await openReady();

    expect(dialog).toHaveClass("ph-no-capture");
  });
});
