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
} from "./core/types.ts";
export {
  DEVICE_TRANSPORT_SUPPORT,
  getDeviceTransportSupport,
  isTransportSupported,
} from "./core/types.ts";
export type {
  ITransportAdapter,
  IReopenableTransportAdapter,
  SerialPortSettings,
  TransportAdapterFactory,
} from "./transport/interface.ts";
export type { IDeviceDriver, CommandResult, ExecuteOptions } from "./driver/driver-base.ts";
export { DeviceDriver, DEFAULT_MAX_BUFFER_SIZE } from "./driver/driver-base.ts";
export type { ICommandExecutor } from "./core/command-executor.ts";
export { CommandExecutor } from "./core/command-executor.ts";
export type { DeviceConfigDeliveryPayload } from "./core/onboarding.ts";
export { deliverDeviceConfig, supportsConfigDelivery } from "./core/onboarding.ts";

// ── Driver: MultispeQ ───────────────────────────────
export type {
  MultispeqStreamEvents,
  MultispeqCommandResult,
  MultispeqDeviceInfo,
} from "./driver/multispeq/interface.ts";
export type {
  MultispeqCommandV1,
  MultispeqCommandV2,
  MultispeqCommand,
} from "./driver/multispeq/commands.ts";
export {
  MULTISPEQ_CONSOLE,
  MULTISPEQ_COMMANDS_V1,
  MULTISPEQ_COMMANDS_V2,
  MULTISPEQ_COMMANDS,
} from "./driver/multispeq/commands.ts";
export { MultispeqDriver } from "./driver/multispeq/driver.ts";
export type {
  MultispeqTransportConfig,
  MultispeqTransportType,
} from "./driver/multispeq/config.ts";
export { MULTISPEQ_SERIAL_DEFAULTS, MULTISPEQ_FRAMING } from "./driver/multispeq/config.ts";
export type {
  ScanTimeoutOptions,
  VArrays,
} from "./driver/multispeq/multispeq-protocol-estimator.ts";
export {
  estimateProtocolDurationMs,
  computeScanTimeoutMs,
  resolveCommandTimeoutMs,
  resolveNumericRef,
  resolveProtocolVariables,
  protocolRequiresInteraction,
  SCAN_TIMEOUT_DEFAULTS,
  MEASUREMENT_TIMEOUT_FLOOR_MS,
} from "./driver/multispeq/multispeq-protocol-estimator.ts";

// ── Driver: Generic ─────────────────────────────────
export type {
  GenericDeviceEvents,
  GenericDeviceInfo,
  GenericInfoResponse,
  GenericCommandResponse,
  GenericDeviceConfig,
  GenericMeasurementData,
} from "./driver/generic/interface.ts";
export type {
  GenericCommand,
  GenericRequiredCommand,
  GenericOptionalCommand,
  GenericCommandWithParams,
  CustomCommandWithParams,
} from "./driver/generic/commands.ts";
export {
  GENERIC_COMMANDS,
  GENERIC_REQUIRED_COMMANDS,
  GENERIC_OPTIONAL_COMMANDS,
} from "./driver/generic/commands.ts";
export { GenericDeviceDriver } from "./driver/generic/driver.ts";
export type { GenericDeviceTransportConfig, GenericDriverConfig } from "./driver/generic/config.ts";
export {
  GENERIC_BLE_UUIDS,
  GENERIC_SERIAL_DEFAULTS,
  GENERIC_FRAMING,
} from "./driver/generic/config.ts";
export { GenericCommandConnector } from "./driver/generic/command-connector.ts";
export type {
  GenericCommandConnectorConfig,
  GenericCommandConnectorEvents,
} from "./driver/generic/command-connector.ts";

// ── Ambit driver (text console, command/response) ───
export { AmbitDriver } from "./driver/ambit/driver.ts";
export type { AmbitDriverConfig } from "./driver/ambit/config.ts";
export { AMBIT_SERIAL_DEFAULTS, AMBIT_FRAMING } from "./driver/ambit/config.ts";
export {
  AMBIT_COMMANDS,
  AMBIT_SILENT_COMMANDS,
  AMBIT_BASELINE_SAVED,
  AMBIT_CURRENTS_SET,
  AMBIT_TRACE_DONE,
} from "./driver/ambit/commands.ts";

// Bench instruments: rig equipment a calibration drives but never measures with.
export type {
  BenchInstrument,
  InstrumentReading,
  InstrumentSetpoint,
} from "./instrument/interface.ts";
export {
  identityMatches,
  handshakeMatches,
  findSetpoint,
  findReading,
} from "./instrument/interface.ts";
export { KiprimDcSource } from "./instrument/kiprim/instrument.ts";
export { MicroPythonParReference } from "./instrument/micropython-par/instrument.ts";
export type { MicroPythonParConfig } from "./instrument/micropython-par/instrument.ts";
export { MICROPYTHON_COMMANDS } from "./instrument/micropython-par/commands.ts";
export type { KiprimConfig } from "./instrument/kiprim/instrument.ts";
export { KIPRIM_COMMANDS, KIPRIM_LIMITS } from "./instrument/kiprim/commands.ts";
export { CalitoolSpectralBoard } from "./instrument/calitool/instrument.ts";
export type { CalitoolConfig } from "./instrument/calitool/instrument.ts";
export { CALITOOL_COMMANDS, CALITOOL_LIMITS } from "./instrument/calitool/commands.ts";
export { MiniParReference } from "./instrument/minipar-reference/instrument.ts";
export type { MiniParReferenceConfig } from "./instrument/minipar-reference/instrument.ts";
export { DeclaredBenchInstrument } from "./instrument/declared/instrument.ts";
export type { DeclaredInstrumentConfig } from "./instrument/declared/instrument.ts";
export {
  DECLARED_LINE_ENDINGS,
  DECLARED_MODEL_PREFIX,
  DECLARED_VALUE_PLACEHOLDER,
} from "./instrument/declared/declaration.ts";
export type {
  BenchInstrumentDeclaration,
  DeclaredLineEnding,
  DeclaredReading,
  DeclaredSetpoint,
} from "./instrument/declared/declaration.ts";
export {
  BENCH_INSTRUMENTS,
  identifyBenchInstrument,
  benchInstrumentForHandshake,
  declarationsForHandshake,
  identifyDeclaredInstrument,
  suggestedIdentityText,
  askPort,
} from "./instrument/registry.ts";
export type {
  BenchInstrumentFactory,
  BenchIdentification,
  BenchUnrecognised,
  DeclaredIdentification,
  DeclaredUnrecognised,
} from "./instrument/registry.ts";

// What a definition may declare, summarised from the registries that decide it.
export {
  benchInstrumentSummaries,
  familyCalibrationCapabilities,
} from "./calibration/capabilities.ts";
export type {
  BenchInstrumentSummary,
  DeviceSetpointSummary,
  FamilyCalibrationCapabilities,
  WritableCoefficient,
} from "./calibration/capabilities.ts";

// Calibration write-back: approved coefficients become family console commands.
export {
  CALIBRATION_WRITERS,
  canWriteCalibration,
  writableCalibrationBlocks,
  formatCoefficient,
  isWorthWritingAgain,
  mayBeOnDevice,
  mayHoldPartOfWrite,
  standingWrites,
  writeCalibrationBlocks,
  writeReach,
} from "./calibration/write-back.ts";
export type {
  AppliedCalibrationBlocks,
  BlockReadback,
  BlockWriters,
  CalibrationWriteOutcome,
  CalibrationWriteResults,
  CoefficientValue,
  CoefficientWriteResult,
  CoefficientWriter,
  DeviceExchange,
  FamilyCalibrationWriters,
  WriteCalibrationOptions,
  WriteReach,
} from "./calibration/write-back.ts";

export {
  STORED_READ_TIMEOUT_MS,
  readStoredCoefficients,
} from "./calibration/stored-coefficients.ts";
export type { StoredCoefficients } from "./calibration/stored-coefficients.ts";

// Capture procedures: the declared steps a calibration runs at a bench.
export {
  runCaptureProcedure,
  runVerificationProcedure,
  bindBenchInstrument,
  MAX_SERIES_CELL_TEXT,
} from "./procedure/interpreter.ts";
export type {
  ProcedureContext,
  ProcedureDevice,
  RigBinding,
  NameTarget,
  ReadTarget,
  SetpointTarget,
} from "./procedure/interpreter.ts";
export {
  DeviceNameRefused,
  ProcedureAborted,
  ProcedureDeclined,
  ProcedureRigError,
  ProcedureStopped,
  UnitNameMismatch,
} from "./procedure/operator.ts";
export type {
  NameChange,
  OperatorPort,
  OperatorReading,
  ProcedureProgress,
  PromptNext,
  UnitNameMismatchDetails,
} from "./procedure/operator.ts";
export {
  requiredSeriesNames,
  requiredRoles,
  writesDeviceName,
  DEVICE_NAME_PLACEHOLDER,
  DUT_ROLE,
  SWEEP_STIMULUS_COLUMN,
} from "./procedure/types.ts";

// Setpoints the device under test applies itself, the sibling of a bench instrument's.
export { DEVICE_SETPOINTS, bindDeviceSetpoints } from "./procedure/device-setpoints.ts";
export type { DeviceSetpoint, DeviceSetpointTarget } from "./procedure/device-setpoints.ts";

// The name a procedure writes onto the device under test, with each family's limits.
export {
  DEVICE_NAME_MAX_LENGTH,
  bindDeviceName,
  deviceNameIssue,
} from "./procedure/device-name.ts";
export type { DeviceNameRule } from "./procedure/device-name.ts";
export type {
  CaptureProcedure,
  CaptureResult,
  CapturePayload,
  ProcedureStep,
  ProcedureRead,
  SeriesRow,
  SeriesCell,
  SetpointValue,
  UnitNameWrite,
} from "./procedure/types.ts";

export {
  parseAmbitBootDump,
  parseAmbitBootLine,
  ambitStoredCoefficients,
  AMBIT_BOOT_DUMP_MAX_LINES,
} from "./driver/ambit/device-info.ts";
export type { AmbitDeviceInfo, AmbitMetadata } from "./driver/ambit/device-info.ts";
export type { AmbitDeviceState } from "./driver/ambit/device-state.ts";
export type {
  AmbitParReading,
  AmbitTempReading,
  AmbitStreamEvents,
} from "./driver/ambit/interface.ts";

// ── MiniPAR driver (LINE + JSON protocol modes) ─────
export { MiniParDriver } from "./driver/minipar/driver.ts";
export type { MiniParDriverConfig } from "./driver/minipar/config.ts";
export { MINIPAR_SERIAL_DEFAULTS, MINIPAR_FRAMING } from "./driver/minipar/config.ts";
export { MINIPAR_COMMANDS, MINIPAR_SERIAL_PROTOCOL } from "./driver/minipar/commands.ts";
export type {
  MiniParMeasurementEnvelope,
  MiniParStreamEvents,
} from "./driver/minipar/interface.ts";

// ── Ambyte driver (console v1 and framed service v1) ──
export { AmbyteDriver } from "./driver/ambyte/driver.ts";
export type { AmbyteDriverConfig } from "./driver/ambyte/config.ts";
export { AMBYTE_SERIAL_DEFAULTS, AMBYTE_FRAMING } from "./driver/ambyte/config.ts";
export {
  AMBYTE_COMMANDS,
  AMBYTE_SERVICE_ACTIONS,
  AMBYTE_IDENTITY,
  AMBYTE_STATUS_WIFI,
  AMBYTE_SERVICE_VERSION,
  AMBYTE_SERVICE_EXIT,
  ambyteRtcSet,
  ambyteServiceBind,
} from "./driver/ambyte/commands.ts";
export type {
  AmbyteConsoleCommand,
  AmbyteConsoleReply,
  AmbyteServiceAction,
} from "./driver/ambyte/commands.ts";
export {
  AmbyteRefusal,
  AmbyteTransportError,
  AmbyteUnknownOutcome,
} from "./driver/ambyte/errors.ts";
export { AmbyteServiceSession } from "./driver/ambyte/service-session.ts";
export {
  AMBYTE_SERVICE_REASONS,
  AMBYTE_SERVICE_REQUIRED_ACTIONS,
} from "./driver/ambyte/service-frame.ts";
export type {
  AmbyteClockReading,
  AmbyteIdentity,
  AmbyteScheduleSource,
  AmbyteScheduleState,
  AmbyteServiceVersion,
  AmbyteStorage,
  AmbyteStreamEvents,
  AmbyteWifiReading,
} from "./driver/ambyte/interface.ts";

// ── Device identity ─────────────────────────────────
export type { DeviceIdentity, SensorFamily } from "./core/families.ts";
export { SENSOR_FAMILIES, isSensorFamily } from "./core/families.ts";
export type { IdentifiedDevice, IdentifyDeviceOptions } from "./core/identify-device.ts";
export {
  identifyDevice,
  createConnectorForFamily,
  canReadSerialOverInfo,
  readSerialOverInfo,
  readsSerialOnIdentify,
} from "./core/identify-device.ts";

// ── Logger (public DI contract) ─────────────────────
export type { Logger } from "./utils/logger/logger.ts";
export { defaultLogger } from "./utils/logger/logger.ts";

export type {
  BootloaderEntry,
  BootloaderExit,
  FlashChip,
  FlashFamily,
  FlashFamilySpec,
  FlashRange,
  FlashRegionSpec,
} from "./flash/flash-families.ts";
export {
  FLASH_FAMILIES,
  FLASH_FAMILY_SPECS,
  FLASH_SECTOR_BYTES,
  ROM_BAUD_RATE,
  isFlashFamily,
} from "./flash/flash-families.ts";
export type { FlashImage, FlashRefusal } from "./flash/flash-plan.ts";
export { FlashPlan, FlashRefusedError } from "./flash/flash-plan.ts";
export type { BootloaderUnit, FlashBootloader, FlashProgress } from "./flash/flash-bootloader.ts";
export { Md5 } from "./flash/md5.ts";
export type { FlashManifestFile } from "./flash/flash-manifest.ts";
export { FLASH_MANIFEST_ASSET, FlashManifest, FlashManifestError } from "./flash/flash-manifest.ts";
export type { AmbyteBundleFile } from "./flash/ambyte-flash-bundle.ts";
export {
  AMBYTE_FLASHER_ARGS,
  AmbyteFlashBundle,
  AmbyteFlashBundleError,
} from "./flash/ambyte-flash-bundle.ts";
export type { AmbyteImageRefusal } from "./flash/ambyte-app-image.ts";
export {
  AMBYTE_RELEASE_KEY_DIGESTS,
  AmbyteAppImage,
  AmbyteImageRefusedError,
} from "./flash/ambyte-app-image.ts";
