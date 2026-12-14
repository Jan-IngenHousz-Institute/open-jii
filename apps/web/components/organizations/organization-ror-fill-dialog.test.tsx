import { createOrganizationProfile, createRorOrganization } from "@/test/factories";
import { server } from "@/test/msw/server";
import { render, screen, userEvent, waitFor, within } from "@/test/test-utils";
import { describe, expect, it, vi } from "vitest";

import { contract } from "@repo/api/contract";
import type { OrganizationProfile } from "@repo/api/domains/organization/organization.schema";
import type { RorOrganization } from "@repo/api/domains/ror/ror.schema";
import { toast } from "@repo/ui/hooks/use-toast";

import { OrganizationRorFillDialog } from "./organization-ror-fill-dialog";

const EMPTY = { type: null, location: null, website: null } as const;
const DIFFERENT = {
  type: "research_institute",
  location: "Bennekom, Netherlands",
  website: "https://lab.example.org/",
} as const;

function renderDialog(
  saved: Partial<OrganizationProfile>,
  record: RorOrganization = createRorOrganization(),
) {
  const organization = createOrganizationProfile({ id: "org-1", ...saved });
  const onClose = vi.fn();
  const onLinked = vi.fn();
  render(
    <OrganizationRorFillDialog
      organization={organization}
      record={record}
      onClose={onClose}
      onLinked={onLinked}
      disabled={false}
      returnFocus={vi.fn()}
    />,
  );
  return { dialog: screen.getByRole("dialog"), onClose, onLinked };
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
  it("ticks every row for an organization whose three fields are empty", () => {
    const { dialog } = renderDialog(EMPTY);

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

  it("leaves rows unticked but tickable where the organization has a different value", () => {
    const { dialog } = renderDialog(DIFFERENT);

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

  it("blocks a row whose value already matches", () => {
    const { dialog } = renderDialog({ ...EMPTY, location: "Wageningen, The Netherlands" });

    expect(fillBox(dialog, "location")).toBeDisabled();
    expect(fillBox(dialog, "location")).not.toBeChecked();
    const locationRow = fillBox(dialog, "location").closest("tr");
    if (!locationRow) throw new Error("row not found");
    expect(locationRow).toHaveTextContent("organizations.ror.dialog.alreadyMatches");
    expect(fillBox(dialog, "type")).toBeChecked();
  });

  it("blocks a row ROR has no value for", () => {
    const { dialog } = renderDialog(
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

  it("blocks the type row when ROR's type has no match", () => {
    const { dialog } = renderDialog(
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
    const { dialog } = renderDialog(EMPTY);

    await user.click(
      within(dialog).getByRole("button", { name: "organizations.ror.dialog.linkOnly" }),
    );

    await waitFor(() => expect(spy.called).toBe(true));
    expect(spy.params.id).toBe("org-1");
    expect(spy.body).toEqual({ rorId: "04qw24q55", fill: [] });
  });

  it("sends exactly the ticked fields, counted on the button", async () => {
    const user = userEvent.setup();
    const spy = mountLink();
    const { dialog } = renderDialog({ ...DIFFERENT, location: null });

    // Location starts ticked as the one empty field; website is ticked by hand.
    expect(
      within(dialog).getByRole("button", { name: "organizations.ror.dialog.linkAndFill:1" }),
    ).toBeInTheDocument();
    await user.click(fillBox(dialog, "website"));
    await user.click(
      within(dialog).getByRole("button", { name: "organizations.ror.dialog.linkAndFill:2" }),
    );

    await waitFor(() => expect(spy.called).toBe(true));
    expect(spy.body).toEqual({ rorId: "04qw24q55", fill: ["location", "website"] });
  });

  it("closes, says so and hands back the saved profile on success", async () => {
    const user = userEvent.setup();
    mountLink({ location: "Wageningen, The Netherlands" });
    const { dialog, onClose, onLinked } = renderDialog({ ...DIFFERENT, location: null });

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
    const { dialog, onClose } = renderDialog(EMPTY);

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
    const { dialog } = renderDialog(EMPTY);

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
    const { dialog, onClose } = renderDialog(EMPTY);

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
});
