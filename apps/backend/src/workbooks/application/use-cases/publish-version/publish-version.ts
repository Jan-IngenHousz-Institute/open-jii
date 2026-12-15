import { Injectable, Logger } from "@nestjs/common";

import { checkProtocol } from "@repo/api/domains/protocol/protocol-validator";
import type { WorkbookCell } from "@repo/api/domains/workbook/workbook-cells.schema";
import type { EntitySnapshots } from "@repo/api/domains/workbook/workbook-version.schema";

import { AuthorizationService } from "../../../../authorization/authorization.service";
import { ErrorCodes } from "../../../../common/utils/error-codes";
import { Result, failure, AppError } from "../../../../common/utils/fp-utils";
import { MacroRepository } from "../../../../macros/core/repositories/macro.repository";
import { NotificationDispatchService } from "../../../../notifications/application/services/notification-dispatch.service";
import { ProtocolRepository } from "../../../../protocols/core/repositories/protocol.repository";
import { SharingRepository } from "../../../../sharing/core/repositories/sharing.repository";
import type { WorkbookVersionDto } from "../../../core/models/workbook-version.model";
import type { WorkbookDto } from "../../../core/models/workbook.model";
import { WorkbookVersionRepository } from "../../../core/repositories/workbook-version.repository";
import { WorkbookRepository } from "../../../core/repositories/workbook.repository";

@Injectable()
export class PublishVersionUseCase {
  private readonly logger = new Logger(PublishVersionUseCase.name);

  constructor(
    private readonly workbookRepository: WorkbookRepository,
    private readonly workbookVersionRepository: WorkbookVersionRepository,
    private readonly protocolRepository: ProtocolRepository,
    private readonly macroRepository: MacroRepository,
    private readonly authz: AuthorizationService,
    private readonly sharingRepository: SharingRepository,
    private readonly notifications: NotificationDispatchService,
  ) {}

  // Always mints a new version. Callers gate via IsWorkbookUpgradableUseCase; reuse the latest if undrifted.
  async execute(
    workbookId: string,
    userId: string,
    options?: { forExperimentId?: string },
  ): Promise<Result<WorkbookVersionDto>> {
    const workbookResult = await this.workbookRepository.findById(workbookId);
    if (workbookResult.isFailure()) return workbookResult;

    const workbook = workbookResult.value;
    if (!workbook) {
      this.logger.warn({
        msg: "Workbook not found for publishing",
        errorCode: ErrorCodes.WORKBOOK_NOT_FOUND,
        operation: "publishVersion",
        workbookId,
      });
      return failure(AppError.notFound(`Workbook with ID ${workbookId} not found`));
    }

    // Minting a version snapshots the cells into durable, later-readable state, so
    // the publisher must be able to read the workbook itself — not just the entities
    // its cells reference (checked below). This is the choke point for every minting
    // caller (attach/upgrade/transfer), so a revoked grantee cannot capture
    // post-revocation state through a path that authorized some other resource.
    const workbookAccess = await this.authz.can(userId, {
      resourceType: "workbook",
      resourceId: workbookId,
      action: "read",
    });
    if (!workbookAccess.allow) {
      this.logger.warn({
        msg: "Publish denied: no read access to the workbook",
        operation: "publishVersion",
        workbookId,
        userId,
        reason: workbookAccess.reason,
      });
      return failure(
        workbookAccess.reason === "not-found"
          ? AppError.notFound(`Workbook with ID ${workbookId} not found`)
          : AppError.forbidden("You do not have access to this workbook"),
      );
    }

    const latestResult = await this.workbookVersionRepository.getLatestVersion(workbookId);
    if (latestResult.isFailure()) return latestResult;
    const nextVersion = latestResult.value ? latestResult.value.version + 1 : 1;

    const cells = workbook.cells as WorkbookCell[];
    const protocolIds = [
      ...new Set(cells.flatMap((c) => (c.type === "protocol" ? [c.payload.protocolId] : []))),
    ];
    const macroIds = [
      ...new Set(cells.flatMap((c) => (c.type === "macro" ? [c.payload.macroId] : []))),
    ];

    // A version snapshots the full code of every referenced protocol/macro, and the
    // snapshot is later readable through the workbook. Cells can name arbitrary
    // UUIDs, so without this a caller could exfiltrate a private macro/protocol's
    // code just by referencing it. A dangling ref (`not-found`) is tolerated —
    // nothing to snapshot, nothing to leak.
    //
    // Run in parallel: the checks are independent and read-only, and a large
    // workbook would otherwise serialize hundreds of multi-query authorizations.
    const refChecks = await Promise.all([
      ...protocolIds.map((id) =>
        this.authz
          .can(userId, { resourceType: "protocol", resourceId: id, action: "read" })
          .then((decision) => ({ kind: "protocol" as const, id, decision })),
      ),
      ...macroIds.map((id) =>
        this.authz
          .can(userId, { resourceType: "macro", resourceId: id, action: "read" })
          .then((decision) => ({ kind: "macro" as const, id, decision })),
      ),
    ]);
    const denied = refChecks.find((r) => !r.decision.allow && r.decision.reason !== "not-found");
    if (denied) {
      return failure(
        AppError.forbidden(
          `Cannot publish: no read access to referenced ${denied.kind} ${denied.id}`,
        ),
      );
    }

    const [protocolsResult, macrosResult] = await Promise.all([
      this.protocolRepository.findByIds(protocolIds),
      this.macroRepository.findScriptsByIds(macroIds),
    ]);
    if (protocolsResult.isFailure()) return protocolsResult;
    if (macrosResult.isFailure()) return macrosResult;

    const entitySnapshots: EntitySnapshots = { protocols: {}, macros: {} };
    for (const [id, p] of protocolsResult.value) {
      const checked = checkProtocol(p.code, p.family);
      if (checked.issues.length)
        this.logger.warn({
          operation: "publishVersion",
          profile: checked.plan?.profile,
          rules: checked.issues.map((i) => i.rule),
        });
      entitySnapshots.protocols[id] = { code: p.code, family: p.family };
    }
    for (const [id, m] of macrosResult.value) {
      entitySnapshots.macros[id] = { code: m.code, language: m.language };
    }

    this.logger.log({
      msg: "Publishing new workbook version",
      operation: "publishVersion",
      workbookId,
      version: nextVersion,
    });

    const createResult = await this.workbookVersionRepository.create({
      workbookId,
      version: nextVersion,
      cells: workbook.cells,
      metadata: workbook.metadata,
      entitySnapshots,
      createdBy: userId,
    });

    if (createResult.isFailure()) {
      this.logger.error({
        msg: "Failed to create workbook version",
        errorCode: ErrorCodes.WORKBOOK_VERSION_CREATE_FAILED,
        operation: "publishVersion",
        workbookId,
        version: nextVersion,
      });
      return createResult;
    }

    await this.notifyExperimentsBehind(
      workbook,
      createResult.value,
      userId,
      options?.forExperimentId,
    );

    return createResult;
  }

  /**
   * Tell the admins of every other experiment still on an older version. The
   * experiment the version was made for is about to be pinned to it, so it is left
   * out. A failure here leaves the version standing.
   */
  private async notifyExperimentsBehind(
    workbook: WorkbookDto,
    version: WorkbookVersionDto,
    userId: string,
    forExperimentId: string | undefined,
  ): Promise<void> {
    const context = {
      errorCode: ErrorCodes.INTERNAL_SERVER_ERROR,
      operation: "publishVersion",
      workbookId: workbook.id,
      workbookVersionId: version.id,
      version: version.version,
    };

    const behind = await this.workbookRepository.findExperimentsBehindVersion(
      workbook.id,
      version.id,
      forExperimentId,
    );
    if (behind.isFailure()) {
      this.logger.error({
        msg: "Failed to look up the experiments on an older version, nobody was notified",
        ...context,
        error: behind.error,
      });
      return;
    }

    for (const experiment of behind.value) {
      const adminIds = await this.sharingRepository.listAdminIds("experiment", experiment.id);
      if (adminIds.isFailure()) {
        this.logger.error({
          msg: "Failed to look up the experiment's admins, they were not notified",
          ...context,
          experimentId: experiment.id,
          error: adminIds.error,
        });
        continue;
      }

      // An experiment grant covers nothing on its workbook, so an admin who cannot read
      // the workbook would be told its name and sent to a Design tab they cannot open.
      const checks = await Promise.allSettled(
        adminIds.value.map((adminId) =>
          this.authz.can(adminId, {
            resourceType: "workbook",
            resourceId: workbook.id,
            action: "read",
          }),
        ),
      );
      const uncheckedAdminIds = adminIds.value.filter((_, i) => checks[i].status === "rejected");
      if (uncheckedAdminIds.length > 0) {
        this.logger.error({
          msg: "Failed to check whether the experiment's admins can read the workbook, they were not notified",
          ...context,
          experimentId: experiment.id,
          adminIds: uncheckedAdminIds,
          error: checks.find((check) => check.status === "rejected")?.reason as unknown,
        });
      }
      const readerIds = adminIds.value.filter((_, i) => {
        const check = checks[i];
        return check.status === "fulfilled" && check.value.allow;
      });

      const dispatched = await this.notifications.dispatch({
        type: "workbook_version_published",
        recipientIds: readerIds,
        actorId: userId,
        resource: { type: "experiment", id: experiment.id },
        params: {
          experimentName: experiment.name,
          workbookName: workbook.name,
          version: String(version.version),
        },
        // Every drifted save on a Design tab creates a version.
        onceUntilRead: true,
      });
      if (dispatched.isFailure()) {
        this.logger.error({
          msg: "Failed to notify the experiment's admins of the new version",
          ...context,
          experimentId: experiment.id,
          error: dispatched.error,
        });
      }
    }
  }
}
