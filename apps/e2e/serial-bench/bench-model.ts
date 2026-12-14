/** What a simulated MiniPAR truly is, which a calibration has to recover from its readings. */
export interface MiniParTruth {
  /** Reference PAR = slope * par_raw + intercept. */
  slope: number;
  intercept: number;
  /** The per-channel weights that turn the unit's basic counts into par_raw. */
  channelCoefficients: readonly number[];
}

/** The largest count the spectral chip's 16-bit channels hold. */
const FULL_SCALE_COUNTS = 65_535;

/** mulberry32: small, fast and the same on every run for one seed. */
function seededUniform(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

/**
 * One bench: a light the spec sets, read by every sensor on it with that sensor's own true
 * coefficients plus a little seeded noise. Nothing here knows a fit; a calibration has to
 * recover one from the readings.
 */
export class BenchModel {
  private par = 0;
  private spectrum: readonly number[];
  private readonly uniform: () => number;

  constructor(
    seed: number,
    private readonly channels = 10,
  ) {
    this.uniform = seededUniform(seed);
    this.spectrum = Array.from({ length: channels }, () => 1 / channels);
  }

  /** The PAR a perfect reference reads now: what the operator types in a manual calibration. */
  get referencePar(): number {
    return this.par;
  }

  /** Sets the light's PAR, and optionally how its power spreads over the sensor's bands. */
  setLight(par: number, spectrum: readonly number[] = this.spectrum): void {
    if (spectrum.length !== this.channels) {
      throw new Error(`A light on this bench has ${this.channels} bands, not ${spectrum.length}`);
    }
    this.par = par;
    this.spectrum = spectrum;
  }

  miniParSensor(truth: MiniParTruth, relativeNoise = 1e-4): SpectralSensor {
    if (truth.channelCoefficients.length !== this.channels) {
      throw new Error(`A MiniPAR on this bench has ${this.channels} channel coefficients`);
    }
    return new SpectralSensor(this, truth, relativeNoise);
  }

  /** Basic counts per band for a sensor, before the chip quantises them. */
  basicCountsFor(truth: MiniParTruth, relativeNoise: number): number[] {
    const parRaw = (this.par - truth.intercept) / truth.slope;
    const weighted = this.spectrum.reduce(
      (sum, share, index) => sum + share * (truth.channelCoefficients[index] ?? 0),
      0,
    );

    return this.spectrum.map(
      (share) => ((parRaw * share) / weighted) * (1 + relativeNoise * this.gaussian()),
    );
  }

  /** Box-Muller over the seeded uniform source. */
  private gaussian(): number {
    const u = Math.max(this.uniform(), Number.MIN_VALUE);
    const v = this.uniform();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  }
}

/** A spectral chip on the bench, as the firmware reads it. */
export class SpectralSensor {
  constructor(
    private readonly bench: BenchModel,
    readonly truth: MiniParTruth,
    private readonly relativeNoise: number,
  ) {}

  /**
   * Whole counts per channel at the chip's current gain and integration time, which the
   * firmware divides back into basic counts.
   */
  rawCounts(basicCountDivisor: number): number[] {
    return this.bench
      .basicCountsFor(this.truth, this.relativeNoise)
      .map((basic) =>
        Math.min(FULL_SCALE_COUNTS, Math.max(0, Math.round(basic * basicCountDivisor))),
      );
  }
}
