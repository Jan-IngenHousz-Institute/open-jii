import type { BenchModel } from "./bench-model.ts";
import type { CalibrationWizardPage } from "./calibration-wizard-page.ts";
import type { OpticalFilter } from "./optical-filter.ts";

export interface SweepPoint {
  cover: string;
  par: number;
  spectrum: readonly number[];
}

const FLAT = Array.from({ length: 10 }, () => 1);

/** A spectral sweep at the bench: the bare lamp, each filter in turn, then the dark cap. */
export class SpectralSweep {
  readonly points: readonly SweepPoint[];

  constructor(filters: readonly OpticalFilter[]) {
    this.points = [
      { cover: "no filter", par: 300, spectrum: FLAT },
      ...filters.map((filter, index) => ({
        cover: filter.name,
        par: 100 + 5 * index,
        spectrum: filter.spectrum(),
      })),
      { cover: "the dark cap", par: 0, spectrum: FLAT },
    ];
  }

  get covers(): string[] {
    return this.points.map((point) => point.cover);
  }

  /** Puts a cover on the bench when the wizard asks for it, then records the reference. */
  async coverAndRecord(
    wizard: CalibrationWizardPage,
    model: BenchModel,
    cover: string,
  ): Promise<void> {
    const point = this.points.find((candidate) => candidate.cover === cover);
    if (point === undefined) throw new Error(`The sweep has no point for ${cover}`);

    await wizard.waitForPrompt(`Cover both sensors with ${cover}, then wait`);
    model.setLight(point.par, point.spectrum);
    await wizard.continue();
    await wizard.recordReference(model.referencePar);
  }
}
