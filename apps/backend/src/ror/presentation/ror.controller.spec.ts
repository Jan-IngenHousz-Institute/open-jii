import type { Cache } from "cache-manager";
import { StatusCodes } from "http-status-codes";
import nock from "nock";

import { contract } from "@repo/api/contract";
import type { RorOrganization, RorSearchResults } from "@repo/api/domains/ror/ror.schema";

import { ROR_CACHE } from "../../common/modules/ror/ror-cache";
import type { SuperTestResponse } from "../../test/test-harness";
import { TestHarness } from "../../test/test-harness";

const ROR = "https://api.ror.org";

const WUR = {
  id: "https://ror.org/04qw24q55",
  status: "active",
  types: ["education"],
  links: [{ type: "website", value: "https://www.wur.nl/" }],
  locations: [{ geonames_details: { country_name: "The Netherlands", name: "Wageningen" } }],
  names: [{ types: ["ror_display"], value: "Wageningen University & Research" }],
};

describe("RorController", () => {
  const testApp = TestHarness.App;
  const searchPath = () => testApp.resolveOrpcPath(contract.ror.searchRorOrganizations);
  const recordPath = (rorId: string) =>
    testApp.resolveOrpcPath(contract.ror.getRorOrganization, { rorId });
  let userId: string;

  beforeAll(async () => {
    await testApp.setup();
  });

  beforeEach(async () => {
    await testApp.beforeEach();
    await testApp.module.get<Cache>(ROR_CACHE).clear();
    nock.cleanAll();
    userId = await testApp.createTestUser({ email: "searcher@example.com" });
  });

  afterEach(() => {
    nock.cleanAll();
    testApp.afterEach();
  });

  afterAll(async () => {
    await testApp.teardown();
  });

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
        .reply(200, { items: [WUR] });

      const response: SuperTestResponse<RorSearchResults> = await testApp
        .get(searchPath())
        .query({ query: "Wageningen" })
        .withAuth(userId)
        .expect(StatusCodes.OK);

      expect(response.body.organizations).toEqual([
        {
          rorId: "04qw24q55",
          name: "Wageningen University & Research",
          location: "Wageningen, The Netherlands",
        },
      ]);
    });

    it("needs two characters", async () => {
      await testApp
        .get(searchPath())
        .query({ query: " W " })
        .withAuth(userId)
        .expect(StatusCodes.BAD_REQUEST);
    });

    it("answers 503 when ROR cannot be reached", async () => {
      nock(ROR).get("/v2/organizations").query(true).reply(502);

      await testApp
        .get(searchPath())
        .query({ query: "Wageningen" })
        .withAuth(userId)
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
          .withAuth(userId);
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
      await testApp.get(recordPath("04qw24q55")).withoutAuth().expect(StatusCodes.UNAUTHORIZED);
    });

    it("serves one record to a signed-in person", async () => {
      nock(ROR).get("/v2/organizations/04qw24q55").reply(200, WUR);

      const response: SuperTestResponse<RorOrganization> = await testApp
        .get(recordPath("04qw24q55"))
        .withAuth(userId)
        .expect(StatusCodes.OK);

      expect(response.body.name).toBe("Wageningen University & Research");
      expect(response.body.fill).toEqual({
        type: "university",
        location: "Wageningen, The Netherlands",
        website: "https://www.wur.nl/",
      });
    });

    it("answers 404 for a record ROR does not know", async () => {
      nock(ROR)
        .get("/v2/organizations/000000000")
        .reply(404, { errors: ["does not exist"] });

      await testApp.get(recordPath("000000000")).withAuth(userId).expect(StatusCodes.NOT_FOUND);
    });

    it("allows thirty record reads a minute per person, then returns 429", async () => {
      // Read once from ROR and then from the cache, so the throttle is all that changes.
      nock(ROR).get("/v2/organizations/04qw24q55").reply(200, WUR);
      const otherId = await testApp.createTestUser({ email: "other-reader@example.com" });

      const statuses: number[] = [];
      for (let i = 0; i < 31; i++) {
        const response = await testApp.get(recordPath("04qw24q55")).withAuth(userId);
        statuses.push(response.status);
      }

      expect(statuses.slice(0, 30)).toEqual(Array<number>(30).fill(StatusCodes.OK));
      expect(statuses[30]).toBe(StatusCodes.TOO_MANY_REQUESTS);
      await testApp.get(recordPath("04qw24q55")).withAuth(otherId).expect(StatusCodes.OK);
    });

    it("refuses an identifier that is not one", async () => {
      await testApp.get(recordPath("wur")).withAuth(userId).expect(StatusCodes.BAD_REQUEST);
    });

    it("answers 503 when ROR cannot be reached", async () => {
      nock(ROR).get("/v2/organizations/04qw24q55").reply(500);

      await testApp
        .get(recordPath("04qw24q55"))
        .withAuth(userId)
        .expect(StatusCodes.SERVICE_UNAVAILABLE);
    });
  });
});
