import { zOrcidImportPreview } from "@repo/api/domains/user/orcid-import.schema";

import type {
  OrcidEmploymentSummary,
  OrcidEmploymentsPayload,
  OrcidPersonPayload,
} from "./records.types";
import { currentEmployment, toOrcidImport } from "./to-orcid-import";

// ORCID's own fictional example record, trimmed.
const PERSON: OrcidPersonPayload = {
  name: {
    "given-names": { value: "Josiah" },
    "family-name": { value: "Carberry" },
  },
  biography: { content: "Josiah Carberry is a fictitious person." },
  "researcher-urls": {
    "researcher-url": [
      {
        "url-name": "Brown University Page",
        url: { value: "http://library.brown.edu/about/hay/carberry.php" },
      },
      {
        "url-name": "Wikipedia Entry",
        url: { value: "http://en.wikipedia.org/wiki/Josiah_Carberry" },
      },
    ],
  },
  addresses: { address: [] },
  keywords: { keyword: [{ content: "psychoceramics" }, { content: "ionian philology" }] },
  "external-identifiers": {
    "external-identifier": [
      {
        "external-id-type": "Scopus Author ID",
        "external-id-url": {
          value:
            "http://www.scopus.com/inward/authorDetails.url?authorID=7007156898&partnerID=MN8TOARS",
        },
      },
    ],
  },
};

const EMPLOYMENTS: OrcidEmploymentsPayload = {
  "affiliation-group": [
    {
      summaries: [
        {
          "employment-summary": {
            "role-title": "Professor",
            "start-date": { year: { value: "1930" }, month: { value: "02" }, day: { value: "29" } },
            "end-date": null,
            organization: {
              name: "Wesleyan University",
              address: { country: "US" },
              "disambiguated-organization": {
                "disambiguated-organization-identifier": "5468",
                "disambiguation-source": "RINGGOLD",
              },
            },
          },
        },
      ],
    },
    {
      summaries: [
        {
          "employment-summary": {
            "role-title": "Professor",
            "start-date": { year: { value: "1929" }, month: { value: "02" }, day: { value: "29" } },
            "end-date": null,
            organization: {
              name: "Brown University",
              address: { country: "US" },
              "disambiguated-organization": {
                "disambiguated-organization-identifier": "6752",
                "disambiguation-source": "RINGGOLD",
              },
            },
          },
        },
      ],
    },
  ],
};

const WUR: OrcidEmploymentSummary = {
  organization: {
    name: "Wageningen University & Research",
    address: { country: "NL" },
    "disambiguated-organization": {
      "disambiguated-organization-identifier": "https://ror.org/04qw24q55",
      "disambiguation-source": "ROR",
    },
  },
};

function employments(...summaries: OrcidEmploymentSummary[]): OrcidEmploymentsPayload {
  return {
    "affiliation-group": summaries.map((summary) => ({
      summaries: [{ "employment-summary": summary }],
    })),
  };
}

function withOrganization(
  disambiguated: { id?: string | null; source?: string | null } | null,
): OrcidEmploymentSummary {
  return {
    ...WUR,
    organization: {
      ...WUR.organization,
      "disambiguated-organization": disambiguated && {
        "disambiguated-organization-identifier": disambiguated.id,
        "disambiguation-source": disambiguated.source,
      },
    },
  };
}

const start = (year?: string, month?: string, day?: string) => ({
  year: year === undefined ? null : { value: year },
  month: month === undefined ? null : { value: month },
  day: day === undefined ? null : { value: day },
});

const EMPTY_RECORD = {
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

// The day the specs read the record on, in UTC.
const TODAY = new Date(Date.UTC(2026, 11, 16, 9, 30));

/** Maps and checks the answer against the contract, as the route's output would. */
function map(
  person: OrcidPersonPayload,
  employment: OrcidEmploymentsPayload = { "affiliation-group": [] },
  today: Date = TODAY,
) {
  const read = toOrcidImport(person, employment, today);
  expect(zOrcidImportPreview.parse(read)).toEqual(read);
  return read;
}

describe("toOrcidImport", () => {
  it("maps ORCID's example record", () => {
    expect(map(PERSON, EMPLOYMENTS)).toEqual({
      record: {
        name: { firstName: "Josiah", lastName: "Carberry" },
        position: "Professor",
        bio: "Josiah Carberry is a fictitious person.",
        affiliation: "Wesleyan University",
        affiliationRor: null,
        country: "US",
        links: [
          {
            label: "Brown University Page",
            url: "http://library.brown.edu/about/hay/carberry.php",
          },
          { label: "Wikipedia Entry", url: "http://en.wikipedia.org/wiki/Josiah_Carberry" },
        ],
        identifiers: [
          {
            label: "Scopus Author ID",
            url: "http://www.scopus.com/inward/authorDetails.url?authorID=7007156898&partnerID=MN8TOARS",
          },
        ],
        researchInterests: ["psychoceramics", "ionian philology"],
      },
      notes: [],
    });
  });

  it("offers nothing for a record with nothing public", () => {
    const person: OrcidPersonPayload = {
      name: null,
      biography: null,
      "researcher-urls": { "researcher-url": [] },
      addresses: { address: [] },
      keywords: { keyword: [] },
      "external-identifiers": { "external-identifier": [] },
    };
    expect(map(person, { "affiliation-group": [] })).toEqual({ record: EMPTY_RECORD, notes: [] });
    expect(map({}, {})).toEqual({ record: EMPTY_RECORD, notes: [] });
  });

  describe("name", () => {
    it("trims both parts", () => {
      const read = map({
        name: { "given-names": { value: "  Josiah " }, "family-name": { value: " Carberry" } },
      });
      expect(read.record.name).toEqual({ firstName: "Josiah", lastName: "Carberry" });
    });

    it.each([
      ["no family name", "Josiah", null, "Josiah"],
      ["a one-letter family name", "Josiah", "C", "Josiah C"],
      ["a one-letter given name", "J", "Carberry", "J Carberry"],
      ["a family name over 100", "Josiah", "x".repeat(101), `Josiah ${"x".repeat(101)}`],
    ])("is not offered with %s, noting what ORCID shows", (_, given, family, onOrcid) => {
      const read = map({
        name: {
          "given-names": { value: given },
          "family-name": family === null ? null : { value: family },
        },
      });
      expect(read.record.name).toBeNull();
      expect(read.notes).toEqual([{ field: "name", reason: "incomplete_name", onOrcid }]);
    });

    it("carries no note when ORCID shows no name at all", () => {
      const read = map({ name: { "given-names": null, "family-name": { value: "  " } } });
      expect(read.record.name).toBeNull();
      expect(read.notes).toEqual([]);
    });
  });

  describe("the current employment", () => {
    it("ignores an entry whose end date has passed", () => {
      const ended = { ...WUR, "end-date": start("2020") };
      expect(currentEmployment(employments(ended), TODAY)).toBeNull();
    });

    it.each<{ when: string; end: ReturnType<typeof start>; current: boolean }>([
      { when: "next year", end: start("2027"), current: true },
      { when: "last year", end: start("2025"), current: false },
      { when: "this year alone", end: start("2026"), current: true },
      { when: "this month", end: start("2026", "12"), current: true },
      { when: "last month", end: start("2026", "11"), current: false },
      { when: "today", end: start("2026", "12", "16"), current: true },
      { when: "yesterday", end: start("2026", "12", "15"), current: false },
      { when: "with no year", end: start(undefined, "12"), current: false },
    ])("an end date $when is current: $current", ({ end, current }) => {
      const job = { ...WUR, "end-date": end };
      expect(currentEmployment(employments(job), TODAY)).toBe(current ? job : null);
    });

    it("offers a job with an end date to come, with its role and organization", () => {
      const phd = {
        ...WUR,
        "role-title": "PhD candidate",
        "start-date": start("2024", "09"),
        "end-date": start("2028", "08"),
      };
      const read = map({}, employments(phd));
      expect(read.record.position).toBe("PhD candidate");
      expect(read.record.affiliation).toBe(WUR.organization?.name);
    });

    it("prefers a job ending later that started after an open-ended older one", () => {
      const chosen = currentEmployment(
        employments(
          { ...WUR, "role-title": "older", "start-date": start("2019") },
          {
            ...WUR,
            "role-title": "fixed term",
            "start-date": start("2024"),
            "end-date": start("2028"),
          },
        ),
        TODAY,
      );
      expect(chosen?.["role-title"]).toBe("fixed term");
    });

    it("prefers an open-ended job that started after a job ending later", () => {
      const chosen = currentEmployment(
        employments(
          {
            ...WUR,
            "role-title": "fixed term",
            "start-date": start("2020"),
            "end-date": start("2028"),
          },
          { ...WUR, "role-title": "newer", "start-date": start("2023") },
        ),
        TODAY,
      );
      expect(chosen?.["role-title"]).toBe("newer");
    });

    it("offers no affiliation, position or employment country without a current one", () => {
      const ended = { ...WUR, "role-title": "Professor", "end-date": start("2020") };
      const read = map({}, employments(ended));
      expect(read.record).toEqual(EMPTY_RECORD);
      expect(read.notes).toEqual([]);
    });

    it("takes the latest start among several", () => {
      const chosen = currentEmployment(
        employments(
          { ...WUR, "role-title": "a", "start-date": start("2019", "05", "01") },
          { ...WUR, "role-title": "b", "start-date": start("2019", "11") },
          { ...WUR, "role-title": "c", "start-date": start("2018", "12", "31") },
        ),
        TODAY,
      );
      expect(chosen?.["role-title"]).toBe("b");
    });

    it("sorts a missing part earliest", () => {
      const chosen = currentEmployment(
        employments(
          { ...WUR, "role-title": "a", "start-date": start("2019") },
          { ...WUR, "role-title": "b", "start-date": start("2019", "01") },
          { ...WUR, "role-title": "c" },
        ),
        TODAY,
      );
      expect(chosen?.["role-title"]).toBe("b");
    });

    it("takes the first in ORCID's order on a tie", () => {
      const chosen = currentEmployment(
        employments(
          { ...WUR, "role-title": "a", "start-date": start("2019", "02") },
          { ...WUR, "role-title": "b", "start-date": start("2019", "02") },
        ),
        TODAY,
      );
      expect(chosen?.["role-title"]).toBe("a");
    });
  });

  describe("position", () => {
    it("is the role title, trimmed", () => {
      expect(map({}, employments({ ...WUR, "role-title": " Lab manager " })).record.position).toBe(
        "Lab manager",
      );
    });

    it("is null without a role title, with no note", () => {
      const read = map({}, employments(WUR));
      expect(read.record.position).toBeNull();
      expect(read.notes).toEqual([]);
    });

    it("is not offered over 120 characters", () => {
      const title = "x".repeat(121);
      const read = map({}, employments({ ...WUR, "role-title": title }));
      expect(read.record.position).toBeNull();
      expect(read.notes).toEqual([{ field: "position", reason: "too_long", onOrcid: title }]);
    });

    it("is offered at exactly 120 characters", () => {
      const title = "x".repeat(120);
      expect(map({}, employments({ ...WUR, "role-title": title })).record.position).toBe(title);
    });
  });

  describe("affiliation", () => {
    it("is the organization's name with its ROR identifier", () => {
      const read = map({}, employments(WUR));
      expect(read.record.affiliation).toBe("Wageningen University & Research");
      expect(read.record.affiliationRor).toBe("04qw24q55");
    });

    it("is not offered over 200 characters, and carries no identifier", () => {
      const name = "x".repeat(201);
      const read = map({}, employments({ ...WUR, organization: { ...WUR.organization, name } }));
      expect(read.record.affiliation).toBeNull();
      expect(read.record.affiliationRor).toBeNull();
      expect(read.notes).toEqual([{ field: "affiliation", reason: "too_long", onOrcid: name }]);
    });

    it.each([
      ["a full address", "https://ror.org/04qw24q55", "ROR", "04qw24q55"],
      ["an address without the scheme", "ror.org/04qw24q55", "ROR", "04qw24q55"],
      ["a bare identifier", "04qw24q55", "ROR", "04qw24q55"],
      ["a lower-case source", "https://ror.org/04qw24q55", "ror", "04qw24q55"],
      ["Ringgold", "5468", "RINGGOLD", null],
      ["GRID", "grid.4818.5", "GRID", null],
      ["FundRef", "http://dx.doi.org/10.13039/501100001826", "FUNDREF", null],
      ["a ROR source with a malformed identifier", "https://ror.org/not-a-ror", "ROR", null],
      ["a ROR source with no identifier", null, "ROR", null],
      ["a ROR identifier under another source", "https://ror.org/04qw24q55", "GRID", null],
    ])("keeps the identifier for %s only when it is ROR's", (_, id, source, expected) => {
      const read = map({}, employments(withOrganization({ id, source })));
      expect(read.record.affiliation).toBe("Wageningen University & Research");
      expect(read.record.affiliationRor).toBe(expected);
    });

    it("carries no identifier for an organization ORCID did not disambiguate", () => {
      expect(map({}, employments(withOrganization(null))).record.affiliationRor).toBeNull();
    });
  });

  describe("country", () => {
    it("is the first address on the record before the employment's", () => {
      const read = map(
        { addresses: { address: [{ country: { value: "GH" } }, { country: { value: "KE" } }] } },
        employments(WUR),
      );
      expect(read.record.country).toBe("GH");
    });

    it("falls back to the current employment's", () => {
      expect(map({ addresses: { address: [] } }, employments(WUR)).record.country).toBe("NL");
    });

    it("is upper-cased", () => {
      expect(map({ addresses: { address: [{ country: { value: "nl" } }] } }).record.country).toBe(
        "NL",
      );
    });

    it("is not offered outside the list, noting what ORCID shows", () => {
      const read = map({ addresses: { address: [{ country: { value: "xk1" } }] } });
      expect(read.record.country).toBeNull();
      expect(read.notes).toEqual([{ field: "country", reason: "unknown_country", onOrcid: "XK1" }]);
    });
  });

  describe("bio", () => {
    it("is trimmed", () => {
      expect(map({ biography: { content: "  Plants.  " } }).record.bio).toBe("Plants.");
    });

    it("is null when empty", () => {
      expect(map({ biography: { content: "   " } }).record.bio).toBeNull();
    });
  });

  describe("links", () => {
    const url = (n: number) => ({
      "url-name": `Page ${n}`,
      url: { value: `https://example.org/${n}` },
    });

    it("labels a link with no name by its host", () => {
      const read = map({
        "researcher-urls": {
          "researcher-url": [
            { "url-name": null, url: { value: "https://lab.example.org/people/x" } },
            { "url-name": "  ", url: { value: "https://example.org:8443/y" } },
          ],
        },
      });
      expect(read.record.links).toEqual([
        { label: "lab.example.org", url: "https://lab.example.org/people/x" },
        { label: "example.org:8443", url: "https://example.org:8443/y" },
      ]);
    });

    it("cuts a long name to 40 characters", () => {
      const read = map({
        "researcher-urls": {
          "researcher-url": [{ "url-name": "y".repeat(60), url: { value: "https://example.org" } }],
        },
      });
      expect(read.record.links[0]?.label).toBe("y".repeat(40));
    });

    it("takes the first five that pass and counts the rest as left out", () => {
      const read = map({
        "researcher-urls": {
          "researcher-url": [
            url(1),
            { "url-name": "Script", url: { value: "javascript:alert(1)" } },
            url(2),
            { "url-name": "Bare", url: { value: "example.org/x" } },
            url(3),
            url(4),
            url(5),
            url(6),
            { "url-name": "Long", url: { value: `https://example.org/${"z".repeat(500)}` } },
          ],
        },
      });
      expect(read.record.links.map((link) => link.label)).toEqual([
        "Page 1",
        "Page 2",
        "Page 3",
        "Page 4",
        "Page 5",
      ]);
      expect(read.notes).toEqual([{ field: "links", reason: "left_out", count: 4 }]);
    });

    it("takes an address ORCID lists twice once, under its first label, without using a place", () => {
      const read = map({
        "researcher-urls": {
          "researcher-url": [
            url(1),
            { "url-name": "Again", url: { value: "https://example.org/1" } },
            url(2),
            url(3),
            url(4),
            url(5),
          ],
        },
      });
      expect(read.record.links).toEqual(
        [1, 2, 3, 4, 5].map((n) => ({
          label: `Page ${n}`,
          url: `https://example.org/${n}`,
        })),
      );
      expect(read.notes).toEqual([]);
    });
  });

  describe("identifiers", () => {
    it("leaves out an identifier with no usable address and counts it", () => {
      const read = map({
        "external-identifiers": {
          "external-identifier": [
            { "external-id-type": "ResearcherID", "external-id-url": null },
            {
              "external-id-type": "Loop profile",
              "external-id-url": { value: "https://loop.frontiersin.org/people/1" },
            },
            { "external-id-type": "Odd", "external-id-url": { value: "ftp://example.org/x" } },
          ],
        },
      });
      expect(read.record.identifiers).toEqual([
        { label: "Loop profile", url: "https://loop.frontiersin.org/people/1" },
      ]);
      expect(read.notes).toEqual([{ field: "identifiers", reason: "left_out", count: 2 }]);
    });

    it("is not capped at five, and cuts a long type", () => {
      const read = map({
        "external-identifiers": {
          "external-identifier": Array.from({ length: 7 }, (_, i) => ({
            "external-id-type": `${"t".repeat(45)}${i}`,
            "external-id-url": { value: `https://example.org/id/${i}` },
          })),
        },
      });
      expect(read.record.identifiers).toHaveLength(7);
      expect(read.record.identifiers[0]?.label).toBe("t".repeat(40));
      expect(read.notes).toEqual([]);
    });
  });

  describe("research interests", () => {
    it("splits one keyword holding a list on commas and semicolons", () => {
      const read = map({
        keywords: { keyword: [{ content: "plant physiology, drought;  cowpea ,, ;" }] },
      });
      expect(read.record.researchInterests).toEqual(["plant physiology", "drought", "cowpea"]);
      expect(read.notes).toEqual([]);
    });

    it("drops repeats whatever the capitals, without counting them", () => {
      const read = map({
        keywords: { keyword: [{ content: "Cowpea, drought" }, { content: "cowpea; DROUGHT" }] },
      });
      expect(read.record.researchInterests).toEqual(["Cowpea", "drought"]);
      expect(read.notes).toEqual([]);
    });

    it("leaves out an entry over 40 characters and everything past ten, and counts them", () => {
      const read = map({
        keywords: {
          keyword: [
            { content: "x".repeat(41) },
            { content: Array.from({ length: 12 }, (_, i) => `topic ${i}`).join(", ") },
            { content: "topic 11" },
          ],
        },
      });
      expect(read.record.researchInterests).toEqual(
        Array.from({ length: 10 }, (_, i) => `topic ${i}`),
      );
      expect(read.notes).toEqual([{ field: "researchInterests", reason: "left_out", count: 3 }]);
    });
  });
});
