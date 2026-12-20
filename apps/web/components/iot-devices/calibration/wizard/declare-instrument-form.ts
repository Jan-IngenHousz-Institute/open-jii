import type { z } from "zod";

import { zCreateBenchInstrumentDeclarationBody } from "@repo/api/domains/iot/calibration/iot-bench-instrument-declaration.schema";

/** The contract's own rules: a declaration the dialog accepts is one the API stores. */
export const declareInstrumentFormSchema = zCreateBenchInstrumentDeclarationBody;

export type DeclareInstrumentFormValues = z.infer<typeof declareInstrumentFormSchema>;

/** An unknown port is first probed at 115200 baud, so that is where declaring starts. */
export const DECLARE_INSTRUMENT_DEFAULTS: DeclareInstrumentFormValues = {
  name: "",
  identityCommand: "",
  identityText: "",
  baudRate: 115200,
  lineEnding: "lf",
  setpoints: [],
  readings: [],
  safeCommand: "",
};

export const EMPTY_DECLARED_SETPOINT: DeclareInstrumentFormValues["setpoints"][number] = {
  name: "",
  unit: "",
  command: "",
  min: 0,
  max: 1,
  decimals: 3,
};

export const EMPTY_DECLARED_READING: DeclareInstrumentFormValues["readings"][number] = {
  name: "",
  unit: "",
  command: "",
  pattern: "",
};
