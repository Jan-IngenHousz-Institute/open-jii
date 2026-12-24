import { Inject, Injectable, Logger } from "@nestjs/common";

import { FEATURE_FLAGS } from "@repo/analytics";
import type { FlagUser } from "@repo/analytics";

import { AppError } from "../../../common/utils/fp-utils";
import { throwOrpcError } from "../../../common/utils/orpc-fp";
import { ANALYTICS_PORT } from "../../core/ports/analytics.port";
import type { AnalyticsPort } from "../../core/ports/analytics.port";

@Injectable()
export class CalibrationFlagService {
  private readonly logger = new Logger(CalibrationFlagService.name);

  constructor(@Inject(ANALYTICS_PORT) private readonly analyticsPort: AnalyticsPort) {}

  /** Calibration stays dark until PostHog targets someone, so every call is refused until then. */
  async requireEnabled(user: FlagUser, operation: string): Promise<void> {
    const isEnabled = await this.analyticsPort.isFeatureFlagEnabled(
      FEATURE_FLAGS.CALIBRATION,
      user,
    );

    if (!isEnabled) {
      throwOrpcError(
        AppError.forbidden("Calibration is currently disabled"),
        this.logger,
        operation,
      );
    }
  }
}
