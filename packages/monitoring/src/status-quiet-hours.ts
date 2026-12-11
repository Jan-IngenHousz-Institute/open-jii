import { z } from "zod/mini";

/**
 * When an environment that stops its always-on pipelines on a schedule has them stopped or still
 * working through what waited: on weekdays from `fromHour` until `untilHour` the next working day,
 * and the whole weekend, on the clock of `timezone`.
 */
export const pipelineQuietHoursSchema = z.object({
  fromHour: z.number(),
  untilHour: z.number(),
  timezone: z.string(),
});

export type PipelineQuietHours = z.infer<typeof pipelineQuietHoursSchema>;

const WEEKEND = ["Sat", "Sun"];

export function isQuiet(hours: PipelineQuietHours, at: Date): boolean {
  const weekday = new Intl.DateTimeFormat("en-GB", {
    timeZone: hours.timezone,
    weekday: "short",
  }).format(at);
  const hour = Number(
    new Intl.DateTimeFormat("en-GB", {
      timeZone: hours.timezone,
      hour: "numeric",
      hourCycle: "h23",
    }).format(at),
  );

  const isWeekend = WEEKEND.includes(weekday);
  const isOutsideHours = hour >= hours.fromHour || hour < hours.untilHour;

  return isWeekend || isOutsideHours;
}
