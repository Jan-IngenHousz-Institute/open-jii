/** `2026-09-28`, or a time on that day. */
type LocalDate = string;

// A formatter is slow to build, and one key press on a chart's slider formats dozens of values.
const formatters = new Map<string, Intl.NumberFormat | Intl.DateTimeFormat>();

function cached<T extends Intl.NumberFormat | Intl.DateTimeFormat>(key: string, build: () => T) {
  const formatter = (formatters.get(key) as T | undefined) ?? build();
  formatters.set(key, formatter);
  return formatter;
}

export function formatNumber(value: number, locale: string, digits = 0) {
  return cached(
    `${locale} ${digits}`,
    () =>
      new Intl.NumberFormat(locale, {
        minimumFractionDigits: digits,
        maximumFractionDigits: digits,
      }),
  ).format(value);
}

export function formatOneDigit(value: number, locale: string) {
  return cached(
    `${locale} one`,
    () => new Intl.NumberFormat(locale, { maximumSignificantDigits: 1 }),
  ).format(value);
}

/** The month name comes from `Intl`, the order from here: the site writes the day first in English too. */
function monthName(date: LocalDate, locale: string, month: "short" | "long") {
  return cached(
    `${locale} ${month}`,
    () => new Intl.DateTimeFormat(locale, { month, timeZone: "UTC" }),
  ).format(new Date(`${date.slice(0, 10)}T00:00Z`));
}

function dayAndMonth(date: LocalDate, locale: string, month: "short" | "long") {
  const day = Number(date.slice(8, 10));
  return `${day}${locale.startsWith("de") ? "." : ""} ${monthName(date, locale, month)}`;
}

export const formatShortDay = (date: LocalDate, locale: string) =>
  dayAndMonth(date, locale, "short");
export const formatDay = (date: LocalDate, locale: string) => dayAndMonth(date, locale, "long");
export const formatDate = (date: LocalDate, locale: string) =>
  `${formatDay(date, locale)} ${date.slice(0, 4)}`;
export const formatTime = (localTime: LocalDate) => localTime.slice(11, 16);
export const formatHour = (localTime: LocalDate, locale: string) =>
  `${formatShortDay(localTime, locale)}, ${formatTime(localTime)}`;
export const formatMonth = (date: LocalDate, locale: string) =>
  `${monthName(date, locale, "long")} ${date.slice(0, 4)}`;
