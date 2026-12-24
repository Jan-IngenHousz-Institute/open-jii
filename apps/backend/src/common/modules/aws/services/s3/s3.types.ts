import type { FirmwareFamily } from "@repo/api/domains/iot/firmware/iot-firmware.schema";

export interface IotUploadUrl {
  uploadUrl: string;
  key: string;
  expiresAt: Date;
}

export interface FirmwareImage {
  family: FirmwareFamily;
  /** The release tag, such as v1.3.0. */
  tag: string;
  /** SHA-256 of `body` in lower-case hex. */
  sha256: string;
  /** The file's name in the release. */
  asset: string;
  body: Uint8Array;
}

export interface StoredFirmwareImage {
  key: string;
  /**
   * A job document has to name it as `${aws:iot:s3-presigned-url:<url>}`. Without that wrapper AWS
   * sends the device this bare address, which a private bucket refuses.
   */
  url: string;
}

export interface SignedDownloadUrl {
  url: string;
  expiresAt: Date;
}
