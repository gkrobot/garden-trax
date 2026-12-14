// Care schedule math. Dates are "YYYY-MM-DD" strings and all arithmetic is done in whole UTC days,
// so a time zone never shifts a date.

export type Kind = "water" | "fertilize";
export const KINDS: Kind[] = ["water", "fertilize"];

// A plant is "due soon" this many days before its due date.
export const SOON_DAYS: Record<Kind, number> = { water: 1, fertilize: 2 };

export type Status = "overdue" | "soon" | "ok" | "paused" | "none";

export type PauseRow = {
  id: string;
  kind: Kind;
  plant_id: string | null; // null = every plant
  start_on: string;
  end_on: string;
  yearly: number;
  reason: string;
};

export type Range = { start: string; end: string; reason: string };

export type Care = {
  last_on: string | null;
  every_days: number | null;
  next_due: string | null;
  days_until: number | null; // negative when overdue
  status: Status;
  paused_until: string | null; // first day the pause no longer applies
  pause_reason: string | null;
};

const DAY_MS = 86_400_000;

function dayNumber(iso: string): number {
  return Math.floor(Date.parse(`${iso}T00:00:00Z`) / DAY_MS);
}

export function addDays(iso: string, days: number): string {
  return new Date((dayNumber(iso) + days) * DAY_MS).toISOString().slice(0, 10);
}

export function daysBetween(from: string, to: string): number {
  return dayNumber(to) - dayNumber(from);
}

function lastDayOfMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

// Moves a date forward by whole years. Feb 29 becomes Feb 28 in a non-leap year.
// With keepMonthEnd, the last day of a month stays the last day (Feb 28 -> Feb 29 in a leap year).
function addYears(iso: string, years: number, keepMonthEnd = false): string {
  const [y, m, d] = iso.split("-").map(Number);
  const target = y + years;
  const last = lastDayOfMonth(target, m);
  const day = keepMonthEnd && d === lastDayOfMonth(y, m) ? last : Math.min(d, last);
  return `${String(target).padStart(4, "0")}-${String(m).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

// Turns stored pauses into concrete date ranges. A yearly pause repeats on the same dates
// every year after the year it starts; only the years near `today` are expanded.
export function expandPauses(rows: PauseRow[], today: string): Range[] {
  const year = Number(today.slice(0, 4));
  const out: Range[] = [];
  for (const row of rows) {
    if (!row.yearly) {
      out.push({ start: row.start_on, end: row.end_on, reason: row.reason });
      continue;
    }
    const first = Number(row.start_on.slice(0, 4));
    for (let y = Math.max(first, year - 2); y <= year + 3; y++) {
      out.push({
        start: addYears(row.start_on, y - first),
        end: addYears(row.end_on, y - first, true),
        reason: row.reason,
      });
    }
  }
  return out;
}

// The first day on or after `date` that is not inside any range.
function firstOpenDay(date: string, ranges: Range[]): string {
  let day = date;
  // Passing a range moves `day` beyond its end, so each range can matter at most once.
  for (let i = 0; i <= ranges.length; i++) {
    const hit = ranges.find((r) => r.start <= day && day <= r.end);
    if (!hit) return day;
    day = addDays(hit.end, 1);
  }
  return day;
}

/**
 * Status of one kind of care for one plant.
 * - Due date = last done + interval. If that lands inside a pause, it moves to the day the pause ends.
 * - A plant never logged is due today.
 * - While today is inside a pause the status is "paused", whatever the due date says.
 */
export function careStatus(
  lastOn: string | null,
  everyDays: number | null,
  ranges: Range[],
  today: string,
  soonDays: number,
): Care {
  const active = ranges.filter((r) => r.start <= today && today <= r.end);
  const pausedUntil = active.length > 0 ? firstOpenDay(today, ranges) : null;
  const pauseReason = active.find((r) => r.reason)?.reason ?? null;

  if (everyDays === null) {
    return {
      last_on: lastOn,
      every_days: null,
      next_due: null,
      days_until: null,
      status: pausedUntil ? "paused" : "none",
      paused_until: pausedUntil,
      pause_reason: pauseReason,
    };
  }

  const nextDue = firstOpenDay(lastOn ? addDays(lastOn, everyDays) : today, ranges);
  const daysUntil = daysBetween(today, nextDue);
  let status: Status = daysUntil < 0 ? "overdue" : daysUntil <= soonDays ? "soon" : "ok";
  if (pausedUntil) status = "paused";
  return {
    last_on: lastOn,
    every_days: everyDays,
    next_due: nextDue,
    days_until: daysUntil,
    status,
    paused_until: pausedUntil,
    pause_reason: pauseReason,
  };
}
