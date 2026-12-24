import { Controller, Logger, UseGuards } from "@nestjs/common";
import { Throttle } from "@nestjs/throttler";
import { Implement } from "@orpc/nest";
import { implement } from "@orpc/server";

import { iotFirmwareContract } from "@repo/api/domains/iot/firmware/iot-firmware.contract";

import { SignedInUserThrottlerGuard } from "../../common/guards/signed-in-user-throttler.guard";
import { throwOrpcFailure } from "../../common/utils/orpc-fp";
import { DownloadIotFirmwareAssetUseCase } from "../application/use-cases/download-iot-firmware-asset/download-iot-firmware-asset";
import { ListIotFirmwareReleasesUseCase } from "../application/use-cases/list-iot-firmware-releases/list-iot-firmware-releases";

// Firmware releases are public artifacts, so this reads without a resource guard.
@Controller()
export class IotFirmwareController {
  private readonly logger = new Logger(IotFirmwareController.name);

  constructor(
    private readonly listIotFirmwareReleasesUseCase: ListIotFirmwareReleasesUseCase,
    private readonly downloadIotFirmwareAssetUseCase: DownloadIotFirmwareAssetUseCase,
  ) {}

  @Implement(iotFirmwareContract.listIotFirmwareReleases)
  listIotFirmwareReleases() {
    return implement(iotFirmwareContract.listIotFirmwareReleases).handler(async ({ input }) => {
      const result = await this.listIotFirmwareReleasesUseCase.execute(input.family);

      if (result.isSuccess()) {
        return { releases: result.value };
      }

      return throwOrpcFailure(result, this.logger, "listIotFirmwareReleases");
    });
  }

  // Limited per person, since every call passes a whole file through from GitHub.
  @Implement(iotFirmwareContract.downloadIotFirmwareAsset)
  @UseGuards(SignedInUserThrottlerGuard)
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  downloadIotFirmwareAsset() {
    return implement(iotFirmwareContract.downloadIotFirmwareAsset).handler(async ({ input }) => {
      const result = await this.downloadIotFirmwareAssetUseCase.execute(input);

      if (result.isSuccess()) {
        return result.value;
      }

      return throwOrpcFailure(result, this.logger, "downloadIotFirmwareAsset");
    });
  }
}
