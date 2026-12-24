import type { ImageKind } from "./image-kinds";

export interface StoreImageRequest {
  kind: ImageKind;
  ownerId: string;
  bytes: Uint8Array;
}

export interface DeleteImageRequest {
  kind: ImageKind;
  ownerId: string;
  key: string;
}

export interface DeleteAllImagesRequest {
  kind: ImageKind;
  ownerId: string;
}
