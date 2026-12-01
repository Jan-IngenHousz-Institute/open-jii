import { describe, it, expect } from "vitest";

import {
  zSensorFamily,
  zProtocol,
  zProtocolList,
  zProtocolFilterQuery,
  zProtocolIdPathParam,
  zCreateProtocolRequestBody,
  zUpdateProtocolRequestBody,
  zProtocolErrorResponse,
} from "./protocol.schema.ts";

// Reusable fixtures
const uuidA = "11111111-1111-1111-1111-111111111111";
const uuidB = "22222222-2222-2222-2222-222222222222";
const iso = "2024-01-15T10:00:00Z";
const iso2 = "2024-01-15T12:00:00Z";

describe("Protocol Schema", () => {
  describe("zSensorFamily", () => {
    it("accepts valid enum values", () => {
      expect(zSensorFamily.parse("multispeq")).toBe("multispeq");
      expect(zSensorFamily.parse("ambyte")).toBe("ambyte");
      expect(zSensorFamily.parse("generic")).toBe("generic");
    });

    it("rejects invalid enum values", () => {
      expect(() => zSensorFamily.parse("unknown")).toThrow();
    });
  });

  describe("zProtocol & zProtocolList", () => {
    const validCodeArray = [{ step: 1 }, { nested: { x: 42 } }];

    it("valid protocol parses", () => {
      const p = {
        id: uuidA,
        name: "Fv/FM Baseline",
        organizationId: null,
        visibility: "public",
        description: "Dark adaptation",
        code: validCodeArray,
        family: "multispeq",
        sortOrder: 1,
        createdBy: uuidB,
        createdByName: "Alice",
        createdAt: iso,
        updatedAt: iso2,
      };
      expect(zProtocol.parse(p)).toEqual(p);
    });

    it("createdByName is optional", () => {
      const p = {
        id: uuidA,
        name: "Ambient Light",
        organizationId: null,
        visibility: "public",
        description: null,
        code: validCodeArray,
        family: "multispeq",
        sortOrder: 2,
        createdBy: uuidB,
        createdAt: iso,
        updatedAt: iso2,
      };
      expect(zProtocol.parse(p)).toEqual(p);
    });

    it("rejects invalid datetime", () => {
      const bad = {
        id: uuidA,
        name: "Bad Time",
        description: null,
        code: validCodeArray,
        family: "multispeq",
        createdBy: uuidB,
        createdAt: "not-a-date",
        updatedAt: iso2,
      } as unknown;
      expect(() => zProtocol.parse(bad)).toThrow();
    });

    it("accepts non-array code", () => {
      // Protocol shape is device-defined: any JSON document is valid.
      const p = {
        id: uuidA,
        name: "Not Array",
        organizationId: null,
        visibility: "public",
        description: null,
        code: { step: 1 },
        family: "multispeq",
        sortOrder: 1,
        createdBy: uuidB,
        createdAt: iso,
        updatedAt: iso2,
      };
      expect(zProtocol.parse(p)).toEqual(p);
    });

    it("accepts mixed JSON arrays in code", () => {
      const p = {
        id: uuidA,
        name: "Mixed",
        organizationId: null,
        visibility: "public",
        description: null,
        code: [{ ok: true }, "nope"],
        family: "multispeq",
        sortOrder: 1,
        createdBy: uuidB,
        createdAt: iso,
        updatedAt: iso2,
      };
      expect(zProtocol.parse(p)).toEqual(p);
    });

    it("zProtocolList accepts array of valid protocols", () => {
      const p1 = {
        id: uuidA,
        name: "P1",
        organizationId: null,
        visibility: "public",
        description: null,
        code: validCodeArray,
        family: "multispeq",
        sortOrder: 1,
        createdBy: uuidB,
        createdAt: iso,
        updatedAt: iso2,
      };
      const p2 = {
        ...p1,
        id: "33333333-3333-3333-3333-333333333333",
        name: "P2",
        sortOrder: 2,
        family: "multispeq" as const,
      };
      expect(zProtocolList.parse([p1, p2])).toEqual([p1, p2]);
    });

    it("zProtocolList does not recursively validate code documents", () => {
      const p = {
        id: uuidA,
        name: "List Row",
        organizationId: null,
        visibility: "public",
        description: null,
        code: undefined,
        family: "multispeq",
        sortOrder: 1,
        createdBy: uuidB,
        createdAt: iso,
        updatedAt: iso2,
      };

      expect(zProtocolList.parse([p])).toEqual([p]);
      expect(() => zProtocol.parse(p)).toThrow();
    });
  });

  describe("zProtocolFilterQuery", () => {
    it("parses empty object", () => {
      expect(zProtocolFilterQuery.parse({})).toEqual({});
    });

    it("accepts search string", () => {
      const q = { search: "fvfm" };
      expect(zProtocolFilterQuery.parse(q)).toEqual(q);
    });

    it("rejects non-string search", () => {
      expect(() => zProtocolFilterQuery.parse({ search: 123 })).toThrow();
    });

    it("accepts one or two allowed sort fields", () => {
      const sort = [
        { field: "macros", direction: "desc" },
        { field: "name", direction: "asc" },
      ];
      expect(zProtocolFilterQuery.parse({ sort }).sort).toEqual(sort);
    });

    it("rejects duplicate, unsupported, and third sort fields", () => {
      expect(
        zProtocolFilterQuery.safeParse({
          sort: [
            { field: "name", direction: "asc" },
            { field: "name", direction: "desc" },
          ],
        }).success,
      ).toBe(false);
      expect(
        zProtocolFilterQuery.safeParse({ sort: [{ field: "activity", direction: "asc" }] }).success,
      ).toBe(true);
      expect(
        zProtocolFilterQuery.safeParse({ sort: [{ field: "invalid", direction: "asc" }] }).success,
      ).toBe(false);
      expect(
        zProtocolFilterQuery.safeParse({
          sort: [
            { field: "name", direction: "asc" },
            { field: "family", direction: "asc" },
            { field: "updated", direction: "asc" },
          ],
        }).success,
      ).toBe(false);
    });
    it("turns one family or visibility into a list and keeps a list of them", () => {
      expect(zProtocolFilterQuery.parse({ family: "ambyte" }).family).toEqual(["ambyte"]);
      expect(
        zProtocolFilterQuery.parse({ family: ["ambyte", "multispeq", "ambyte"] }).family,
      ).toEqual(["ambyte", "multispeq"]);
      expect(zProtocolFilterQuery.parse({ visibility: "private" }).visibility).toEqual(["private"]);
      expect(
        zProtocolFilterQuery.parse({ visibility: ["public", "private", "public"] }).visibility,
      ).toEqual(["public", "private"]);
    });

    it("rejects the mobile family and an unknown visibility, and leaves both filters optional", () => {
      expect(zProtocolFilterQuery.safeParse({ family: "mobile" }).success).toBe(false);
      expect(zProtocolFilterQuery.safeParse({ visibility: "hidden" }).success).toBe(false);
      const parsed = zProtocolFilterQuery.parse({});
      expect(parsed.family).toBeUndefined();
      expect(parsed.visibility).toBeUndefined();
    });
  });

  describe("zProtocolIdPathParam", () => {
    it("valid id", () => {
      const p = { id: uuidA };
      expect(zProtocolIdPathParam.parse(p)).toEqual(p);
    });

    it("rejects invalid uuid", () => {
      expect(() => zProtocolIdPathParam.parse({ id: "not-uuid" })).toThrow();
    });
  });

  describe("zCreateProtocolRequestBody", () => {
    const codeArr = [{ step: "init" }];

    it("rejects the mobile family: phones never carry authored protocols", () => {
      const b = { name: "My Protocol", code: codeArr, family: "mobile" };
      expect(zCreateProtocolRequestBody.safeParse(b).success).toBe(false);
    });

    it("minimal valid body", () => {
      const b = {
        name: "My Protocol",
        code: codeArr,
        family: "multispeq",
      };
      expect(zCreateProtocolRequestBody.parse(b)).toEqual({
        ...b,
        // description is optional (omitted)
      });
    });

    it("full valid body", () => {
      const b = {
        name: "  Ambient Protocol  ",
        description: "Trimmed name allowed; not auto-trimmed in output",
        code: [{ a: 1 }, { b: 2 }],
        family: "multispeq",
      };
      const parsed = zCreateProtocolRequestBody.parse(b);
      // `trim()` in zod is applied for validation; output preserves the trimmed version
      expect(parsed.name).toBe("Ambient Protocol");
      expect(parsed.description).toBe("Trimmed name allowed; not auto-trimmed in output");
      expect(parsed.family).toBe("multispeq");
      expect(parsed.code).toEqual([{ a: 1 }, { b: 2 }]);
    });

    it("rejects empty/whitespace name", () => {
      expect(() =>
        zCreateProtocolRequestBody.parse({ name: "   ", code: [], family: "multispeq" }),
      ).toThrow();
    });

    it("accepts any JSON document as code", () => {
      // Protocol shape is device-defined: arrays for MultispeQ, anything else
      // for other families. Non-JSON values (undefined) are still rejected.
      const obj = { name: "X", code: { step: 1 }, family: "multispeq" };
      expect(zCreateProtocolRequestBody.parse(obj)).toEqual(obj);
      expect(() => zCreateProtocolRequestBody.parse({ name: "X", family: "multispeq" })).toThrow();
    });

    it("accepts a string code at schema level", () => {
      // Strings are valid protocol code documents end-to-end. The jsonb shape
      // regression is guarded separately by jsonb_typeof integration tests.
      const str = { name: "X", code: '[{"step":1}]', family: "multispeq" };
      expect(zCreateProtocolRequestBody.parse(str)).toEqual(str);
    });

    it("rejects invalid family", () => {
      const bad = { name: "X", code: [], family: "weird" };
      expect(() => zCreateProtocolRequestBody.parse(bad)).toThrow();
    });
  });

  describe("zUpdateProtocolRequestBody", () => {
    it("allows partial updates", () => {
      const b = { description: "New desc" };
      expect(zUpdateProtocolRequestBody.parse(b)).toEqual(b);
    });

    it("trims name when provided", () => {
      const b = { name: "  New Name  " };
      const parsed = zUpdateProtocolRequestBody.parse(b);
      expect(parsed.name).toBe("New Name");
    });

    it("rejects empty trimmed name", () => {
      expect(() => zUpdateProtocolRequestBody.parse({ name: "   " })).toThrow();
    });

    it("accepts code array & family together", () => {
      const b = {
        code: [{ step: 1 }, { step: 2 }],
        family: "multispeq" as const,
      };
      expect(zUpdateProtocolRequestBody.parse(b)).toEqual(b);
    });

    it("accepts non-array code", () => {
      const b = { code: { protocol_json: [{ step: 1 }] } };
      expect(zUpdateProtocolRequestBody.parse(b)).toEqual(b);
    });

    it("rejects invalid family", () => {
      expect(() => zUpdateProtocolRequestBody.parse({ family: "nope" })).toThrow();
    });
  });

  describe("zProtocolErrorResponse", () => {
    it("valid error response", () => {
      const err = { message: "Bad Request", statusCode: 400 };
      expect(zProtocolErrorResponse.parse(err)).toEqual(err);
    });

    it("rejects missing fields", () => {
      expect(() => zProtocolErrorResponse.parse({ message: "x" })).toThrow();
      expect(() => zProtocolErrorResponse.parse({ statusCode: 500 })).toThrow();
    });
  });
});
