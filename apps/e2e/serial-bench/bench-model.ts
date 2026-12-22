/** What a simulated MiniPAR truly is, which a calibration has to recover from its readings. */
export interface MiniParTruth {
  /** Reference PAR = slope * par_raw + intercept. */
  slope: number;
  intercept: number;
  /** The per-channel weights that turn the unit's basic counts into par_raw. */
  channelCoefficients: readonly number[];
  /** The eFuse MAC the unit reports as its serial, `AA:BB:CC:DD:EE:FF`. */
  mac: string;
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

  /** The LEDs of a MultispeQ seated on the tool board, which its spectrometer reads. */
  ledPanel(truths: ReadonlyMap<number, LedTruth>, relativeNoise = 1e-4): LedPanel {
    return new LedPanel(truths, relativeNoise, () => this.gaussian());
  }

  /** A set of SPAD cards to clamp in a MultispeQ, read through the unit's clamp LEDs. */
  chlorophyllCards(
    panels: ReadonlyMap<number, number>,
    truth: SpadTruth,
    relativeNoise = 1e-4,
  ): ChlorophyllCards {
    return new ChlorophyllCards(panels, truth, relativeNoise, () => this.gaussian());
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

/**
 * One MultispeQ LED as the tool board's spectrometer sees it. At a DAC level above zero it puts
 * `slope * level + intercept` basic counts on one channel, and never less than none; the other
 * channels see nothing of it.
 */
export interface LedTruth {
  channel: number;
  slope: number;
  intercept: number;
}

/** The light a MultispeQ's LEDs put on the tool board: what one console drives, the other reads. */
export class LedPanel {
  private readonly levels = new Map<number, number>();

  constructor(
    readonly truths: ReadonlyMap<number, LedTruth>,
    private readonly relativeNoise: number,
    private readonly gaussian: () => number,
  ) {}

  drive(led: number, level: number): void {
    this.levels.set(led, level);
  }

  /** The DAC level the LED was last driven to; an LED never driven is dark. */
  level(led: number): number {
    return this.levels.get(led) ?? 0;
  }

  /** Basic counts on one of the board's channels from every LED lit now. */
  basicCounts(channel: number): number {
    let total = 0;
    for (const [led, truth] of this.truths) {
      const level = this.level(led);
      const isLit = truth.channel === channel && level > 0;
      if (isLit) {
        const emitted = Math.max(0, truth.slope * level + truth.intercept);
        total += emitted * (1 + this.relativeNoise * this.gaussian());
      }
    }
    return total;
  }
}

/**
 * How a MultispeQ reads chlorophyll cards, which a SPAD calibration has to recover: SPAD is
 * `scale` times the 655 nm absorbance beyond the 950 nm one, measured from where the gain was set.
 */
export interface SpadTruth {
  /** What the 655 nm detector reads in the dark, which the fit searches for as the offset. */
  offset: number;
  scale: number;
}

const NIR_ABSORBANCE_PER_SPAD = 0.002;

/** One clamp LED through the cards: its counts per DAC step through a clear panel, its dark reading, and the absorbance each SPAD adds. */
interface CardLed {
  countsPerStep: number;
  dark: (truth: SpadTruth) => number;
  absorbancePerSpad: (truth: SpadTruth) => number;
}

/** The clamp LEDs the SPAD protocols light, by LED number. */
const CARD_LEDS = new Map<number, CardLed>([
  // 655 nm, which SPAD is read from.
  [
    2,
    {
      countsPerStep: 20,
      dark: (truth) => truth.offset,
      absorbancePerSpad: (truth) => 1 / truth.scale + NIR_ABSORBANCE_PER_SPAD,
    },
  ],
  // 590 nm, which the gain step sets and no SPAD reading uses.
  [3, { countsPerStep: 14, dark: () => 0, absorbancePerSpad: () => 0.004 }],
  // 950 nm, the reference the red absorbance is taken beyond.
  [6, { countsPerStep: 24, dark: () => 0, absorbancePerSpad: () => NIR_ABSORBANCE_PER_SPAD }],
]);

/** Printed cards whose panels each carry a known SPAD value; one panel at a time sits in the clamp. */
export class ChlorophyllCards {
  private clampedSpad: number | undefined;

  constructor(
    readonly panels: ReadonlyMap<number, number>,
    readonly truth: SpadTruth,
    private readonly relativeNoise: number,
    private readonly gaussian: () => number,
  ) {}

  clamp(panel: number): void {
    const spad = this.panels.get(panel);
    if (spad === undefined) {
      throw new Error(`The cards have no panel ${panel}`);
    }
    this.clampedSpad = spad;
  }

  /** What the detector reads of one clamp LED at a DAC step, through the panel in the clamp. */
  counts(led: number, step: number): number {
    const cardLed = CARD_LEDS.get(led);
    if (cardLed === undefined) {
      throw new Error(`The cards are not modelled under LED ${led}`);
    }
    if (this.clampedSpad === undefined) {
      throw new Error("No card panel is in the clamp");
    }

    const transmitted = 10 ** -(this.clampedSpad * cardLed.absorbancePerSpad(this.truth));
    const light = step * cardLed.countsPerStep * transmitted;
    return cardLed.dark(this.truth) + light * (1 + this.relativeNoise * this.gaussian());
  }
}
