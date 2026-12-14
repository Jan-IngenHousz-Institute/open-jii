import { CACHE_MANAGER } from "@nestjs/cache-manager";
import { Logger } from "@nestjs/common";
import type { Cache } from "cache-manager";
import nock from "nock";

import { TestHarness } from "../../../../../test/test-harness";
import { assertFailure, assertSuccess } from "../../../../utils/fp-utils";
import { RorOrganizationsService, escapeRorQuery } from "./organizations.service";

const ROR = "https://api.ror.org";
const ROR_PARSE_ERROR =
  "RequestError(400, 'search_phase_execution_exception', 'parse_exception: Encountered \" <OR> \"OR \"\" at line 1, column 0.')";
const SEARCH_PATH = "/v2/organizations";

function record(overrides: Record<string, unknown> = {}) {
  return {
    id: "https://ror.org/04qw24q55",
    status: "active",
    types: ["education", "funder"],
    links: [{ type: "website", value: "https://www.wur.nl/" }],
    locations: [
      {
        geonames_details: { country_name: "The Netherlands", name: "Wageningen" },
        geonames_id: 2745088,
      },
    ],
    names: [{ lang: "en", types: ["ror_display"], value: "Wageningen University & Research" }],
    ...overrides,
  };
}

describe("RorOrganizationsService", () => {
  const testApp = TestHarness.App;
  let service: RorOrganizationsService;

  beforeAll(async () => {
    await testApp.setup();
  });

  beforeEach(async () => {
    await testApp.beforeEach();
    service = testApp.module.get(RorOrganizationsService);
    await testApp.module.get<Cache>(CACHE_MANAGER).clear();
    nock.cleanAll();
  });

  afterEach(() => {
    service.requestTimeoutMs = 5000;
    nock.cleanAll();
    testApp.afterEach();
  });

  afterAll(async () => {
    await testApp.teardown();
  });

  describe("search", () => {
    it("maps what ROR finds, keeps ten and sends no status filter", async () => {
      let sentQuery: Record<string, string> = {};
      let userAgent: string | undefined;
      nock(ROR)
        .get(SEARCH_PATH)
        .query((query) => {
          sentQuery = query as Record<string, string>;
          return true;
        })
        .reply(function () {
          userAgent = this.req.headers["user-agent"];
          return [
            200,
            {
              number_of_results: 12,
              items: Array.from({ length: 12 }, (_, index) =>
                record({ id: `https://ror.org/04qw24q${String(index).padStart(2, "0")}` }),
              ),
            },
          ];
        });

      const result = await service.search("Wageningen");

      assertSuccess(result);
      expect(result.value).toHaveLength(10);
      expect(result.value[0]).toEqual({
        rorId: "04qw24q00",
        name: "Wageningen University & Research",
        location: "Wageningen, The Netherlands",
        fill: {
          type: "university",
          location: "Wageningen, The Netherlands",
          website: "https://www.wur.nl/",
        },
      });
      expect(sentQuery).toEqual({ query: "wageningen wageningen*" });
      expect(userAgent).toBe("openJII");
    });

    it("answers no results when ROR finds none", async () => {
      nock(ROR).get(SEARCH_PATH).query(true).reply(200, { number_of_results: 0, items: [] });

      const result = await service.search("Nowhere institute");

      assertSuccess(result);
      expect(result.value).toEqual([]);
    });

    it.each([
      ["a 200 with errors and no items, as ROR sends it", 200, { errors: [ROR_PARSE_ERROR] }],
      ["a 400", 400, { errors: [ROR_PARSE_ERROR] }],
    ])("logs %s as a refusal and answers no results, cached", async (_, status, body) => {
      const warn = vi.spyOn(Logger.prototype, "warn");
      const scope = nock(ROR).get(SEARCH_PATH).query(true).reply(status, body);

      const result = await service.search("odd query");
      const again = await service.search("odd query");

      assertSuccess(result);
      expect(result.value).toEqual([]);
      assertSuccess(again);
      expect(again.value).toEqual([]);
      expect(scope.isDone()).toBe(true);
      expect(warn).toHaveBeenCalledWith(
        expect.objectContaining({ msg: "ROR refused a search, answering it as no results" }),
      );
    });

    it.each([
      ["429", () => nock(ROR).get(SEARCH_PATH).query(true).reply(429)],
      ["5xx", () => nock(ROR).get(SEARCH_PATH).query(true).reply(502)],
      [
        "a network error",
        () => nock(ROR).get(SEARCH_PATH).query(true).replyWithError("socket hang up"),
      ],
    ])("treats %s as unreachable", async (_, stub) => {
      stub();

      const result = await service.search("Wageningen");

      assertFailure(result);
      expect(result.error.statusCode).toBe(503);
      expect(result.error.code).toBe("ROR_UNAVAILABLE");
    });

    it("treats a timeout as unreachable", async () => {
      service.requestTimeoutMs = 50;
      nock(ROR).get(SEARCH_PATH).query(true).delay(500).reply(200, { items: [] });

      const result = await service.search("Wageningen");

      assertFailure(result);
      expect(result.error.statusCode).toBe(503);
    });

    it("serves a second identical search from cache, whatever its case and spacing", async () => {
      const scope = nock(ROR)
        .get(SEARCH_PATH)
        .query(true)
        .reply(200, { items: [record()] });

      assertSuccess(await service.search("Wageningen"));
      const second = await service.search("  wageningen ");

      assertSuccess(second);
      expect(second.value).toHaveLength(1);
      expect(scope.isDone()).toBe(true);
      expect(nock.pendingMocks()).toHaveLength(0);
    });

    it("does not ask again for a search that just failed", async () => {
      let calls = 0;
      nock(ROR)
        .get(SEARCH_PATH)
        .query(true)
        .times(2)
        .reply(() => {
          calls += 1;
          return [503, {}];
        });

      assertFailure(await service.search("Wageningen"));
      const second = await service.search("Wageningen");

      assertFailure(second);
      expect(second.error.statusCode).toBe(503);
      expect(calls).toBe(1);
    });

    it.each([
      "+",
      "-",
      "=",
      "&",
      "|",
      ">",
      "<",
      "!",
      "(",
      ")",
      "{",
      "}",
      "[",
      "]",
      "^",
      '"',
      "~",
      "*",
      "?",
      ":",
      "\\",
      "/",
    ])("escapes %s before sending", async (character) => {
      let sent: string | undefined;
      nock(ROR)
        .get(SEARCH_PATH)
        .query((query) => {
          sent = (query as { query?: string }).query;
          return true;
        })
        .reply(200, { items: [] });

      assertSuccess(await service.search(`AT${character}T`));

      expect(sent).toBe(`at\\${character}t`);
    });

    it.each([
      ["a partial word", "wagen", "wagen wagen*"],
      ["an acronym", "wur", "wur wur*"],
      ["a partial last word", "wageningen univ", "wageningen univ univ*"],
      ["a Unicode last word", "eth zür", "eth zür zür*"],
      ["a bare identifier", "04qw24q55", "04qw24q55 04qw24q55*"],
      ["a one-character last word", "eth z", "eth z"],
      ["a last word ending in punctuation", "wageningen univ.", "wageningen univ."],
      ["a reserved character", "AT&T", "at\\&t"],
      ["a capital OR as a word", "OR Tambo", "or tambo tambo*"],
      ["a capital AND as a word", "AND Corporation", "and corporation corporation*"],
      ["capitals", "Wagen", "wagen wagen*"],
      ["a ror.org address", "https://ror.org/04qw24q55", "https\\:\\/\\/ror.org\\/04qw24q55"],
    ])("sends %s as ROR finds it", async (_, typed, expected) => {
      let sent: string | undefined;
      nock(ROR)
        .get(SEARCH_PATH)
        .query((query) => {
          sent = (query as { query?: string }).query;
          return true;
        })
        .reply(200, { items: [] });

      assertSuccess(await service.search(typed));

      expect(sent).toBe(expected);
    });

    it("keys the cache on the trimmed, lower-cased text", async () => {
      const scope = nock(ROR)
        .get(SEARCH_PATH)
        .query(true)
        .reply(200, { items: [record()] });

      assertSuccess(await service.search("Wagen"));
      const second = await service.search(" wagen ");

      assertSuccess(second);
      expect(second.value).toHaveLength(1);
      expect(scope.isDone()).toBe(true);
      expect(nock.pendingMocks()).toHaveLength(0);
    });

    it("escapes an identifier and an address the way ROR finds them", () => {
      expect(escapeRorQuery("https://ror.org/04qw24q55")).toBe("https\\:\\/\\/ror.org\\/04qw24q55");
      expect(escapeRorQuery("AT&T (labs")).toBe("AT\\&T \\(labs");
    });
  });

  describe("getRecord", () => {
    it("reads a record a search returned from that search, without asking ROR", async () => {
      nock(ROR)
        .get(SEARCH_PATH)
        .query(true)
        .reply(200, { items: [record()] });
      const searched = await service.search("wageningen");
      assertSuccess(searched);

      const read = await service.getRecord("04qw24q55");

      assertSuccess(read);
      expect(read.value).toEqual({ organization: searched.value[0], status: "active" });
      expect(nock.pendingMocks()).toHaveLength(0);
    });

    it("reads one record with its status", async () => {
      nock(ROR)
        .get(`${SEARCH_PATH}/04qw24q55`)
        .reply(200, record({ status: "withdrawn" }));

      const result = await service.getRecord("04qw24q55");

      assertSuccess(result);
      expect(result.value.status).toBe("withdrawn");
      expect(result.value.organization.rorId).toBe("04qw24q55");
    });

    it("answers 404 for a record ROR does not know, without backing off", async () => {
      const scope = nock(ROR)
        .get(`${SEARCH_PATH}/000000000`)
        .reply(404, { errors: ["ROR ID '000000000' does not exist"] });

      const result = await service.getRecord("000000000");
      const again = await service.getRecord("000000000");

      assertFailure(result);
      expect(result.error.statusCode).toBe(404);
      expect(result.error.code).toBe("ROR_RECORD_NOT_FOUND");
      assertFailure(again);
      expect(again.error.statusCode).toBe(404);
      expect(scope.isDone()).toBe(true);
    });

    it("serves a record a second time from cache", async () => {
      const scope = nock(ROR).get(`${SEARCH_PATH}/04qw24q55`).reply(200, record());

      assertSuccess(await service.getRecord("04qw24q55"));
      assertSuccess(await service.getRecord("04qw24q55"));

      expect(scope.isDone()).toBe(true);
      expect(nock.pendingMocks()).toHaveLength(0);
    });

    it.each([429, 500])(
      "treats %s as unreachable and does not ask again at once",
      async (status) => {
        let calls = 0;
        nock(ROR)
          .get(`${SEARCH_PATH}/04qw24q55`)
          .times(2)
          .reply(() => {
            calls += 1;
            return [status, {}];
          });

        const first = await service.getRecord("04qw24q55");
        const second = await service.getRecord("04qw24q55");

        assertFailure(first);
        expect(first.error.statusCode).toBe(503);
        assertFailure(second);
        expect(second.error.statusCode).toBe(503);
        expect(calls).toBe(1);
      },
    );

    it("treats a timeout as unreachable", async () => {
      service.requestTimeoutMs = 50;
      nock(ROR).get(`${SEARCH_PATH}/04qw24q55`).delay(500).reply(200, record());

      const result = await service.getRecord("04qw24q55");

      assertFailure(result);
      expect(result.error.statusCode).toBe(503);
    });
  });
});
