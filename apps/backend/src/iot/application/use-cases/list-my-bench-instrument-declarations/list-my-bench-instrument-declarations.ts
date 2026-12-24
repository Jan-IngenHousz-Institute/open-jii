import { Injectable } from "@nestjs/common";

import { Result } from "../../../../common/utils/fp-utils";
import type { BenchInstrumentDeclarationDto } from "../../../core/models/iot-bench-instrument-declaration.model";
import { IotBenchInstrumentDeclarationRepository } from "../../../core/repositories/iot-bench-instrument-declaration.repository";

/** Membership is the query itself, so a caller only ever sees their own organizations' declarations. */
@Injectable()
export class ListMyBenchInstrumentDeclarationsUseCase {
  constructor(private readonly declarationRepository: IotBenchInstrumentDeclarationRepository) {}

  execute(userId: string): Promise<Result<BenchInstrumentDeclarationDto[]>> {
    return this.declarationRepository.listByMember(userId);
  }
}
