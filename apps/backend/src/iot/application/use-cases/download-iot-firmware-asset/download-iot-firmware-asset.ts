import { Inject, Injectable } from "@nestjs/common";

import type { FirmwareAssetPathParam } from "@repo/api/domains/iot/firmware/iot-firmware.schema";

import type { Result } from "../../../../common/utils/fp-utils";
import { GITHUB_PORT } from "../../../core/ports/github.port";
import type { GithubPort } from "../../../core/ports/github.port";

@Injectable()
export class DownloadIotFirmwareAssetUseCase {
  constructor(
    @Inject(GITHUB_PORT)
    private readonly githubPort: GithubPort,
  ) {}

  execute({ family, version, asset }: FirmwareAssetPathParam): Promise<Result<File>> {
    return this.githubPort.downloadFirmwareAsset(family, version, asset);
  }
}
