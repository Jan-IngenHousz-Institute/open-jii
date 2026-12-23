export interface IotUploadUrl {
  uploadUrl: string;
  key: string;
  expiresAt: Date;
}

export interface PutImageRequest {
  key: string;
  body: Uint8Array;
  contentType: string;
  cacheControl: string;
}

export interface SignedDownloadUrl {
  url: string;
  expiresAt: Date;
}
