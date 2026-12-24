import { orpcClient } from "@/lib/orpc";
import { parseApiError } from "@/util/apiError";

/** What became of a device's certificate when no settings image came back for it. */
export type CertificateFate = "kept" | "replaced" | "unknown";

/**
 * Issuing a settings image replaces an active device's certificate first and can still fail after
 * that, so a failed issue says nothing about the certificate the unit holds. The device does.
 */
export class CertificateWatch {
  private constructor(
    private readonly deviceId: string,
    private readonly before: string | null | undefined,
  ) {}

  static async start(deviceId: string): Promise<CertificateWatch> {
    return new CertificateWatch(deviceId, await CertificateWatch.certificateOf(deviceId));
  }

  async fateAfter(error: unknown): Promise<CertificateFate> {
    const after = await CertificateWatch.certificateOf(this.deviceId);
    if (this.before === undefined || after === undefined) {
      return "unknown";
    }
    if (after !== this.before) {
      return "replaced";
    }

    // A request whose answer was lost on the way may still be issuing.
    const isAnswered = parseApiError(error)?.code !== undefined;
    return isAnswered ? "kept" : "unknown";
  }

  /** Null for a device without a certificate, undefined when the platform does not say. */
  private static async certificateOf(deviceId: string): Promise<string | null | undefined> {
    const device = await orpcClient.iot.getIotDevice({ deviceId }).catch(() => undefined);
    return device?.certificateId;
  }
}
