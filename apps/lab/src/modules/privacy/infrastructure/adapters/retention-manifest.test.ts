import { describe, expect, it } from "vitest";

import { parseRetentionCommand } from "../../core/models/retention.ts";
import { createRetentionManifest, parseRetentionManifest } from "./retention-manifest.server.ts";

const id = "ab25afc0-f6f3-4df4-a424-c152a2f90bcf";
const decision = {
  id: "2dbe0c64-56d7-4820-9069-40c90f600945",
  kind: "retain",
  subject: { kind: "person", id: "9f7b4c3f-9f5c-4a6f-9187-07d00d672777" },
  categories: ["contacts"],
  reason: "Custody evidence is still necessary",
  approved: true,
  approvedBy: "privacy-admin",
  approvedAt: "2026-11-13T00:00:00Z",
  reviewAt: "2027-01-01T00:00:00Z",
};
const input = {
  schemaVersion: 1,
  id,
  issuedAt: "2026-11-13T00:00:00Z",
  decisions: [decision],
};

describe("restricted retention manifests", () => {
  it("canonicalizes owner records and binds exact content to a digest", () => {
    const first = createRetentionManifest(input);
    const reordered = createRetentionManifest({
      decisions: [decision],
      issuedAt: input.issuedAt,
      id,
      schemaVersion: 1,
    });
    expect(first.canonical).toBe(reordered.canonical);
    expect(first.digest).toMatch(/^[a-f0-9]{64}$/);
    expect(parseRetentionManifest(new TextEncoder().encode(first.canonical), first.digest)).toEqual(
      first,
    );
    expect(() =>
      parseRetentionManifest(
        new TextEncoder().encode(first.canonical.replace("necessary", "unnecessary")),
        first.digest,
      ),
    ).toThrow("digest");
  });
  it("refuses unapproved, duplicate, ambiguous and oversized decision sets", () => {
    for (const changed of [
      { ...decision, approved: false },
      { ...decision, arbitrarySql: "delete" },
      { ...decision, reviewAt: undefined },
    ])
      expect(() => createRetentionManifest({ ...input, decisions: [changed] })).toThrow();
    expect(() => createRetentionManifest({ ...input, decisions: [decision, decision] })).toThrow();
    expect(() =>
      createRetentionManifest({
        ...input,
        decisions: Array.from({ length: 26 }, (_, i) => ({
          ...decision,
          id: `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`,
        })),
      }),
    ).toThrow();
    expect(() => parseRetentionManifest(new Uint8Array(256 * 1024 + 1))).toThrow("limit");
  });
  it("rejects noncanonical and duplicate-key JSON before any recording", () => {
    const first = createRetentionManifest(input);
    expect(() =>
      parseRetentionManifest(new TextEncoder().encode(`\ufeff${first.canonical}`)),
    ).toThrow();
    expect(() =>
      parseRetentionManifest(new TextEncoder().encode(JSON.stringify(input, null, 2))),
    ).toThrow("canonical");
    expect(() =>
      parseRetentionManifest(
        new TextEncoder().encode(
          first.canonical.replace('"schemaVersion":1', '"schemaVersion":2,"schemaVersion":1'),
        ),
      ),
    ).toThrow("canonical");
  });
  it("requires expected preview binding for retention execution", () => {
    expect(parseRetentionCommand(["retention", id, "privacy-admin"])).toMatchObject({
      operation: "retention",
      execute: false,
      decisionSetId: id,
    });
    expect(() => parseRetentionCommand(["retention", id, "privacy-admin", "--execute"])).toThrow();
    expect(
      parseRetentionCommand([
        "retention",
        id,
        "privacy-admin",
        "1",
        "opaque.version",
        "a".repeat(64),
        "--execute",
      ]),
    ).toMatchObject({
      execute: true,
      expected: {
        schemaVersion: 1,
        objectVersion: "opaque.version",
        manifestDigest: "a".repeat(64),
      },
    });
  });
  it("allows only bounded identifiers and exact-version replay", () => {
    expect(
      parseRetentionCommand(["replay", id, "opaque.version", "a".repeat(64), "privacy-admin"]),
    ).toMatchObject({ operation: "replay", execute: false });
    for (const args of [
      ["replay", id, "https://arbitrary", "a".repeat(64), "privacy-admin"],
      ["retention", id, "admin;echo"],
      ["replay", id, "null", "A".repeat(64), "privacy-admin"],
      ["replay", id, "x", "a".repeat(64), "privacy-admin", "--execute", "extra"],
    ])
      expect(() => parseRetentionCommand(args)).toThrow();
  });
});
