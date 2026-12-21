import { Injectable, Inject } from "@nestjs/common";

import { eq, experimentLocations, experiments } from "@repo/database";
import type { DatabaseInstance, DbOrTx } from "@repo/database";

import { Result, tryCatch, success } from "../../../common/utils/fp-utils";
import { CreateLocationDto, LocationDto } from "../models/experiment-locations.model";

@Injectable()
export class LocationRepository {
  constructor(
    @Inject("DATABASE")
    private readonly database: DatabaseInstance,
  ) {}

  async findByExperimentId(experimentId: string): Promise<Result<LocationDto[]>> {
    return tryCatch(async () => {
      const result = await this.database
        .select()
        .from(experimentLocations)
        .where(eq(experimentLocations.experimentId, experimentId));

      return result;
    });
  }

  async create(createLocationDto: CreateLocationDto): Promise<Result<LocationDto[]>> {
    return tryCatch(() =>
      this.database
        .insert(experimentLocations)
        .values({
          experimentId: createLocationDto.experimentId,
          name: createLocationDto.name,
          latitude: createLocationDto.latitude.toString(),
          longitude: createLocationDto.longitude.toString(),
          country: createLocationDto.country,
          region: createLocationDto.region,
          municipality: createLocationDto.municipality,
          postalCode: createLocationDto.postalCode,
          addressLabel: createLocationDto.addressLabel,
        })
        .returning(),
    );
  }

  async createMany(
    createLocationDtos: CreateLocationDto[],
    db: DbOrTx = this.database,
  ): Promise<Result<LocationDto[]>> {
    if (createLocationDtos.length === 0) {
      return success([]);
    }

    const values = createLocationDtos.map((dto) => ({
      experimentId: dto.experimentId,
      name: dto.name,
      latitude: dto.latitude.toString(),
      longitude: dto.longitude.toString(),
      country: dto.country,
      region: dto.region,
      municipality: dto.municipality,
      postalCode: dto.postalCode,
      addressLabel: dto.addressLabel,
    }));

    return tryCatch(() => db.insert(experimentLocations).values(values).returning());
  }

  async removeAllFromExperiment(experimentId: string): Promise<Result<void>> {
    return tryCatch(async () => {
      await this.database
        .delete(experimentLocations)
        .where(eq(experimentLocations.experimentId, experimentId));
    });
  }

  async replaceExperimentLocations(
    experimentId: string,
    createLocationDtos: CreateLocationDto[],
  ): Promise<Result<LocationDto[]>> {
    return tryCatch(() =>
      this.database.transaction(async (tx) => {
        // A DELETE cannot serialize replacements when the experiment has no locations yet.
        await tx
          .select({ id: experiments.id })
          .from(experiments)
          .where(eq(experiments.id, experimentId))
          .for("update");
        await tx
          .delete(experimentLocations)
          .where(eq(experimentLocations.experimentId, experimentId));
        const inserted = await this.createMany(createLocationDtos, tx);
        if (inserted.isFailure()) throw inserted.error;
        return inserted.value;
      }),
    );
  }
}
