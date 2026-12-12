import { Controller, Inject, Logger } from "@nestjs/common";
import { Implement, implement } from "@orpc/nest";
import { Session } from "@thallesp/nestjs-better-auth";
import type { UserSession } from "@thallesp/nestjs-better-auth";

import { FEATURE_FLAGS } from "@repo/analytics";
import { workbookContract } from "@repo/api/domains/workbook/workbook.contract";
import { DEFAULT_PAGE_SIZE, resolveListScope } from "@repo/api/shared/listing";

import { AuthorizationService } from "../../authorization/authorization.service";
import { CanAccess } from "../../authorization/can-access.decorator";
import { CanCreateInOrg } from "../../authorization/can-create-in-org.guard";
import { resolveResourceCapabilities } from "../../authorization/resource-capabilities";
import { formatDates, formatDatesList } from "../../common/utils/date-formatter";
import { isSuccess } from "../../common/utils/fp-utils";
import { throwOrpcFailure } from "../../common/utils/orpc-fp";
import { toPage } from "../../common/utils/pagination";
import { SetVisibilityUseCase } from "../../visibility/application/use-cases/set-visibility/set-visibility";
import { CreateWorkbookUseCase } from "../application/use-cases/create-workbook/create-workbook";
import { DeleteWorkbookUseCase } from "../application/use-cases/delete-workbook/delete-workbook";
import { GetWorkbookVersionUseCase } from "../application/use-cases/get-workbook-version/get-workbook-version";
import { GetWorkbookUseCase } from "../application/use-cases/get-workbook/get-workbook";
import { ListWorkbookVersionsUseCase } from "../application/use-cases/list-workbook-versions/list-workbook-versions";
import { ListWorkbooksUseCase } from "../application/use-cases/list-workbooks/list-workbooks";
import { PublishIfDriftedUseCase } from "../application/use-cases/publish-if-drifted/publish-if-drifted";
import { UpdateWorkbookUseCase } from "../application/use-cases/update-workbook/update-workbook";
import { ANALYTICS_PORT } from "../core/ports/analytics.port";
import type { AnalyticsPort } from "../core/ports/analytics.port";

@Controller()
export class WorkbookController {
  private readonly logger = new Logger(WorkbookController.name);

  constructor(
    private readonly createWorkbookUseCase: CreateWorkbookUseCase,
    private readonly getWorkbookUseCase: GetWorkbookUseCase,
    private readonly listWorkbooksUseCase: ListWorkbooksUseCase,
    private readonly updateWorkbookUseCase: UpdateWorkbookUseCase,
    private readonly deleteWorkbookUseCase: DeleteWorkbookUseCase,
    private readonly listWorkbookVersionsUseCase: ListWorkbookVersionsUseCase,
    private readonly getWorkbookVersionUseCase: GetWorkbookVersionUseCase,
    private readonly publishIfDriftedUseCase: PublishIfDriftedUseCase,
    private readonly setVisibilityUseCase: SetVisibilityUseCase,
    private readonly authz: AuthorizationService,
    @Inject(ANALYTICS_PORT) private readonly analyticsPort: AnalyticsPort,
  ) {}

  @CanCreateInOrg()
  @Implement(workbookContract.createWorkbook)
  createWorkbook(@Session() session: UserSession) {
    return implement(workbookContract.createWorkbook).handler(async ({ input }) => {
      const result = await this.createWorkbookUseCase.execute(
        input,
        session.user.id,
        input.organizationId ?? null,
      );

      if (result.isSuccess()) {
        return formatDates(result.value);
      }

      return throwOrpcFailure(result, this.logger);
    });
  }

  // One listing, two shapes: `page` presence is the only thing that switches it from a
  // bare array to the paged envelope, so a caller that sends no page is untouched.
  @Implement(workbookContract.listWorkbooks)
  listWorkbooks(@Session() session: UserSession) {
    return implement(workbookContract.listWorkbooks).handler(async ({ input }) => {
      const filter = {
        search: input.search,
        scope: resolveListScope(input),
        userId: session.user.id,
        sort: input.sort,
        visibilities: input.visibility,
      };

      if (input.page !== undefined) {
        const pageSize = input.pageSize ?? DEFAULT_PAGE_SIZE;
        const paged = await this.listWorkbooksUseCase.executePaginated(
          input.page,
          pageSize,
          filter,
        );
        if (paged.isSuccess()) {
          return {
            ...toPage(paged.value, input.page, pageSize, formatDatesList),
            activityAvailable: paged.value.activityAvailable,
          };
        }
        return throwOrpcFailure(paged, this.logger);
      }

      const result = await this.listWorkbooksUseCase.execute(filter);

      if (result.isSuccess()) {
        return formatDatesList(result.value);
      }

      return throwOrpcFailure(result, this.logger);
    });
  }

  @CanAccess({ resource: "workbook", action: "read" })
  @Implement(workbookContract.getWorkbook)
  getWorkbook(@Session() session: UserSession) {
    return implement(workbookContract.getWorkbook).handler(async ({ input }) => {
      const result = await this.getWorkbookUseCase.execute(input.id, session.user.id);

      if (isSuccess(result)) {
        // See the macro controller: capabilities drive capability-gated UI.
        const capabilities = await resolveResourceCapabilities(
          this.authz,
          session.user.id,
          "workbook",
          input.id,
        );
        return { ...formatDates(result.value), capabilities };
      }

      return throwOrpcFailure(result, this.logger);
    });
  }

  @CanAccess({ resource: "workbook", action: "update" })
  @Implement(workbookContract.updateWorkbook)
  updateWorkbook(@Session() session: UserSession) {
    return implement(workbookContract.updateWorkbook).handler(async ({ input }) => {
      const { id, ...body } = input;
      const result = await this.updateWorkbookUseCase.execute(id, body, session.user.id);

      if (result.isSuccess()) {
        return formatDates(result.value);
      }

      return throwOrpcFailure(result, this.logger);
    });
  }

  @CanAccess({ resource: "workbook", action: "manage" })
  @Implement(workbookContract.setVisibility)
  setVisibility() {
    return implement(workbookContract.setVisibility).handler(async ({ input }) => {
      const result = await this.setVisibilityUseCase.execute(
        "workbook",
        input.id,
        input.visibility,
      );
      if (result.isSuccess()) {
        return result.value;
      }
      return throwOrpcFailure(result, this.logger);
    });
  }

  @CanAccess({ resource: "workbook", action: "manage" })
  @Implement(workbookContract.deleteWorkbook)
  deleteWorkbook(@Session() session: UserSession) {
    return implement(workbookContract.deleteWorkbook).handler(async ({ input }) => {
      const allowVisibleAttachments = await this.analyticsPort.isFeatureFlagEnabled(
        FEATURE_FLAGS.WORKBOOK_DELETION,
        session.user,
      );
      const result = await this.deleteWorkbookUseCase.execute(
        input.id,
        session.user.id,
        allowVisibleAttachments,
      );

      if (result.isSuccess()) {
        return undefined;
      }

      return throwOrpcFailure(result, this.logger);
    });
  }

  @CanAccess({ resource: "workbook", action: "read" })
  @Implement(workbookContract.listWorkbookVersions)
  listWorkbookVersions() {
    return implement(workbookContract.listWorkbookVersions).handler(async ({ input }) => {
      const result = await this.listWorkbookVersionsUseCase.execute(input.id);

      if (result.isSuccess()) {
        return formatDatesList(result.value);
      }

      return throwOrpcFailure(result, this.logger);
    });
  }

  @CanAccess({ resource: "workbook", action: "update" })
  @Implement(workbookContract.publishWorkbookVersion)
  publishWorkbookVersion(@Session() session: UserSession) {
    return implement(workbookContract.publishWorkbookVersion).handler(async ({ input }) => {
      const result = await this.publishIfDriftedUseCase.execute(input.id, session.user.id);

      if (result.isSuccess()) {
        return formatDates(result.value);
      }

      return throwOrpcFailure(result, this.logger);
    });
  }

  @CanAccess({ resource: "workbook", action: "read" })
  @Implement(workbookContract.getWorkbookVersion)
  getWorkbookVersion() {
    return implement(workbookContract.getWorkbookVersion).handler(async ({ input }) => {
      const result = await this.getWorkbookVersionUseCase.execute(input.versionId, input.id);

      if (result.isSuccess()) {
        return formatDates(result.value);
      }

      return throwOrpcFailure(result, this.logger);
    });
  }
}
