import { Logger } from "@nestjs/common";
import { describe, expect, it, beforeEach, vi } from "vitest";

import { WellKnownColumnTypes } from "@repo/api/domains/experiment/data/experiment-data.schema";

import { ContributorAnonymizerService } from "./contributor-anonymizer.service";

describe("ContributorAnonymizerService", () => {
  let service: ContributorAnonymizerService;

  beforeEach(() => {
    service = new ContributorAnonymizerService();
  });

  describe("pseudonymFor", () => {
    it("produces a stable label for the same (experimentId, userId) pair", () => {
      const a = service.pseudonymFor("exp-1", "user-1");
      const b = service.pseudonymFor("exp-1", "user-1");
      expect(a).toBe(b);
      expect(a).toMatch(/^Contributor-[0-9A-F]{6}$/);
    });

    it("yields different labels for different users in the same experiment", () => {
      expect(service.pseudonymFor("exp-1", "user-1")).not.toBe(
        service.pseudonymFor("exp-1", "user-2"),
      );
    });

    it("yields different labels for the same user across experiments", () => {
      expect(service.pseudonymFor("exp-1", "user-1")).not.toBe(
        service.pseudonymFor("exp-2", "user-1"),
      );
    });

    // The warehouse, store and export specs pin the same pair, and published exports carry it.
    it("gives the pinned pair the pseudonym every other implementation gives it", () => {
      expect(
        service.pseudonymFor(
          "5f3c1b9e-2a47-4d6b-9e1f-7a8c0d2b4e61",
          "0b5c5c9e-5f7a-4d0e-9a51-6b0e3c3a1f01",
        ),
      ).toBe("Contributor-AC2F1B");
    });
  });

  describe("anonymizeRows", () => {
    const contributorColumn = {
      name: "contributor",
      type_text: WellKnownColumnTypes.CONTRIBUTOR,
    };
    const valueColumn = { name: "value", type_text: "DOUBLE" };

    it("passes rows through untouched when the flag is off", () => {
      const rows = [
        {
          contributor: JSON.stringify({ id: "u1", name: "Alice", avatar: "https://a" }),
          value: "42",
        },
      ];
      const out = service.anonymizeRows(rows, [contributorColumn, valueColumn], {
        id: "exp-1",
        anonymizeContributors: false,
      });
      expect(out).toBe(rows);
    });

    it("passes rows through untouched when the table has no CONTRIBUTOR columns", () => {
      const rows = [{ value: "42" }];
      const out = service.anonymizeRows(rows, [valueColumn], {
        id: "exp-1",
        anonymizeContributors: true,
      });
      expect(out).toBe(rows);
    });

    it("rewrites CONTRIBUTOR cells when the flag is on", () => {
      const rows = [
        {
          contributor: JSON.stringify({ id: "u1", name: "Alice", avatar: "https://a" }),
          value: "42",
        },
      ];
      const [out] = service.anonymizeRows(rows, [contributorColumn, valueColumn], {
        id: "exp-1",
        anonymizeContributors: true,
      });
      if (typeof out.contributor !== "string") throw new Error("expected serialized contributor");
      const parsed = JSON.parse(out.contributor) as {
        id: string;
        name: string;
        avatar: string | null;
      };
      expect(parsed.name).toMatch(/^Contributor-[0-9A-F]{6}$/);
      expect(parsed.id).toBe(parsed.name);
      expect(parsed.avatar).toBeNull();
      expect(out.value).toBe("42");
    });

    it("leaves null contributor cells alone", () => {
      const rows = [{ contributor: null, value: "42" }];
      const [out] = service.anonymizeRows(rows, [contributorColumn, valueColumn], {
        id: "exp-1",
        anonymizeContributors: true,
      });
      expect(out.contributor).toBeNull();
    });

    it("does not touch other STRUCT-typed columns", () => {
      const otherStruct = { name: "thing", type_text: "STRUCT<a: INT, b: INT>" };
      const rows = [
        {
          thing: JSON.stringify({ a: 1, b: 2 }),
          contributor: JSON.stringify({ id: "u1", name: "Alice", avatar: "" }),
        },
      ];
      const [out] = service.anonymizeRows(rows, [otherStruct, contributorColumn], {
        id: "exp-1",
        anonymizeContributors: true,
      });
      expect(out.thing).toBe(rows[0].thing);
      if (typeof out.contributor !== "string") throw new Error("expected serialized contributor");
      const parsed = JSON.parse(out.contributor) as { name: string };
      expect(parsed.name).not.toBe("Alice");
    });

    it("gives each later annotation's author the contributor's pseudonym, and leaves the phone's", () => {
      const annotationsColumn = {
        name: "annotations",
        type_text: WellKnownColumnTypes.ANNOTATIONS,
      };
      const platform = {
        id: "a1",
        type: "flag",
        content: { text: null, flagType: "outlier" },
        createdBy: "user-1",
        createdByName: "Ada Lovelace",
      };
      const phone = { id: "p1", type: "comment", content: { text: "From the phone" } };
      const rows = [{ annotations: JSON.stringify([phone, platform]) }];

      const out = service.anonymizeRows(rows, [annotationsColumn], {
        id: "exp-1",
        anonymizeContributors: true,
      });

      const pseudo = service.pseudonymFor("exp-1", "user-1");
      expect(JSON.parse(out[0].annotations ?? "null")).toEqual([
        phone,
        { ...platform, createdBy: pseudo, createdByName: pseudo },
      ]);
    });

    it("gives an annotations cell it cannot read no annotations, never the cell, and warns once", () => {
      const annotationsColumn = {
        name: "annotations",
        type_text: WellKnownColumnTypes.ANNOTATIONS,
      };
      const warn = vi.spyOn(Logger.prototype, "warn").mockImplementation(() => undefined);
      const rows = [
        { annotations: '[{"createdBy":"user-1"' },
        { annotations: JSON.stringify({ createdBy: "user-1" }) },
      ];

      const out = service.anonymizeRows(rows, [annotationsColumn], {
        id: "exp-1",
        anonymizeContributors: true,
      });

      expect(out).toEqual([{ annotations: "[]" }, { annotations: "[]" }]);
      expect(warn).toHaveBeenCalledTimes(1);
      expect(warn).toHaveBeenCalledWith(
        expect.objectContaining({ experimentId: "exp-1", cells: 2 }),
      );
    });

    it("pseudonymises device owners with the contributor pseudonym while preserving other fields", () => {
      const deviceColumn = { name: "device", type_text: WellKnownColumnTypes.DEVICE };
      const device = {
        id: "d1",
        serial_number: "serial",
        owner: "u1",
        status: "active",
        device_type: "sensor",
      };
      const rows = [
        {
          device: JSON.stringify(device),
          contributor: JSON.stringify({ id: "u1", name: "Alice", avatar: null }),
        },
        { device: JSON.stringify({ ...device, owner: null }), contributor: null },
      ];
      const experiment = { id: "exp-1", anonymizeContributors: true };
      const out = service.anonymizeRows(rows, [deviceColumn, contributorColumn], experiment);
      const contributor = JSON.parse(out[0].contributor ?? "") as { id: string };
      expect(JSON.parse(out[0].device ?? "")).toEqual({ ...device, owner: contributor.id });
      expect(contributor.id).toBe(service.pseudonymFor("exp-1", "u1"));
      expect(JSON.parse(out[1].device ?? "")).toEqual({ ...device, owner: null });
      expect(
        service.anonymizeRows(rows, [deviceColumn], {
          ...experiment,
          anonymizeContributors: false,
        }),
      ).toBe(rows);
    });

    it("nulls unreadable device cells and warns once", () => {
      const warn = vi.spyOn(Logger.prototype, "warn").mockImplementation(() => undefined);
      const rows = [{ device: '{"owner":"u1"' }, { device: '"u1"' }, { device: '{"owner":42}' }];
      const out = service.anonymizeRows(
        rows,
        [{ name: "device", type_text: WellKnownColumnTypes.DEVICE }],
        {
          id: "exp-1",
          anonymizeContributors: true,
        },
      );
      expect(out).toEqual([{ device: null }, { device: null }, { device: null }]);
      expect(warn).toHaveBeenCalledTimes(1);
      expect(warn).toHaveBeenCalledWith(
        expect.objectContaining({ experimentId: "exp-1", cells: 3 }),
      );
    });

    it("returns a fresh array — does not mutate the caller's row objects", () => {
      const original = JSON.stringify({ id: "u1", name: "Alice", avatar: "" });
      const rows = [{ contributor: original }];
      service.anonymizeRows(rows, [contributorColumn], {
        id: "exp-1",
        anonymizeContributors: true,
      });
      expect(rows[0].contributor).toBe(original);
    });
  });

  describe("anonymizeDistinctValues", () => {
    const contributorStruct = (id: string, name: string) =>
      JSON.stringify({ id, name, avatar: "https://a" });

    it("passes values through untouched when the flag is off", () => {
      const values = [contributorStruct("u1", "Alice")];
      const out = service.anonymizeDistinctValues(values, WellKnownColumnTypes.CONTRIBUTOR, {
        id: "exp-1",
        anonymizeContributors: false,
      });
      expect(out).toBe(values);
    });

    it("passes values through untouched for a non-contributor column", () => {
      const values = ["alpha", "beta"];
      const out = service.anonymizeDistinctValues(values, "STRING", {
        id: "exp-1",
        anonymizeContributors: true,
      });
      expect(out).toBe(values);
    });

    it("pseudonymises id, name and avatar (full parity with anonymizeRows)", () => {
      const values = [contributorStruct("u1", "Alice")];
      const [out] = service.anonymizeDistinctValues(values, WellKnownColumnTypes.CONTRIBUTOR, {
        id: "exp-1",
        anonymizeContributors: true,
      });
      if (typeof out !== "string") throw new Error("expected serialized contributor");
      const parsed = JSON.parse(out) as { id: string; name: string; avatar: string | null };
      const pseudo = service.pseudonymFor("exp-1", "u1");
      // id is pseudonymised too; the data read translates it back to match raw rows.
      expect(parsed.id).toBe(pseudo);
      expect(parsed.name).toBe(pseudo);
      expect(parsed.id).not.toBe("u1");
      expect(parsed.avatar).toBeNull();
    });

    it("pseudonymises device structs but preserves plain labels", () => {
      const warn = vi.spyOn(Logger.prototype, "warn").mockImplementation(() => undefined);
      const device = {
        id: "d1",
        serial_number: "serial",
        owner: "u1",
        status: "active",
        device_type: "sensor",
      };
      const values = [
        JSON.stringify(device),
        "serial",
        '"serial"',
        ' {"owner":"u1"',
        '{"owner":42}',
      ];
      const out = service.anonymizeDistinctValues(values, WellKnownColumnTypes.DEVICE, {
        id: "exp-1",
        anonymizeContributors: true,
      });
      expect(JSON.parse(out[0] as string)).toEqual({
        ...device,
        owner: service.pseudonymFor("exp-1", "u1"),
      });
      expect(out.slice(1)).toEqual(values.slice(1, 3));
      expect(warn).toHaveBeenCalledWith(
        expect.objectContaining({ experimentId: "exp-1", cells: 2 }),
      );
    });

    it("leaves a non-string distinct value untouched", () => {
      const out = service.anonymizeDistinctValues([42], WellKnownColumnTypes.CONTRIBUTOR, {
        id: "exp-1",
        anonymizeContributors: true,
      });
      expect(out).toEqual([42]);
    });

    it("pseudonymises the platform authors in a distinct annotations cell, as a row's", () => {
      const platform = { id: "a1", type: "comment", createdBy: "user-1", createdByName: "Ada" };
      const phone = { id: "p1", type: "comment", content: { text: "From the phone" } };

      const [out] = service.anonymizeDistinctValues(
        [JSON.stringify([phone, platform])],
        WellKnownColumnTypes.ANNOTATIONS,
        { id: "exp-1", anonymizeContributors: true },
      );

      const pseudo = service.pseudonymFor("exp-1", "user-1");
      expect(typeof out === "string" ? JSON.parse(out) : out).toEqual([
        phone,
        { ...platform, createdBy: pseudo, createdByName: pseudo },
      ]);
    });

    it("gives a distinct annotations cell it cannot read no annotations, and warns once", () => {
      const warn = vi.spyOn(Logger.prototype, "warn").mockImplementation(() => undefined);

      const out = service.anonymizeDistinctValues(
        ['[{"createdBy":"user-1"', '{"createdBy":"user-1"}'],
        WellKnownColumnTypes.ANNOTATIONS,
        { id: "exp-1", anonymizeContributors: true },
      );

      expect(out).toEqual(["[]", "[]"]);
      expect(warn).toHaveBeenCalledTimes(1);
    });
  });
});
