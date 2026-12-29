import { describe, it, expect } from "vitest";

import {
  PROFILE_INTEREST_MAX_LENGTH,
  zUser,
  zUserList,
  zSearchUsersQuery,
  zCreateUserProfileBody,
  zUserIdPathParam,
  zInvitation,
  zUserMetadata,
  zUserProfileResponse,
  zUserSearchResult,
  zProfilePosition,
  zProfileAffiliation,
  zProfileCountry,
  zProfileLink,
  zProfileLinks,
  zProfileInterest,
  zProfileInterests,
  zSetAffiliationFromRorBody,
} from "./user.schema.ts";

describe("User Schema", () => {
  describe("zUser", () => {
    it("should validate a valid user object", () => {
      const validUser = {
        id: "123e4567-e89b-12d3-a456-426614174000",
        name: "John Doe",
        email: "john.doe@example.com",
        emailVerified: true,
        image: "https://example.com/avatar.jpg",
        createdAt: "2024-01-15T10:00:00Z",
        registered: true,
      };

      const result = zUser.parse(validUser);
      expect(result).toEqual(validUser);
    });

    it("should allow nullable fields", () => {
      const userWithNulls = {
        id: "123e4567-e89b-12d3-a456-426614174000",
        name: null,
        email: null,
        emailVerified: false,
        image: null,
        createdAt: "2024-01-15T10:00:00Z",
        registered: false,
      };

      const result = zUser.parse(userWithNulls);
      expect(result).toEqual(userWithNulls);
    });

    it("should reject invalid UUID", () => {
      const invalidUser = {
        id: "invalid-uuid",
        name: "John Doe",
        email: "john.doe@example.com",
        emailVerified: false,
        image: null,
        createdAt: "2024-01-15T10:00:00Z",
        registered: true,
      };

      expect(() => zUser.parse(invalidUser)).toThrow();
    });

    it("accepts a stored non-email value (ORCID signups have placeholder emails)", () => {
      const orcidUser = {
        id: "123e4567-e89b-12d3-a456-426614174000",
        name: "John Doe",
        email: "0000-0002-1825-0097",
        emailVerified: false,
        image: null,
        createdAt: "2024-01-15T10:00:00Z",
        registered: true,
      };

      expect(zUser.parse(orcidUser).email).toBe("0000-0002-1825-0097");
    });
  });

  describe("zUserList", () => {
    it("should validate an array of users", () => {
      const userList = [
        {
          id: "123e4567-e89b-12d3-a456-426614174000",
          name: "John Doe",
          email: "john.doe@example.com",
          emailVerified: true,
          image: null,
          createdAt: "2024-01-15T10:00:00Z",
          registered: true,
        },
        {
          id: "456e7890-e12b-34d5-a789-123456789000",
          name: "Jane Smith",
          email: "jane.smith@example.com",
          emailVerified: false,
          image: null,
          createdAt: "2024-01-15T11:00:00Z",
          registered: false,
        },
      ];

      const result = zUserList.parse(userList);
      expect(result).toEqual(userList);
    });

    it("should validate an empty array", () => {
      const result = zUserList.parse([]);
      expect(result).toEqual([]);
    });
  });

  describe("zSearchUsersQuery", () => {
    it("should parse valid search query with all fields", () => {
      const query = {
        query: "john",
        limit: 20,
        offset: 10,
      };

      const result = zSearchUsersQuery.parse(query);
      expect(result).toEqual(query);
    });

    it("defaults to 20 results from the start", () => {
      const result = zSearchUsersQuery.parse({ query: "jo" });

      expect(result.limit).toBe(20);
      expect(result.offset).toBe(0);
    });

    it("trims the query", () => {
      expect(zSearchUsersQuery.parse({ query: "  jo  " }).query).toBe("jo");
    });

    it.each([
      ["missing", {}],
      ["empty", { query: "" }],
      ["one character", { query: "a" }],
      ["one character padded with spaces", { query: "  a  " }],
    ])("rejects a %s query", (_label, query) => {
      expect(zSearchUsersQuery.safeParse(query).success).toBe(false);
    });

    it("should coerce string numbers", () => {
      const query = {
        query: "jo",
        limit: "10",
        offset: "5",
      };

      const result = zSearchUsersQuery.parse(query);
      expect(result.limit).toBe(10);
      expect(result.offset).toBe(5);
    });

    it.each([0, 21, 100])("rejects limit %i rather than clamping it", (limit) => {
      expect(zSearchUsersQuery.safeParse({ query: "jo", limit }).success).toBe(false);
    });

    it("should reject negative offset", () => {
      const query = { query: "jo", offset: -1 };
      expect(() => zSearchUsersQuery.parse(query)).toThrow();
    });
  });

  describe("zCreateUserProfileBody", () => {
    it("accepts explicit agreement and strips client-supplied acceptance dates", () => {
      expect(
        zCreateUserProfileBody.parse({ acceptedTerms: true, termsAcceptedAt: "2000-01-01" }),
      ).toEqual({ acceptedTerms: true });
      expect(zCreateUserProfileBody.safeParse({ acceptedTerms: false }).success).toBe(false);
      expect(zCreateUserProfileBody.safeParse({ acceptedTerms: "true" }).success).toBe(false);
    });

    it("should validate required fields", () => {
      const profile = {
        firstName: "John",
        lastName: "Doe",
      };

      const result = zCreateUserProfileBody.parse(profile);
      expect(result).toEqual(profile);
    });

    it("should validate with optional bio", () => {
      const profile = {
        firstName: "John",
        lastName: "Doe",
        bio: "Software developer with 5 years of experience.",
      };

      const result = zCreateUserProfileBody.parse(profile);
      expect(result).toEqual(profile);
    });

    it("should validate with all optional fields", () => {
      const profile = {
        firstName: "John",
        lastName: "Doe",
        bio: "Software developer with 5 years of experience.",
      };

      const result = zCreateUserProfileBody.parse(profile);
      expect(result).toEqual(profile);
    });

    it("accepts a body without the name, for a profile that already exists", () => {
      expect(zCreateUserProfileBody.parse({ affiliation: "KNUST" })).toEqual({
        affiliation: "KNUST",
      });
    });

    it("should reject short first name", () => {
      const profile = {
        firstName: "J",
        lastName: "Doe",
      };

      expect(() => zCreateUserProfileBody.parse(profile)).toThrow();
    });

    it("should reject short last name", () => {
      const profile = {
        firstName: "John",
        lastName: "D",
      };

      expect(() => zCreateUserProfileBody.parse(profile)).toThrow();
    });

    it("takes as expected lists ones the list rules would refuse, and bounds their size", () => {
      const stored = {
        expectedResearchInterests: [
          "Cowpea",
          "cowpea",
          "x".repeat(PROFILE_INTEREST_MAX_LENGTH + 1),
        ],
        expectedLinks: [{ label: "", url: "knust.edu.gh/lab" }],
      };

      expect(zCreateUserProfileBody.parse(stored)).toEqual(stored);
      expect(() =>
        zCreateUserProfileBody.parse({ expectedResearchInterests: Array(51).fill("cowpea") }),
      ).toThrow();
      expect(() =>
        zCreateUserProfileBody.parse({ expectedLinks: [{ label: "x".repeat(1001), url: "" }] }),
      ).toThrow();
    });

    it("drops an affiliation identifier, which only a ROR pick or an ORCID import writes", () => {
      expect(
        zCreateUserProfileBody.parse({ affiliation: "KNUST", affiliationRor: "00cb23x68" }),
      ).toEqual({ affiliation: "KNUST" });
    });
  });

  describe("zSetAffiliationFromRorBody", () => {
    const body = {
      rorId: "00cb23x68",
      shownName: "Kwame Nkrumah University of Science and Technology",
      expectedAffiliation: "KNUST, Kumasi",
      expectedAffiliationRor: null,
    };

    it("takes an identifier and the name the caller was shown", () => {
      expect(zSetAffiliationFromRorBody.parse(body)).toEqual(body);
    });

    it.each(["https://ror.org/00cb23x68", "00CB23X68", "0cb23x68"])(
      "refuses %s as an identifier",
      (rorId) => {
        expect(zSetAffiliationFromRorBody.safeParse({ ...body, rorId }).success).toBe(false);
      },
    );

    it("refuses a body without the name it was shown, or with an empty one", () => {
      expect(zSetAffiliationFromRorBody.safeParse({ rorId: body.rorId }).success).toBe(false);
      expect(zSetAffiliationFromRorBody.safeParse({ ...body, shownName: "" }).success).toBe(false);
    });

    it("takes a shown name longer than an affiliation holds, so the route can say why", () => {
      const shownName = "x".repeat(201);
      expect(zSetAffiliationFromRorBody.parse({ ...body, shownName })).toEqual({
        ...body,
        shownName,
      });
    });

    it("refuses a body without the affiliation and identifier the pick started from", () => {
      const { expectedAffiliation: _a, ...noAffiliation } = body;
      const { expectedAffiliationRor: _r, ...noIdentifier } = body;
      expect(zSetAffiliationFromRorBody.safeParse(noAffiliation).success).toBe(false);
      expect(zSetAffiliationFromRorBody.safeParse(noIdentifier).success).toBe(false);
    });

    it("takes a stored affiliation the field rule would refuse, bounded only in size", () => {
      const expected = { expectedAffiliation: "x".repeat(1000), expectedAffiliationRor: "old" };
      expect(zSetAffiliationFromRorBody.parse({ ...body, ...expected })).toMatchObject(expected);
      expect(
        zSetAffiliationFromRorBody.safeParse({ ...body, expectedAffiliation: "x".repeat(1001) })
          .success,
      ).toBe(false);
    });
  });

  describe("zUserProfileResponse", () => {
    const profile = {
      firstName: "Amara",
      lastName: "Okafor",
      bio: null,
      activated: true,
      avatarUrl: null,
      position: null,
      affiliation: null,
      affiliationRor: null,
      orcidImportedAt: null,
      country: null,
      links: [],
      researchInterests: [],
    };

    it.each(["0000-0002-1825-0097", "0000-0002-9079-593X"])("accepts the iD %s", (orcidId) => {
      expect(zUserProfileResponse.parse({ ...profile, orcidId }).orcidId).toBe(orcidId);
    });

    it("accepts null", () => {
      expect(zUserProfileResponse.parse({ ...profile, orcidId: null }).orcidId).toBeNull();
    });

    it("rejects a missing iD", () => {
      expect(zUserProfileResponse.safeParse(profile).success).toBe(false);
    });
  });

  describe("profile fields on the response", () => {
    const profile = {
      firstName: "Amara",
      lastName: "Okafor",
      bio: null,
      activated: true,
      avatarUrl: null,
      orcidId: null,
      position: "Lab manager",
      affiliation: "Kwame Nkrumah University of Science and Technology",
      affiliationRor: "04qw24q55",
      orcidImportedAt: "2026-12-15T10:00:00.000Z",
      country: "GH",
      links: [{ label: "Lab", url: "https://knust.edu.gh/x" }],
      researchInterests: ["cowpea"],
    };

    it("carries the five fields", () => {
      expect(zUserProfileResponse.parse(profile)).toEqual(profile);
    });

    it.each(["affiliationRor", "orcidImportedAt"])("requires %s, which may be null", (key) => {
      const { [key as keyof typeof profile]: _dropped, ...rest } = profile;
      expect(zUserProfileResponse.safeParse(rest).success).toBe(false);
      expect(
        zUserProfileResponse.parse({ ...rest, [key]: null })[key as keyof typeof profile],
      ).toBeNull();
    });

    it.each(["position", "affiliation", "country", "links", "researchInterests"])(
      "requires %s",
      (key) => {
        const { [key as keyof typeof profile]: _dropped, ...rest } = profile;
        expect(zUserProfileResponse.safeParse(rest).success).toBe(false);
      },
    );
  });

  describe("the affiliation stays off the shapes other people read", () => {
    const userId = "123e4567-e89b-12d3-a456-426614174000";

    it("drops it from a search row", () => {
      const parsed = zUserSearchResult.parse({
        userId,
        firstName: "Lin",
        lastName: "Zhao",
        email: null,
        bio: null,
        activated: true,
        matchedEmail: false,
        affiliation: "KNUST",
      });
      expect(parsed).not.toHaveProperty("affiliation");
    });

    it("drops it from user metadata", () => {
      const parsed = zUserMetadata.parse({
        userId,
        firstName: "Lin",
        lastName: "Zhao",
        avatarUrl: null,
        affiliation: "KNUST",
      });
      expect(parsed).not.toHaveProperty("affiliation");
    });
  });

  describe("the iD stays off every other shape", () => {
    const orcidId = "0000-0002-1825-0097";
    const userId = "123e4567-e89b-12d3-a456-426614174000";

    it("drops it from a profile save", () => {
      const parsed = zCreateUserProfileBody.parse({ firstName: "John", lastName: "Doe", orcidId });
      expect(parsed).not.toHaveProperty("orcidId");
    });

    it("drops it from a search row", () => {
      const parsed = zUserSearchResult.parse({
        userId,
        firstName: "Lin",
        lastName: "Zhao",
        email: null,
        bio: null,
        activated: true,
        matchedEmail: false,
        orcidId,
      });
      expect(parsed).not.toHaveProperty("orcidId");
    });

    it("drops it from user metadata", () => {
      const parsed = zUserMetadata.parse({
        userId,
        firstName: "Lin",
        lastName: "Zhao",
        avatarUrl: null,
        orcidId,
      });
      expect(parsed).not.toHaveProperty("orcidId");
    });
  });

  describe("zUserIdPathParam", () => {
    it("should validate valid UUID", () => {
      const param = { id: "123e4567-e89b-12d3-a456-426614174000" };
      const result = zUserIdPathParam.parse(param);
      expect(result).toEqual(param);
    });

    it("should reject invalid UUID", () => {
      const param = { id: "invalid-uuid" };
      expect(() => zUserIdPathParam.parse(param)).toThrow();
    });
  });

  describe("zInvitation", () => {
    const invitation = {
      id: "123e4567-e89b-12d3-a456-426614174000",
      resourceType: "experiment",
      resourceId: "123e4567-e89b-12d3-a456-426614174001",
      email: "invitee@example.com",
      tier: "viewer",
      status: "pending",
      invitedBy: "123e4567-e89b-12d3-a456-426614174002",
      createdAt: "2024-01-15T10:00:00Z",
      updatedAt: "2024-01-15T10:00:00Z",
    };

    it("carries the invitee address for its creator", () => {
      expect(zInvitation.parse(invitation).email).toBe("invitee@example.com");
    });

    it("accepts a withheld address", () => {
      expect(zInvitation.parse({ ...invitation, email: null }).email).toBeNull();
    });
  });
});

describe("user search exact-match evidence", () => {
  const row = {
    userId: "123e4567-e89b-12d3-a456-426614174000",
    firstName: "Lin",
    lastName: "Zhao",
    email: null,
    bio: null,
    activated: true,
  };
  it("requires explicit evidence even when the address is hidden", () => {
    expect(zUserSearchResult.safeParse(row).success).toBe(false);
    expect(zUserSearchResult.parse({ ...row, matchedEmail: true })).toMatchObject({
      email: null,
      matchedEmail: true,
    });
    expect(zUserSearchResult.parse({ ...row, matchedEmail: false }).matchedEmail).toBe(false);
  });
});

describe("profile field rules", () => {
  describe.each([
    ["zProfilePosition", zProfilePosition, 120],
    ["zProfileAffiliation", zProfileAffiliation, 200],
  ] as const)("%s", (_name, schema, max) => {
    it(`accepts ${max} characters`, () => {
      expect(schema.parse("a".repeat(max))).toBe("a".repeat(max));
    });

    it(`refuses ${max + 1} characters`, () => {
      expect(schema.safeParse("a".repeat(max + 1)).success).toBe(false);
    });

    it("trims before measuring", () => {
      expect(schema.parse(`  ${"a".repeat(max)}  `)).toBe("a".repeat(max));
    });

    it("turns an empty or blank string into null", () => {
      expect(schema.parse("")).toBeNull();
      expect(schema.parse("   ")).toBeNull();
    });

    it("accepts null", () => {
      expect(schema.parse(null)).toBeNull();
    });
  });

  describe("zProfileCountry", () => {
    it("accepts a code from the list", () => {
      expect(zProfileCountry.parse("GH")).toBe("GH");
    });

    it.each(["gh", "XK", "GHA", ""])("refuses %j", (code) => {
      expect(zProfileCountry.safeParse(code).success).toBe(false);
    });

    it("accepts null", () => {
      expect(zProfileCountry.parse(null)).toBeNull();
    });
  });

  describe("zProfileLink", () => {
    const link = (url: string, label = "Lab") => ({ label, url });

    it("accepts an https address", () => {
      expect(zProfileLink.parse(link("https://knust.edu.gh/x"))).toEqual(
        link("https://knust.edu.gh/x"),
      );
    });

    it.each(["javascript:alert(1)", "data:text/html,x", "knust.edu.gh/x", "ftp://knust.edu.gh/x"])(
      "refuses %j",
      (url) => {
        expect(zProfileLink.safeParse(link(url)).success).toBe(false);
      },
    );

    it("accepts an address of 500 characters and refuses 501", () => {
      const base = "https://knust.edu.gh/";
      expect(zProfileLink.safeParse(link(base + "a".repeat(500 - base.length))).success).toBe(true);
      expect(zProfileLink.safeParse(link(base + "a".repeat(501 - base.length))).success).toBe(
        false,
      );
    });

    it("trims the label and holds it to 1 to 40 characters", () => {
      const url = "https://knust.edu.gh/x";
      expect(zProfileLink.parse(link(url, `  ${"a".repeat(40)}  `)).label).toBe("a".repeat(40));
      expect(zProfileLink.safeParse(link(url, "a".repeat(41))).success).toBe(false);
      expect(zProfileLink.safeParse(link(url, "a")).success).toBe(true);
      expect(zProfileLink.safeParse(link(url, "   ")).success).toBe(false);
    });
  });

  describe("zProfileLinks", () => {
    const links = (count: number) =>
      Array.from({ length: count }, (_, i) => ({ label: `Link ${i}`, url: `https://a.org/${i}` }));

    it("accepts five and refuses six", () => {
      expect(zProfileLinks.safeParse(links(5)).success).toBe(true);
      expect(zProfileLinks.safeParse(links(6)).success).toBe(false);
    });
  });

  describe("zProfileInterest", () => {
    it("trims and holds it to 1 to 40 characters", () => {
      expect(zProfileInterest.parse(`  ${"a".repeat(40)}  `)).toBe("a".repeat(40));
      expect(zProfileInterest.safeParse("a".repeat(41)).success).toBe(false);
      expect(zProfileInterest.safeParse("a").success).toBe(true);
      expect(zProfileInterest.safeParse("  ").success).toBe(false);
    });
  });

  describe("zProfileInterests", () => {
    const interests = (count: number) => Array.from({ length: count }, (_, i) => `interest ${i}`);

    it("accepts ten and refuses eleven", () => {
      expect(zProfileInterests.safeParse(interests(10)).success).toBe(true);
      expect(zProfileInterests.safeParse(interests(11)).success).toBe(false);
    });

    it("refuses two that differ only in case", () => {
      const result = zProfileInterests.safeParse(["Cowpea", "drought", "cowpea"]);
      expect(result.success).toBe(false);
      expect(result.error?.issues[0]?.path).toEqual([2]);
    });

    it("refuses two that differ only in surrounding spaces", () => {
      expect(zProfileInterests.safeParse(["cowpea", " cowpea "]).success).toBe(false);
    });
  });

  describe("zCreateUserProfileBody with the profile fields", () => {
    const name = { firstName: "Amara", lastName: "Okafor" };

    it("leaves keys that were not sent absent", () => {
      const parsed = zCreateUserProfileBody.parse(name);
      for (const key of ["position", "affiliation", "country", "links", "researchInterests"]) {
        expect(parsed).not.toHaveProperty(key);
      }
    });

    it("accepts all five and keeps null and empty lists", () => {
      expect(
        zCreateUserProfileBody.parse({
          ...name,
          position: " Lab manager ",
          affiliation: "",
          country: null,
          links: [],
          researchInterests: [],
        }),
      ).toEqual({
        ...name,
        position: "Lab manager",
        affiliation: null,
        country: null,
        links: [],
        researchInterests: [],
      });
    });

    it("refuses a sixth link and an eleventh interest", () => {
      const links = Array.from({ length: 6 }, (_, i) => ({
        label: "L",
        url: `https://a.org/${i}`,
      }));
      const researchInterests = Array.from({ length: 11 }, (_, i) => `i${i}`);
      expect(zCreateUserProfileBody.safeParse({ ...name, links }).success).toBe(false);
      expect(zCreateUserProfileBody.safeParse({ ...name, researchInterests }).success).toBe(false);
    });
  });
});
