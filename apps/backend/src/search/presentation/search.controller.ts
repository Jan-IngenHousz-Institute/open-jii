import { Controller, Inject, Logger } from "@nestjs/common";
import { Implement, implement } from "@orpc/nest";
import { Session } from "@thallesp/nestjs-better-auth";
import type { UserSession } from "@thallesp/nestjs-better-auth";

import { FEATURE_FLAGS } from "@repo/analytics";
import { searchContract } from "@repo/api/domains/search/search.contract";

import { formatDatesList } from "../../common/utils/date-formatter";
import { throwOrpcFailure } from "../../common/utils/orpc-fp";
import { ListExperimentsUseCase } from "../../experiments/application/use-cases/list-experiments/list-experiments";
import { ListIotDevicesUseCase } from "../../iot/application/use-cases/list-iot-devices/list-iot-devices";
import { ListMacrosUseCase } from "../../macros/application/use-cases/list-macros/list-macros";
import { ListOrganizationsUseCase } from "../../organizations/application/use-cases/list-organizations/list-organizations";
import { ListProtocolsUseCase } from "../../protocols/application/use-cases/list-protocols/list-protocols";
import { ListWorkbooksUseCase } from "../../workbooks/application/use-cases/list-workbooks/list-workbooks";
import { GlobalSearchUseCase } from "../application/use-cases/global-search/global-search";
import { ANALYTICS_PORT } from "../core/ports/analytics.port";
import type { AnalyticsPort } from "../core/ports/analytics.port";
import { listFilters, listResponse } from "./list-response";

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
          return {
            view,
            data: await listResponse(input, logger, this.experiments, {
              ...listFilters(userId, input),
              statuses: input.status,
            }),
          };
        case "protocol":
          return {
            view,
            data: await listResponse(input, logger, this.protocols, {
              ...listFilters(userId, input),
              families: input.family,
            }),
          };
        case "workbook":
          return {
            view,
            data: await listResponse(input, logger, this.workbooks, listFilters(userId, input)),
          };
        case "macro": {
          const data = await listResponse(input, logger, this.macros, {
            ...listFilters(userId, input),
            languages: input.language,
          });
          if (input.fields !== "summary") return { view, data };
          const summary = <T extends { code?: string }>({ code: _code, ...row }: T) => row;
          return {
            view,
            data: Array.isArray(data)
              ? data.map(summary)
              : { ...data, items: data.items.map(summary) },
          };
        }
        case "organization": {
          const result = await this.organizations.execute(userId, {
            search: input.query,
            scope: input.scope,
            sort: input.sort,
            types: input.type,
          });
          if (result.isFailure()) return throwOrpcFailure(result, logger);
          return { view, data: result.value };
        }
        case "device": {
          const { view: _view, query: search, ...filters } = input;
          const result = await this.devices.execute(userId, { ...filters, search });
          if (result.isFailure()) return throwOrpcFailure(result, logger, "listIotDevices");
          const data = result.value;
          return {
            view,
            data: Array.isArray(data)
              ? formatDatesList(data)
              : { ...data, items: formatDatesList(data.items) },
          };
        }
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
