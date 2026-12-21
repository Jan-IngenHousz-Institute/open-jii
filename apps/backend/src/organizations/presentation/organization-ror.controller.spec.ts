import type { Cache } from "cache-manager";
import { StatusCodes } from "http-status-codes";
import nock from "nock";

import { contract } from "@repo/api/contract";
import type {
  OrganizationDirectory,
  OrganizationProfile,
  RorOrganization,
  RorSearchResults,
} from "@repo/api/domains/organization/organization.schema";
import { eq, organizations } from "@repo/database";

import { ROR_CACHE } from "../../common/modules/ror/ror-cache";
import type { SuperTestResponse } from "../../test/test-harness";
import { TestHarness } from "../../test/test-harness";

const ROR = "https://api.ror.org";
const ROR_ID = "04qw24q55";

function rorRecord(overrides: Record<string, unknown> = {}) {
  return {
    id: `https://ror.org/${ROR_ID}`,
    status: "active",
    types: ["education", "funder"],
    links: [{ type: "website", value: "https://www.wur.nl/" }],
    locations: [{ geonames_details: { country_name: "The Netherlands", name: "Wageningen" } }],
    names: [{ types: ["ror_display"], value: "Wageningen University & Research" }],
    ...overrides,
  };
}

function stubRecord(overrides: Record<string, unknown> = {}, rorId = ROR_ID) {
  return nock(ROR).get(`/v2/organizations/${rorId}`).reply(200, rorRecord(overrides));
}

/** What the default record would copy, as a dialog showing it sends back. */
const SHOWN = {
  type: "university",
  location: "Wageningen, The Netherlands",
  website: "https://www.wur.nl/",
};

const BEFORE = {
  type: "research_institute" as const,
  location: "Bennekom, Netherlands",
  website: "https://lab.example.org/",
};

describe("OrganizationRorController", () => {
  const testApp = TestHarness.App;
  const searchPath = () => testApp.resolveOrpcPath(contract.organizations.searchRorOrganizations);
  const recordPath = (rorId: string) =>
    testApp.resolveOrpcPath(contract.organizations.getRorOrganization, { rorId });
  const linkPath = (id: string) =>
    testApp.resolveOrpcPath(contract.organizations.linkOrganizationRor, { id });
  const unlinkPath = (id: string) =>
    testApp.resolveOrpcPath(contract.organizations.unlinkOrganizationRor, { id });
  let ownerId: string;
  let adminId: string;
  let memberId: string;
  let outsiderId: string;

  beforeAll(async () => {
    await testApp.setup();
  });

  beforeEach(async () => {
    await testApp.beforeEach();
    await testApp.module.get<Cache>(ROR_CACHE).clear();
    nock.cleanAll();
    ownerId = await testApp.createTestUser({ email: "owner@example.com" });
    adminId = await testApp.createTestUser({ email: "admin@example.com" });
    memberId = await testApp.createTestUser({ email: "member@example.com" });
    outsiderId = await testApp.createTestUser({ email: "outsider@example.com" });
  });

  afterEach(() => {
    nock.cleanAll();
    testApp.afterEach();
  });

  afterAll(async () => {
    await testApp.teardown();
  });

  async function seedOrganization(visibility: "public" | "private" = "public") {
    const organizationId = await testApp.createOrganization("Plant Lab", {
      visibility,
      type: BEFORE.type,
      location: BEFORE.location,
    });
    await testApp.database
      .update(organizations)
      .set({ website: BEFORE.website })
      .where(eq(organizations.id, organizationId));
    await testApp.addOrganizationMember(organizationId, ownerId, "owner");
    await testApp.addOrganizationMember(organizationId, adminId, "admin");
    await testApp.addOrganizationMember(organizationId, memberId, "member");
    return organizationId;
  }

  async function storedRow(organizationId: string) {
    const [row] = await testApp.database
      .select({
        rorId: organizations.rorId,
        type: organizations.type,
        location: organizations.location,
        website: organizations.website,
        updatedAt: organizations.updatedAt,
      })
      .from(organizations)
      .where(eq(organizations.id, organizationId));
    return row;
  }

  /** Sends the default record's values as `shown` unless the body names its own. */
  function link(organizationId: string, userId: string, body: Record<string, unknown>) {
    return testApp
      .put(linkPath(organizationId))
      .withAuth(userId)
      .send({ shown: SHOWN, ...body });
  }

  describe("searchRorOrganizations", () => {
    it("refuses a signed-out caller", async () => {
      await testApp
        .get(searchPath())
        .query({ query: "Wageningen" })
        .withoutAuth()
        .expect(StatusCodes.UNAUTHORIZED);
    });

    it("serves a signed-in person", async () => {
      nock(ROR)
        .get("/v2/organizations")
        .query(true)
        .reply(200, { items: [rorRecord()] });

      const response: SuperTestResponse<RorSearchResults> = await testApp
        .get(searchPath())
        .query({ query: "Wageningen" })
        .withAuth(outsiderId)
        .expect(StatusCodes.OK);

      expect(response.body.organizations).toEqual([
        {
          rorId: ROR_ID,
          name: "Wageningen University & Research",
          location: "Wageningen, The Netherlands",
        },
      ]);
    });

    describe("with and without fresh", () => {
      const renamed = rorRecord({ names: [{ types: ["ror_display"], value: "Wageningen UR" }] });
      const names = (response: SuperTestResponse<RorSearchResults>) =>
        response.body.organizations.map((organization) => organization.name);
      const search = (query: Record<string, string>) =>
        testApp.get(searchPath()).query(query).withAuth(outsiderId).expect(StatusCodes.OK);

      beforeEach(async () => {
        nock(ROR)
          .get("/v2/organizations")
          .query(true)
          .reply(200, { items: [rorRecord()] });
        await search({ query: "Wageningen" });
      });

      it("answers a repeated search from the cache without the flag", async () => {
        const asked = nock(ROR)
          .get("/v2/organizations")
          .query(true)
          .reply(200, { items: [renamed] });

        const response = await search({ query: "Wageningen" });

        expect(names(response)).toEqual(["Wageningen University & Research"]);
        expect(asked.isDone()).toBe(false);
      });

      it("asks ROR with fresh=true, and ordinary searches then get that answer", async () => {
        const asked = nock(ROR)
          .get("/v2/organizations")
          .query(true)
          .reply(200, { items: [renamed] });

        const fresh = await search({ query: "Wageningen", fresh: "true" });
        const after = await search({ query: "Wageningen" });

        expect(asked.isDone()).toBe(true);
        expect(names(fresh)).toEqual(["Wageningen UR"]);
        expect(names(after)).toEqual(["Wageningen UR"]);
      });

      it.each(["false", "1", ""])("refuses fresh=%s", async (fresh) => {
        await testApp
          .get(searchPath())
          .query({ query: "Wageningen", fresh })
          .withAuth(outsiderId)
          .expect(StatusCodes.BAD_REQUEST);
      });
    });

    it("needs two characters", async () => {
      await testApp
        .get(searchPath())
        .query({ query: " W " })
        .withAuth(outsiderId)
        .expect(StatusCodes.BAD_REQUEST);
    });

    it("answers 503 when ROR cannot be reached", async () => {
      nock(ROR).get("/v2/organizations").query(true).reply(502);

      await testApp
        .get(searchPath())
        .query({ query: "Wageningen" })
        .withAuth(outsiderId)
        .expect(StatusCodes.SERVICE_UNAVAILABLE);
    });

    it("allows thirty searches a minute per person, then returns 429", async () => {
      // One cached answer, so the throttle is all that changes between requests.
      nock(ROR).get("/v2/organizations").query(true).reply(200, { items: [] });
      const otherId = await testApp.createTestUser({ email: "other-searcher@example.com" });

      const statuses: number[] = [];
      for (let i = 0; i < 31; i++) {
        const response = await testApp
          .get(searchPath())
          .query({ query: "Wageningen" })
          .withAuth(outsiderId);
        statuses.push(response.status);
      }

      expect(statuses.slice(0, 30)).toEqual(Array<number>(30).fill(StatusCodes.OK));
      expect(statuses[30]).toBe(StatusCodes.TOO_MANY_REQUESTS);
      await testApp
        .get(searchPath())
        .query({ query: "Wageningen" })
        .withAuth(otherId)
        .expect(StatusCodes.OK);
    });
  });

  describe("getRorOrganization", () => {
    it("refuses a signed-out caller", async () => {
      await testApp.get(recordPath(ROR_ID)).withoutAuth().expect(StatusCodes.UNAUTHORIZED);
    });

    it("serves one record to a signed-in person", async () => {
      stubRecord();

      const response: SuperTestResponse<RorOrganization> = await testApp
        .get(recordPath(ROR_ID))
        .withAuth(outsiderId)
        .expect(StatusCodes.OK);

      expect(response.body.name).toBe("Wageningen University & Research");
      expect(response.body.fill).toEqual(SHOWN);
    });

    it("answers 404 for a record ROR does not know", async () => {
      nock(ROR)
        .get("/v2/organizations/000000000")
        .reply(404, { errors: ["does not exist"] });

      await testApp.get(recordPath("000000000")).withAuth(outsiderId).expect(StatusCodes.NOT_FOUND);
    });

    it("allows thirty record reads a minute per person, then returns 429", async () => {
      // Read once from ROR and then from the cache, so the throttle is all that changes.
      stubRecord();
      const otherId = await testApp.createTestUser({ email: "other-reader@example.com" });

      const statuses: number[] = [];
      for (let i = 0; i < 31; i++) {
        const response = await testApp.get(recordPath(ROR_ID)).withAuth(outsiderId);
        statuses.push(response.status);
      }

      expect(statuses.slice(0, 30)).toEqual(Array<number>(30).fill(StatusCodes.OK));
      expect(statuses[30]).toBe(StatusCodes.TOO_MANY_REQUESTS);
      await testApp.get(recordPath(ROR_ID)).withAuth(otherId).expect(StatusCodes.OK);
    });

    it("refuses an identifier that is not one", async () => {
      await testApp.get(recordPath("wur")).withAuth(outsiderId).expect(StatusCodes.BAD_REQUEST);
    });

    it("answers 503 when ROR cannot be reached", async () => {
      nock(ROR).get(`/v2/organizations/${ROR_ID}`).reply(500);

      await testApp
        .get(recordPath(ROR_ID))
        .withAuth(outsiderId)
        .expect(StatusCodes.SERVICE_UNAVAILABLE);
    });
  });

  describe("linkOrganizationRor", () => {
    it("lets an owner link, and the profile and the directory row carry the identifier", async () => {
      const organizationId = await seedOrganization();
      const before = await storedRow(organizationId);
      stubRecord();

      const response: SuperTestResponse<OrganizationProfile> = await link(organizationId, ownerId, {
        rorId: ROR_ID,
        fill: [],
      }).expect(StatusCodes.OK);

      expect(response.body).toMatchObject({ id: organizationId, rorId: ROR_ID, role: "owner" });
      const after = await storedRow(organizationId);
      expect(after.updatedAt.getTime()).toBeGreaterThan(before.updatedAt.getTime());

      const profile: SuperTestResponse<OrganizationProfile> = await testApp
        .get(
          testApp.resolveOrpcPath(contract.organizations.getOrganization, { id: organizationId }),
        )
        .withAuth(outsiderId)
        .expect(StatusCodes.OK);
      expect(profile.body.rorId).toBe(ROR_ID);

      const directory: SuperTestResponse<OrganizationDirectory> = await testApp
        .get(testApp.resolveOrpcPath(contract.organizations.listOrganizations))
        .withAuth(outsiderId)
        .expect(StatusCodes.OK);
      expect(directory.body.organizations).toEqual([
        expect.objectContaining({ id: organizationId, rorId: ROR_ID }),
      ]);
    });

    it("writes only ror_id when nothing is named", async () => {
      const organizationId = await seedOrganization();
      stubRecord();

      await link(organizationId, ownerId, { rorId: ROR_ID, fill: [] }).expect(StatusCodes.OK);

      expect(await storedRow(organizationId)).toMatchObject({ rorId: ROR_ID, ...BEFORE });
    });

    it.each([
      ["type", { type: "university" }],
      ["location", { location: "Wageningen, The Netherlands" }],
      ["website", { website: "https://www.wur.nl/" }],
    ])("fills %s alone when only it is named", async (field, written) => {
      const organizationId = await seedOrganization();
      stubRecord();

      const response: SuperTestResponse<OrganizationProfile> = await link(organizationId, ownerId, {
        rorId: ROR_ID,
        fill: [field],
      }).expect(StatusCodes.OK);

      const expected = { rorId: ROR_ID, ...BEFORE, ...written };
      expect(await storedRow(organizationId)).toMatchObject(expected);
      expect(response.body).toMatchObject(expected);
    });

    it("fills every named field in one write", async () => {
      const organizationId = await seedOrganization();
      stubRecord();

      await link(organizationId, ownerId, {
        rorId: ROR_ID,
        fill: ["type", "location", "website"],
      }).expect(StatusCodes.OK);

      expect(await storedRow(organizationId)).toMatchObject({
        rorId: ROR_ID,
        type: "university",
        location: "Wageningen, The Netherlands",
        website: "https://www.wur.nl/",
      });
    });

    it("skips a named field ROR has no value for", async () => {
      const organizationId = await seedOrganization();
      stubRecord({ links: [], types: ["funder"] });

      await link(organizationId, ownerId, {
        rorId: ROR_ID,
        fill: ["type", "website", "location"],
        shown: { type: null, location: "Wageningen, The Netherlands", website: null },
      }).expect(StatusCodes.OK);

      expect(await storedRow(organizationId)).toMatchObject({
        rorId: ROR_ID,
        type: BEFORE.type,
        website: BEFORE.website,
        location: "Wageningen, The Netherlands",
      });
    });

    it.each([
      ["an admin", () => adminId],
      ["a member", () => memberId],
      ["an outsider of a public organization", () => outsiderId],
    ])("refuses %s with 403", async (_, caller) => {
      const organizationId = await seedOrganization("public");
      stubRecord();

      await link(organizationId, caller(), { rorId: ROR_ID, fill: ["type"] }).expect(
        StatusCodes.FORBIDDEN,
      );

      expect(await storedRow(organizationId)).toMatchObject({ rorId: null, ...BEFORE });
    });

    it("answers 404 to an outsider of a private organization", async () => {
      const organizationId = await seedOrganization("private");
      stubRecord();

      await link(organizationId, outsiderId, { rorId: ROR_ID, fill: [] }).expect(
        StatusCodes.NOT_FOUND,
      );

      expect((await storedRow(organizationId)).rorId).toBeNull();
    });

    it("answers 404 for a personal workspace, to its own owner", async () => {
      const personalId = await testApp.personalOrganizationId(ownerId);
      stubRecord();

      await link(personalId, ownerId, { rorId: ROR_ID, fill: [] }).expect(StatusCodes.NOT_FOUND);

      expect((await storedRow(personalId)).rorId).toBeNull();
    });

    it("answers 404 for an identifier ROR does not know and stores nothing", async () => {
      const organizationId = await seedOrganization();
      nock(ROR)
        .get("/v2/organizations/000000000")
        .reply(404, { errors: ["does not exist"] });

      await link(organizationId, ownerId, { rorId: "000000000", fill: ["type"] }).expect(
        StatusCodes.NOT_FOUND,
      );

      expect(await storedRow(organizationId)).toMatchObject({ rorId: null, ...BEFORE });
    });

    it.each(["withdrawn", "inactive"])(
      "answers 400 for a %s record and stores nothing",
      async (status) => {
        const organizationId = await seedOrganization();
        stubRecord({ status });

        await link(organizationId, ownerId, { rorId: ROR_ID, fill: ["type"] }).expect(
          StatusCodes.BAD_REQUEST,
        );

        expect(await storedRow(organizationId)).toMatchObject({ rorId: null, ...BEFORE });
      },
    );

    it.each([
      ["a malformed identifier", { rorId: "https://ror.org/04qw24q55", fill: [] }],
      ["an unknown field", { rorId: ROR_ID, fill: ["name"] }],
      ["no shown values", { rorId: ROR_ID, fill: [], shown: undefined }],
    ])("answers 400 for %s and stores nothing", async (_, body) => {
      const organizationId = await seedOrganization();

      await link(organizationId, ownerId, body).expect(StatusCodes.BAD_REQUEST);

      expect(await storedRow(organizationId)).toMatchObject({ rorId: null, ...BEFORE });
    });

    it("answers 409 and writes nothing when a ticked field differs from what was shown", async () => {
      const organizationId = await seedOrganization();
      const before = await storedRow(organizationId);
      stubRecord();

      const response = await link(organizationId, ownerId, {
        rorId: ROR_ID,
        fill: ["type", "website"],
        shown: { ...SHOWN, website: "https://old.example.org/" },
      }).expect(StatusCodes.CONFLICT);

      expect((response.body as { data?: { code?: string } }).data?.code).toBe("ROR_RECORD_CHANGED");
      expect(await storedRow(organizationId)).toEqual(before);
    });

    it("links when only a field that is not ticked differs from what was shown", async () => {
      const organizationId = await seedOrganization();
      stubRecord();

      await link(organizationId, ownerId, {
        rorId: ROR_ID,
        fill: ["type"],
        shown: { ...SHOWN, website: "https://old.example.org/" },
      }).expect(StatusCodes.OK);

      expect(await storedRow(organizationId)).toMatchObject({
        rorId: ROR_ID,
        type: "university",
        website: BEFORE.website,
      });
    });

    it("writes what the dialog's record read showed after a later search changed the record", async () => {
      const organizationId = await seedOrganization();
      const WEBSITE_A = "https://www.wur.nl/";
      const WEBSITE_B = "https://changed.example.org/";
      const asked = (text: string) => (query: { query?: string }) =>
        query.query?.startsWith(`${text} `) ?? false;
      nock(ROR)
        .get("/v2/organizations")
        .query(asked("wagen"))
        .reply(200, { items: [rorRecord()] });
      nock(ROR)
        .get("/v2/organizations")
        .query(asked("wageningen"))
        .reply(200, {
          items: [rorRecord({ links: [{ type: "website", value: WEBSITE_B }] })],
        });
      const search = (query: string) =>
        testApp.get(searchPath()).query({ query }).withAuth(ownerId).expect(StatusCodes.OK);

      await search("wagen");
      await search("wageningen");
      // Served from the cache, as the first answer.
      await search("wagen");
      const read: SuperTestResponse<{ fill: typeof SHOWN }> = await testApp
        .get(recordPath(ROR_ID))
        .withAuth(ownerId)
        .expect(StatusCodes.OK);

      expect(read.body.fill.website).toBe(WEBSITE_B);
      await link(organizationId, ownerId, {
        rorId: ROR_ID,
        fill: ["website"],
        shown: { ...SHOWN, website: WEBSITE_A },
      }).expect(StatusCodes.CONFLICT);
      await link(organizationId, ownerId, {
        rorId: ROR_ID,
        fill: ["website"],
        shown: read.body.fill,
      }).expect(StatusCodes.OK);
      expect((await storedRow(organizationId)).website).toBe(WEBSITE_B);
      expect(nock.pendingMocks()).toHaveLength(0);
    });

    it("allows thirty links a minute per person, then returns 429", async () => {
      const organizationId = await seedOrganization();
      const otherOwnerId = await testApp.createTestUser({ email: "second-owner@example.com" });
      await testApp.addOrganizationMember(organizationId, otherOwnerId, "owner");
      // Read once from ROR and then from the cache, so the throttle is all that changes.
      stubRecord();

      const statuses: number[] = [];
      for (let i = 0; i < 31; i++) {
        const response = await link(organizationId, ownerId, { rorId: ROR_ID, fill: [] });
        statuses.push(response.status);
      }

      expect(statuses.slice(0, 30)).toEqual(Array<number>(30).fill(StatusCodes.OK));
      expect(statuses[30]).toBe(StatusCodes.TOO_MANY_REQUESTS);
      await link(organizationId, otherOwnerId, { rorId: ROR_ID, fill: [] }).expect(StatusCodes.OK);
    });

    it("answers 503 when ROR cannot be reached and stores nothing", async () => {
      const organizationId = await seedOrganization();
      nock(ROR).get(`/v2/organizations/${ROR_ID}`).reply(503);

      await link(organizationId, ownerId, { rorId: ROR_ID, fill: ["type"] }).expect(
        StatusCodes.SERVICE_UNAVAILABLE,
      );

      expect(await storedRow(organizationId)).toMatchObject({ rorId: null, ...BEFORE });
    });
  });

  describe("unlinkOrganizationRor", () => {
    async function seedLinked(visibility: "public" | "private" = "public") {
      const organizationId = await seedOrganization(visibility);
      await testApp.database
        .update(organizations)
        .set({ rorId: ROR_ID })
        .where(eq(organizations.id, organizationId));
      return organizationId;
    }

    it("clears ror_id and leaves type, location and website", async () => {
      const organizationId = await seedLinked();

      const response: SuperTestResponse<OrganizationProfile> = await testApp
        .delete(unlinkPath(organizationId))
        .withAuth(ownerId)
        .expect(StatusCodes.OK);

      expect(response.body).toMatchObject({ rorId: null, ...BEFORE });
      expect(await storedRow(organizationId)).toMatchObject({ rorId: null, ...BEFORE });
    });

    it("succeeds for an organization with no link", async () => {
      const organizationId = await seedOrganization();

      await testApp.delete(unlinkPath(organizationId)).withAuth(ownerId).expect(StatusCodes.OK);
    });

    it.each([
      ["an admin", () => adminId],
      ["a member", () => memberId],
      ["an outsider of a public organization", () => outsiderId],
    ])("refuses %s with 403", async (_, caller) => {
      const organizationId = await seedLinked("public");

      await testApp
        .delete(unlinkPath(organizationId))
        .withAuth(caller())
        .expect(StatusCodes.FORBIDDEN);

      expect((await storedRow(organizationId)).rorId).toBe(ROR_ID);
    });

    it("answers 404 to an outsider of a private organization", async () => {
      const organizationId = await seedLinked("private");

      await testApp
        .delete(unlinkPath(organizationId))
        .withAuth(outsiderId)
        .expect(StatusCodes.NOT_FOUND);

      expect((await storedRow(organizationId)).rorId).toBe(ROR_ID);
    });

    it("answers 404 for a personal workspace, to its own owner", async () => {
      const personalId = await testApp.personalOrganizationId(ownerId);
      // A row no route could write, so a leak shows as the column changing.
      await testApp.database
        .update(organizations)
        .set({ rorId: ROR_ID })
        .where(eq(organizations.id, personalId));

      await testApp.delete(unlinkPath(personalId)).withAuth(ownerId).expect(StatusCodes.NOT_FOUND);

      expect((await storedRow(personalId)).rorId).toBe(ROR_ID);
    });
  });
});
