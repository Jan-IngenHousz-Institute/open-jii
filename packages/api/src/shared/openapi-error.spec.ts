import { createORPCClient, ORPCError, ResponseError } from "@orpc/client";
import type { RouterContractClient } from "@orpc/contract";
import { OpenAPILink } from "@orpc/openapi/fetch";
import { describe, expect, it } from "vitest";

import { healthContract } from "../domains/health/health.contract.ts";
import { decodeOpenAPIError, getOpenAPIError } from "./openapi-error.ts";

async function refused(body: unknown) {
  const link = new OpenAPILink(healthContract, {
    origin: "https://example.invalid",
    errorResponseBodyDecoder: decodeOpenAPIError,
    fetch: () => Promise.resolve(Response.json(body, { status: 409 })),
  });
  const client: RouterContractClient<typeof healthContract> = createORPCClient(link);
  return client.getTime().catch((error: unknown) => getOpenAPIError(error));
}

describe("OpenAPI error compatibility", () => {
  const envelope = {
    defined: false,
    code: "CONFLICT",
    message: "Changed",
    data: { code: "STALE" },
  };

  it.each([envelope, { ...envelope, status: 409 }])(
    "preserves the application code and HTTP status for %o",
    async (body) => {
      const error = await refused(body);
      expect(error).toBeInstanceOf(ORPCError);
      expect(error).toMatchObject({ ...envelope, status: 409 });
    },
  );

  it.each([{ ...envelope, status: 403 }, { message: "Conflict" }])(
    "uses the HTTP status for unrecognized bodies",
    async (body) => {
      const error = await refused(body);
      expect(error).toBeInstanceOf(ResponseError);
      expect(error).toMatchObject({ status: 409, response: { body } });
    },
  );

  it("does not mistake unrelated failures for HTTP responses", () => {
    expect(getOpenAPIError({ status: 409 })).toBeUndefined();
    expect(getOpenAPIError(new TypeError("Network error"))).toBeUndefined();
  });
});
