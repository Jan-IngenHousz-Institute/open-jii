import { CACHE_MANAGER } from "@nestjs/cache-manager";
import { Logger } from "@nestjs/common";
import type { Cache } from "cache-manager";
import nock from "nock";

import { TestHarness } from "../../../../../test/test-harness";
import { assertFailure, assertSuccess } from "../../../../utils/fp-utils";
import type { Result } from "../../../../utils/fp-utils";
import { ROR_CACHE, ROR_CACHE_MAX_SIZE } from "../../ror-cache";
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
    await testApp.module.get<Cache>(ROR_CACHE).clear();
    service.pausedUntil = 0;
    nock.cleanAll();
  });

  afterEach(() => {
    service.requestTimeoutMs = 5000;
    service.now = () => Date.now();
    service.pausedUntil = 0;
    nock.cleanAll();
    testApp.afterEach();
  });

  afterAll(async () => {
    await testApp.teardown();
  });

  describe("search", () => {
    it("maps what ROR finds without what a link would copy, keeps ten and sends no status filter", async () => {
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
      });
      expect(sentQuery).toEqual({ query: "wageningen wageningen*" });
      expect(userAgent).toBe("openJII");
    });

    it("keeps and stores only the items ROR marks active", async () => {
      nock(ROR)
        .get(SEARCH_PATH)
        .query(true)
        .reply(200, {
          items: [
            record({ id: "https://ror.org/04qw24q55", status: "active" }),
            record({ id: "https://ror.org/05inactive", status: "inactive" }),
            record({ id: "https://ror.org/05withdrwn", status: "withdrawn" }),
            record({ id: "https://ror.org/05nostatus", status: undefined }),
          ],
        });

      const result = await service.search("wageningen");

      assertSuccess(result);
      expect(result.value.map((item) => item.rorId)).toEqual(["04qw24q55"]);
      const store = testApp.module.get<Cache>(ROR_CACHE);
      for (const rorId of ["05inactive", "05withdrwn", "05nostatus"]) {
        expect(await store.get(`ror-record:${rorId}`)).toBeUndefined();
      }
      expect(await store.get("ror-record:04qw24q55")).toBeDefined();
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

    describe("its logs", () => {
      const TERM = "Nyankpala";
      const SEARCHED = `${TERM} Farmers' Research Group`;
      const ECHO = `parse_exception: Encountered "${SEARCHED.toLowerCase()}"`;

      /** Every object passed to the logger, at any level, during `act`. */
      async function logged(act: () => Promise<unknown>): Promise<string> {
        const levels = ["log", "warn", "error", "debug", "verbose", "fatal"] as const;
        const spies = levels.map((level) => vi.spyOn(Logger.prototype, level));
        await act();
        return JSON.stringify(spies.flatMap((spy) => spy.mock.calls));
      }

      it.each([
        [
          "a 400 with a message",
          () =>
            nock(ROR)
              .get(SEARCH_PATH)
              .query(true)
              .reply(400, { message: ECHO, errors: [ECHO] }),
        ],
        [
          "a 200 with errors",
          () =>
            nock(ROR)
              .get(SEARCH_PATH)
              .query(true)
              .reply(200, { errors: [ECHO] }),
        ],
        [
          "a 502 with a message",
          () => nock(ROR).get(SEARCH_PATH).query(true).reply(502, { message: ECHO }),
        ],
        ["a network error", () => nock(ROR).get(SEARCH_PATH).query(true).replyWithError(ECHO)],
      ])(
        "logs %s with the status and the error code, never the text searched for",
        async (_, stub) => {
          stub();

          const lines = await logged(() => service.search(SEARCHED));

          expect(lines).toMatch(/searchRor/);
          expect(lines).not.toMatch(new RegExp(TERM, "i"));
        },
      );

      it("logs the status and code of a failed search", async () => {
        nock(ROR).get(SEARCH_PATH).query(true).reply(502, { message: ECHO });
        const error = vi.spyOn(Logger.prototype, "error");

        await service.search(SEARCHED);

        expect(error).toHaveBeenCalledWith({
          msg: "ROR search failed",
          operation: "searchRor",
          rorStatus: 502,
          error: "ERR_BAD_RESPONSE",
        });
      });

      it("logs a failing cache with the key's kind, never the text searched for", async () => {
        const cache = testApp.module.get<Cache>(ROR_CACHE);
        vi.spyOn(cache, "get").mockRejectedValue(new Error(`no entry for ror-search:${TERM}`));
        vi.spyOn(cache, "set").mockRejectedValue(new Error(`cannot store ror-search:${TERM}`));
        nock(ROR)
          .get(SEARCH_PATH)
          .query(true)
          .reply(200, { items: [record()] });
        const warn = vi.spyOn(Logger.prototype, "warn");

        const lines = await logged(() => service.search(SEARCHED));

        expect(warn).toHaveBeenCalledWith(
          expect.objectContaining({ msg: "Cache write failed", key: "ror-search:" }),
        );
        expect(lines).not.toMatch(new RegExp(TERM, "i"));
      });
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
      expect(read.value).toEqual({
        organization: {
          ...searched.value[0],
          fill: {
            type: "university",
            location: "Wageningen, The Netherlands",
            website: "https://www.wur.nl/",
          },
        },
        status: "active",
      });
      expect(nock.pendingMocks()).toHaveLength(0);
    });

    it("reads one record with its status and what a link would copy", async () => {
      nock(ROR)
        .get(`${SEARCH_PATH}/04qw24q55`)
        .reply(200, record({ status: "withdrawn" }));

      const result = await service.getRecord("04qw24q55");

      assertSuccess(result);
      expect(result.value.status).toBe("withdrawn");
      expect(result.value.organization.rorId).toBe("04qw24q55");
      expect(result.value.organization.fill).toEqual({
        type: "university",
        location: "Wageningen, The Netherlands",
        website: "https://www.wur.nl/",
      });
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

  describe("a fresh record read", () => {
    const renamed = () =>
      record({ names: [{ lang: "en", types: ["ror_display"], value: "Wageningen UR" }] });

    /** Caches a search for "wageningen" and, with it, a copy of its record. */
    async function searchedOnce() {
      nock(ROR)
        .get(SEARCH_PATH)
        .query(true)
        .reply(200, { items: [record()] });
      assertSuccess(await service.search("wageningen"));
    }

    it("asks ROR although a copy is cached, and its answer replaces the copy", async () => {
      await searchedOnce();
      const scope = nock(ROR).get(`${SEARCH_PATH}/04qw24q55`).reply(200, renamed());

      const fresh = await service.getRecord("04qw24q55", { fresh: true });
      const cachedAfter = await service.getRecord("04qw24q55");

      expect(scope.isDone()).toBe(true);
      assertSuccess(fresh);
      expect(fresh.value.organization.name).toBe("Wageningen UR");
      assertSuccess(cachedAfter);
      expect(cachedAfter.value.organization.name).toBe("Wageningen UR");
    });

    it("writes a 404 over the copy", async () => {
      await searchedOnce();
      nock(ROR).get(`${SEARCH_PATH}/04qw24q55`).reply(404, {});

      const fresh = await service.getRecord("04qw24q55", { fresh: true });
      const cachedAfter = await service.getRecord("04qw24q55");

      assertFailure(fresh);
      expect(fresh.error.code).toBe("ROR_RECORD_NOT_FOUND");
      assertFailure(cachedAfter);
      expect(cachedAfter.error.code).toBe("ROR_RECORD_NOT_FOUND");
    });

    it.each([
      ["with a copy cached", true],
      ["with no copy cached", false],
    ])("drops no cached search, %s", async (_, withCopy) => {
      await searchedOnce();
      if (!withCopy) await testApp.module.get<Cache>(ROR_CACHE).del("ror-record:04qw24q55");
      nock(ROR).get(`${SEARCH_PATH}/04qw24q55`).reply(200, renamed());
      assertSuccess(await service.getRecord("04qw24q55", { fresh: true }));
      const again = nock(ROR)
        .get(SEARCH_PATH)
        .query(true)
        .reply(200, { items: [renamed()] });

      const searched = await service.search("wageningen");

      assertSuccess(searched);
      expect(searched.value[0]?.name).toBe("Wageningen University & Research");
      expect(again.isDone()).toBe(false);
    });

    it("is refused while ROR has paused us, without asking", async () => {
      await searchedOnce();
      service.pausedUntil = Date.now() + 60_000;
      const scope = nock(ROR).get(`${SEARCH_PATH}/04qw24q55`).reply(200, renamed());

      const fresh = await service.getRecord("04qw24q55", { fresh: true });

      assertFailure(fresh);
      expect(fresh.error.code).toBe("ROR_UNAVAILABLE");
      expect(scope.isDone()).toBe(false);
    });

    it("marks a failure as a cached read does, and does not ask again at once", async () => {
      await searchedOnce();
      let calls = 0;
      nock(ROR)
        .get(`${SEARCH_PATH}/04qw24q55`)
        .times(2)
        .reply(() => {
          calls += 1;
          return [500, {}];
        });

      const first = await service.getRecord("04qw24q55", { fresh: true });
      const second = await service.getRecord("04qw24q55", { fresh: true });

      assertFailure(first);
      expect(first.error.code).toBe("ROR_UNAVAILABLE");
      assertFailure(second);
      expect(second.error.code).toBe("ROR_UNAVAILABLE");
      expect(calls).toBe(1);
    });
  });

  describe("a fresh search", () => {
    const renamed = () =>
      record({ names: [{ lang: "en", types: ["ror_display"], value: "Wageningen UR" }] });

    beforeEach(async () => {
      nock(ROR)
        .get(SEARCH_PATH)
        .query(true)
        .reply(200, { items: [record()] });
      assertSuccess(await service.search("wageningen"));
    });

    it("asks ROR with an answer cached, and its answer replaces the answer and the record copy", async () => {
      const asked = nock(ROR)
        .get(SEARCH_PATH)
        .query(true)
        .reply(200, { items: [renamed()] });

      const fresh = await service.search("wageningen", { fresh: true });

      expect(asked.isDone()).toBe(true);
      assertSuccess(fresh);
      expect(fresh.value.map((organization) => organization.name)).toEqual(["Wageningen UR"]);
      const ordinary = await service.search("Wageningen");
      assertSuccess(ordinary);
      expect(ordinary.value.map((organization) => organization.name)).toEqual(["Wageningen UR"]);
      const copy = await service.getRecord("04qw24q55");
      assertSuccess(copy);
      expect(copy.value.organization.name).toBe("Wageningen UR");
      expect(nock.pendingMocks()).toHaveLength(0);
    });

    it("is refused while ROR has paused us, without asking", async () => {
      service.pausedUntil = Date.now() + 60_000;
      const asked = nock(ROR)
        .get(SEARCH_PATH)
        .query(true)
        .reply(200, { items: [renamed()] });

      const fresh = await service.search("wageningen", { fresh: true });

      assertFailure(fresh);
      expect(fresh.error.code).toBe("ROR_UNAVAILABLE");
      expect(asked.isDone()).toBe(false);
    });

    it("keeps the back-off after a failed search, and does not ask again at once", async () => {
      let calls = 0;
      nock(ROR)
        .get(SEARCH_PATH)
        .query(true)
        .times(2)
        .reply(() => {
          calls += 1;
          return [502, {}];
        });

      const first = await service.search("wageningen", { fresh: true });
      const second = await service.search("wageningen", { fresh: true });

      assertFailure(first);
      assertFailure(second);
      expect(second.error.code).toBe("ROR_UNAVAILABLE");
      expect(calls).toBe(1);
    });
  });

  describe("the pause after a 429", () => {
    const START = Date.UTC(2026, 11, 14, 12, 0, 0);
    let clock = START;

    beforeEach(() => {
      clock = START;
      service.now = () => clock;
    });

    /** Counts requests that reach ROR after the 429, whatever the path. */
    function countLaterRequests() {
      const counter = { calls: 0 };
      nock(ROR)
        .get(/.*/)
        .query(true)
        .times(10)
        .reply(() => {
          counter.calls += 1;
          return [200, { items: [record()] }];
        });
      return counter;
    }

    it.each([
      ["a search", () => service.search("first question")],
      ["a record read", () => service.getRecord("04qw24q55")],
    ])(
      "after a 429 with Retry-After 120 on %s, nothing goes out for 120 seconds",
      async (_, ask) => {
        nock(ROR).get(/.*/).query(true).reply(429, {}, { "Retry-After": "120" });
        const refused: Result<unknown> = await ask();
        assertFailure(refused);
        const later = countLaterRequests();

        clock = START + 119_000;
        const search = await service.search("a different question");
        const read = await service.getRecord("05xvt9f17");

        assertFailure(search);
        expect(search.error.code).toBe("ROR_UNAVAILABLE");
        assertFailure(read);
        expect(read.error.code).toBe("ROR_UNAVAILABLE");
        expect(later.calls).toBe(0);

        clock = START + 120_001;
        assertSuccess(await service.search("yet another question"));
        expect(later.calls).toBe(1);
      },
    );

    it("still answers a cached search while paused", async () => {
      nock(ROR)
        .get(SEARCH_PATH)
        .query(true)
        .reply(200, { items: [record()] });
      assertSuccess(await service.search("wageningen"));
      nock(ROR).get(SEARCH_PATH).query(true).reply(429);
      assertFailure(await service.search("something else"));

      const cached = await service.search("wageningen");

      assertSuccess(cached);
      expect(cached.value[0]?.rorId).toBe("04qw24q55");
    });

    it.each([
      ["no header", undefined, 60_000],
      ["Retry-After 1", "1", 30_000],
      ["Retry-After 86400", "86400", 300_000],
      ["an HTTP date 200 seconds ahead", new Date(START + 200_000).toUTCString(), 200_000],
      ["a header that is neither a number nor a date", "soon", 60_000],
    ])("pauses for the right time with %s", async (_, retryAfter, expected) => {
      nock(ROR)
        .get(SEARCH_PATH)
        .query(true)
        .reply(429, {}, retryAfter === undefined ? {} : { "Retry-After": retryAfter });

      assertFailure(await service.search("wageningen"));

      expect(service.pausedUntil - START).toBe(expected);
    });

    it.each([
      ["300 then 30", "300", "30"],
      ["30 then 300", "30", "300"],
    ])(
      "keeps the later end when two searches in flight answer 429 with %s",
      async (_, first, second) => {
        const asked = (text: string) => (query: { query?: string }) =>
          query.query?.startsWith(text) ?? false;
        nock(ROR)
          .get(SEARCH_PATH)
          .query(asked("first"))
          .delay(10)
          .reply(429, {}, { "Retry-After": first });
        nock(ROR)
          .get(SEARCH_PATH)
          .query(asked("second"))
          .delay(50)
          .reply(429, {}, { "Retry-After": second });

        const [early, late] = await Promise.all([
          service.search("first"),
          service.search("second"),
        ]);

        assertFailure(early);
        assertFailure(late);
        expect(service.pausedUntil - START).toBe(300_000);
      },
    );

    it("logs the 429 once, not again for the questions refused while paused", async () => {
      const warn = vi.spyOn(Logger.prototype, "warn");
      nock(ROR).get(SEARCH_PATH).query(true).reply(429);

      assertFailure(await service.search("first"));
      assertFailure(await service.search("second"));
      assertFailure(await service.getRecord("04qw24q55"));

      const pauses = warn.mock.calls.filter(
        ([entry]) =>
          typeof entry === "object" &&
          entry !== null &&
          (entry as { operation?: string }).operation === "pauseRor",
      );
      expect(pauses).toHaveLength(1);
      expect(pauses[0]?.[0]).toMatchObject({ pauseMs: 60_000 });
    });

    it("does not let a 5xx on one search stop a different one", async () => {
      nock(ROR)
        .get(SEARCH_PATH)
        .query((query) => (query as { query?: string }).query?.startsWith("broken") ?? false)
        .reply(502);
      nock(ROR)
        .get(SEARCH_PATH)
        .query(true)
        .reply(200, { items: [record()] });

      assertFailure(await service.search("broken"));
      const other = await service.search("wageningen");

      assertSuccess(other);
      expect(service.pausedUntil).toBe(0);
    });
  });

  describe("its own store", () => {
    /** The keys a store holds, with Keyv's namespace taken off. */
    function keysOf(cache: Cache): string[] {
      const store = cache.stores[0]?.store as { keys(): Iterable<string> };
      return [...store.keys()].map((key) => key.replace(/^keyv:/, ""));
    }

    it("keeps ROR's entries out of the shared cache", async () => {
      nock(ROR)
        .get(SEARCH_PATH)
        .query(true)
        .reply(200, { items: [record()] });

      assertSuccess(await service.search("wageningen"));

      const shared = keysOf(testApp.module.get<Cache>(CACHE_MANAGER));
      const own = keysOf(testApp.module.get<Cache>(ROR_CACHE));
      expect(shared.filter((key) => key.startsWith("ror-"))).toEqual([]);
      expect(own).toEqual(
        expect.arrayContaining(["ror-search:wageningen", "ror-record:04qw24q55"]),
      );
    });

    it("stays within twice its bound and leaves the shared cache's entries alone", async () => {
      const shared = testApp.module.get<Cache>(CACHE_MANAGER);
      await shared.set("not-ror:probe", "kept", 60_000);
      let call = 0;
      nock(ROR)
        .get(SEARCH_PATH)
        .query(true)
        .times(100)
        .reply(() => {
          call += 1;
          return [
            200,
            {
              items: Array.from({ length: 10 }, (_, index) =>
                record({
                  id: `https://ror.org/0${String(call).padStart(4, "0")}${index}x${index}`,
                }),
              ),
            },
          ];
        });

      for (let i = 0; i < 100; i++) {
        assertSuccess(await service.search(`question ${i}`));
      }

      expect(keysOf(testApp.module.get<Cache>(ROR_CACHE)).length).toBeLessThanOrEqual(
        ROR_CACHE_MAX_SIZE * 2,
      );
      expect(await shared.get("not-ror:probe")).toBe("kept");
    });
  });
});
