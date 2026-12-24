import { CertificateWatch } from "@/hooks/iot/useAmbyteSettingsImage/certificate-watch";
import type { BenchFlashRecord, BenchFlashResult } from "@/hooks/iot/useBenchFlash/bench-flash";
import type { SettingsWrite } from "@/hooks/iot/useBenchFlash/bench-flash-session";
import { orpcClient } from "@/lib/orpc";
import { parseApiError } from "@/util/apiError";
import { bareFirmwareVersion } from "@/util/firmware-family";

import type { WifiNetwork } from "@repo/api/domains/iot/iot.schema";
import { REASON_CODES, isReasonCode } from "@repo/api/shared/errors";

import type {
  GroupFlashMember,
  GroupFlashReason,
  IssuedSettings,
  MemberSettingsIssuer,
} from "./group-bench-flash-run";

/** What a Credentials run asks once and writes to every member. Never stored. */
export interface GroupCredentialsSettings {
  experimentId: string;
  network: WifiNetwork;
  timezone: string;
}

const SETTINGS_IMAGE_NAME = "settings";

const NOT_ISSUED: GroupFlashReason = { code: "SETTINGS_IMAGE_NOT_ISSUED", values: {} };
const NOT_RECEIVED: GroupFlashReason = { code: "SETTINGS_IMAGE_NOT_RECEIVED", values: {} };

/**
 * Issues each member's credentials and settings image through the Firmware tab's route, one
 * member at a time. The answer holds the private key and the Wi-Fi password, so it is a plain
 * call that no query cache keeps, and its bytes reach only the member's flash.
 */
export class BenchSettingsIssuer implements MemberSettingsIssuer {
  constructor(private readonly settings: GroupCredentialsSettings) {}

  async issue(member: GroupFlashMember, firmwareVersion: string): Promise<IssuedSettings> {
    const { deviceId } = member;
    const watch = await CertificateWatch.start(deviceId);

    try {
      const answer = await orpcClient.iot.issueIotSettingsImage({
        deviceId,
        ...this.settings,
        firmwareVersion: bareFirmwareVersion(firmwareVersion),
      });
      const settings: SettingsWrite = {
        held: {
          thingName: answer.thingName,
          issuedWriteId: answer.credentialsWriteId,
          networkName: this.settings.network.ssid,
          image: {
            name: SETTINGS_IMAGE_NAME,
            offset: answer.offset,
            data: BenchSettingsIssuer.decode(answer.image),
          },
        },
        record: BenchSettingsIssuer.issuedRecord(deviceId, answer.credentialsWriteId),
      };

      return { kind: "issued", settings };
    } catch (error) {
      const certificate = await watch.fateAfter(error);
      const named = BenchSettingsIssuer.reasonOf(error);

      return certificate === "kept"
        ? { kind: "refused", reason: named ?? NOT_ISSUED }
        : { kind: "refused", reason: named ?? NOT_RECEIVED, certificate };
    }
  }

  /** The issue started the credentials row, so the write only finishes it. */
  private static issuedRecord(deviceId: string, writeId: string): BenchFlashRecord {
    return {
      start: () => Promise.resolve(),
      finish: async (result: BenchFlashResult) => {
        await orpcClient.iot.finishDeviceCredentialsWrite({
          deviceId,
          writeId,
          ...(result.outcome === "failed"
            ? { outcome: "failed", failure: result.failure }
            : { outcome: "succeeded" }),
        });
      },
    };
  }

  /** A refusal's reason code and values when the platform sent one the page has a sentence for. */
  private static reasonOf(error: unknown): GroupFlashReason | undefined {
    const parsed = parseApiError(error);
    const code = parsed?.code;
    if (code === undefined || !isReasonCode(code)) {
      return undefined;
    }

    const values = REASON_CODES[code].safeParse(parsed?.details ?? {});
    return values.success ? { code, values: values.data } : undefined;
  }

  private static decode(base64: string): Uint8Array<ArrayBuffer> {
    return Uint8Array.from(atob(base64), (character) => character.charCodeAt(0));
  }
}
