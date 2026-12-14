import { z } from "zod/mini";

/** Hours on the clock of `timezone`, from `fromHour` until `untilHour` the next morning. */
export const quietHoursSchema = z.object({
  fromHour: z.number(),
  untilHour: z.number(),
  timezone: z.string(),
});

export type QuietHours = z.infer<typeof quietHoursSchema>;

const WEEKEND = ["Sat", "Sun"];

function localHour(hours: QuietHours, at: Date) {
  return Number(
    new Intl.DateTimeFormat("en-GB", {
      timeZone: hours.timezone,
      hour: "numeric",
      hourCycle: "h23",
    }).format(at),
  );
}

function localWeekday(hours: QuietHours, at: Date) {
  return new Intl.DateTimeFormat("en-GB", { timeZone: hours.timezone, weekday: "short" }).format(
    at,
  );
}

/** Every night, for a job that runs only by day. */
export function isNight(hours: QuietHours, at: Date): boolean {
  const hour = localHour(hours, at);

  return hour >= hours.fromHour || hour < hours.untilHour;
}

/**
 * When an environment that stops its always-on pipelines on a schedule has them stopped or still
 * working through what waited: on weekdays from `fromHour` until `untilHour` the next working day,
 * and the whole weekend.
 */
export function isQuiet(hours: QuietHours, at: Date): boolean {
  return WEEKEND.includes(localWeekday(hours, at)) || isNight(hours, at);
}
