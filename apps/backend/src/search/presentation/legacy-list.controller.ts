import { Controller } from "@nestjs/common";
import { Implement } from "@orpc/nest";
import { implement } from "@orpc/server";
import { Session } from "@thallesp/nestjs-better-auth";
import type { UserSession } from "@thallesp/nestjs-better-auth";

import { experimentContract } from "@repo/api/domains/experiment/experiment.contract";
import { iotContract } from "@repo/api/domains/iot/iot.contract";
import { macroContract } from "@repo/api/domains/macro/macro.contract";
import { organizationContract } from "@repo/api/domains/organization/organization.contract";
import { protocolContract } from "@repo/api/domains/protocol/protocol.contract";
import { workbookContract } from "@repo/api/domains/workbook/workbook.contract";

import { ResourceListService } from "./resource-list.service";

// Older clients still use the original routes and their filter aliases during the rollout.
@Controller()
export class LegacyListController {
  constructor(private readonly lists: ResourceListService) {}

  @Implement(experimentContract.listExperiments)
  listExperiments(@Session() session: UserSession) {
    return implement(experimentContract.listExperiments).handler(({ input }) =>
      this.lists.experiments(session.user.id, input),
    );
  }

  @Implement(protocolContract.listProtocols)
  listProtocols(@Session() session: UserSession) {
    return implement(protocolContract.listProtocols).handler(({ input }) =>
      this.lists.protocols(session.user.id, input),
    );
  }

  @Implement(macroContract.listMacros)
  listMacros(@Session() session: UserSession) {
    return implement(macroContract.listMacros).handler(({ input }) =>
      this.lists.macros(session.user.id, input),
    );
  }

  @Implement(workbookContract.listWorkbooks)
  listWorkbooks(@Session() session: UserSession) {
    return implement(workbookContract.listWorkbooks).handler(({ input }) =>
      this.lists.workbooks(session.user.id, input),
    );
  }

  @Implement(organizationContract.listOrganizations)
  listOrganizations(@Session() session: UserSession) {
    return implement(organizationContract.listOrganizations).handler(({ input }) =>
      this.lists.organizations(session.user.id, input),
    );
  }

  @Implement(iotContract.listIotDevices)
  listIotDevices(@Session() session: UserSession) {
    return implement(iotContract.listIotDevices).handler(({ input }) =>
      this.lists.devices(session.user.id, input),
    );
  }
}
