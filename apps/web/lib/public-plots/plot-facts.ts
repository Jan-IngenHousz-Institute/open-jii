import {
  barleyFlash,
  barleyWeek,
  flash,
  tomatoDays,
  tomatoLeafTemperature,
  week,
} from "./plot-data";
import {
  formatDate,
  formatDay,
  formatNumber,
  formatOneDigit,
  formatShortDay,
  formatTime,
} from "./plot-format";

const NUMBER_WORDS: Partial<Record<string, string[]>> = {
  en: "zero one two three four five six seven eight nine ten eleven twelve".split(" "),
  de: "null eins zwei drei vier fünf sechs sieben acht neun zehn elf zwölf".split(" "),
  nl: "nul één twee drie vier vijf zes zeven acht negen tien elf twaalf".split(" "),
};

export function numberWord(value: number, locale: string) {
  return NUMBER_WORDS[locale.slice(0, 2)]?.at(value) ?? formatNumber(value, locale);
}

function leftOutPercent({ recorded, plotted }: { recorded: number; plotted: number }) {
  return (1 - plotted / recorded) * 100;
}

/**
 * Every number and date a text about the plots may name, computed from the data files. Editors write
 * `{flashYield}` in Contentful and the page shows the value.
 */
export function plotFacts(locale: string) {
  const sensors = week.hours.map((hour) => hour.sensors);
  const averageSensors = sensors.reduce((sum, count) => sum + count, 0) / sensors.length;
  const [lightLimit, yieldLimit] = barleyWeek.exclusions;
  const { flashes, lightReadings } = barleyWeek.counts;
  const flashHour = week.hours[week.flashHour];
  const day = (index: number) => formatDay(tomatoDays[index].date, locale);
  const gap = (index: number) => formatNumber(tomatoDays[index].gap, locale, 1);

  return {
    barleyExperiment: barleyWeek.experiment.name,
    flashDate: formatDate(barleyFlash.takenAt, locale),
    flashTime: formatTime(barleyFlash.takenAt),
    flashYield: formatNumber(flash.psiiYield, locale, 2),
    flashYieldPercent: formatNumber(flash.psiiYield * 100, locale),
    flashSeconds: formatNumber(flash.seconds, locale, 2),
    flashReadings: formatNumber(barleyFlash.counts.readings, locale),
    flashSteady: formatNumber(flash.steady, locale, 2),
    flashPeak: formatNumber(flash.highest, locale, 2),
    recordingSeconds: formatNumber(flash.readings[flash.readings.length - 1][0], locale, 1),
    weekDays: numberWord(week.days.length, locale),
    weekStart: formatDay(barleyWeek.from, locale),
    weekEnd: formatDate(barleyWeek.to, locale),
    weekStartShort: formatShortDay(barleyWeek.from, locale),
    weekEndShort: `${formatShortDay(barleyWeek.to, locale)} ${barleyWeek.to.slice(0, 4)}`,
    weekHourYield: formatNumber(flashHour.psiiYield, locale, 2),
    sensorsAbout: formatNumber(Math.round(averageSensors / 100) * 100, locale),
    sensorsFewest: formatNumber(Math.min(...sensors), locale),
    sensorsMost: formatNumber(Math.max(...sensors), locale),
    flashInterval: numberWord(barleyWeek.flashIntervalMinutes, locale),
    flashCount: formatNumber(flashes.plotted, locale),
    flashesLeftOutPercent: formatOneDigit(leftOutPercent(flashes), locale),
    lightLeftOutPercent: formatOneDigit(leftOutPercent(lightReadings), locale),
    lightLimit: formatNumber(lightLimit.above, locale),
    yieldLowest: formatNumber(yieldLimit.range[0], locale),
    yieldHighest: formatNumber(yieldLimit.range[1], locale, 2),
    tomatoExperiment: tomatoLeafTemperature.experiment.name,
    tomatoDay1: day(0),
    tomatoDay2: day(1),
    tomatoDay3: day(2),
    tomatoGap1: gap(0),
    tomatoGap2: gap(1),
    tomatoGap3: gap(2),
    tomatoWateredPlants: formatNumber(tomatoDays[0].watered.plants, locale),
    tomatoDroughtPlants: formatNumber(tomatoDays[0].other.plants, locale),
  };
}

export type PlotFact = keyof ReturnType<typeof plotFacts>;
