import type { ImageKind } from "./image-kinds";

export interface StoreImageRequest {
  kind: ImageKind;
  ownerId: string;
  bytes: Uint8Array;
}

export interface DeleteImageRequest {
  kind: ImageKind;
  ownerId: string;
  url: string;
}

export interface DeleteAllImagesRequest {
  kind: ImageKind;
  ownerId: string;
}
