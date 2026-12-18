import { createOrcidImportPreview, createUserProfileResponse } from "@/test/factories";
import { server } from "@/test/msw/server";
import { render, screen, userEvent, waitFor, within } from "@/test/test-utils";
import { describe, expect, it } from "vitest";

import { contract } from "@repo/api/contract";

import { OrcidIdCard } from "./orcid-id-card";
import type { SavedProfile } from "./orcid-import/orcid-import-rows";

const IMPORTED_AT = "2026-12-15T10:00:00.000Z";
// The day as the card formats it, in this machine's timezone, so the test holds in any zone.
const importedDay = (at: string) =>
  new Date(at).toLocaleDateString("en-US", { day: "numeric", month: "long", year: "numeric" });

const securityPath = "/en-US/platform/account/security";

const PROFILE: SavedProfile = createUserProfileResponse({
  firstName: "Amara",
  lastName: "Mensah",
});

describe("<OrcidIdCard />", () => {
  it("shows a connected iD as a link, with a way to manage it in Security", () => {
    const { container } = render(
      <OrcidIdCard orcidId="0000-0002-1825-0097" orcidImportedAt={null} profile={PROFILE} />,
    );
    const card = within(container);

    expect(card.getByText("settings.OrcidIdCard.title")).toBeInTheDocument();
    expect(card.getByRole("link", { name: /https:\/\/orcid\.org\// })).toHaveAttribute(
      "href",
      "https://orcid.org/0000-0002-1825-0097",
    );
    expect(
      card.getByRole("link", { name: "settings.OrcidIdCard.manageInSecurity" }),
    ).toHaveAttribute("href", securityPath);
    expect(card.queryByText("settings.OrcidIdCard.connect")).not.toBeInTheDocument();
  });

  it("offers Connect ORCID, leading to Security, when no iD is connected", () => {
    const { container } = render(
      <OrcidIdCard orcidId={null} orcidImportedAt={null} profile={PROFILE} />,
    );
    const card = within(container);

    expect(card.getByText("settings.OrcidIdCard.title")).toBeInTheDocument();
    const connect = card.getByRole("link", { name: "settings.OrcidIdCard.connect" });
    expect(connect).toHaveAttribute("href", securityPath);
    expect(connect.querySelector("svg")).not.toBeInTheDocument();
    expect(card.getByText("settings.OrcidIdCard.notConnectedHelp")).toBeInTheDocument();
    expect(container.querySelector('a[href^="https://orcid.org"]')).not.toBeInTheDocument();
    expect(container.querySelector('[fill="#A6CE39"]')).not.toBeInTheDocument();
    expect(card.queryByRole("button", { name: "settings.OrcidIdCard.importButton" })).toBeNull();
    expect(card.queryByText(/settings\.OrcidIdCard\.(importHelp|lastImported)/)).toBeNull();
  });

  it("offers the import and says nothing was imported yet", () => {
    const { container } = render(
      <OrcidIdCard orcidId="0000-0002-1825-0097" orcidImportedAt={null} profile={PROFILE} />,
    );
    const card = within(container);

    expect(
      card.getByRole("button", { name: "settings.OrcidIdCard.importButton" }),
    ).toBeInTheDocument();
    expect(card.getByText("settings.OrcidIdCard.importHelp")).toBeInTheDocument();
  });

  it("says when the profile was last imported, in the app's language", () => {
    const { container } = render(
      <OrcidIdCard orcidId="0000-0002-1825-0097" orcidImportedAt={IMPORTED_AT} profile={PROFILE} />,
    );
    const card = within(container);

    expect(
      card.getByText(`settings.OrcidIdCard.lastImported:${importedDay(IMPORTED_AT)}`),
    ).toBeInTheDocument();
    expect(card.queryByText("settings.OrcidIdCard.importHelp")).toBeNull();
  });

  it("starts the open dialog over, reading again, when the iD is replaced", async () => {
    const user = userEvent.setup();
    const read = server.mount(contract.users.getOrcidImport, { body: createOrcidImportPreview() });
    const { container, rerender } = render(
      <OrcidIdCard orcidId="0000-0002-1825-0097" orcidImportedAt={null} profile={PROFILE} />,
    );
    await user.click(
      within(container).getByRole("button", { name: "settings.OrcidIdCard.importButton" }),
    );
    expect(await within(await screen.findByRole("dialog")).findByRole("table")).toBeInTheDocument();
    expect(read.callCount).toBe(1);

    rerender(
      <OrcidIdCard orcidId="0000-0000-0000-0000" orcidImportedAt={null} profile={PROFILE} />,
    );

    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByText("settings.OrcidImport.reading")).toBeInTheDocument();
    await waitFor(() => expect(read.callCount).toBe(2));
    expect(await within(dialog).findByRole("table")).toBeInTheDocument();
    expect(within(dialog).getByRole("link", { name: /orcid\.org/ })).toHaveAttribute(
      "href",
      "https://orcid.org/0000-0000-0000-0000",
    );
  });

  it("opens the import dialog, and returns focus to the button when it closes", async () => {
    const user = userEvent.setup();
    const read = server.mount(contract.users.getOrcidImport, { body: createOrcidImportPreview() });
    const { container } = render(
      <OrcidIdCard orcidId="0000-0002-1825-0097" orcidImportedAt={null} profile={PROFILE} />,
    );
    const button = within(container).getByRole("button", {
      name: "settings.OrcidIdCard.importButton",
    });

    await user.click(button);

    const dialog = await screen.findByRole("dialog");
    expect(await within(dialog).findByRole("table")).toBeInTheDocument();
    expect(read.called).toBe(true);

    await user.click(within(dialog).getByRole("button", { name: "settings.cancel" }));

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(button).toHaveFocus();
  });
});
