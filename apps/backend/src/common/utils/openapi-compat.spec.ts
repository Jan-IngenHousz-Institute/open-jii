import { Controller, Logger, UseInterceptors } from "@nestjs/common";
import type { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import { createORPCClient } from "@orpc/client";
import { asyncIteratorObject, oc } from "@orpc/contract";
import type { RouterContractClient } from "@orpc/contract";
import { Implement, ORPCModule } from "@orpc/nest";
import { openapi } from "@orpc/openapi";
import { OpenAPILink } from "@orpc/openapi/fetch";
import { implement, ORPCError } from "@orpc/server";
import { z } from "zod";

import { decodeOpenAPIError } from "@repo/api/shared/openapi-error";

import { AppError } from "./fp-utils";
import { legacyOpenAPI } from "./openapi-compat";
import { explicitMessageEvents } from "./openapi-stream";
import { throwOrpcError } from "./orpc-fp";

const routes = {
  compact: oc
    .meta(openapi({ method: "POST", path: "/compact/{id}" }))
    .input(z.object({ id: z.string(), message: z.string().optional() })),
  batch: oc.meta(openapi({ method: "POST", path: "/batch" })).input(z.array(z.number())),
  detailed: oc
    .meta(openapi({ method: "POST", path: "/batch/{id}", inputStructure: "detailed" }))
    .input(z.object({ params: z.object({ id: z.string() }), body: z.array(z.number()) })),
  refusal: oc
    .meta(openapi({ method: "GET", path: "/refusal/{code}" }))
    .input(z.object({ code: z.string() }))
    .errors({ stale_source: {}, idempotency_conflict: {}, rate_limited: {}, access_lost: {} }),
  events: oc
    .meta(openapi({ method: "GET", path: "/events" }))
    .output(asyncIteratorObject(z.object({ title: z.string() }))),
};

const submit = vi.fn();

@Controller()
class WireController {
  @Implement(routes.compact)
  compact() {
    return implement(routes.compact).handler(({ input }) => {
      submit(input);
      return input;
    });
  }

  @Implement(routes.batch)
  batch() {
    return implement(routes.batch).handler(({ input }) => input);
  }

  @Implement(routes.detailed)
  detailed() {
    return implement(routes.detailed).handler(({ input }) => input);
  }

  @Implement(routes.refusal)
  refuse() {
    return implement(routes.refusal).handler(({ input }) => {
      if (input.code === "upstream")
        return throwOrpcError(new AppError("Bad gateway", "UPSTREAM", 502), new Logger());
      throw new ORPCError(input.code, { message: "Refused", cause: new Error("private") });
    });
  }

  @Implement(routes.events)
  @UseInterceptors(explicitMessageEvents)
  stream() {
    return implement(routes.events).handler(async function* () {
      yield { title: "苗" };
      await Promise.resolve();
      yield { title: "🌱" };
    });
  }
}

describe("OpenAPI wire compatibility", () => {
  let app: INestApplication;
  let origin: string;
  let client: RouterContractClient<typeof routes>;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [ORPCModule.forRoot(legacyOpenAPI)],
      controllers: [WireController],
    }).compile();
    app = moduleRef.createNestApplication({ logger: false });
    await app.listen(0, "127.0.0.1");
    origin = await app.getUrl();
    client = createORPCClient(
      new OpenAPILink(routes, { origin, errorResponseBodyDecoder: decodeOpenAPIError }),
    );
  });
  afterAll(async () => {
    await app.close();
  });

  // A string passed to fetch would add text/plain instead of omitting Content-Type.
  function post(path: string, body?: string, json = true) {
    return fetch(origin + path, {
      method: "POST",
      headers: json ? { "content-type": "application/json" } : {},
      body: body === undefined ? undefined : new TextEncoder().encode(body),
    });
  }

  it.each([
    ['[{"message":"lost"}]', true],
    ["[]", false],
    ["null", false],
    ["false", false],
    ["123", false],
    ['"message"', false],
    ['{"message":', false],
  ] as const)(
    "rejects invalid compact body %s (JSON header %s) before dispatch",
    async (body, json) => {
      submit.mockClear();
      const response = await post("/compact/42", body, json);
      expect(response.status).toBe(400);
      expect(await response.json()).toMatchObject({ code: "BAD_REQUEST", status: 400 });
      expect(submit).not.toHaveBeenCalled();
    },
  );

  it.each([true, false])(
    "preserves compact fields and optional bodies (JSON header %s)",
    async (json) => {
      for (const body of [undefined, "{}", '{"message":"please"}']) {
        const response = await post("/compact/42", body, json);
        expect(response.status).toBe(200);
        expect(await response.json()).toEqual({
          id: "42",
          ...(body?.includes("message") ? { message: "please" } : {}),
        });
      }
    },
  );

  it("passes array bodies through without compact path merging", async () => {
    const batch = await post("/batch", "[1,2]");
    expect(await batch.json()).toEqual([1, 2]);
    const detailed = await post("/batch/42", "[1,2]");
    expect(await detailed.json()).toEqual({ params: { id: "42" }, body: [1, 2] });
  });

  it.each([
    ["stale_source", 409],
    ["idempotency_conflict", 409],
    ["access_lost", 403],
    ["rate_limited", 429],
    ["NOT_FOUND", 404],
    ["unknown_code", 500],
    ["upstream", 502],
  ] as const)(
    "returns the same status in HTTP, the installed client envelope and the v2 error for %s",
    async (code, status) => {
      const response = await fetch(`${origin}/refusal/${code}`);
      const body: unknown = await response.json();
      const expectedCode = code === "upstream" ? "INTERNAL_SERVER_ERROR" : code;
      expect(response.status).toBe(status);
      expect(body).toEqual({
        defined: ["stale_source", "idempotency_conflict", "rate_limited", "access_lost"].includes(
          code,
        ),
        status,
        code: expectedCode,
        message: code === "upstream" ? "Bad gateway" : "Refused",
        ...(code === "upstream" ? { data: { code: "UPSTREAM" } } : {}),
      });
      await expect(client.refusal({ code })).rejects.toMatchObject({
        code: expectedCode,
        status,
        cause: { response: { status } },
      });
    },
  );
  it("streams each explicit message once and closes", async () => {
    const text = await (await fetch(`${origin}/events`)).text();
    expect(text.match(/^event: message$/gm)).toHaveLength(2);
    const stream = await client.events();
    const events: { title: string }[] = [];
    for await (const event of stream) events.push(event);
    expect(events).toEqual([{ title: "苗" }, { title: "🌱" }]);
  });
});
