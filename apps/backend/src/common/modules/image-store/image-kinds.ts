interface ImageKindRules {
  folder: string;
  /** The stored image is a square with this side, in pixels. */
  side: number;
  format: "webp";
}

export const IMAGE_KINDS = {
  avatar: { folder: "avatars", side: 256, format: "webp" },
} as const satisfies Record<string, ImageKindRules>;

export type ImageKind = keyof typeof IMAGE_KINDS;
