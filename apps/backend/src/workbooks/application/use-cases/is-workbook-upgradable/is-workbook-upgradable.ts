import { Injectable, Logger } from "@nestjs/common";

import { Result, success } from "../../../../common/utils/fp-utils";
import { stableStringify } from "../../../../common/utils/stable-json";
import { MacroRepository } from "../../../../macros/core/repositories/macro.repository";
import { ProtocolRepository } from "../../../../protocols/core/repositories/protocol.repository";
import { sameWorkbookDesign } from "../../../core/models/workbook-version.model";
import { WorkbookDto } from "../../../core/models/workbook.model";
import { WorkbookVersionRepository } from "../../../core/repositories/workbook-version.repository";

@Injectable()
export class IsWorkbookUpgradableUseCase {
  private readonly logger = new Logger(IsWorkbookUpgradableUseCase.name);

  constructor(
    private readonly workbookVersionRepository: WorkbookVersionRepository,
    private readonly protocolRepository: ProtocolRepository,
    private readonly macroRepository: MacroRepository,
  ) {}

  async execute(workbook: WorkbookDto): Promise<Result<boolean>> {
    this.logger.log({
      msg: "Checking workbook upgradable",
      operation: "isWorkbookUpgradable",
      workbookId: workbook.id,
    });

    const latestResult = await this.workbookVersionRepository.getLatestVersion(workbook.id);
    if (latestResult.isFailure()) return latestResult;
    const latest = latestResult.value;
    if (!latest) return success(false);

    if (!sameWorkbookDesign(workbook, latest)) return success(true);

    const protocolIds = [
      ...new Set(
        workbook.cells.flatMap((c) => (c.type === "protocol" ? [c.payload.protocolId] : [])),
      ),
    ];
    const macroIds = [
      ...new Set(workbook.cells.flatMap((c) => (c.type === "macro" ? [c.payload.macroId] : []))),
    ];

    const [protocolsResult, macrosResult] = await Promise.all([
      this.protocolRepository.findByIds(protocolIds),
      this.macroRepository.findScriptsByIds(macroIds),
    ]);
    if (protocolsResult.isFailure()) return protocolsResult;
    if (macrosResult.isFailure()) return macrosResult;

    const snapshots = latest.entitySnapshots;
    for (const [id, p] of protocolsResult.value) {
      const snap = snapshots.protocols[id] as { code: unknown } | undefined;
      if (stableStringify(snap?.code) !== stableStringify(p.code)) return success(true);
    }
    for (const [id, m] of macrosResult.value) {
      const snap = snapshots.macros[id] as { code: string } | undefined;
      if (snap?.code !== m.code) return success(true);
    }

    return success(false);
  }
}
