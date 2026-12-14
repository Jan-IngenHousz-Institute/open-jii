/** The AS7341 channels in the order the MiniPAR reports them; clear is broadband, so it has no centre. */
const CHANNEL_CENTRES_NM = [415, 445, 480, 515, 555, 590, 630, 680, null, 910];

/** The visible range the clear channel integrates over. */
const CLEAR_FROM_NM = 400;
const CLEAR_TO_NM = 700;

/** Light that leaks through a filter far from its pass band. */
const LEAK = 0.05;
const PEAK = 0.9;

/**
 * A coloured filter in front of the bench lamp: a smooth band-pass around one wavelength
 * with a small leak everywhere else. These curves are synthetic, not measured filters.
 */
export class OpticalFilter {
  constructor(
    readonly name: string,
    private readonly centreNm: number,
    private readonly widthNm = 30,
  ) {}

  transmission(wavelengthNm: number): number {
    const offset = (wavelengthNm - this.centreNm) / this.widthNm;
    return LEAK + PEAK * Math.exp(-(offset * offset) / 2);
  }

  /** What each channel sees of a flat lamp through this filter. */
  spectrum(): number[] {
    return CHANNEL_CENTRES_NM.map((centre) =>
      centre === null ? this.meanVisibleTransmission() : this.transmission(centre),
    );
  }

  private meanVisibleTransmission(): number {
    let total = 0;
    for (let nm = CLEAR_FROM_NM; nm <= CLEAR_TO_NM; nm++) total += this.transmission(nm);

    return total / (CLEAR_TO_NM - CLEAR_FROM_NM + 1);
  }
}

/** The bench's filters, the seeded procedure's ten first. */
export const BENCH_FILTERS = [
  new OpticalFilter("filter e002", 415),
  new OpticalFilter("filter e003", 445),
  new OpticalFilter("filter e004", 480),
  new OpticalFilter("filter e007", 515),
  new OpticalFilter("filter e008", 555),
  new OpticalFilter("filter e009", 590),
  new OpticalFilter("filter e010", 630),
  new OpticalFilter("filter e013", 680),
  new OpticalFilter("filter e015", 760),
  new OpticalFilter("filter e017", 900),
  new OpticalFilter("filter e005", 430),
  new OpticalFilter("filter e006", 500),
  new OpticalFilter("filter e011", 610),
  new OpticalFilter("filter e012", 655),
  new OpticalFilter("filter e014", 720),
];
