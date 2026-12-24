import { Injectable, Logger } from "@nestjs/common";

import type { CreateBenchInstrumentDeclarationBody } from "@repo/api/domains/iot/calibration/iot-bench-instrument-declaration.schema";

import { Result } from "../../../../common/utils/fp-utils";
import type { BenchInstrumentDeclarationDto } from "../../../core/models/iot-bench-instrument-declaration.model";
import { IotBenchInstrumentDeclarationRepository } from "../../../core/repositories/iot-bench-instrument-declaration.repository";

@Injectable()
export class CreateBenchInstrumentDeclarationUseCase {
  private readonly logger = new Logger(CreateBenchInstrumentDeclarationUseCase.name);

  constructor(private readonly declarationRepository: IotBenchInstrumentDeclarationRepository) {}

  execute(
    body: CreateBenchInstrumentDeclarationBody,
    userId: string,
  ): Promise<Result<BenchInstrumentDeclarationDto>> {
    const { organizationId, ...content } = body;

    this.logger.log({
      msg: "Declaring a bench instrument",
      operation: "createBenchInstrumentDeclaration",
      organizationId,
      userId,
    });

    return this.declarationRepository.create(content, userId, organizationId ?? null);
  }
}
