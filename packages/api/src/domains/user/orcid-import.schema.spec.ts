import { describe, expect, it } from "vitest";

import {
  importedLinks,
  splitSavedLinks,
  zImportFromOrcidBody,
  zOrcidImportPreview,
  zOrcidImportRecord,
} from "./orcid-import.schema.ts";
import type { OrcidImportRecord } from "./orcid-import.schema.ts";
import { zCreateUserProfileBody } from "./user.schema.ts";

const link = (n: number) => ({ label: `Link ${n}`, url: `https://example.org/${n}` });
const scopus = {
  label: "Scopus Author ID",
  url: "http://www.scopus.com/inward/authorDetails.url?authorID=7007156898&partnerID=MN8TOARS",
};

const record: OrcidImportRecord = {
  name: { firstName: "Josiah", lastName: "Carberry" },
  position: "Professor",
  bio: "Josiah Carberry is a fictitious person.",
  affiliation: "Wageningen University & Research",
  affiliationRor: "04qw24q55",
  country: "NL",
  links: [link(1)],
  identifiers: [scopus],
  researchInterests: ["psychoceramics", "ionian philology"],
};

describe("importedLinks", () => {
  const w1 = { label: "Lab page", url: "https://example.org/w1" };
  const w2 = { label: "Wikipedia", url: "https://example.org/w2" };
  const i1 = { label: "Scopus Author ID", url: "https://example.org/i1" };
  const i2 = { label: "ResearcherID", url: "https://example.org/i2" };
  // The same address as i1, under the label the researcher gave it.
  const savedI1 = { label: "My Scopus", url: i1.url };
  const offered = { links: [w1, w2], identifiers: [i1, i2] };

  const empty: ReturnType<typeof link>[] = [];
  const partFilled = [link(1), savedI1];
  const full = [link(1), link(2), link(3), link(4), savedI1];

  it.each([
    ["an empty profile", false, false, empty, []],
    ["an empty profile", true, false, empty, [w1, w2]],
    ["an empty profile", false, true, empty, [i1, i2]],
    ["an empty profile", true, true, empty, [w1, w2, i1, i2]],
    ["a part-filled profile", false, false, partFilled, [link(1), savedI1]],
    ["a part-filled profile", true, false, partFilled, [w1, savedI1, w2]],
    ["a part-filled profile", false, true, partFilled, [link(1), savedI1, i2]],
    ["a part-filled profile", true, true, partFilled, [w1, savedI1, w2, i2]],
    ["a full profile", false, false, full, full],
    ["a full profile", true, false, full, [w1, w2, savedI1]],
    ["a full profile", false, true, full, full],
    ["a full profile", true, true, full, [w1, w2, savedI1, i2]],
  ])(
    "writes for %s with Links %s and Other identifiers %s",
    (_, links, identifiers, saved, expected) => {
      expect(importedLinks(saved, offered, { links, identifiers })).toEqual(expected);
    },
  );

  it("keeps a saved identifier link at its index when Links alone replaces the own links", () => {
    expect(importedLinks([link(9), savedI1], offered, { links: true, identifiers: false })).toEqual(
      [w1, savedI1, w2],
    );
  });

  it("puts a saved identifier link at the end when fewer links come before it", () => {
    const saved = [link(7), link(8), link(9), savedI1];
    expect(importedLinks(saved, offered, { links: true, identifiers: false })).toEqual([
      w1,
      w2,
      savedI1,
    ]);
  });

  it("keeps identifier links in their saved order among themselves", () => {
    const savedI2 = { label: "My ResearcherID", url: i2.url };
    const saved = [savedI2, link(9), savedI1];
    expect(
      importedLinks(
        saved,
        { links: [w1], identifiers: [i1, i2] },
        {
          links: true,
          identifiers: false,
        },
      ),
    ).toEqual([savedI2, w1, savedI1]);
  });

  it("changes nothing when the saved websites match ORCID's, an identifier first", () => {
    const myScopus = { label: "My Scopus", url: scopus.url };
    const lab = { label: "Lab", url: "https://example.org/lab" };
    const saved = [myScopus, lab];

    expect(
      importedLinks(
        saved,
        { links: [lab], identifiers: [scopus] },
        {
          links: true,
          identifiers: false,
        },
      ),
    ).toEqual(saved);
  });

  it("stops at five links, websites first", () => {
    const five = { links: [1, 2, 3, 4].map(link), identifiers: [i1, i2] };
    expect(importedLinks([], five, { links: true, identifiers: true })).toEqual([
      ...five.links,
      i1,
    ]);
  });

  it("keeps a saved identifier when five websites are imported, and leaves the fifth out", () => {
    const myScopus = { label: "My Scopus", url: scopus.url };
    const fiveWebsites = { links: [1, 2, 3, 4, 5].map(link), identifiers: [scopus] };

    expect(importedLinks([myScopus], fiveWebsites, { links: true, identifiers: false })).toEqual([
      myScopus,
      link(1),
      link(2),
      link(3),
      link(4),
    ]);
    expect(importedLinks([myScopus], fiveWebsites, { links: true, identifiers: true })).toEqual([
      myScopus,
      link(1),
      link(2),
      link(3),
      link(4),
    ]);
  });

  it("keeps two saved links at one address when identifiers are added", () => {
    const twice = [link(1), { label: "Same page", url: link(1).url }];

    expect(importedLinks(twice, offered, { links: false, identifiers: true })).toEqual([
      ...twice,
      i1,
      i2,
    ]);
  });

  it("offers nothing more for an address that is both a website and an identifier", () => {
    const both = { links: [{ label: "Profile", url: i1.url }], identifiers: [i1] };
    const once = importedLinks([], both, { links: true, identifiers: true });

    expect(once).toEqual([{ label: "Profile", url: i1.url }]);
    expect(importedLinks(once, both, { links: true, identifiers: true })).toEqual(once);
  });

  it("skips an identifier repeated within the identifiers", () => {
    const repeated = { links: [], identifiers: [i1, { ...i1, label: "Again" }] };
    expect(importedLinks([], repeated, { links: false, identifiers: true })).toEqual([i1]);
  });

  it("does not change the saved links it is given", () => {
    const saved = [link(1), savedI1];
    importedLinks(saved, offered, { links: true, identifiers: true });
    expect(saved).toEqual([link(1), savedI1]);
  });
});

describe("splitSavedLinks", () => {
  it("puts a saved link whose address is an identifier with the identifiers", () => {
    const scopusSaved = { label: "My Scopus", url: scopus.url };
    expect(splitSavedLinks([link(1), scopusSaved, link(2)], [scopus])).toEqual({
      own: [link(1), link(2)],
      identifierLinks: [scopusSaved],
    });
  });
});

describe("zOrcidImportRecord", () => {
  it("accepts a full record", () => {
    expect(zOrcidImportRecord.parse(record)).toEqual(record);
  });

  it("accepts a record with nothing on it", () => {
    const empty = {
      name: null,
      position: null,
      bio: null,
      affiliation: null,
      affiliationRor: null,
      country: null,
      links: [],
      identifiers: [],
      researchInterests: [],
    };
    expect(zOrcidImportRecord.parse(empty)).toEqual(empty);
  });

  it.each([
    ["a one-letter first name", { name: { firstName: "J", lastName: "Carberry" } }],
    ["a position over 120", { position: "x".repeat(121) }],
    ["an affiliation over 200", { affiliation: "x".repeat(201) }],
    ["a full ROR address", { affiliationRor: "https://ror.org/04qw24q55" }],
    ["a country off the list", { country: "XX" }],
    ["six links", { links: [1, 2, 3, 4, 5, 6].map(link) }],
    ["a javascript: identifier", { identifiers: [{ label: "x", url: "javascript:alert(1)" }] }],
    ["repeated interests", { researchInterests: ["Cowpea", "cowpea"] }],
  ])("refuses %s", (_, change) => {
    expect(zOrcidImportRecord.safeParse({ ...record, ...change }).success).toBe(false);
  });

  it("holds more identifiers than a profile holds links", () => {
    const identifiers = [1, 2, 3, 4, 5, 6, 7].map(link);
    expect(zOrcidImportRecord.parse({ ...record, identifiers }).identifiers).toHaveLength(7);
  });
});

describe("zOrcidImportPreview", () => {
  it("accepts notes with and without a count", () => {
    const preview = {
      record,
      notes: [
        { field: "name", reason: "incomplete_name", onOrcid: "Josiah" },
        { field: "links", reason: "left_out", count: 2 },
      ],
    };
    expect(zOrcidImportPreview.parse(preview)).toEqual(preview);
  });

  it("refuses an unknown reason", () => {
    expect(
      zOrcidImportPreview.safeParse({
        record,
        notes: [{ field: "bio", reason: "private" }],
      }).success,
    ).toBe(false);
  });
});

describe("zImportFromOrcidBody", () => {
  it("accepts one field with what was shown", () => {
    expect(zImportFromOrcidBody.parse({ fields: ["bio"], shown: record }).fields).toEqual(["bio"]);
  });

  it("refuses no fields", () => {
    expect(zImportFromOrcidBody.safeParse({ fields: [], shown: record }).success).toBe(false);
  });

  it("refuses a field named twice", () => {
    expect(zImportFromOrcidBody.safeParse({ fields: ["bio", "bio"], shown: record }).success).toBe(
      false,
    );
  });

  it("refuses a field it does not know", () => {
    expect(zImportFromOrcidBody.safeParse({ fields: ["works"], shown: record }).success).toBe(
      false,
    );
  });

  it.each([["links"], ["identifiers"]])("needs expectedLinks with %s", (field) => {
    expect(zImportFromOrcidBody.safeParse({ fields: [field], shown: record }).success).toBe(false);
    expect(
      zImportFromOrcidBody.safeParse({ fields: [field], shown: record, expectedLinks: [] }).success,
    ).toBe(true);
  });

  it("needs expectedResearchInterests with researchInterests", () => {
    expect(
      zImportFromOrcidBody.safeParse({ fields: ["researchInterests"], shown: record }).success,
    ).toBe(false);
    expect(
      zImportFromOrcidBody.safeParse({
        fields: ["researchInterests"],
        shown: record,
        expectedResearchInterests: [],
      }).success,
    ).toBe(true);
  });
});

describe("the profile save body", () => {
  it("drops affiliationRor and orcidImportedAt", () => {
    const parsed = zCreateUserProfileBody.parse({
      affiliation: "Wageningen University & Research",
      affiliationRor: "04qw24q55",
      orcidImportedAt: "2026-12-15T10:00:00.000Z",
    });
    expect(parsed).toEqual({ affiliation: "Wageningen University & Research" });
  });
});
