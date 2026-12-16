import {
  createOrcidImportPreview,
  createOrcidImportRecord,
  createUserProfileResponse,
} from "@/test/factories";
import { render, userEvent, within } from "@/test/test-utils";
import { describe, expect, it, vi } from "vitest";

import type { OrcidImportPreview } from "@repo/api/domains/user/orcid-import.schema";

import { OrcidImportChoice } from "./orcid-import-choice";
import type { SavedProfile } from "./orcid-import-rows";

const SAVED: SavedProfile = createUserProfileResponse({
  firstName: "Amara",
  lastName: "Mensah",
  position: "PhD candidate",
  affiliation: "KNUST",
  country: "GH",
  links: [{ label: "Lab website", url: "https://lab.example.org" }],
  researchInterests: ["cowpea"],
});

function renderChoice(
  saved: SavedProfile = SAVED,
  preview: OrcidImportPreview = createOrcidImportPreview(),
  hasChanged = false,
  profileChanged = false,
) {
  const onSubmit = vi.fn();
  const { container } = render(
    <OrcidImportChoice
      profile={saved}
      preview={preview}
      hasChanged={hasChanged}
      profileChanged={profileChanged}
      isPending={false}
      onCancel={vi.fn()}
      onSubmit={onSubmit}
    />,
  );
  return { view: container, onSubmit };
}

function box(view: HTMLElement, field: string) {
  return within(view).getByRole("checkbox", {
    name: `settings.OrcidImport.importRow:settings.OrcidImport.fields.${field}`,
  });
}

function rowOf(view: HTMLElement, field: string) {
  const row = box(view, field).closest("tr");
  if (!row) throw new Error(`no row for ${field}`);
  return row;
}

describe("<OrcidImportChoice />", () => {
  it("shows each field beside the ORCID value, ticking only rows that replace nothing", () => {
    const { view } = renderChoice();

    expect(box(view, "bio")).toBeChecked();
    expect(box(view, "identifiers")).toBeChecked();
    for (const field of ["name", "position", "affiliation", "country", "links"]) {
      expect(box(view, field)).not.toBeChecked();
      expect(box(view, field)).toBeEnabled();
    }
    expect(rowOf(view, "bio")).toHaveTextContent("settings.OrcidImport.empty");
    expect(rowOf(view, "bio")).toHaveTextContent("Josiah Carberry is a fictitious person.");
    expect(rowOf(view, "country")).toHaveTextContent("Ghana");
    expect(rowOf(view, "country")).toHaveTextContent("Netherlands");
    expect(rowOf(view, "identifiers")).toHaveTextContent("settings.OrcidImport.none");
    expect(rowOf(view, "identifiers")).toHaveTextContent("settings.OrcidImport.identifiersAdded");
    expect(
      within(rowOf(view, "affiliation")).getByRole("link", {
        name: "organizations.ror.chipLabel:Wageningen University & Research",
      }),
    ).toHaveAttribute("href", "https://ror.org/04qw24q55");
    expect(
      within(view).getByRole("button", { name: "settings.OrcidImport.importFields:2" }),
    ).toBeEnabled();
  });

  it("keeps a biography's paragraphs on both sides", () => {
    const bio = "First paragraph.\r\n\r\nSecond paragraph.";
    const preview = createOrcidImportPreview({ record: createOrcidImportRecord({ bio }) });
    const { view } = renderChoice({ ...SAVED, bio: "Saved one.\n\nSaved two." }, preview);

    const [current, fromOrcid] = Array.from(rowOf(view, "bio").querySelectorAll("td")).slice(1);
    expect(current).toHaveClass("whitespace-pre-line");
    expect(current.textContent).toContain("Saved one.\n\nSaved two.");
    expect(fromOrcid).toHaveClass("whitespace-pre-line");
    expect(fromOrcid.textContent).toContain(bio);
    expect(rowOf(view, "position").querySelectorAll("td")[1]).not.toHaveClass(
      "whitespace-pre-line",
    );
  });

  it("greys out a matching row and a row with nothing it can import", () => {
    const preview = createOrcidImportPreview({
      record: createOrcidImportRecord({ country: "GH", position: null }),
      notes: [{ field: "position", reason: "too_long", onOrcid: "Professor ".repeat(15) }],
    });
    const { view } = renderChoice(SAVED, preview);

    expect(box(view, "country")).toBeDisabled();
    expect(rowOf(view, "country")).toHaveTextContent("settings.OrcidImport.alreadyMatches");
    expect(box(view, "position")).toBeDisabled();
    expect(rowOf(view, "position")).toHaveTextContent("settings.OrcidImport.tooLong:120");
    // The held value is cut, not shown in full.
    expect(rowOf(view, "position")).toHaveTextContent("…");
    expect(rowOf(view, "position").textContent).not.toContain("Professor ".repeat(15).trim());
    // Both rows take the table's muted look; a row that can be ticked does not.
    expect(rowOf(view, "country")).toHaveClass("bg-muted/50", "text-muted-foreground");
    expect(rowOf(view, "position")).toHaveClass("bg-muted/50", "text-muted-foreground");
    expect(rowOf(view, "bio")).not.toHaveClass("text-muted-foreground");
  });

  it("counts the button at one and two, and disables it at zero", async () => {
    const user = userEvent.setup();
    const { view } = renderChoice();

    await user.click(box(view, "identifiers"));
    expect(
      within(view).getByRole("button", { name: "settings.OrcidImport.importFields:1" }),
    ).toBeEnabled();

    await user.click(box(view, "bio"));
    expect(
      within(view).getByRole("button", { name: "settings.OrcidImport.importFields:0" }),
    ).toBeDisabled();
  });

  it("hands the ticked rows to its caller, in the table's order", async () => {
    const user = userEvent.setup();
    const { view, onSubmit } = renderChoice();
    await user.click(box(view, "position"));

    await user.click(
      within(view).getByRole("button", { name: "settings.OrcidImport.importFields:3" }),
    );

    expect(onSubmit).toHaveBeenCalledWith(["position", "bio", "identifiers"]);
  });

  it("says the record changed when told so", () => {
    const { view } = renderChoice(SAVED, createOrcidImportPreview(), true);

    expect(within(view).getByText("settings.OrcidImport.changed")).toBeInTheDocument();
  });

  it("shows the name's two parts on two lines when only the split differs", () => {
    const preview = createOrcidImportPreview({
      record: createOrcidImportRecord({ name: { firstName: "Ana", lastName: "Maria Silva" } }),
    });
    const { view } = renderChoice({ ...SAVED, firstName: "Ana Maria", lastName: "Silva" }, preview);

    const [current, fromOrcid] = Array.from(rowOf(view, "name").querySelectorAll("td")).slice(1);
    expect(
      within(current).getByText("settings.OrcidImport.firstNameLine:Ana Maria"),
    ).toBeInTheDocument();
    expect(
      within(current).getByText("settings.OrcidImport.lastNameLine:Silva"),
    ).toBeInTheDocument();
    expect(
      within(fromOrcid).getByText("settings.OrcidImport.firstNameLine:Ana"),
    ).toBeInTheDocument();
    expect(
      within(fromOrcid).getByText("settings.OrcidImport.lastNameLine:Maria Silva"),
    ).toBeInTheDocument();
  });

  it("says the saved profile changed when told so", () => {
    const { view } = renderChoice(SAVED, createOrcidImportPreview(), false, true);

    expect(within(view).getByText("settings.OrcidImport.profileChanged")).toBeInTheDocument();
    expect(within(view).queryByText("settings.OrcidImport.changed")).toBeNull();
  });

  it("shows each link's address beneath its label, cut to one line with the full text kept", () => {
    const long = `https://example.org/${"a-very-long-path-segment/".repeat(12)}`;
    const preview = createOrcidImportPreview({
      record: createOrcidImportRecord({
        links: [
          { label: "Lab website", url: long },
          { label: "Lab website", url: "https://other.example.org" },
        ],
      }),
    });
    const { view } = renderChoice(SAVED, preview);

    const [current, fromOrcid] = Array.from(rowOf(view, "links").querySelectorAll("td")).slice(1);
    expect(within(current).getByText("Lab website")).toBeInTheDocument();
    expect(within(current).getByText("https://lab.example.org")).toBeInTheDocument();
    const address = within(fromOrcid).getByText(long);
    expect(address).toHaveClass("truncate");
    expect(address).toHaveAttribute("title", long);
    expect(address.closest("a")).toBeNull();
    expect(within(fromOrcid).getAllByText("Lab website")).toHaveLength(2);
    expect(within(fromOrcid).getByText("https://other.example.org")).toBeInTheDocument();
    expect(
      within(rowOf(view, "identifiers")).getByText(
        "http://www.scopus.com/inward/authorDetails.url?authorID=7007156898",
      ),
    ).toHaveClass("truncate");
    expect(view.querySelector("table")).toHaveClass("table-fixed");
  });

  it("says what a ticked list removes, and judges the identifiers against it", async () => {
    const user = userEvent.setup();
    const { view } = renderChoice();

    expect(rowOf(view, "links")).not.toHaveTextContent("settings.OrcidImport.linksRemoved");
    await user.click(box(view, "links"));
    expect(rowOf(view, "links")).toHaveTextContent(
      "settings.OrcidImport.linksRemoved:1:Lab website",
    );
  });

  it("says ORCID's websites fill the links, and lets the identifiers in once Links is unticked", async () => {
    const user = userEvent.setup();
    const websites = Array.from({ length: 5 }, (_, i) => ({
      label: `Site ${i}`,
      url: `https://example.org/site/${i}`,
    }));
    const preview = createOrcidImportPreview({
      record: createOrcidImportRecord({ links: websites }),
    });
    const { view } = renderChoice({ ...SAVED, links: [] }, preview);

    expect(box(view, "links")).toBeChecked();
    expect(box(view, "identifiers")).toBeDisabled();
    expect(rowOf(view, "identifiers")).toHaveTextContent("settings.OrcidImport.orcidLinksFull");

    await user.click(box(view, "links"));

    expect(box(view, "identifiers")).toBeEnabled();
    expect(rowOf(view, "identifiers")).toHaveTextContent("settings.OrcidImport.identifiersAdded");
  });

  it("lets the identifiers in once Links is ticked over full links", async () => {
    const user = userEvent.setup();
    const full = Array.from({ length: 5 }, (_, i) => ({
      label: `Link ${i}`,
      url: `https://example.org/${i}`,
    }));
    const { view } = renderChoice({ ...SAVED, links: full });

    expect(box(view, "identifiers")).toBeDisabled();
    expect(rowOf(view, "identifiers")).toHaveTextContent("settings.OrcidImport.linksFull");

    await user.click(box(view, "links"));

    expect(box(view, "identifiers")).toBeEnabled();
    expect(rowOf(view, "identifiers")).toHaveTextContent("settings.OrcidImport.identifiersAdded");
  });
});
