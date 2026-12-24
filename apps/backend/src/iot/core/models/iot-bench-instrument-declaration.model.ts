import type { BenchInstrumentDeclarationContent } from "@repo/api/domains/iot/calibration/iot-bench-instrument-declaration.schema";

export type BenchInstrumentDeclarationRevisionDto = BenchInstrumentDeclarationContent & {
  declarationId: string;
  revision: number;
  createdBy: string;
  createdAt: Date;
};

/** A revision read through a calibration that names it, with the organization that declared it. */
export type CalibrationRigDeclarationDto = BenchInstrumentDeclarationRevisionDto & {
  organizationId: string | null;
  organizationName: string | null;
};

export interface BenchInstrumentDeclarationRevisionSummaryDto {
  revision: number;
  createdBy: string;
  createdAt: Date;
}

/** The rows carry Dates; the controller's `formatDates` is what makes the wire shape. */
export interface BenchInstrumentDeclarationDto {
  id: string;
  organizationId: string;
  createdBy: string;
  createdAt: Date;
  updatedAt: Date;
  latestRevision: BenchInstrumentDeclarationRevisionDto;
}

export type BenchInstrumentDeclarationDetailDto = BenchInstrumentDeclarationDto & {
  revisions: BenchInstrumentDeclarationRevisionSummaryDto[];
};
