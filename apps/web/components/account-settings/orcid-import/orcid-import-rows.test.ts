import {
  createOrcidImportPreview,
  createOrcidImportRecord,
  createUserProfileResponse,
} from "@/test/factories";
import { describe, expect, it } from "vitest";

import type {
  OrcidImportField,
  OrcidImportNote,
  OrcidImportRecord,
} from "@repo/api/domains/user/orcid-import.schema";

import { defaultTicks, isNothingPublic, orcidImportRows } from "./orcid-import-rows";
import type { SavedProfile } from "./orcid-import-rows";

const link = (n: number) => ({ label: `Link ${n}`, url: `https://example.org/${n}` });

const EMPTY: SavedProfile = createUserProfileResponse({ firstName: "Amara", lastName: "Mensah" });

const FILLED: SavedProfile = createUserProfileResponse({
  firstName: "Amara",
  lastName: "Mensah",
  bio: "PhD candidate studying cowpea",
  position: "PhD candidate",
  affiliation: "KNUST",
  country: "GH",
  links: [{ label: "Lab website", url: "https://lab.example.org" }],
  researchInterests: ["cowpea"],
});

function rows(
  saved: SavedProfile,
  record: Partial<OrcidImportRecord> = {},
  notes: OrcidImportNote[] = [],
  linksTicked = false,
) {
  return orcidImportRows(
    saved,
    createOrcidImportPreview({ record: createOrcidImportRecord(record), notes }),
    linksTicked,
  );
}

function row(
  field: OrcidImportField,
  saved: SavedProfile,
  record: Partial<OrcidImportRecord> = {},
  notes: OrcidImportNote[] = [],
  linksTicked = false,
) {
  return rows(saved, record, notes, linksTicked).find((candidate) => candidate.field === field);
}

describe("orcidImportRows", () => {
  it("lists the rows in the profile's order", () => {
    expect(rows(EMPTY).map((candidate) => candidate.field)).toEqual([
      "name",
      "position",
      "bio",
      "affiliation",
      "country",
      "links",
      "identifiers",
      "researchInterests",
    ]);
  });

  it.each<[OrcidImportField, Partial<OrcidImportRecord>]>([
    ["name", { name: null }],
    ["position", { position: null }],
    ["bio", { bio: null }],
    ["affiliation", { affiliation: null, affiliationRor: null }],
    ["country", { country: null }],
    ["links", { links: [] }],
    ["identifiers", { identifiers: [] }],
    ["researchInterests", { researchInterests: [] }],
  ])("leaves out %s when ORCID offers nothing and says nothing", (field, record) => {
    expect(row(field, FILLED, record)).toBeUndefined();
  });

  describe("name", () => {
    it("matches when both names are equal, and is never ticked on opening", () => {
      const name = row("name", FILLED, { name: { firstName: "Amara", lastName: "Mensah" } });
      expect(name).toMatchObject({ state: "matches", isTickedByDefault: false });
    });

    it("can be ticked when it differs, without being ticked on opening", () => {
      expect(row("name", FILLED)).toMatchObject({
        state: "importable",
        current: { kind: "text", text: "Amara Mensah" },
        fromOrcid: { kind: "text", text: "Josiah Carberry" },
        isTickedByDefault: false,
      });
    });

    it("shows each side's two parts when the same full name is split differently", () => {
      const saved = { ...FILLED, firstName: "Ana Maria", lastName: "Silva" };

      expect(
        row("name", saved, { name: { firstName: "Ana", lastName: "Maria Silva" } }),
      ).toMatchObject({
        state: "importable",
        current: { kind: "nameParts", firstName: "Ana Maria", lastName: "Silva" },
        fromOrcid: { kind: "nameParts", firstName: "Ana", lastName: "Maria Silva" },
      });
      expect(
        row("name", saved, { name: { firstName: "Ana Maria", lastName: "Silva" } }),
      ).toMatchObject({ state: "matches", current: { kind: "text", text: "Ana Maria Silva" } });
    });

    it("cannot be ticked with an incomplete name, and shows what ORCID holds", () => {
      const name = row("name", FILLED, { name: null }, [
        { field: "name", reason: "incomplete_name", onOrcid: "Josiah" },
      ]);
      expect(name).toMatchObject({
        state: "blocked",
        fromOrcid: { kind: "text", text: "Josiah" },
        notes: [{ kind: "incomplete_name" }],
        isTickedByDefault: false,
      });
    });
  });

  describe.each<["position" | "bio", string | null]>([
    ["position", "Professor"],
    ["bio", "Josiah Carberry is a fictitious person."],
  ])("%s", (field, offered) => {
    it("is ticked on opening when openJII has none", () => {
      expect(row(field, EMPTY)).toMatchObject({ state: "importable", isTickedByDefault: true });
    });

    it("can be ticked but is not ticked on opening when it would replace text", () => {
      expect(row(field, FILLED)).toMatchObject({ state: "importable", isTickedByDefault: false });
    });

    it("matches equal text", () => {
      expect(row(field, { ...FILLED, [field]: offered })).toMatchObject({
        state: "matches",
        isTickedByDefault: false,
      });
    });
  });

  it("says where Position comes from", () => {
    expect(row("position", EMPTY)?.notes).toEqual([{ kind: "positionHint" }]);
  });

  it.each<["position" | "affiliation", number]>([
    ["position", 120],
    ["affiliation", 200],
  ])("cannot tick a %s too long for openJII, and shows what ORCID holds", (field, max) => {
    const long = "x".repeat(max + 1);
    const blocked = row(field, EMPTY, { [field]: null, affiliationRor: null }, [
      { field, reason: "too_long", onOrcid: long },
    ]);
    expect(blocked).toMatchObject({
      state: "blocked",
      notes: [{ kind: "too_long", max }],
      isTickedByDefault: false,
    });
    expect(blocked?.fromOrcid).toMatchObject({ text: long });
  });

  describe("affiliation", () => {
    it("matches only when the text and the identifier are both equal", () => {
      const same = { ...FILLED, affiliation: "Wageningen University & Research" };
      expect(row("affiliation", { ...same, affiliationRor: "04qw24q55" })?.state).toBe("matches");
      expect(row("affiliation", same)).toMatchObject({
        state: "importable",
        current: { kind: "affiliation", text: "Wageningen University & Research", rorId: null },
        fromOrcid: { kind: "affiliation", rorId: "04qw24q55" },
      });
      expect(
        row("affiliation", { ...same, affiliationRor: "04qw24q55" }, { affiliationRor: null })
          ?.state,
      ).toBe("importable");
    });

    it("is ticked on opening only when openJII has none", () => {
      expect(row("affiliation", EMPTY)?.isTickedByDefault).toBe(true);
      expect(row("affiliation", FILLED)?.isTickedByDefault).toBe(false);
    });
  });

  describe("country", () => {
    it("matches an equal code, and is ticked on opening only when openJII has none", () => {
      expect(row("country", { ...FILLED, country: "NL" })?.state).toBe("matches");
      expect(row("country", FILLED)).toMatchObject({
        state: "importable",
        isTickedByDefault: false,
      });
      expect(row("country", EMPTY)?.isTickedByDefault).toBe(true);
    });

    it("cannot tick a country openJII does not list, and names it", () => {
      expect(
        row("country", EMPTY, { country: null }, [
          { field: "country", reason: "unknown_country", onOrcid: "XK1" },
        ]),
      ).toMatchObject({
        state: "blocked",
        fromOrcid: { kind: "country", code: "XK1" },
        notes: [{ kind: "unknown_country", country: "XK1" }],
      });
    });
  });

  describe("links", () => {
    it("match the same labels and addresses in the same order", () => {
      const links = [link(1), link(2)];
      expect(row("links", { ...FILLED, links }, { links })?.state).toBe("matches");
      expect(row("links", { ...FILLED, links }, { links: [link(2), link(1)] })?.state).toBe(
        "importable",
      );
    });

    it("name what a ticked list would remove, and start unticked over a saved list", () => {
      expect(row("links", FILLED)).toMatchObject({
        state: "importable",
        removes: ["Lab website"],
        isTickedByDefault: false,
      });
    });

    it("start ticked over no saved links", () => {
      expect(row("links", EMPTY)).toMatchObject({ isTickedByDefault: true, removes: [] });
    });

    it("note how many ORCID left out under a row that can still be ticked", () => {
      expect(
        row("links", EMPTY, {}, [{ field: "links", reason: "left_out", count: 2 }]),
      ).toMatchObject({ state: "importable", notes: [{ kind: "left_out", count: 2 }] });
    });

    it("show a row that cannot be ticked when every link was left out", () => {
      expect(
        row("links", EMPTY, { links: [] }, [{ field: "links", reason: "left_out", count: 3 }]),
      ).toMatchObject({ state: "blocked", notes: [{ kind: "left_out", count: 3 }] });
    });
  });

  describe("other identifiers", () => {
    const ids = [
      { label: "Scopus Author ID", url: "https://example.org/scopus" },
      { label: "ResearcherID", url: "https://example.org/rid" },
      { label: "Loop", url: "https://example.org/loop" },
    ];

    it("are added with room for all, and start ticked over saved links", () => {
      expect(row("identifiers", FILLED, { identifiers: ids })).toMatchObject({
        state: "importable",
        notes: [{ kind: "identifiersAdded" }],
        isTickedByDefault: true,
      });
    });

    it("say which fit when only some do", () => {
      const saved = { ...FILLED, links: [link(1), link(2), link(3)] };
      expect(row("identifiers", saved, { identifiers: ids })).toMatchObject({
        state: "importable",
        notes: [{ kind: "identifiersSomeFit", labels: ["Scopus Author ID", "ResearcherID"] }],
      });
    });

    it("cannot be ticked when the links are full", () => {
      const saved = { ...FILLED, links: [1, 2, 3, 4, 5].map(link) };
      expect(row("identifiers", saved, { identifiers: ids })).toMatchObject({
        state: "blocked",
        notes: [{ kind: "linksFull" }],
        isTickedByDefault: false,
      });
    });

    it("already match when every address is among the links", () => {
      const saved = { ...FILLED, links: [{ label: "Scopus", url: ids[0].url }] };
      expect(row("identifiers", saved, { identifiers: [ids[0]] })).toMatchObject({
        state: "matches",
        current: { kind: "links", links: [{ label: "Scopus", url: ids[0].url }] },
      });
    });

    it("are judged against ORCID's links while Links is ticked", () => {
      const full = { ...FILLED, links: [1, 2, 3, 4, 5].map(link) };
      const record = { links: [link(9)], identifiers: ids };
      expect(row("identifiers", full, record, [], false)?.state).toBe("blocked");
      expect(row("identifiers", full, record, [], true)).toMatchObject({
        state: "importable",
        notes: [{ kind: "identifiersAdded" }],
      });

      const four = { ...FILLED, links: [1, 2, 3, 4].map(link) };
      expect(row("identifiers", four, record, [], false)?.notes).toEqual([
        { kind: "identifiersSomeFit", labels: ["Scopus Author ID"] },
      ]);
      expect(row("identifiers", four, record, [], true)?.notes).toEqual([
        { kind: "identifiersAdded" },
      ]);

      const listed = { links: [{ label: "Scopus", url: ids[0].url }], identifiers: [ids[0]] };
      expect(row("identifiers", FILLED, listed, [], false)?.state).toBe("importable");
      expect(row("identifiers", FILLED, listed, [], true)?.state).toBe("matches");
    });
  });

  describe("links that are identifiers", () => {
    const website = { label: "Lab page", url: "https://example.org/lab" };
    const scopus = { label: "Scopus Author ID", url: "https://example.org/scopus" };
    const offered = { links: [website], identifiers: [scopus] };

    it("both match after a first import of both rows", () => {
      const imported = { ...EMPTY, links: [website, scopus] };
      expect(row("links", imported, offered)?.state).toBe("matches");
      expect(row("identifiers", imported, offered)?.state).toBe("matches");
      expect(row("links", imported, offered, [], true)?.state).toBe("matches");
      expect(row("identifiers", imported, offered, [], true)?.state).toBe("matches");
    });

    it("shows Links without the identifier links, and never names one as removed", () => {
      const savedScopus = { label: "My Scopus", url: scopus.url };
      const links = row("links", { ...FILLED, links: [link(1), savedScopus] }, offered);
      expect(links).toMatchObject({
        state: "importable",
        current: { kind: "links", links: [link(1)] },
        removes: ["Link 1"],
      });
    });

    it("keeps the identifier row matching while Links alone is ticked", () => {
      const savedScopus = { label: "My Scopus", url: scopus.url };
      const saved = { ...FILLED, links: [link(1), savedScopus] };
      expect(row("identifiers", saved, offered, [], true)).toMatchObject({
        state: "matches",
        current: { kind: "links", links: [savedScopus] },
      });
    });

    it("says ORCID's websites fill the links when Links is ticked over five websites", () => {
      const five = { links: [1, 2, 3, 4, 5].map(link), identifiers: [scopus] };
      expect(row("identifiers", EMPTY, five, [], true)).toMatchObject({
        state: "blocked",
        notes: [{ kind: "orcidLinksFull" }],
      });
      expect(row("identifiers", EMPTY, five, [], false)).toMatchObject({
        state: "importable",
        notes: [{ kind: "identifiersAdded" }],
      });
    });

    it("keeps a saved identifier when five websites are offered, and says one is left out", () => {
      const myScopus = { label: "My Scopus", url: scopus.url };
      const saved = { ...EMPTY, links: [myScopus] };
      const fiveWebsites = { links: [1, 2, 3, 4, 5].map(link), identifiers: [scopus] };

      expect(row("links", saved, fiveWebsites)).toMatchObject({
        state: "importable",
        removes: [],
        notes: [{ kind: "left_out", count: 1 }],
        isTickedByDefault: true,
      });
      expect(
        defaultTicks(
          saved,
          createOrcidImportPreview({ record: createOrcidImportRecord(fiveWebsites) }),
        ),
      ).toContain("links");
    });

    it("adds the websites left out for room to the ones ORCID left out", () => {
      const saved = { ...EMPTY, links: [{ label: "My Scopus", url: scopus.url }] };
      const fiveWebsites = { links: [1, 2, 3, 4, 5].map(link), identifiers: [scopus] };

      expect(
        row("links", saved, fiveWebsites, [{ field: "links", reason: "left_out", count: 2 }])
          ?.notes,
      ).toEqual([{ kind: "left_out", count: 3 }]);
    });

    it("names only the saved links a ticked row drops", () => {
      const saved = {
        ...EMPTY,
        links: [link(1), link(2), { label: "My Scopus", url: scopus.url }],
      };

      expect(
        row("links", saved, { links: [link(2), link(3)], identifiers: [scopus] }),
      ).toMatchObject({
        state: "importable",
        removes: ["Link 1"],
        isTickedByDefault: false,
      });
    });

    it("already matches when the saved websites equal ORCID's, with an identifier first", () => {
      const lab = { label: "Lab", url: "https://example.org/lab" };
      const saved = { ...EMPTY, links: [{ label: "My Scopus", url: scopus.url }, lab] };
      const record = { links: [lab], identifiers: [scopus] };

      expect(row("links", saved, record)).toMatchObject({ state: "matches", removes: [] });
      expect(
        defaultTicks(saved, createOrcidImportPreview({ record: createOrcidImportRecord(record) })),
      ).not.toContain("links");
    });

    it("offers nothing more once an address that is both a website and an identifier is saved", () => {
      const both = { links: [{ label: "Profile", url: scopus.url }], identifiers: [scopus] };
      const saved = { ...EMPTY, links: [{ label: "Profile", url: scopus.url }] };

      expect(row("links", saved, both)?.state).toBe("matches");
      expect(row("identifiers", saved, both)?.state).toBe("matches");
      const ticks = defaultTicks(
        saved,
        createOrcidImportPreview({ record: createOrcidImportRecord(both) }),
      );
      expect(ticks).not.toContain("links");
      expect(ticks).not.toContain("identifiers");
    });

    it("says ORCID's websites fill the links when they replace five own links", () => {
      const full = { ...FILLED, links: [1, 2, 3, 4, 5].map(link) };
      const five = { links: [6, 7, 8, 9, 10].map(link), identifiers: [scopus] };

      expect(row("identifiers", full, five, [], true)?.notes).toEqual([{ kind: "orcidLinksFull" }]);
      expect(row("identifiers", full, five, [], false)?.notes).toEqual([{ kind: "linksFull" }]);
    });

    it("says the profile holds five links when the saved links are full", () => {
      const full = { ...FILLED, links: [1, 2, 3, 4, 5].map(link) };
      expect(row("identifiers", full, offered, [], false)?.notes).toEqual([{ kind: "linksFull" }]);
    });
  });

  describe("research interests", () => {
    it("match the same entries in the same order", () => {
      const researchInterests = ["cowpea", "drought"];
      expect(
        row("researchInterests", { ...FILLED, researchInterests }, { researchInterests })?.state,
      ).toBe("matches");
      expect(
        row(
          "researchInterests",
          { ...FILLED, researchInterests },
          { researchInterests: ["drought", "cowpea"] },
        )?.state,
      ).toBe("importable");
    });

    it("name what a ticked list would remove, whatever the capitals", () => {
      expect(
        row(
          "researchInterests",
          { ...FILLED, researchInterests: ["Psychoceramics", "MultispeQ"] },
          {},
        )?.removes,
      ).toEqual(["MultispeQ"]);
    });
  });
});

describe("defaultTicks", () => {
  it("ticks every row that replaces nothing on an empty profile, never the name", () => {
    expect(defaultTicks(EMPTY, createOrcidImportPreview())).toEqual([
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
    expect(defaultTicks(FILLED, createOrcidImportPreview())).toEqual(["identifiers"]);
  });

  it("judges the identifiers against ORCID's links when Links starts ticked", () => {
    const identifiers = [{ label: "Scopus", url: "https://example.org/scopus" }];
    const preview = createOrcidImportPreview({
      record: createOrcidImportRecord({ links: identifiers, identifiers }),
    });
    expect(defaultTicks(EMPTY, preview)).not.toContain("identifiers");
    expect(defaultTicks(EMPTY, preview)).toContain("links");
  });
});

describe("isNothingPublic", () => {
  const bare = createOrcidImportRecord({
    position: null,
    bio: null,
    affiliation: null,
    affiliationRor: null,
    country: null,
    links: [],
    identifiers: [],
    researchInterests: [],
  });

  it("is true for a record with only a name, or nothing", () => {
    expect(isNothingPublic(createOrcidImportPreview({ record: bare }))).toBe(true);
    expect(isNothingPublic(createOrcidImportPreview({ record: { ...bare, name: null } }))).toBe(
      true,
    );
    expect(
      isNothingPublic(
        createOrcidImportPreview({
          record: { ...bare, name: null },
          notes: [{ field: "name", reason: "incomplete_name", onOrcid: "Josiah" }],
        }),
      ),
    ).toBe(true);
  });

  it("is false for a record whose only content is a role too long to import", () => {
    expect(
      isNothingPublic(
        createOrcidImportPreview({
          record: bare,
          notes: [{ field: "position", reason: "too_long", onOrcid: "x".repeat(121) }],
        }),
      ),
    ).toBe(false);
  });

  it.each<[string, Partial<OrcidImportRecord>]>([
    ["a bio", { bio: "Plants." }],
    ["a country", { country: "NL" }],
    ["an identifier", { identifiers: [link(1)] }],
    ["an interest", { researchInterests: ["cowpea"] }],
  ])("is false with %s", (_, change) => {
    expect(isNothingPublic(createOrcidImportPreview({ record: { ...bare, ...change } }))).toBe(
      false,
    );
  });
});
