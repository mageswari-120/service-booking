import { DateTime, IANAZone } from "luxon";

/**
 * The maths behind the admin calendar: which days a view covers, where each
 * appointment sits on a day's time axis, and how overlapping appointments are
 * packed into columns.
 *
 * Pure (no DB, no Prisma) so it is unit-tested in grid.test.ts — the repo
 * convention. Zone work goes through luxon rather than arithmetic on
 * milliseconds: a local day is 23 or 25 hours long across a DST change, and a
 * grid built on `86_400_000` puts every appointment an hour out on those two
 * days of the year.
 */

export type CalendarView = "day" | "week" | "month";

export function isCalendarView(value: string | null | undefined): value is CalendarView {
  return value === "day" || value === "week" || value === "month";
}

/** Anything with a start and an end can be laid out; bookings are one case. */
export interface CalendarEvent {
  startsAt: Date;
  endsAt: Date;
}

export interface CalendarRange {
  view: CalendarView;
  /**
   * The day the view is anchored on, "YYYY-MM-DD" in the view zone: the day,
   * the week's Monday, or the 1st of the month.
   */
  anchor: string;
  /** Inclusive UTC lower bound of the whole view. */
  from: Date;
  /** Exclusive UTC upper bound of the whole view. */
  to: Date;
  /**
   * One per column (or month cell), "YYYY-MM-DD" in the view zone, in order. A
   * month is padded to whole weeks, so it can start and end in its neighbours.
   */
  days: string[];
  /** Anchors for the page's back / forward arrows. */
  previous: string;
  next: string;
  /** Today in the view zone, so the grid can mark it. */
  today: string;
}

/** A valid IANA zone, or UTC. Guards a zone coming from a database column. */
export function safeZone(zone: string | null | undefined): string {
  return zone && IANAZone.isValidZone(zone) ? zone : "UTC";
}

/**
 * The days a view covers, and the UTC window to query for them.
 *
 * `anchor` is "YYYY-MM-DD"; anything invalid or missing falls back to today in
 * `zone`, so a hand-edited URL shows this week rather than an error. A week
 * runs Monday to Sunday (luxon's week), which is what a shop's week looks like
 * in most of the world and in the demo store, where Monday is the closed day.
 * A month covers every week it touches, so its grid is always full rows.
 */
export function calendarRange(
  view: CalendarView,
  anchor: string | null | undefined,
  zone: string,
  now: Date = new Date(),
): CalendarRange {
  const today = DateTime.fromJSDate(now, { zone });
  const parsed = anchor ? DateTime.fromISO(anchor, { zone }) : DateTime.invalid("no anchor");
  const on = (parsed.isValid ? parsed : today).startOf("day");

  const step = { [`${view}s`]: 1 };
  const first = on.startOf(view);
  const after = first.plus(step);
  const start = view === "month" ? first.startOf("week") : first;
  // The Monday after the month's last day, or the end of the day or week.
  const end = view === "month" ? after.minus({ days: 1 }).startOf("week").plus({ weeks: 1 }) : after;

  const days: string[] = [];
  for (let day = start; day < end; day = day.plus({ days: 1 })) days.push(day.toFormat("yyyy-LL-dd"));

  return {
    view,
    anchor: first.toFormat("yyyy-LL-dd"),
    from: start.toJSDate(),
    to: end.toJSDate(),
    days,
    previous: first.minus(step).toFormat("yyyy-LL-dd"),
    next: after.toFormat("yyyy-LL-dd"),
    today: today.toFormat("yyyy-LL-dd"),
  };
}

/**
 * One day's slice of an appointment, in minutes from that day's local
 * midnight. An appointment that runs past midnight produces a segment on each
 * day it touches, each clipped to its own day — otherwise a 180-minute service
 * starting at 23:00 would either be drawn off the bottom of the grid or
 * disappear from the next day altogether.
 */
export interface DaySegment<T> {
  event: T;
  /** "YYYY-MM-DD" of the column this segment belongs to. */
  day: string;
  /** Minutes from local midnight. */
  startMinute: number;
  /** Minutes from local midnight; clipped to the end of the day. */
  endMinute: number;
  /** The appointment began on an earlier day. */
  continuesBefore: boolean;
  /** The appointment runs on into a later day. */
  continuesAfter: boolean;
}

/**
 * Wall-clock minutes from `dayStart`'s midnight (can exceed 1440 or go
 * negative, for an instant on a neighbouring day).
 *
 * Deliberately the reading on the clock, not elapsed time. The grid's axis is
 * drawn as hour labels, and on the day the clocks go forward those two differ
 * by an hour: 10:00 is nine elapsed hours after midnight, but it has to be
 * drawn against the label that says 10. Measuring elapsed minutes would slide
 * every appointment after the change one hour out of line with the axis. The
 * cost is that the hour the clocks skip has no appointments in it, which is
 * exactly what happened.
 */
function minutesInto(date: Date, dayStart: DateTime): number {
  const local = DateTime.fromJSDate(date, { zone: dayStart.zone });
  // Calendar days, so a 23- or 25-hour day still counts as one.
  const days = Math.round(local.startOf("day").diff(dayStart, "days").days);
  return days * 1440 + local.hour * 60 + local.minute + local.second / 60;
}

/**
 * Cut `events` into per-day segments for `days`, in order, dropping anything
 * that falls outside them. The result has one entry per day, so an empty day
 * still gets a column.
 */
export function splitByDay<T extends CalendarEvent>(
  events: readonly T[],
  days: readonly string[],
  zone: string,
): { day: string; segments: DaySegment<T>[] }[] {
  return days.map((day) => {
    const dayStart = DateTime.fromISO(day, { zone }).startOf("day");
    // plus({ days: 1 }) rather than 24 hours: the day after a DST change is
    // not 24 hours away from this one.
    const dayEnd = dayStart.plus({ days: 1 });
    const from = dayStart.toJSDate().getTime();
    const to = dayEnd.toJSDate().getTime();

    const segments: DaySegment<T>[] = [];
    for (const event of events) {
      const starts = event.startsAt.getTime();
      const ends = event.endsAt.getTime();
      // Half-open [starts, ends) against half-open [from, to), with an
      // instant-long event (ends === starts) still landing on its own day.
      const overlaps = starts < to && (ends > from || (ends === starts && starts >= from));
      if (!overlaps) continue;

      segments.push({
        event,
        day,
        startMinute: Math.max(0, minutesInto(event.startsAt, dayStart)),
        // Clipped to midnight: 1440 on the wall clock, every day of the year.
        endMinute: Math.min(1440, minutesInto(event.endsAt, dayStart)),
        continuesBefore: starts < from,
        continuesAfter: ends > to,
      });
    }
    segments.sort((a, b) => a.startMinute - b.startMinute || a.endMinute - b.endMinute);
    return { day, segments };
  });
}

/** The default window shown when there is nothing to widen it to. */
export const DEFAULT_START_MINUTE = 8 * 60;
export const DEFAULT_END_MINUTE = 20 * 60;

/**
 * Smallest height an appointment is drawn at, in minutes of grid space. A
 * 10-minute appointment drawn to scale is a line too thin to read or click,
 * and two of them back to back would be indistinguishable.
 */
export const MIN_EVENT_MINUTES = 30;

export interface GridBounds {
  /** Minutes from midnight at the top of the grid. */
  startMinute: number;
  /** Minutes from midnight at the bottom. */
  endMinute: number;
}

/**
 * The time window the grid covers: the working day by default, widened (to the
 * hour) to take in anything booked outside it, so an early or late appointment
 * is never cropped off the top or bottom. Rounded outwards so the axis labels
 * stay on whole hours.
 */
export function gridBounds<T>(
  days: readonly { segments: DaySegment<T>[] }[],
  fallback: GridBounds = { startMinute: DEFAULT_START_MINUTE, endMinute: DEFAULT_END_MINUTE },
): GridBounds {
  let start = fallback.startMinute;
  let end = fallback.endMinute;
  for (const { segments } of days) {
    for (const segment of segments) {
      start = Math.min(start, Math.floor(segment.startMinute / 60) * 60);
      // The drawn height, not the booked length: a short appointment at the
      // end of the day still needs its minimum height to fit.
      const bottom = Math.max(segment.endMinute, segment.startMinute + MIN_EVENT_MINUTES);
      end = Math.max(end, Math.ceil(bottom / 60) * 60);
    }
  }
  // A day entirely outside the fallback window could invert the two.
  return { startMinute: Math.max(0, Math.min(start, end)), endMinute: Math.min(24 * 60, Math.max(start, end)) };
}

export interface PlacedSegment<T> extends DaySegment<T> {
  /** 0-based column inside this segment's overlap cluster. */
  column: number;
  /** Columns the cluster needs; the segment's width is 1 / columns. */
  columns: number;
  /** Height as drawn, at least MIN_EVENT_MINUTES. */
  drawnEndMinute: number;
}

/**
 * Place one day's segments side by side.
 *
 * Segments are gathered into clusters of things that overlap — directly or
 * through a chain — and every segment in a cluster is given the same width, so
 * a column of appointments doesn't change width halfway down the day. Inside a
 * cluster each segment takes the leftmost column that is free by the time it
 * starts, which keeps a long appointment on the left with short ones stacking
 * beside it.
 *
 * Overlap is judged on the *drawn* height, not the booked length: two 10-minute
 * appointments back to back are not overlapping by the clock, but they are on
 * screen once each is given its minimum height, and drawing them on top of one
 * another would hide the second.
 */
export function layoutDay<T>(segments: readonly DaySegment<T>[]): PlacedSegment<T>[] {
  const drawn = segments
    .map((segment) => ({
      ...segment,
      drawnEndMinute: Math.max(segment.endMinute, segment.startMinute + MIN_EVENT_MINUTES),
    }))
    .sort((a, b) => a.startMinute - b.startMinute || a.drawnEndMinute - b.drawnEndMinute);

  const placed: PlacedSegment<T>[] = [];
  // One cluster at a time: `columnEnds[i]` is when column i next falls free.
  let cluster: PlacedSegment<T>[] = [];
  let columnEnds: number[] = [];
  let clusterEnd = -Infinity;

  const closeCluster = () => {
    const columns = columnEnds.length;
    for (const segment of cluster) segment.columns = columns;
    placed.push(...cluster);
    cluster = [];
    columnEnds = [];
    clusterEnd = -Infinity;
  };

  for (const segment of drawn) {
    // A segment starting at or after everything so far has ended begins a new
    // cluster, and the one before it can be sized.
    if (segment.startMinute >= clusterEnd && cluster.length) closeCluster();

    let column = columnEnds.findIndex((freeAt) => freeAt <= segment.startMinute);
    if (column === -1) {
      column = columnEnds.length;
      columnEnds.push(segment.drawnEndMinute);
    } else {
      columnEnds[column] = segment.drawnEndMinute;
    }

    cluster.push({ ...segment, column, columns: 1 });
    clusterEnd = Math.max(clusterEnd, segment.drawnEndMinute);
  }
  if (cluster.length) closeCluster();

  return placed;
}
