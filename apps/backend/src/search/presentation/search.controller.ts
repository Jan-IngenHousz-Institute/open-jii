import { Controller, Inject, Logger } from "@nestjs/common";
import { Implement, implement } from "@orpc/nest";
import { Session } from "@thallesp/nestjs-better-auth";
import type { UserSession } from "@thallesp/nestjs-better-auth";

import { FEATURE_FLAGS } from "@repo/analytics";
import { searchContract } from "@repo/api/domains/search/search.contract";

import { throwOrpcFailure } from "../../common/utils/orpc-fp";
import { ListExperimentsUseCase } from "../../experiments/application/use-cases/list-experiments/list-experiments";
import { listExperiments } from "../../experiments/presentation/experiment.controller";
import { ListIotDevicesUseCase } from "../../iot/application/use-cases/list-iot-devices/list-iot-devices";
import { listIotDevices } from "../../iot/presentation/iot-device.controller";
import { ListMacrosUseCase } from "../../macros/application/use-cases/list-macros/list-macros";
import { listMacros } from "../../macros/presentation/macro.controller";
import { ListOrganizationsUseCase } from "../../organizations/application/use-cases/list-organizations/list-organizations";
import { listOrganizations } from "../../organizations/presentation/organization.controller";
import { ListProtocolsUseCase } from "../../protocols/application/use-cases/list-protocols/list-protocols";
import { listProtocols } from "../../protocols/presentation/protocol.controller";
import { ListWorkbooksUseCase } from "../../workbooks/application/use-cases/list-workbooks/list-workbooks";
import { listWorkbooks } from "../../workbooks/presentation/workbook.controller";
import { GlobalSearchUseCase } from "../application/use-cases/global-search/global-search";
import { ANALYTICS_PORT } from "../core/ports/analytics.port";
import type { AnalyticsPort } from "../core/ports/analytics.port";

function listInput<T extends { query?: string; view: string }>({
  query,
  view: _view,
  ...filters
}: T) {
  return { ...filters, search: query };
}

async function rows<V extends string, T>(view: V, data: Promise<T>) {
  return { view, data: await data };
}

@Controller()
export class SearchController {
  private readonly logger = new Logger(SearchController.name);

  constructor(
    @Inject(ANALYTICS_PORT)
    private readonly analyticsPort: AnalyticsPort,
    private readonly globalSearchUseCase: GlobalSearchUseCase,
    private readonly experiments: ListExperimentsUseCase,
    private readonly protocols: ListProtocolsUseCase,
    private readonly macros: ListMacrosUseCase,
    private readonly workbooks: ListWorkbooksUseCase,
    private readonly organizations: ListOrganizationsUseCase,
    private readonly devices: ListIotDevicesUseCase,
  ) {}

  @Implement(searchContract.globalSearch)
  globalSearch(@Session() session: UserSession) {
    return implement(searchContract.globalSearch).handler(async ({ input }) => {
      const { view } = input;
      const userId = session.user.id;
      const logger = this.logger;
      switch (view) {
        case "experiment":
          return rows(view, listExperiments(this.experiments, userId, listInput(input), logger));
        case "protocol":
          return rows(view, listProtocols(this.protocols, userId, listInput(input), logger));
        case "macro":
          return rows(view, listMacros(this.macros, userId, listInput(input), logger));
        case "workbook":
          return rows(view, listWorkbooks(this.workbooks, userId, listInput(input), logger));
        case "organization":
          return rows(
            view,
            listOrganizations(this.organizations, userId, listInput(input), logger),
          );
        case "device":
          return rows(view, listIotDevices(this.devices, userId, listInput(input), logger));
      }

      const isCalibrationEnabled = await this.analyticsPort.isFeatureFlagEnabled(
        FEATURE_FLAGS.CALIBRATION,
        session.user,
      );

      const result = await this.globalSearchUseCase.execute(
        userId,
        input.query,
        input.limit,
        isCalibrationEnabled,
        { types: input.types, excludeTypes: input.excludeTypes, sort: input.sort },
      );

      if (result.isSuccess()) {
        return result.value;
      }

      return throwOrpcFailure(result, this.logger, "globalSearch");
    });
  }
}
