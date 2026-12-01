/**
 * @repo/iot
 * Platform-agnostic IoT device communication package
 */

// ── Core ────────────────────────────────────────────
export type {
  TransportType,
  TransportCategory,
  DeviceType,
  Device,
  ConnectionStatus,
  DeviceConnectionInfo,
  DeviceTransportSupport,
} from "./core/types.js";
export {
  DEVICE_TRANSPORT_SUPPORT,
  getDeviceTransportSupport,
  isTransportSupported,
} from "./core/types.js";
export type { ITransportAdapter, TransportAdapterFactory } from "./transport/interface.js";
export type { IDeviceDriver, CommandResult, ExecuteOptions } from "./driver/driver-base.js";
export { DeviceDriver, DEFAULT_MAX_BUFFER_SIZE } from "./driver/driver-base.js";
export type { ICommandExecutor } from "./core/command-executor.js";
export { CommandExecutor } from "./core/command-executor.js";
export type { DeviceConfigDeliveryPayload } from "./core/onboarding.js";
export { deliverDeviceConfig, supportsConfigDelivery } from "./core/onboarding.js";

// ── Driver: MultispeQ ───────────────────────────────
export type {
  MultispeqStreamEvents,
  MultispeqCommandResult,
  MultispeqDeviceInfo,
} from "./driver/multispeq/interface.js";
export type {
  MultispeqCommandV1,
  MultispeqCommandV2,
  MultispeqCommand,
} from "./driver/multispeq/commands.js";
export {
  MULTISPEQ_CONSOLE,
  MULTISPEQ_COMMANDS_V1,
  MULTISPEQ_COMMANDS_V2,
  MULTISPEQ_COMMANDS,
} from "./driver/multispeq/commands.js";
export { MultispeqDriver } from "./driver/multispeq/driver.js";
export type {
  MultispeqTransportConfig,
  MultispeqTransportType,
} from "./driver/multispeq/config.js";
export { MULTISPEQ_SERIAL_DEFAULTS, MULTISPEQ_FRAMING } from "./driver/multispeq/config.js";
export type {
  ScanTimeoutOptions,
  VArrays,
} from "./driver/multispeq/multispeq-protocol-estimator.js";
export {
  estimateProtocolDurationMs,
  computeScanTimeoutMs,
  resolveCommandTimeoutMs,
  resolveNumericRef,
  resolveProtocolVariables,
  protocolRequiresInteraction,
  SCAN_TIMEOUT_DEFAULTS,
  MEASUREMENT_TIMEOUT_FLOOR_MS,
} from "./driver/multispeq/multispeq-protocol-estimator.js";

// ── Driver: Generic ─────────────────────────────────
export type {
  GenericDeviceEvents,
  GenericDeviceInfo,
  GenericInfoResponse,
  GenericCommandResponse,
  GenericDeviceConfig,
  GenericMeasurementData,
} from "./driver/generic/interface.js";
export type {
  GenericCommand,
  GenericRequiredCommand,
  GenericOptionalCommand,
  GenericCommandWithParams,
  CustomCommandWithParams,
} from "./driver/generic/commands.js";
export {
  GENERIC_COMMANDS,
  GENERIC_REQUIRED_COMMANDS,
  GENERIC_OPTIONAL_COMMANDS,
} from "./driver/generic/commands.js";
export { GenericDeviceDriver } from "./driver/generic/driver.js";
export type { GenericDeviceTransportConfig, GenericDriverConfig } from "./driver/generic/config.js";
export {
  GENERIC_BLE_UUIDS,
  GENERIC_SERIAL_DEFAULTS,
  GENERIC_FRAMING,
} from "./driver/generic/config.js";
export { GenericCommandConnector } from "./driver/generic/command-connector.js";
export type {
  GenericCommandConnectorConfig,
  GenericCommandConnectorEvents,
} from "./driver/generic/command-connector.js";

// ── Ambit driver (text console, command/response) ───
export { AmbitDriver } from "./driver/ambit/driver.js";
export type { AmbitDriverConfig } from "./driver/ambit/config.js";
export { AMBIT_SERIAL_DEFAULTS, AMBIT_FRAMING } from "./driver/ambit/config.js";
export {
  AMBIT_COMMANDS,
  AMBIT_SILENT_COMMANDS,
  AMBIT_BASELINE_SAVED,
  AMBIT_CURRENTS_SET,
  AMBIT_TRACE_DONE,
} from "./driver/ambit/commands.js";

// Bench instruments: rig equipment a calibration drives but never measures with.
export type {
  BenchInstrument,
  InstrumentReading,
  InstrumentSetpoint,
} from "./instrument/interface.js";
export {
  identityMatches,
  handshakeMatches,
  findSetpoint,
  findReading,
} from "./instrument/interface.js";
export { KiprimDcSource } from "./instrument/kiprim/instrument.js";
export { MicroPythonParReference } from "./instrument/micropython-par/instrument.js";
export type { MicroPythonParConfig } from "./instrument/micropython-par/instrument.js";
export { MICROPYTHON_COMMANDS } from "./instrument/micropython-par/commands.js";
export type { KiprimConfig } from "./instrument/kiprim/instrument.js";
export { KIPRIM_COMMANDS, KIPRIM_LIMITS } from "./instrument/kiprim/commands.js";
export { CalitoolSpectralBoard } from "./instrument/calitool/instrument.js";
export type { CalitoolConfig } from "./instrument/calitool/instrument.js";
export { CALITOOL_COMMANDS, CALITOOL_LIMITS } from "./instrument/calitool/commands.js";
export { MiniParReference } from "./instrument/minipar-reference/instrument.js";
export type { MiniParReferenceConfig } from "./instrument/minipar-reference/instrument.js";
export {
  BENCH_INSTRUMENTS,
  identifyBenchInstrument,
  benchInstrumentForHandshake,
} from "./instrument/registry.js";
export type {
  BenchInstrumentFactory,
  BenchIdentification,
  BenchUnrecognised,
} from "./instrument/registry.js";

// What a definition may declare, summarised from the registries that decide it.
export {
  benchInstrumentSummaries,
  familyCalibrationCapabilities,
} from "./calibration/capabilities.js";
export type {
  BenchInstrumentSummary,
  DeviceSetpointSummary,
  FamilyCalibrationCapabilities,
  WritableCoefficient,
} from "./calibration/capabilities.js";

// Calibration write-back: approved coefficients become family console commands.
export {
  CALIBRATION_WRITERS,
  canWriteCalibration,
  writableCalibrationBlocks,
  formatCoefficient,
  writeCalibrationBlocks,
} from "./calibration/write-back.js";
export type {
  AppliedCalibrationBlocks,
  BlockReadback,
  BlockWriters,
  CalibrationWriteResults,
  CoefficientValue,
  CoefficientWriteResult,
  CoefficientWriter,
  FamilyCalibrationWriters,
  WriteCalibrationOptions,
} from "./calibration/write-back.js";

// Capture procedures: the declared steps a calibration runs at a bench.
export {
  runCaptureProcedure,
  runVerificationProcedure,
  bindBenchInstrument,
  shutdownRig,
  MAX_SERIES_CELL_TEXT,
} from "./procedure/interpreter.js";
export type {
  ProcedureContext,
  RigBinding,
  ReadTarget,
  SetpointTarget,
} from "./procedure/interpreter.js";
export {
  ProcedureAborted,
  ProcedureDeclined,
  ProcedureRigError,
  ProcedureStopped,
} from "./procedure/operator.js";
export type {
  OperatorPort,
  OperatorReading,
  ProcedureProgress,
  PromptNext,
} from "./procedure/operator.js";
export {
  requiredSeriesNames,
  requiredRoles,
  DUT_ROLE,
  SWEEP_STIMULUS_COLUMN,
} from "./procedure/types.js";

// Setpoints the device under test applies itself, the sibling of a bench instrument's.
export { DEVICE_SETPOINTS, bindDeviceSetpoints } from "./procedure/device-setpoints.js";
export type { DeviceSetpoint } from "./procedure/device-setpoints.js";
export type {
  CaptureProcedure,
  CaptureResult,
  CapturePayload,
  ProcedureStep,
  ProcedureRead,
  SeriesRow,
  SeriesCell,
  SetpointValue,
} from "./procedure/types.js";

export {
  parseAmbitBootDump,
  parseAmbitBootLine,
  ambitStoredCoefficients,
  AMBIT_BOOT_DUMP_MAX_LINES,
} from "./driver/ambit/device-info.js";
export type { AmbitDeviceInfo, AmbitMetadata } from "./driver/ambit/device-info.js";
export type {
  AmbitParReading,
  AmbitTempReading,
  AmbitStreamEvents,
} from "./driver/ambit/interface.js";

// ── MiniPAR driver (LINE + JSON protocol modes) ─────
export { MiniParDriver } from "./driver/minipar/driver.js";
export type { MiniParDriverConfig } from "./driver/minipar/config.js";
export { MINIPAR_SERIAL_DEFAULTS, MINIPAR_FRAMING } from "./driver/minipar/config.js";
export { MINIPAR_COMMANDS } from "./driver/minipar/commands.js";
export type {
  MiniParMeasurementEnvelope,
  MiniParStreamEvents,
} from "./driver/minipar/interface.js";

// ── Device identity ─────────────────────────────────
export type { DeviceIdentity, SensorFamily } from "./core/families.js";
export { SENSOR_FAMILIES, isSensorFamily } from "./core/families.js";
export type { IdentifiedDevice, IdentifyDeviceOptions } from "./core/identify-device.js";
export { identifyDevice, createConnectorForFamily } from "./core/identify-device.js";

// ── Logger (public DI contract) ─────────────────────
export type { Logger } from "./utils/logger/logger.js";
export { defaultLogger } from "./utils/logger/logger.js";
