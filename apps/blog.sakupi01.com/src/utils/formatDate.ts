// Post dates are UTC midnight of their day; format in UTC so the rendered day
// never shifts with the build machine's timezone.

/** "September 30, 2026". */
export function formatLongDate(date: Date): string {
  return new Intl.DateTimeFormat("en-US", {
    year: "numeric",
    month: "long",
    day: "numeric",
    timeZone: "UTC",
  }).format(date);
}

/** "Sep 30, 2026", or "Sep 30" where the year is shown elsewhere. */
export function formatShortDate(date: Date, withYear = true): string {
  return new Intl.DateTimeFormat("en-US", {
    year: withYear ? "numeric" : undefined,
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  }).format(date);
}

export function convertToValidTimeDateString(date: Date): string {
  if (Number.isNaN(date.getTime())) {
    throw new Error("Invalid date");
  }
  return date.toISOString().split("T")[0];
}
