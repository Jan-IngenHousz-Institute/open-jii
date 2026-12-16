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

/** The rows ticked when the table opens, in its order. */
function openingTicks(saved: SavedProfile, preview: OrcidImportPreview) {
  const { view } = renderChoice(saved, preview);
  return within(view)
    .getAllByRole("checkbox")
    .filter((checkbox) => checkbox.getAttribute("aria-checked") === "true")
    .map((checkbox) =>
      (checkbox.getAttribute("aria-label") ?? "").replace(
        "settings.OrcidImport.importRow:settings.OrcidImport.fields.",
        "",
      ),
    );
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
  describe("the ticks it opens with", () => {
    const EMPTY = createUserProfileResponse({ firstName: "Amara", lastName: "Mensah" });
    const scopus = { label: "Scopus Author ID", url: "https://example.org/scopus" };

    it("ticks every row that replaces nothing on an empty profile, never the name", () => {
      expect(openingTicks(EMPTY, createOrcidImportPreview())).toEqual([
        "position",
        "bio",
        "affiliation",
        "country",
        "links",
        "identifiers",
        "researchInterests",
      ]);
    });

    it("ticks only Other identifiers on a filled profile", () => {
      const filled = { ...SAVED, bio: "PhD candidate studying cowpea" };
      expect(openingTicks(filled, createOrcidImportPreview())).toEqual(["identifiers"]);
    });

    it("judges the identifiers against ORCID's links when Links starts ticked", () => {
      const identifiers = [scopus];
      const preview = createOrcidImportPreview({
        record: createOrcidImportRecord({ links: identifiers, identifiers }),
      });
      const ticks = openingTicks(EMPTY, preview);
      expect(ticks).not.toContain("identifiers");
      expect(ticks).toContain("links");
    });

    it("ticks Links over a saved identifier when five websites are offered", () => {
      const saved = { ...EMPTY, links: [{ label: "My Scopus", url: scopus.url }] };
      const preview = createOrcidImportPreview({
        record: createOrcidImportRecord({
          links: [1, 2, 3, 4, 5].map((n) => ({
            label: `Link ${n}`,
            url: `https://example.org/${n}`,
          })),
          identifiers: [scopus],
        }),
      });
      expect(openingTicks(saved, preview)).toContain("links");
    });

    it("leaves Links unticked when the saved websites already match, an identifier first", () => {
      const lab = { label: "Lab", url: "https://example.org/lab" };
      const saved = { ...EMPTY, links: [{ label: "My Scopus", url: scopus.url }, lab] };
      const preview = createOrcidImportPreview({
        record: createOrcidImportRecord({ links: [lab], identifiers: [scopus] }),
      });
      expect(openingTicks(saved, preview)).not.toContain("links");
    });

    it("ticks neither list once an address that is both a website and an identifier is saved", () => {
      const both = { links: [{ label: "Profile", url: scopus.url }], identifiers: [scopus] };
      const saved = { ...EMPTY, links: [{ label: "Profile", url: scopus.url }] };
      const ticks = openingTicks(
        saved,
        createOrcidImportPreview({ record: createOrcidImportRecord(both) }),
      );
      expect(ticks).not.toContain("links");
      expect(ticks).not.toContain("identifiers");
    });
  });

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

    // The text that keeps its breaks is the bio's own, inside each of the two value cells.
    const [current, fromOrcid] = Array.from(rowOf(view, "bio").querySelectorAll("td"))
      .slice(1)
      .map((cell) => cell.querySelector(".whitespace-pre-line"));
    expect(current?.textContent).toBe("Saved one.\n\nSaved two.");
    expect(fromOrcid?.textContent).toBe(bio);
    expect(rowOf(view, "position").querySelector(".whitespace-pre-line")).toBeNull();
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

  it("keeps Other identifiers unticked when ORCID's websites block it and then free it again", async () => {
    const user = userEvent.setup();
    const preview = createOrcidImportPreview({
      record: createOrcidImportRecord({
        links: [1, 2, 3, 4, 5].map((n) => ({
          label: `Site ${n}`,
          url: `https://example.org/${n}`,
        })),
      }),
    });
    const { view, onSubmit } = renderChoice(
      createUserProfileResponse({ firstName: "Amara", lastName: "Mensah" }),
      preview,
    );
    expect(box(view, "links")).toBeChecked();
    expect(box(view, "identifiers")).toBeDisabled();

    await user.click(box(view, "links"));
    await user.click(box(view, "identifiers"));
    expect(box(view, "identifiers")).toBeChecked();
    await user.click(box(view, "links"));
    expect(box(view, "identifiers")).toBeDisabled();
    expect(box(view, "identifiers")).not.toBeChecked();
    await user.click(box(view, "links"));

    expect(box(view, "identifiers")).toBeEnabled();
    expect(box(view, "identifiers")).not.toBeChecked();
    await user.click(
      within(view).getByRole("button", { name: /^settings\.OrcidImport\.importFields/ }),
    );
    expect(onSubmit).toHaveBeenCalledWith([
      "position",
      "bio",
      "affiliation",
      "country",
      "researchInterests",
    ]);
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
