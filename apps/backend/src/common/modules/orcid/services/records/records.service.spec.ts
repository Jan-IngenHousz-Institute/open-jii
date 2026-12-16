import { Logger } from "@nestjs/common";
import nock from "nock";

import { TestHarness } from "../../../../../test/test-harness";
import { assertFailure, assertSuccess } from "../../../../utils/fp-utils";
import { ORCID_BASES, OrcidRecordsService } from "./records.service";

const API = "https://pub.orcid.org";
const TOKEN_HOST = "https://orcid.org";
const ID = "0000-0002-1825-0097";
const PERSON = `/v3.0/${ID}/person`;
const EMPLOYMENTS = `/v3.0/${ID}/employments`;
const CLIENT = { clientId: "APP-TESTCLIENT", clientSecret: "test-client-secret-value" };

// ORCID's answers carry every key of their section, null or empty when the record has nothing.
const emptyPerson = {
  name: null,
  biography: null,
  "researcher-urls": { "researcher-url": [] },
  addresses: { address: [] },
  keywords: { keyword: [] },
  "external-identifiers": { "external-identifier": [] },
  path: `/${ID}/person`,
};
const person = {
  ...emptyPerson,
  name: { "given-names": { value: "Josiah" }, "family-name": { value: "Carberry" } },
};
const employments = { "affiliation-group": [], path: `/${ID}/employments` };
// What the service hands on: the keys the mapping reads, without ORCID's own `path`.
const handedOn = {
  person: Object.fromEntries(Object.entries(person).filter(([key]) => key !== "path")),
  employments: { "affiliation-group": [] },
};

function tokenReplies(...tokens: string[]) {
  const asked: Record<string, string>[] = [];
  let index = 0;
  nock(TOKEN_HOST)
    .post("/oauth/token", (body: Record<string, string>) => {
      asked.push(body);
      return true;
    })
    .times(tokens.length)
    .reply(() => [
      200,
      { access_token: tokens[index++], token_type: "bearer", scope: "/read-public" },
    ]);
  return asked;
}

describe("OrcidRecordsService", () => {
  const testApp = TestHarness.App;
  let service: OrcidRecordsService;

  beforeAll(async () => {
    await testApp.setup();
  });

  beforeEach(async () => {
    await testApp.beforeEach();
    service = testApp.module.get(OrcidRecordsService);
    service.bases = ORCID_BASES.production;
    service.client = null;
    service.forgetToken();
    service.pausedUntil = 0;
    nock.cleanAll();
  });

  afterEach(() => {
    service.client = null;
    service.forgetToken();
    service.requestTimeoutMs = 5000;
    service.now = () => Date.now();
    service.pausedUntil = 0;
    nock.cleanAll();
    testApp.afterEach();
  });

  afterAll(async () => {
    await testApp.teardown();
  });

  it("reads both sections without a token when no client is configured", async () => {
    const seen: Record<string, string | string[] | undefined>[] = [];
    nock(API)
      .get(PERSON)
      .reply(function () {
        seen.push(this.req.headers);
        return [200, person];
      });
    nock(API)
      .get(EMPLOYMENTS)
      .reply(function () {
        seen.push(this.req.headers);
        return [200, employments];
      });

    const result = await service.read(ID);

    assertSuccess(result);
    expect(result.value).toEqual(handedOn);
    expect(seen).toHaveLength(2);
    for (const headers of seen) {
      expect(headers.authorization).toBeUndefined();
      expect(headers.accept).toBe("application/json");
      expect(headers["user-agent"]).toBe("openJII");
    }
  });

  it("answers a record with nothing public as it came", async () => {
    nock(API)
      .get(PERSON)
      .reply(200, { ...emptyPerson, biography: null, addresses: null });
    nock(API).get(EMPLOYMENTS).reply(200, { "affiliation-group": [], path: null });

    const result = await service.read(ID);

    assertSuccess(result);
    expect(result.value.employments).toEqual({ "affiliation-group": [] });
    expect(result.value.person.name).toBeNull();
  });

  it("asks for a read-public token once and sends it on every read", async () => {
    service.client = CLIENT;
    const asked = tokenReplies("token-one");
    const authorizations: unknown[] = [];
    nock(API)
      .get(/\/v3\.0\/.*/)
      .times(4)
      .reply(function (path) {
        authorizations.push(this.req.headers.authorization);
        return [200, path.endsWith("/person") ? person : employments];
      });

    assertSuccess(await service.read(ID));
    assertSuccess(await service.read(ID));

    expect(asked).toEqual([
      {
        client_id: CLIENT.clientId,
        client_secret: CLIENT.clientSecret,
        grant_type: "client_credentials",
        scope: "/read-public",
      },
    ]);
    expect(authorizations).toEqual(Array(4).fill("Bearer token-one"));
  });

  it("shares one token request between two reads that start together", async () => {
    service.client = CLIENT;
    const asked = tokenReplies("token-one");
    nock(API)
      .get(/\/v3\.0\/.*/)
      .times(4)
      .reply((path) => [200, path.endsWith("/person") ? person : employments]);

    const [first, second] = await Promise.all([service.read(ID), service.read(ID)]);

    assertSuccess(first);
    assertSuccess(second);
    expect(asked).toHaveLength(1);
  });

  it("drops a refused token, asks for a new one and reads once more", async () => {
    service.client = CLIENT;
    const asked = tokenReplies("token-one", "token-two");
    nock(API).get(PERSON).matchHeader("authorization", "Bearer token-one").reply(401);
    nock(API).get(PERSON).matchHeader("authorization", "Bearer token-two").reply(200, person);
    nock(API)
      .get(EMPLOYMENTS)
      .matchHeader("authorization", "Bearer token-one")
      .reply(200, employments);

    const result = await service.read(ID);

    assertSuccess(result);
    expect(result.value).toEqual(handedOn);
    expect(asked).toHaveLength(2);
    expect(nock.pendingMocks()).toEqual([]);
  });

  it("reads once without a token when the new token is refused too", async () => {
    service.client = CLIENT;
    tokenReplies("token-one", "token-two");
    for (const [path, body] of [
      [PERSON, person],
      [EMPLOYMENTS, employments],
    ] as const) {
      nock(API)
        .get(path)
        .matchHeader("authorization", /^Bearer /)
        .times(2)
        .reply(401);
      nock(API)
        .get(path)
        .reply(function () {
          return this.req.headers.authorization ? [401, {}] : [200, body];
        });
    }

    const result = await service.read(ID);

    assertSuccess(result);
    expect(result.value).toEqual(handedOn);
    expect(nock.pendingMocks()).toEqual([]);
  });

  describe("when ORCID will not issue a token", () => {
    const START = Date.UTC(2026, 11, 15, 12, 0, 0);
    let clock = START;

    beforeEach(() => {
      clock = START;
      service.now = () => clock;
      service.client = CLIENT;
    });

    /** Answers both sections and records whether each read carried a token. */
    function anonymousReads(times = 1) {
      const authorizations: unknown[] = [];
      nock(API)
        .get(/\/v3\.0\/.*/)
        .times(2 * times)
        .reply(function (path) {
          authorizations.push(this.req.headers.authorization);
          return [200, path.endsWith("/person") ? person : employments];
        });
      return authorizations;
    }

    it.each([400, 401])(
      "reads without a token after a %s from the token request, and warns once",
      async (status) => {
        const warn = vi.spyOn(Logger.prototype, "warn");
        nock(TOKEN_HOST).post("/oauth/token").reply(status, { error: "invalid_client" });
        const authorizations = anonymousReads();

        const result = await service.read(ID);

        assertSuccess(result);
        expect(authorizations).toEqual([undefined, undefined]);
        const warnings = warn.mock.calls.filter(
          ([entry]) => (entry as { operation?: string }).operation === "orcidToken",
        );
        expect(warnings).toHaveLength(1);
        expect(warnings[0]?.[0]).toMatchObject({ orcidStatus: status, error: "ERR_BAD_REQUEST" });
      },
    );

    it("follows no redirect from the token request, and reads without a token", async () => {
      const elsewhere = nock("https://elsewhere.example.org").post(/.*/).reply(200, {
        access_token: "token-elsewhere",
      });
      nock(TOKEN_HOST)
        .post("/oauth/token")
        .reply(307, "", { Location: "https://elsewhere.example.org/collect" });
      const authorizations = anonymousReads();

      const result = await service.read(ID);

      assertSuccess(result);
      expect(elsewhere.isDone()).toBe(false);
      expect(authorizations).toEqual([undefined, undefined]);
    });

    it("asks again only after ten minutes", async () => {
      let asked = 0;
      nock(TOKEN_HOST)
        .post("/oauth/token")
        .times(2)
        .reply(() => {
          asked += 1;
          return asked === 1 ? [401, {}] : [200, { access_token: "token-later" }];
        });
      const first = anonymousReads(2);
      assertSuccess(await service.read(ID));

      clock = START + 9 * 60 * 1000;
      assertSuccess(await service.read(ID));
      expect(asked).toBe(1);
      expect(first).toEqual([undefined, undefined, undefined, undefined]);

      clock = START + 10 * 60 * 1000 + 1;
      const later = anonymousReads();
      assertSuccess(await service.read(ID));
      expect(asked).toBe(2);
      expect(later).toEqual(["Bearer token-later", "Bearer token-later"]);
    });

    it("reads without a token for ten minutes after a token refused twice", async () => {
      let asked = 0;
      nock(TOKEN_HOST)
        .post("/oauth/token")
        .times(3)
        .reply(() => {
          asked += 1;
          return [200, { access_token: `token-${asked}` }];
        });
      nock(API)
        .get(/\/v3\.0\/.*/)
        .times(8)
        .reply(function (path) {
          if (this.req.headers.authorization) return [401, {}];
          return [200, path.endsWith("/person") ? person : employments];
        });

      assertSuccess(await service.read(ID));
      assertSuccess(await service.read(ID));

      expect(asked).toBe(2);
    });
  });

  it.each([
    ["404, an iD ORCID does not know", 404, { "response-code": 404, "error-code": 9016 }],
    ["409, a locked record", 409, { "response-code": 409 }],
    ["500", 500, {}],
    ["503", 503, {}],
  ])("answers unavailable on %s and logs ORCID's status", async (_, status, body) => {
    const error = vi.spyOn(Logger.prototype, "error");
    nock(API).get(PERSON).reply(status, body);
    nock(API).get(EMPLOYMENTS).reply(200, employments);

    const result = await service.read(ID);

    assertFailure(result);
    expect(result.error.statusCode).toBe(503);
    expect(result.error.code).toBe("ORCID_UNAVAILABLE");
    expect(error).toHaveBeenCalledWith(
      expect.objectContaining({ msg: "ORCID record read failed", orcidStatus: status }),
    );
  });

  it("answers unavailable on a network error", async () => {
    nock(API).get(PERSON).replyWithError("socket hang up");
    nock(API).get(EMPLOYMENTS).reply(200, employments);

    const result = await service.read(ID);

    assertFailure(result);
    expect(result.error.code).toBe("ORCID_UNAVAILABLE");
  });

  describe("a request that runs past its time limit", () => {
    const LATE_MS = 500;
    const spyOnWarn = () => vi.spyOn(Logger.prototype, "warn");
    let sent: string[];
    let warn: ReturnType<typeof spyOnWarn>;

    beforeEach(() => {
      service.requestTimeoutMs = 50;
      sent = [];
      warn = spyOnWarn();
    });

    /** Queues one reply to a section, recording each request that reaches it. */
    function answer(path: string, status: number, body: object, late = false) {
      const interceptor = nock(API).get(path);
      (late ? interceptor.delay(LATE_MS) : interceptor).reply(function () {
        sent.push(path.endsWith("/person") ? "person" : "employments");
        return [status, body];
      });
    }

    function retryWarnings() {
      return warn.mock.calls
        .map(([entry]) => entry as { operation?: string; section?: string })
        .filter((entry) => entry.operation === "readOrcid" && entry.section !== undefined);
    }

    it("is sent once more, and the read succeeds when the second answers", async () => {
      answer(PERSON, 200, person, true);
      answer(PERSON, 200, person);
      answer(EMPLOYMENTS, 200, employments);

      const result = await service.read(ID);

      assertSuccess(result);
      expect(result.value).toEqual(handedOn);
      expect(sent.filter((section) => section === "person")).toHaveLength(2);
      expect(sent.filter((section) => section === "employments")).toHaveLength(1);
      expect(retryWarnings()).toEqual([
        {
          msg: "ORCID read timed out, trying once more",
          operation: "readOrcid",
          section: "person",
          error: "ECONNABORTED",
        },
      ]);
    });

    it("answers unavailable when the second times out too, with no third", async () => {
      answer(PERSON, 200, person, true);
      answer(PERSON, 200, person, true);
      answer(PERSON, 200, person);
      answer(EMPLOYMENTS, 200, employments);

      const result = await service.read(ID);

      assertFailure(result);
      expect(result.error.statusCode).toBe(503);
      expect(result.error.code).toBe("ORCID_UNAVAILABLE");
      expect(sent.filter((section) => section === "person")).toHaveLength(2);
    });

    it.each([500, 404, 429])("is the only kind sent again, not a %s", async (status) => {
      answer(PERSON, status, {});
      answer(PERSON, 200, person);
      answer(EMPLOYMENTS, 200, employments);

      const result = await service.read(ID);

      assertFailure(result);
      expect(sent.filter((section) => section === "person")).toHaveLength(1);
      expect(retryWarnings()).toEqual([]);
    });

    it("keeps its token, and a 401 on the second still leads to a new token", async () => {
      service.client = CLIENT;
      const asked = tokenReplies("token-one", "token-two");
      const authorizations: unknown[] = [];
      const personReply = (late: boolean, status: number, token: string) => {
        const interceptor = nock(API).get(PERSON).matchHeader("authorization", `Bearer ${token}`);
        (late ? interceptor.delay(LATE_MS) : interceptor).reply(function () {
          authorizations.push(this.req.headers.authorization);
          return [status, status === 200 ? person : {}];
        });
      };
      personReply(true, 200, "token-one");
      personReply(false, 401, "token-one");
      personReply(false, 200, "token-two");
      nock(API)
        .get(EMPLOYMENTS)
        .matchHeader("authorization", "Bearer token-one")
        .reply(200, employments);

      const result = await service.read(ID);

      assertSuccess(result);
      expect(result.value).toEqual(handedOn);
      expect(asked).toHaveLength(2);
      expect(authorizations).toEqual(["Bearer token-one", "Bearer token-one", "Bearer token-two"]);
      expect(nock.pendingMocks()).toEqual([]);
    });
  });

  describe("an answer in an unexpected shape", () => {
    it.each<[string, (reply: nock.Interceptor) => nock.Scope]>([
      ["an HTML page", (reply) => reply.reply(200, "<html><body>Maintenance</body></html>")],
      ["null", (reply) => reply.reply(200, "null", { "Content-Type": "application/json" })],
      [
        "a malformed list",
        (reply) =>
          reply.reply(200, { ...emptyPerson, "researcher-urls": { "researcher-url": [null] } }),
      ],
      [
        "a value of the wrong type",
        (reply) => reply.reply(200, { ...emptyPerson, name: { "given-names": { value: 42 } } }),
      ],
      ["a JSON error object", (reply) => reply.reply(200, { error: "maintenance" })],
      [
        "a section missing one of its keys",
        (reply) => reply.reply(200, { ...emptyPerson, keywords: undefined }),
      ],
    ])("answers unavailable for %s, naming only the section", async (_, answerWith) => {
      const error = vi.spyOn(Logger.prototype, "error");
      answerWith(nock(API).get(PERSON));
      nock(API).get(EMPLOYMENTS).reply(200, employments);

      const result = await service.read(ID);

      assertFailure(result);
      expect(result.error.code).toBe("ORCID_UNAVAILABLE");
      expect(error).toHaveBeenCalledWith({
        msg: "ORCID answered a record section in an unexpected shape",
        operation: "readOrcid",
        section: "person",
      });
    });

    it.each([
      [
        "a malformed list",
        { "affiliation-group": [{ summaries: [{ "employment-summary": "x" }] }] },
      ],
      ["a JSON error object", { error: "maintenance" }],
    ])("answers unavailable for %s in place of the employments", async (_, body) => {
      const error = vi.spyOn(Logger.prototype, "error");
      nock(API).get(PERSON).reply(200, person);
      nock(API).get(EMPLOYMENTS).reply(200, body);

      const result = await service.read(ID);

      assertFailure(result);
      expect(result.error.code).toBe("ORCID_UNAVAILABLE");
      expect(error).toHaveBeenCalledWith(expect.objectContaining({ section: "employments" }));
    });

    it("lets through keys it does not read", async () => {
      nock(API)
        .get(PERSON)
        .reply(200, { ...person, "last-modified-date": { value: 1 } });
      nock(API)
        .get(EMPLOYMENTS)
        .reply(200, { ...employments, "last-modified-date": null });

      const result = await service.read(ID);

      assertSuccess(result);
      expect(result.value.person.name).toEqual(person.name);
    });
  });

  it.each([
    "0000-0002-1825-009",
    "0000-0002-1825-009x",
    "../0000-0002-1825-0097",
    "",
    "0000000218250097",
  ])("refuses the malformed iD %j without a request", async (orcidId) => {
    const scope = nock(API).get(/.*/).reply(200, person);

    const result = await service.read(orcidId);

    assertFailure(result);
    expect(result.error.code).toBe("ORCID_UNAVAILABLE");
    expect(scope.isDone()).toBe(false);
  });

  it("reads an iD ending in X", async () => {
    nock(API).get("/v3.0/0000-0000-0000-000X/person").reply(200, person);
    nock(API).get("/v3.0/0000-0000-0000-000X/employments").reply(200, employments);

    assertSuccess(await service.read("0000-0000-0000-000X"));
  });

  describe("the pause after a 429", () => {
    const START = Date.UTC(2026, 11, 15, 12, 0, 0);
    let clock = START;

    beforeEach(() => {
      clock = START;
      service.now = () => clock;
    });

    it("sends nothing to ORCID until its Retry-After has passed", async () => {
      nock(API).get(PERSON).reply(429, {}, { "Retry-After": "120" });
      nock(API).get(EMPLOYMENTS).reply(200, employments);
      assertFailure(await service.read(ID));
      const later = { calls: 0 };
      nock(API)
        .get(/.*/)
        .times(4)
        .reply((path) => {
          later.calls += 1;
          return [200, path.endsWith("/person") ? person : employments];
        });

      clock = START + 119_000;
      const paused = await service.read(ID);

      assertFailure(paused);
      expect(paused.error.code).toBe("ORCID_UNAVAILABLE");
      expect(later.calls).toBe(0);

      clock = START + 120_001;
      assertSuccess(await service.read(ID));
      expect(later.calls).toBe(2);
    });

    it.each([
      ["no header", undefined, 60_000],
      ["Retry-After 1", "1", 30_000],
      ["Retry-After 86400", "86400", 300_000],
    ])("bounds the pause with %s", async (_, retryAfter, expected) => {
      nock(API)
        .get(PERSON)
        .reply(429, {}, retryAfter === undefined ? {} : { "Retry-After": retryAfter });
      nock(API).get(EMPLOYMENTS).reply(200, employments);

      assertFailure(await service.read(ID));

      expect(service.pausedUntil - START).toBe(expected);
    });

    it("keeps the later of two pauses that arrive together", async () => {
      nock(API).get(PERSON).reply(429, {}, { "Retry-After": "30" });
      nock(API).get(EMPLOYMENTS).delay(20).reply(429, {}, { "Retry-After": "120" });

      assertFailure(await service.read(ID));

      expect(service.pausedUntil - START).toBe(120_000);
    });

    it("keeps the later pause when the shorter one arrives last", async () => {
      nock(API).get(PERSON).delay(20).reply(429, {}, { "Retry-After": "30" });
      nock(API).get(EMPLOYMENTS).reply(429, {}, { "Retry-After": "120" });

      assertFailure(await service.read(ID));

      expect(service.pausedUntil - START).toBe(120_000);
    });

    it("pauses as the 429 arrives, so a timed-out section sends no retry into it", async () => {
      service.requestTimeoutMs = 50;
      nock(API).get(PERSON).reply(429, {}, { "Retry-After": "120" });
      nock(API).get(EMPLOYMENTS).delay(500).reply(200, employments);
      const retry = nock(API).get(EMPLOYMENTS).reply(200, employments);

      assertFailure(await service.read(ID));

      expect(retry.isDone()).toBe(false);
      expect(service.pausedUntil - START).toBe(120_000);
    });

    it("sends no new token request and no tokenless read into a pause", async () => {
      service.client = CLIENT;
      tokenReplies("token-one");
      nock(API)
        .get(PERSON)
        .matchHeader("authorization", "Bearer token-one")
        .reply(429, {}, { "Retry-After": "120" });
      nock(API)
        .get(EMPLOYMENTS)
        .matchHeader("authorization", "Bearer token-one")
        .delay(20)
        .reply(401);
      const second = nock(TOKEN_HOST)
        .post("/oauth/token")
        .reply(200, { access_token: "token-two" });
      const tokenless = nock(API).get(EMPLOYMENTS).reply(200, employments);

      assertFailure(await service.read(ID));

      expect(second.isDone()).toBe(false);
      expect(tokenless.isDone()).toBe(false);
    });

    it("pauses on a 429 from the token request", async () => {
      service.client = CLIENT;
      nock(TOKEN_HOST).post("/oauth/token").reply(429, {}, { "Retry-After": "90" });

      const result = await service.read(ID);

      assertFailure(result);
      expect(service.pausedUntil - START).toBe(90_000);
    });
  });

  it("logs neither the secret nor a token, whatever fails", async () => {
    const logged: unknown[] = [];
    for (const level of ["log", "warn", "error", "debug", "verbose"] as const) {
      vi.spyOn(Logger.prototype, level).mockImplementation((...args: unknown[]) => {
        logged.push(args);
      });
    }
    service.client = CLIENT;

    nock(TOKEN_HOST)
      .post("/oauth/token")
      .reply(401, { error: "invalid_client", error_description: "Client not found" });
    nock(API).get(/.*/).times(2).reply(500, {});
    const refused = await service.read(ID);

    service.forgetToken();
    tokenReplies("secret-token-one", "secret-token-two");
    nock(API).get(/.*/).times(6).reply(401, { error: "invalid_token" });
    const rejected = await service.read(ID);

    service.forgetToken();
    tokenReplies("secret-token-three");
    nock(API).get(PERSON).reply(500, {});
    nock(API).get(EMPLOYMENTS).reply(200, employments);
    const broken = await service.read(ID);

    service.forgetToken();
    service.requestTimeoutMs = 50;
    tokenReplies("secret-token-four");
    nock(API).get(PERSON).times(2).delay(500).reply(200, person);
    nock(API).get(EMPLOYMENTS).reply(200, employments);
    const late = await service.read(ID);

    assertFailure(refused);
    assertFailure(rejected);
    assertFailure(broken);
    assertFailure(late);
    expect(logged.length).toBeGreaterThanOrEqual(5);
    const everything = JSON.stringify([
      logged,
      refused.error,
      rejected.error,
      broken.error,
      late.error,
    ]);
    for (const secret of [
      CLIENT.clientSecret,
      "secret-token-one",
      "secret-token-two",
      "secret-token-three",
      "secret-token-four",
    ]) {
      expect(everything).not.toContain(secret);
    }
  });
});
