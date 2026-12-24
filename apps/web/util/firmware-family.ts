import { zFirmwareFamily } from "@repo/api/domains/iot/firmware/iot-firmware.schema";
import type {
  FirmwareFamily,
  FirmwareRelease,
} from "@repo/api/domains/iot/firmware/iot-firmware.schema";
import { compareFirmwareVersions } from "@repo/api/domains/iot/iot.schema";
import type { DeviceFirmwareVersion } from "@repo/api/domains/iot/iot.schema";
import { AmbyteFlashBundle } from "@repo/iot";

/** The families flashed at a bench; a new one switches on with its first release. */
export const BENCH_FLASH_FAMILIES = ["minipar", "ambit", "ambyte"] as const;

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
const MANIFEST_RELEASE_ASSETS = [
  "manifest.json",
  "bootloader.bin",
  "partitions.bin",
  "boot_app0.bin",
];
const AMBIT_APP_ASSET = /^ambit-fw-v.+\.bin$/;
const MINIPAR_APP_ASSET = /^minipar-fw-v.+\.bin$/;

/**
 * A release of single images a bench can flash: its tag is a version number and it carries
 * `manifest.json` and the four images it lists. Tooling releases share the repository.
 */
function isFlashableManifestRelease(release: FirmwareRelease, appAsset: RegExp): boolean {
  const names = release.assets.map((asset) => asset.name);

  return (
    RELEASE_TAG.test(release.version) &&
    MANIFEST_RELEASE_ASSETS.every((name) => names.includes(name)) &&
    names.some((name) => appAsset.test(name))
  );
}

export function isFlashableAmbitRelease(release: FirmwareRelease): boolean {
  return isFlashableManifestRelease(release, AMBIT_APP_ASSET);
}

export function isFlashableMiniparRelease(release: FirmwareRelease): boolean {
  return isFlashableManifestRelease(release, MINIPAR_APP_ASSET);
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

/**
 * How a release relates to the firmware the unit runs. An older one goes on only as a fallback
 * that keeps the unit's stored data. An Ambyte's image declares what it stores, so `fallback` is
 * decided by the release check before the write; the other families' manifests name none, so
 * `older` is refused.
 */
export type FlashChoice = "update" | "reflash" | "fallback" | "older";

/** A version or tag without the leading `v` a tag carries and a build may not. */
export const bareFirmwareVersion = (value: string) => value.trim().replace(/^v/i, "");

const PLAIN_VERSION = /^\d+(?:\.\d+)*$/;

export function flashChoice(
  family: BenchFlashFamily,
  releaseTag: string,
  running: string | null,
): FlashChoice {
  const order =
    running === null
      ? null
      : compareFirmwareVersions(bareFirmwareVersion(releaseTag), bareFirmwareVersion(running));

  if (running === null || order === null || order > 0) {
    return "update";
  }
  if (order < 0) {
    return family === "ambyte" ? "fallback" : "older";
  }

  // A build between releases, such as 1.4.0-2-gabc123, shares the release's numbers.
  const isReleaseBuild =
    isSameFirmwareVersion(running, releaseTag) || PLAIN_VERSION.test(bareFirmwareVersion(running));
  return isReleaseBuild ? "reflash" : "update";
}

/**
 * The release a page picks until a person does: the newest stable one that updates what the unit
 * runs. `running` is null where no one unit is meant, or its firmware is not known. The releases
 * come newest first.
 */
export function defaultRelease(
  family: BenchFlashFamily,
  releases: readonly FirmwareRelease[],
  running: string | null,
): FirmwareRelease | undefined {
  return releases.find(
    (release) => !release.prerelease && flashChoice(family, release.version, running) === "update",
  );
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

/** Which of a family's releases a bench can flash. */
export const FLASHABLE_RELEASE: Record<BenchFlashFamily, (release: FirmwareRelease) => boolean> = {
  minipar: isFlashableMiniparRelease,
  ambit: isFlashableAmbitRelease,
  ambyte: isFlashableAmbyteRelease,
};
