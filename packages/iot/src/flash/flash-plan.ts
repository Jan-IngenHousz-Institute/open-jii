import { FLASH_FAMILY_SPECS, FLASH_SECTOR_BYTES } from "./flash-families.ts";
import type { FlashFamily, FlashFamilySpec, FlashRange } from "./flash-families.ts";

export interface FlashImage {
  name: string;
  offset: number;
  data: Uint8Array;
}

export type FlashRefusal =
  | "release-region"
  | "empty-image"
  | "unaligned-offset"
  | "unknown-offset"
  | "missing-region"
  | "overlapping-images"
  | "protected-range";

export class FlashRefusedError extends Error {
  constructor(
    readonly reason: FlashRefusal,
    message: string,
  ) {
    super(message);
    this.name = "FlashRefusedError";
  }
}

const hex = (value: number) => `0x${value.toString(16)}`;

/**
 * The images one session writes to one unit, checked against its family before a port is
 * touched: every release region present, nothing outside the family's regions, no two images
 * sharing a sector, and no sector inside a protected range.
 */
export class FlashPlan {
  readonly spec: FlashFamilySpec;
  readonly images: readonly FlashImage[];

  private constructor(spec: FlashFamilySpec, images: readonly FlashImage[]) {
    this.spec = spec;
    this.images = images;
  }

  static for(family: FlashFamily, images: readonly FlashImage[]): FlashPlan {
    const spec = FLASH_FAMILY_SPECS[family];
    const sorted = [...images].sort((a, b) => a.offset - b.offset);

    for (const image of sorted) {
      FlashPlan.checkImage(spec, image);
    }

    FlashPlan.checkRegionsPresent(spec, sorted);
    FlashPlan.checkNoOverlap(sorted);

    return new FlashPlan(spec, sorted);
  }

  /**
   * Per-unit images alone, such as an Ambyte's settings, over the release the unit already runs.
   * An image at a release region would leave the unit with part of a release, so none is taken.
   */
  static optionalOnly(family: FlashFamily, images: readonly FlashImage[]): FlashPlan {
    const spec = FLASH_FAMILY_SPECS[family];
    const sorted = [...images].sort((a, b) => a.offset - b.offset);

    for (const image of sorted) {
      FlashPlan.checkImage(spec, image);

      const isReleaseRegion = spec.regions.some((region) => region.offset === image.offset);
      if (isReleaseRegion) {
        throw new FlashRefusedError(
          "release-region",
          `${image.name} at ${hex(image.offset)} is part of ${spec.family}'s release`,
        );
      }

      // The regions the unit keeps are not in the plan, so the overlap check cannot see them.
      const erased = FlashPlan.erasedRange(image);
      const reached = [...spec.regions, ...spec.optionalRegions].find(
        (region) => region.offset > image.offset && region.offset < erased.end,
      );
      if (reached) {
        throw new FlashRefusedError(
          "release-region",
          `${image.name} would erase to ${hex(erased.end)}, past the start of ${reached.name} at ${hex(reached.offset)}`,
        );
      }
    }

    FlashPlan.checkNoOverlap(sorted);

    return new FlashPlan(spec, sorted);
  }

  /** The bytes the ROM erases for an image: from its offset to the end of its last sector. */
  static erasedRange(image: FlashImage): FlashRange {
    const sectors = Math.ceil(image.data.length / FLASH_SECTOR_BYTES);
    return {
      name: image.name,
      start: image.offset,
      end: image.offset + sectors * FLASH_SECTOR_BYTES,
    };
  }

  get totalBytes(): number {
    return this.images.reduce((sum, image) => sum + image.data.length, 0);
  }

  private static checkImage(spec: FlashFamilySpec, image: FlashImage): void {
    if (image.data.length === 0) {
      throw new FlashRefusedError("empty-image", `${image.name} is empty`);
    }

    if (image.offset % FLASH_SECTOR_BYTES !== 0) {
      throw new FlashRefusedError(
        "unaligned-offset",
        `${image.name} starts at ${hex(image.offset)}, which is not on a sector boundary`,
      );
    }

    const isKnownOffset = [...spec.regions, ...spec.optionalRegions].some(
      (region) => region.offset === image.offset,
    );
    if (!isKnownOffset) {
      throw new FlashRefusedError(
        "unknown-offset",
        `${spec.family} writes no region at ${hex(image.offset)} (${image.name})`,
      );
    }

    const erased = FlashPlan.erasedRange(image);
    const hit = spec.protectedRanges.find(
      (range) => erased.start < range.end && range.start < erased.end,
    );
    if (hit) {
      throw new FlashRefusedError(
        "protected-range",
        `${image.name} would erase ${hex(erased.start)} to ${hex(erased.end)}, which reaches ${spec.family}'s ${hit.name} at ${hex(hit.start)}`,
      );
    }
  }

  private static checkRegionsPresent(spec: FlashFamilySpec, images: readonly FlashImage[]): void {
    const missing = spec.regions.filter(
      (region) => !images.some((image) => image.offset === region.offset),
    );
    if (missing.length > 0) {
      throw new FlashRefusedError(
        "missing-region",
        `${spec.family} needs ${missing.map((region) => `${region.name} at ${hex(region.offset)}`).join(", ")}`,
      );
    }
  }

  private static checkNoOverlap(sorted: readonly FlashImage[]): void {
    sorted.reduce<FlashImage | undefined>((previous, current) => {
      const erased = previous ? FlashPlan.erasedRange(previous) : undefined;
      if (erased && current.offset < erased.end) {
        throw new FlashRefusedError(
          "overlapping-images",
          `${erased.name} runs to ${hex(erased.end)}, past the start of ${current.name} at ${hex(current.offset)}`,
        );
      }

      return current;
    }, undefined);
  }
}
