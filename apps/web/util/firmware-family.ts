import { compareFirmwareVersions } from "@repo/api/domains/iot/calibration/iot-calibration.schema";
import { zFirmwareFamily } from "@repo/api/domains/iot/firmware/iot-firmware.schema";
import type {
  FirmwareFamily,
  FirmwareRelease,
} from "@repo/api/domains/iot/firmware/iot-firmware.schema";
import type { DeviceFirmwareVersion } from "@repo/api/domains/iot/iot.schema";
import { AmbyteFlashBundle } from "@repo/iot";

/** The families flashed at a bench so far; each other family switches on with its releases. */
export const BENCH_FLASH_FAMILIES = ["ambit", "ambyte"] as const;

export type BenchFlashFamily = (typeof BENCH_FLASH_FAMILIES)[number];

export function isBenchFlashFamily(family: string): family is BenchFlashFamily {
  return BENCH_FLASH_FAMILIES.some((switchedOn) => switchedOn === family);
}

/**
 * Whether JII builds and publishes firmware for this device family. Reads the
 * contract enum rather than a second list, so a new family is added in one
 * place.
 */
export function hasManagedFirmware(family: string): family is FirmwareFamily {
  return zFirmwareFamily.safeParse(family).success;
}

/**
 * Devices report the firmware version their build was stamped with, while a
 * release is addressed by its git tag, and the two differ by a leading `v`
 * depending on how the image was built. Comparison strips that prefix only:
 * a dirty build like `1.3.0-2-gabc123` must still read as "not the release".
 */
export function isSameFirmwareVersion(reported: string, releaseTag: string): boolean {
  const strip = (value: string) => value.trim().replace(/^v/i, "");
  return strip(reported) === strip(releaseTag);
}

/**
 * Newest non-null report wins by `lastSeen`, not array order; versions can
 * reappear on rollback, so recency is the only truthful tiebreak.
 */
export function latestReportedVersion(versions: DeviceFirmwareVersion[]): string | null {
  let current: { version: string; lastSeen: string } | null = null;
  for (const entry of versions) {
    if (entry.version === null) {
      continue;
    }
    if (current === null || entry.lastSeen > current.lastSeen) {
      current = { version: entry.version, lastSeen: entry.lastSeen };
    }
  }
  return current === null ? null : current.version;
}

/** A firmware version the platform saw on a device, and when: written onto it, or named by it. */
export interface FirmwareSighting {
  version: string;
  at: string;
}

/**
 * The firmware a device runs, by its newest sighting. Time decides and not the number, because
 * a flash can put an older release on.
 */
export function latestSeenFirmware(sightings: FirmwareSighting[]): FirmwareSighting | null {
  const newestFirst = sightings.toSorted((a, b) => Date.parse(b.at) - Date.parse(a.at));
  return newestFirst.at(0) ?? null;
}

const RELEASE_TAG = /^v?\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;
const AMBIT_RELEASE_ASSETS = ["manifest.json", "bootloader.bin", "partitions.bin", "boot_app0.bin"];
const AMBIT_APP_ASSET = /^ambit-fw-v.+\.bin$/;

/**
 * An Ambit release a bench can flash: its tag is a version number and it carries
 * `manifest.json` and the four images it lists. Tooling releases share the repository.
 */
export function isFlashableAmbitRelease(release: FirmwareRelease): boolean {
  const names = release.assets.map((asset) => asset.name);

  return (
    RELEASE_TAG.test(release.version) &&
    AMBIT_RELEASE_ASSETS.every((name) => names.includes(name)) &&
    names.some((name) => AMBIT_APP_ASSET.test(name))
  );
}

/**
 * An Ambyte release a bench can flash: its tag is a version number and it carries the firmware's
 * flash bundle. Schedule and tooling releases share the repository.
 */
export function isFlashableAmbyteRelease(release: FirmwareRelease): boolean {
  return (
    RELEASE_TAG.test(release.version) &&
    release.assets.some((asset) => AmbyteFlashBundle.isBundleAsset(asset.name))
  );
}

export function isFlashableRelease(family: BenchFlashFamily, release: FirmwareRelease): boolean {
  return family === "ambyte" ? isFlashableAmbyteRelease(release) : isFlashableAmbitRelease(release);
}

/**
 * How a release relates to the firmware the unit runs. An Ambit's manifest names no
 * storage-compatible fallback, so a release older than the running one is refused.
 */
export type FlashChoice = "update" | "reflash" | "older";

/** A version or tag without the leading `v` a tag carries and a build may not. */
export const bareFirmwareVersion = (value: string) => value.trim().replace(/^v/i, "");

export function flashChoice(releaseTag: string, running: string | null): FlashChoice {
  const order =
    running === null
      ? null
      : compareFirmwareVersions(bareFirmwareVersion(releaseTag), bareFirmwareVersion(running));

  if (order === null || order > 0) {
    return "update";
  }
  return order === 0 ? "reflash" : "older";
}

/** The newer of two versions, either of which may be unknown. */
export function newerFirmwareVersion(a: string | null, b: string | null): string | null {
  if (a === null || b === null) {
    return a ?? b;
  }
  return (compareFirmwareVersions(bareFirmwareVersion(a), bareFirmwareVersion(b)) ?? 0) >= 0
    ? a
    : b;
}

/** Which of a family's releases a bench can flash; a family joins with its switch-on. */
export const FLASHABLE_RELEASE: Record<BenchFlashFamily, (release: FirmwareRelease) => boolean> = {
  ambit: isFlashableAmbitRelease,
  ambyte: isFlashableAmbyteRelease,
};
