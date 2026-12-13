import { stringify } from "csv-stringify/sync";
import { spawnSync } from "node:child_process";
import { lstat, mkdir, realpath, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { z } from "zod";

import { canonicalSerial } from "../src/modules/equipment/core/rules/unit-identity.ts";

// Whitelists deliberately discard names, creators, certificates and AWS ARNs.
const deviceSchema = z.object({
  id: z.uuid(),
  organizationId: z.uuid().nullable(),
  deviceType: z.string(),
  serialNumber: z.string(),
  status: z.enum(["registered", "active", "revoked", "retired"]),
  boundExperimentCount: z.number().int().nonnegative(),
});
const organizationsSchema = z.array(z.object({ id: z.uuid(), isPersonal: z.boolean() }));
const resourcesSchema = z.object({
  totals: z.object({
    device: z.number().int().nonnegative(),
    device_group: z.number().int().nonnegative(),
  }),
});
type Get = (path: string) => Promise<unknown>;
class RegistryExportError extends Error {}
class RegistryReadError extends RegistryExportError {
  readonly status: number | null;
  constructor(status: number | null) {
    super("Registry GET failed");
    this.status = status;
  }
}

export function createRegistryReader(
  environment: "prod" | "dev",
  key: string,
  {
    request = fetch,
    wait = (ms: number) => new Promise<void>((done) => setTimeout(done, ms)),
    now = Date.now,
  } = {},
): Get {
  const origin = environment === "prod" ? "https://api.openjii.org" : "https://api.dev.openjii.org";
  let lastCall = 0;
  let cooledDown = false;
  return async (path) => {
    // Paths come only from the fixed registry routes and validated UUIDs below.
    const url = new URL(path, origin);
    if (url.origin !== origin) throw new RegistryExportError("Unexpected API origin");
    for (;;) {
      await wait(Math.max(0, 3000 - (now() - lastCall)));
      lastCall = now();
      let response: Response;
      try {
        response = await request(url, {
          method: "GET",
          headers: { "x-api-key": key },
          redirect: "error",
          signal: AbortSignal.timeout(45000),
        });
      } catch {
        throw new RegistryReadError(null);
      }
      // Legacy keys may count across continuously active requests. One idle
      // minute lets that window reset without restarting the whole snapshot.
      if (response.status === 429 && !cooledDown) {
        cooledDown = true;
        await response.body?.cancel();
        await wait(65000);
        continue;
      }
      if (!response.ok) throw new RegistryReadError(response.status);
      try {
        const data: unknown = await response.json();
        return data;
      } catch {
        throw new RegistryReadError(null);
      }
    }
  };
}

export function mapRegistry(devices: unknown, organizationId: string, total: number) {
  const owned = z
    .array(deviceSchema)
    .parse(devices)
    .filter((row) => row.organizationId === organizationId);
  if (owned.length !== total)
    throw new RegistryExportError(
      "Organization device count changed or is incomplete; retry the export",
    );
  const seen = new Set<string>();
  const skipped: {
    id: string;
    reason: "unsupported-family" | "invalid-identity";
  }[] = [];
  const statuses: Record<string, number> = {};
  const rows: {
    type: string;
    serial_number: string;
    notes: string;
    sourceId: string;
  }[] = [];
  for (const device of owned) {
    statuses[device.status] = (statuses[device.status] ?? 0) + 1;
    if (!["ambyte", "ambit", "multispeq"].includes(device.deviceType)) {
      skipped.push({ id: device.id, reason: "unsupported-family" });
      continue;
    }
    let serial: string;
    try {
      // Registry serials are standard hardware IDs, never calibration-rig IDs.
      serial = canonicalSerial(device.deviceType, device.serialNumber);
      if (/^(00:)+00$|^(ff:)+ff$/i.test(serial))
        throw new RegistryExportError("Placeholder identity");
    } catch {
      skipped.push({ id: device.id, reason: "invalid-identity" });
      continue;
    }
    const identity = `${device.deviceType}:${serial}`;
    if (seen.has(identity))
      throw new RegistryExportError(
        "Duplicate canonical device identity; resolve upstream before importing",
      );
    seen.add(identity);
    rows.push({
      type: device.deviceType,
      serial_number: serial,
      sourceId: device.id,
      notes: `openJII registry device=${device.id}; owner-org=${organizationId}; setup-status=${device.status}`,
    });
  }
  rows.sort(
    (a, b) => a.type.localeCompare(b.type) || a.serial_number.localeCompare(b.serial_number),
  );
  return { rows, skipped, statuses, owned };
}

export async function collectRegistry(get: Get, organizationId: string) {
  z.uuid().parse(organizationId);
  const organizations = organizationsSchema.parse(await get("/api/v1/users/me/organizations"));
  if (!organizations.some((org) => org.id === organizationId && !org.isPersonal))
    throw new RegistryExportError(
      "Confirmed membership of a non-personal target organization is required",
    );
  const devices = await get("/api/v1/devices");
  const resources = resourcesSchema.parse(
    await get(`/api/v1/organizations/${organizationId}/resources`),
  );
  const mapped = mapRegistry(devices, organizationId, resources.totals.device);
  const groups = z
    .array(
      z.object({
        id: z.uuid(),
        organizationId: z.uuid().nullable(),
        memberCount: z.number().int().nonnegative(),
      }),
    )
    .parse(await get("/api/v1/device-groups"))
    .filter((group) => group.organizationId === organizationId);
  if (groups.length !== resources.totals.device_group)
    throw new RegistryExportError("Organization group count changed or is incomplete");
  const memberships = new Map<string, string[]>();
  for (const group of groups) {
    const members = z
      .array(z.object({ deviceId: z.uuid() }))
      .parse(await get(`/api/v1/device-groups/${group.id}/devices`));
    if (members.length !== group.memberCount)
      throw new RegistryExportError("Group membership changed during export");
    for (const member of members)
      memberships.set(member.deviceId, [...(memberships.get(member.deviceId) ?? []), group.id]);
  }
  let boundDevices = 0;
  const experiments = new Set<string>();
  for (const row of mapped.rows) {
    const bindings = z
      .array(z.object({ id: z.uuid() }))
      .parse(await get(`/api/v1/devices/${row.sourceId}/experiments`));
    const device = mapped.owned.find((value) => value.id === row.sourceId);
    if (bindings.length !== device?.boundExperimentCount)
      throw new RegistryExportError("Device bindings changed during export");
    if (bindings.length) boundDevices++;
    for (const binding of bindings) experiments.add(binding.id);
    row.notes += `; bound-experiments=${
      bindings
        .map((binding) => binding.id)
        .sort()
        .join("|") || "none"
    }; jii-groups=${(memberships.get(row.sourceId) ?? []).sort().join("|") || "none"}; observations=not-queried`;
  }
  if (!mapped.rows.length || mapped.rows.length > 1000)
    throw new RegistryExportError("Import requires between 1 and 1000 supported devices");
  return {
    csv: stringify(
      mapped.rows.map(({ type, serial_number, notes }) => ({
        type,
        serial_number,
        notes,
      })),
      { header: true, escape_formulas: true },
    ),
    report: {
      organizationId,
      registryDevices: mapped.owned.length,
      exported: mapped.rows.length,
      skipped: mapped.skipped,
      statuses: mapped.statuses,
      groups: groups.length,
      boundExportedDevices: boundDevices,
      distinctBoundExperiments: experiments.size,
      observations: "not queried; bindings do not prove measurement activity",
      imported: 0,
    },
  };
}

async function main() {
  const { values } = parseArgs({
    options: {
      environment: { type: "string" },
      "key-env": { type: "string" },
      "org-id": { type: "string" },
      output: { type: "string" },
    },
  });
  const environment =
    values.environment === "prod" || values.environment === "dev" ? values.environment : null;
  if (
    !environment ||
    !values["key-env"] ||
    !/^[A-Z_][A-Z0-9_]*$/.test(values["key-env"]) ||
    !values["org-id"] ||
    !values.output ||
    !/^\.local\/[a-zA-Z0-9_-]+\.csv$/.test(values.output)
  )
    throw new RegistryExportError(
      "Usage: node scripts/openjii-registry-export.ts --environment prod|dev --key-env VARIABLE --org-id UUID --output .local/inventory.csv",
    );
  const key = process.env[values["key-env"]];
  if (!key) throw new RegistryExportError("The named API key environment variable is empty");
  const output = resolve(values.output);
  const reportPath = output.replace(/\.csv$/, ".report.json");
  for (const path of [output, reportPath]) {
    if (spawnSync("git", ["check-ignore", "--quiet", "--", path]).status !== 0)
      throw new RegistryExportError("Output files must be ignored by Git");
  }
  await mkdir(".local", { recursive: true, mode: 0o700 });
  if ((await realpath(".local")) !== resolve(".local") || (await lstat(".local")).isSymbolicLink())
    throw new RegistryExportError("Output directory must not be a symlink");
  const get = createRegistryReader(environment, key);
  const result = await collectRegistry(get, values["org-id"]);
  await writeFile(
    reportPath,
    `${JSON.stringify({ ...result.report, environment: values.environment, exportedAt: new Date().toISOString() }, null, 2)}\n`,
    { flag: "wx", mode: 0o600 },
  );
  await writeFile(output, result.csv, { flag: "wx", mode: 0o600 });
  console.log(
    JSON.stringify({
      registryDevices: result.report.registryDevices,
      exported: result.report.exported,
      skipped: result.report.skipped.length,
      output: values.output,
    }),
  );
}

if (import.meta.main)
  main().catch((error: unknown) => {
    if (error instanceof RegistryReadError)
      console.error(
        `openJII GET failed: ${error.status === null ? "transport or JSON error" : `HTTP ${error.status}`}`,
      );
    else if (error instanceof RegistryExportError) console.error(error.message);
    console.error(
      "Registry export failed. Check arguments, API access, response contracts and unused ignored output paths. No raw error details are logged.",
    );
    process.exitCode = 1;
  });
