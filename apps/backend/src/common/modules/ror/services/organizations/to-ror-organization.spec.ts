import type { RorRecordPayload } from "./organizations.types";
import { toRorOrganization } from "./to-ror-organization";

const WUR: RorRecordPayload = {
  id: "https://ror.org/04qw24q55",
  status: "active",
  types: ["education", "funder"],
  links: [
    { type: "website", value: "https://www.wur.nl/" },
    {
      type: "wikipedia",
      value: "http://en.wikipedia.org/wiki/Wageningen_University_and_Research_Centre",
    },
  ],
  locations: [
    {
      geonames_details: {
        country_code: "NL",
        country_name: "The Netherlands",
        name: "Wageningen",
      },
      geonames_id: 2745088,
    },
  ],
  names: [
    { lang: null, types: ["acronym"], value: "WUR" },
    { lang: "en", types: ["ror_display", "label"], value: "Wageningen University & Research" },
  ],
};

describe("toRorOrganization", () => {
  it("maps a real record", () => {
    expect(toRorOrganization(WUR)).toEqual({
      rorId: "04qw24q55",
      name: "Wageningen University & Research",
      location: "Wageningen, The Netherlands",
      fill: {
        type: "university",
        location: "Wageningen, The Netherlands",
        website: "https://www.wur.nl/",
      },
    });
  });

  it("offers no type for a record with only unmapped types", () => {
    const record = { ...WUR, types: ["healthcare", "archive", "funder", "other"] };

    expect(toRorOrganization(record).fill.type).toBeNull();
  });

  it.each([
    [["nonprofit", "company", "government", "facility"], "research_institute"],
    [["nonprofit", "company", "government"], "government_agency"],
    [["nonprofit", "company"], "private_company"],
    [["other", "nonprofit"], "non_profit"],
    [["facility", "education"], "university"],
  ])("takes the first mapped type in openJII's order for %j", (types, expected) => {
    expect(toRorOrganization({ ...WUR, types }).fill.type).toBe(expected);
  });

  it("offers no website when the record has no website link", () => {
    const record = { ...WUR, links: [{ type: "wikipedia", value: "https://en.wikipedia.org/" }] };

    expect(toRorOrganization(record).fill.website).toBeNull();
  });

  it("offers no website that is not http or https", () => {
    const record = { ...WUR, links: [{ type: "website", value: "ftp://ftp.wur.nl/" }] };

    expect(toRorOrganization(record).fill.website).toBeNull();
  });

  it("offers no website longer than the column holds", () => {
    const long = `https://www.wur.nl/${"a".repeat(237)}`;
    expect(long).toHaveLength(256);
    const fits = long.slice(0, 255);

    expect(
      toRorOrganization({ ...WUR, links: [{ type: "website", value: long }] }).fill.website,
    ).toBeNull();
    expect(
      toRorOrganization({ ...WUR, links: [{ type: "website", value: fits }] }).fill.website,
    ).toBe(fits);
  });

  it("has no location when the record lists no place", () => {
    const mapped = toRorOrganization({ ...WUR, locations: [] });

    expect(mapped.location).toBeNull();
    expect(mapped.fill.location).toBeNull();
  });

  it("falls back to a label when no name is marked for display", () => {
    const record = {
      ...WUR,
      names: [
        { lang: null, types: ["acronym"], value: "WUR" },
        { lang: "nl", types: ["label"], value: "Wageningen Universiteit" },
      ],
    };

    expect(toRorOrganization(record).name).toBe("Wageningen Universiteit");
  });

  it("falls back to the identifier when the record has no names", () => {
    expect(toRorOrganization({ ...WUR, names: [] }).name).toBe("04qw24q55");
  });
});
