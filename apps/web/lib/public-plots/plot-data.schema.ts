import { z } from "zod";

const zExperiment = z.object({ id: z.string().uuid(), name: z.string().min(1) });
const zDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
/** Clock time where the plants stood, without a zone: it is shown as written. */
const zLocalTime = z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/);
const zCount = z.number().int().nonnegative();

export const zBarleyFlash = z.strictObject({
  version: z.literal(1),
  experiment: zExperiment,
  timeZone: z.string(),
  takenAt: zLocalTime,
  columns: z.tuple([z.string(), z.string()]),
  counts: z.strictObject({ readings: zCount, plotted: zCount }),
  exclusions: z.array(z.strictObject({ what: z.string(), why: z.string(), count: zCount })),
  readings: z.array(z.tuple([z.number().nonnegative(), z.number().positive()])),
});

const zRecordedAndPlotted = z.strictObject({ recorded: zCount, plotted: zCount });

export const zBarleyWeek = z.strictObject({
  version: z.literal(1),
  experiment: zExperiment,
  timeZone: z.string(),
  from: zDay,
  to: zDay,
  columns: z.array(z.string()).length(5),
  flashIntervalMinutes: z.number().positive(),
  counts: z.strictObject({ flashes: zRecordedAndPlotted, lightReadings: zRecordedAndPlotted }),
  exclusions: z.tuple([
    z.strictObject({ what: z.string(), why: z.string(), above: z.number() }),
    z.strictObject({ what: z.string(), why: z.string(), range: z.tuple([z.number(), z.number()]) }),
  ]),
  hours: z.array(
    z.tuple([zLocalTime, z.number().nonnegative(), z.number(), z.number(), zCount.positive()]),
  ),
});

export const zTomatoLeafTemperature = z.strictObject({
  version: z.literal(1),
  experiment: zExperiment,
  credit: z.string(),
  plants: z.string(),
  unit: z.string(),
  dates: z.array(zDay),
  counts: z.strictObject({ readings: zCount, plantAverages: zCount }),
  exclusions: z.array(z.never()),
  groups: z.array(
    z.strictObject({
      date: zDay,
      group: z.enum(["watered", "drought", "wateredAgain"]),
      readings: zCount,
      plants: zCount,
      mean: z.number(),
      plantMeans: z.array(z.number()),
    }),
  ),
});
