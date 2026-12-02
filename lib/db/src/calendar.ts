/**
 * The business calendar is Malaysia's. The server runs in UTC, so
 * `new Date().toISOString().slice(0, 10)` is yesterday's date between
 * midnight and 8 AM in Malaysia. Use these for any "today" or "which day
 * did this happen" question instead.
 */
export const BUSINESS_TIME_ZONE = "Asia/Kuala_Lumpur";

const dayFormat = new Intl.DateTimeFormat("en-CA", {
  timeZone: BUSINESS_TIME_ZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

/** The Malaysia calendar date (YYYY-MM-DD) of an instant. */
export function malaysiaDate(instant: Date | number): string {
  return dayFormat.format(instant);
}

/** Today's date in Malaysia, as YYYY-MM-DD. */
export function malaysiaToday(now: Date | number = Date.now()): string {
  return malaysiaDate(now);
}

/** The instant a Malaysia calendar day (YYYY-MM-DD) starts. Malaysia has no DST. */
export function malaysiaDayStart(day: string): Date {
  return new Date(`${day}T00:00:00+08:00`);
}

/** Adds whole days to a YYYY-MM-DD date, independent of any time zone. */
export function addDays(day: string, days: number): string {
  const t = new Date(`${day}T00:00:00Z`);
  t.setUTCDate(t.getUTCDate() + days);
  return t.toISOString().slice(0, 10);
}
