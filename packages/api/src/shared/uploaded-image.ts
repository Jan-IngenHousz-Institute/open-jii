/** The image types an upload may hold, checked by content and never by file name. */
export const UPLOADED_IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"] as const;
export type UploadedImageType = (typeof UPLOADED_IMAGE_TYPES)[number];

export const UPLOADED_IMAGE_MAX_BYTES = 5 * 1024 * 1024;

/** The longest side accepted, in pixels. */
export const UPLOADED_IMAGE_MAX_SIDE = 4096;
