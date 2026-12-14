import { Injectable, Logger } from "@nestjs/common";

import type { ExperimentFilterQuery } from "@repo/api/domains/experiment/experiment.schema";
import type { IotDeviceFilterQuery } from "@repo/api/domains/iot/iot.schema";
import type { MacroFilterQuery } from "@repo/api/domains/macro/macro.schema";
import type { OrganizationDirectoryQuery } from "@repo/api/domains/organization/organization.schema";
import type { ProtocolFilterQuery } from "@repo/api/domains/protocol/protocol.schema";
import type { Visibility } from "@repo/api/domains/visibility/visibility.schema";
import type { WorkbookFilterQuery } from "@repo/api/domains/workbook/workbook.schema";
import { DEFAULT_PAGE_SIZE } from "@repo/api/shared/listing";
import type { PaginationQuery, ResourceScope } from "@repo/api/shared/listing";

import { formatDatesList } from "../../common/utils/date-formatter";
import { throwOrpcFailure } from "../../common/utils/orpc-fp";
import { toPage } from "../../common/utils/pagination";
import { ListExperimentsUseCase } from "../../experiments/application/use-cases/list-experiments/list-experiments";
import { ListIotDevicesUseCase } from "../../iot/application/use-cases/list-iot-devices/list-iot-devices";
import { ListMacrosUseCase } from "../../macros/application/use-cases/list-macros/list-macros";
import type { ActivityFilter, ActivityListing } from "../../metrics/application/activity-listing";
import { ListOrganizationsUseCase } from "../../organizations/application/use-cases/list-organizations/list-organizations";
import { ListProtocolsUseCase } from "../../protocols/application/use-cases/list-protocols/list-protocols";
import { ListWorkbooksUseCase } from "../../workbooks/application/use-cases/list-workbooks/list-workbooks";

@Injectable()
export class ResourceListService {
  private readonly logger = new Logger(ResourceListService.name);

  constructor(
    private readonly listExperiments: ListExperimentsUseCase,
    private readonly listProtocols: ListProtocolsUseCase,
    private readonly listMacros: ListMacrosUseCase,
    private readonly listWorkbooks: ListWorkbooksUseCase,
    private readonly listOrganizations: ListOrganizationsUseCase,
    private readonly listDevices: ListIotDevicesUseCase,
  ) {}

  experiments(userId: string, input: Omit<ExperimentFilterQuery, "filter">) {
    return this.activityList(input, this.listExperiments, {
      ...this.filters(userId, input),
      statuses: input.status,
    });
  }

  protocols(userId: string, input: Omit<ProtocolFilterQuery, "filter">) {
    return this.activityList(input, this.listProtocols, {
      ...this.filters(userId, input),
      families: input.family,
    });
  }

  async macros(userId: string, input: Omit<MacroFilterQuery, "filter">) {
    const result = await this.activityList(input, this.listMacros, {
      ...this.filters(userId, input),
      languages: input.language,
    });
    if (input.fields !== "summary") return result;
    const summary = <T extends { code?: string }>({ code: _code, ...row }: T) => row;
    return Array.isArray(result)
      ? result.map(summary)
      : { ...result, items: result.items.map(summary) };
  }

  workbooks(userId: string, input: Omit<WorkbookFilterQuery, "filter">) {
    return this.activityList(input, this.listWorkbooks, this.filters(userId, input));
  }

  async organizations(userId: string, input: OrganizationDirectoryQuery) {
    const result = await this.listOrganizations.execute(userId, {
      search: input.search,
      scope: input.scope,
      sort: input.sort,
      types: input.type,
    });
    return result.isSuccess() ? result.value : throwOrpcFailure(result, this.logger);
  }

  async devices(userId: string, input: IotDeviceFilterQuery) {
    const result = await this.listDevices.execute(userId, input);
    if (result.isFailure()) return throwOrpcFailure(result, this.logger, "listIotDevices");
    return Array.isArray(result.value)
      ? formatDatesList(result.value)
      : { ...result.value, items: formatDatesList(result.value.items) };
  }

  private filters<Sort>(
    userId: string,
    input: {
      search?: string;
      scope?: ResourceScope;
      sort?: Sort;
      visibility?: Visibility[];
    },
  ) {
    const { search, scope = "all", sort, visibility } = input;
    return { userId, search, sort, scope, visibilities: visibility };
  }

  /** Unpaged pickers get rows. Overview pages also need totals and activity availability. */
  private async activityList<
    Filter extends ActivityFilter,
    Row extends { id: string },
    PageRow extends Row,
  >(
    { page, pageSize = DEFAULT_PAGE_SIZE }: PaginationQuery,
    list: ActivityListing<Filter, Row, PageRow>,
    filter: NoInfer<Filter>,
  ) {
    if (page === undefined) {
      const result = await list.execute(filter);
      if (result.isFailure()) return throwOrpcFailure(result, this.logger);
      return formatDatesList(result.value);
    }

    const result = await list.executePaginated(page, pageSize, filter);
    if (result.isFailure()) return throwOrpcFailure(result, this.logger);
    return {
      ...toPage(result.value, page, pageSize, formatDatesList),
      activityAvailable: result.value.activityAvailable,
    };
  }
}
