// The seeded procedures by name. A copy made in the library carries the same name with a
// suffix such as " (copy)", which these leave out.
export const MINIPAR_PAR_PROCEDURE = /\[Seed\] MiniPAR PAR calibration, manual bench(?! \()/;
export const MINIPAR_SPECTRAL_PROCEDURE =
  /\[Seed\] MiniPAR spectral PAR calibration, manual bench(?! \()/;
export const AMBIT_FACTORY_PROCEDURE = /\[Seed\] Ambit factory calibration(?! \()/;
export const MULTISPEQ_LED_PROCEDURE = /\[Seed\] MultispeQ LED calibration, tool board(?! \()/;

/** The serial the seed registers `[Seed] MiniPAR Sensor 01` under, which the unit on the port reports. */
export const SEEDED_MINIPAR_MAC = "A4:CF:12:6B:3E:01";
