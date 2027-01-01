/** The day an editor entered, whatever the reader's or the server's time zone. */
export function formatCalendarDate(
  value: string,
  locale: string,
  options: Intl.DateTimeFormatOptions = { dateStyle: "long" },
) {
  const day = /^\d{4}-\d{2}-\d{2}/.exec(value)?.[0];
  const date = new Date(`${day}T00:00:00Z`);
  if (!day || Number.isNaN(date.getTime())) return null;
  return new Intl.DateTimeFormat(locale, { ...options, timeZone: "UTC" }).format(date);
}

export function CalendarDate({ value, locale }: { value: unknown; locale: string }) {
  const label = typeof value === "string" ? formatCalendarDate(value, locale) : null;
  return label ? <time dateTime={String(value).slice(0, 10)}>{label}</time> : null;
}
