import { expect, it, vi } from "vitest";

import { parseImport } from "../src/modules/equipment/infrastructure/adapters/unit-csv.server.ts";
import { collectRegistry, createRegistryReader, mapRegistry } from "./openjii-registry-export.ts";

const org = "10000000-0000-4000-8000-000000000001";
const other = "10000000-0000-4000-8000-000000000002";
const experiment = "10000000-0000-4000-8000-000000000003";
const fixture = (index: number, deviceType = "ambyte", serialNumber = "20:6e:f1:fa:79:9c") => ({
  id: `20000000-0000-4000-8000-${String(index).padStart(12, "0")}`,
  organizationId: org,
  deviceType,
  serialNumber,
  status: "active",
  boundExperimentCount: 1,
  name: "Personal name must be discarded",
  createdBy: "Personal creator must be discarded",
  certificateArn: "Secret certificate must be discarded",
  thingArn: "AWS ARN must be discarded",
});

it("keeps credentials on the fixed GET origin and cools down only once on rate limiting", async () => {
  const request = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(new Response("rate limit body must not escape", { status: 429 }))
    .mockResolvedValueOnce(Response.json([]))
    .mockResolvedValueOnce(new Response("rate limit body must not escape", { status: 429 }));
  const wait = vi.fn(async (_ms: number) => {});
  const get = createRegistryReader("prod", "fixture-secret", {
    request,
    wait,
    now: () => 100000,
  });
  await expect(get("/api/v1/devices")).resolves.toEqual([]);
  expect(wait.mock.calls.filter(([ms]) => ms === 65000)).toHaveLength(1);
  for (const [url, options] of request.mock.calls) {
    expect(url).toHaveProperty("href", "https://api.openjii.org/api/v1/devices");
    expect(options).toMatchObject({
      method: "GET",
      redirect: "error",
      headers: { "x-api-key": "fixture-secret" },
    });
  }
  await expect(get("/api/v1/devices")).rejects.toThrow("Registry GET failed");
  expect(request).toHaveBeenCalledTimes(3);
  await expect(get("https://untrusted.example/api/v1/devices")).rejects.toThrow(
    "Unexpected API origin",
  );
  expect(request).toHaveBeenCalledTimes(3);
});

it("suppresses transport secrets and malformed response bodies", async () => {
  const wait = async (_ms: number) => {};
  const request = vi
    .fn<typeof fetch>()
    .mockRejectedValueOnce(new Error("fixture-secret in a transport diagnostic"))
    .mockResolvedValueOnce(new Response("fixture-secret, invalid JSON"));
  const get = createRegistryReader("dev", "fixture-secret", { request, wait });
  for (let attempt = 0; attempt < 2; attempt++) {
    await expect(get("/api/v1/devices")).rejects.toThrow(/^Registry GET failed$/);
  }
});

it("maps standard registry hardware IDs without calibration-rig reversal and retains lifecycle provenance", () => {
  const mapped = mapRegistry(
    [
      fixture(1),
      fixture(2, "ambit", "bcf10b75dc3c"),
      { ...fixture(3, "multispeq", "03:25:05:AB"), status: "retired" },
      { ...fixture(4, "ambit", "aabbccddeeff"), status: "registered" },
      { ...fixture(5), organizationId: other },
    ],
    org,
    4,
  );
  expect(mapped.rows.map((row) => row.serial_number)).toEqual([
    "AA:BB:CC:DD:EE:FF",
    "BC:F1:0B:75:DC:3C",
    "20:6E:F1:FA:79:9C",
    "03:25:05:ab",
  ]);
  expect(mapped.statuses).toEqual({ active: 2, retired: 1, registered: 1 });
  expect(mapped.rows[3].notes).toContain("setup-status=retired");
});

it("accounts for unsupported families and invalid or placeholder identities", () => {
  const mapped = mapRegistry(
    [
      fixture(1),
      fixture(2, "mobile", "phone-id"),
      fixture(3, "multispeq", "mock-1"),
      fixture(4, "ambit", "000000000000"),
      fixture(5, "multispeq", "ff:ff:ff:ff"),
    ],
    org,
    5,
  );
  expect(mapped.rows).toHaveLength(1);
  expect(mapped.skipped.map((row) => row.reason)).toEqual([
    "unsupported-family",
    "invalid-identity",
    "invalid-identity",
    "invalid-identity",
  ]);
});

it("refuses count mismatch, malformed envelopes and canonical identity collisions", () => {
  expect(() => mapRegistry([fixture(1)], org, 2)).toThrow("count");
  expect(() => mapRegistry({ devices: [fixture(1)] }, org, 1)).toThrow();
  expect(() => mapRegistry([fixture(1), fixture(2, "ambyte", "206EF1FA799C")], org, 2)).toThrow(
    "Duplicate",
  );
});

function source(overrides: Record<string, unknown> = {}) {
  const data: Record<string, unknown> = {
    "/api/v1/users/me/organizations": [{ id: org, isPersonal: false }],
    "/api/v1/devices": [fixture(1)],
    [`/api/v1/organizations/${org}/resources`]: {
      totals: { device: 1, device_group: 1 },
    },
    "/api/v1/device-groups": [{ id: other, organizationId: org, memberCount: 1 }],
    [`/api/v1/device-groups/${other}/devices`]: [
      { deviceId: fixture(1).id, name: "Must be discarded" },
    ],
    [`/api/v1/devices/${fixture(1).id}/experiments`]: [
      { id: experiment, name: "Must be discarded" },
    ],
    ...overrides,
  };
  return async (path: string) => {
    if (!(path in data)) throw new Error("Unexpected route");
    return data[path];
  };
}

it("creates an importable whitelist CSV and separates bindings from unqueried observations", async () => {
  const result = await collectRegistry(source(), org);
  const imported = parseImport(result.csv, "single", []);
  expect(imported).toHaveLength(1);
  expect(imported[0]).toMatchObject({
    typeKey: "ambyte",
    serialNumber: "20:6E:F1:FA:79:9C",
    source: "standard",
  });
  expect(imported[0].notes).toContain(`bound-experiments=${experiment}`);
  expect(imported[0].notes).toContain(`jii-groups=${other}`);
  expect(imported[0].notes).toContain("observations=not-queried");
  expect(result.report).toMatchObject({
    exported: 1,
    imported: 0,
    boundExportedDevices: 1,
    distinctBoundExperiments: 1,
  });
  for (const excluded of [
    "Personal",
    "Secret",
    "AWS ARN",
    "Must be discarded",
    "certificateArn",
    "createdBy",
  ])
    expect(JSON.stringify(result)).not.toContain(excluded);
});

it("requires explicit non-personal organization membership", async () => {
  await expect(
    collectRegistry(
      source({
        "/api/v1/users/me/organizations": [{ id: org, isPersonal: true }],
      }),
      org,
    ),
  ).rejects.toThrow("membership");
});

it("refuses stale group and binding snapshots before producing CSV", async () => {
  await expect(
    collectRegistry(source({ [`/api/v1/device-groups/${other}/devices`]: [] }), org),
  ).rejects.toThrow("membership changed");
  await expect(
    collectRegistry(source({ [`/api/v1/devices/${fixture(1).id}/experiments`]: [] }), org),
  ).rejects.toThrow("bindings changed");
});
