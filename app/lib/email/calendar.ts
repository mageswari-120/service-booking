import { DateTime } from "luxon";

/**
 * The .ics calendar file attached to booking emails, so the appointment lands
 * in the customer's own calendar.
 *
 * Pure (no DB, no network) so it is unit-tested in calendar.test.ts.
 *
 * Times are written as UTC instants (the trailing "Z" form), which every
 * calendar then shows in the reader's own zone. That deliberately avoids
 * emitting a VTIMEZONE block: getting one wrong shifts the appointment by an
 * hour around a DST change, and the UTC form cannot.
 *
 * The UID is derived from the booking id and never changes, so the cancellation
 * file (METHOD:CANCEL, a higher SEQUENCE) removes the very event the
 * confirmation added rather than leaving a duplicate behind.
 *
 * SEQUENCE is a revision counter, not a flag. A calendar client ignores an
 * update whose SEQUENCE did not rise, so every file sent for one booking has
 * to carry a number higher than the last: the appointment can be moved more
 * than once, and the second move must not be silently dropped. `sequence` is
 * the booking's own revision (Booking.icsSequence), and a cancellation is
 * written one above it so it always outranks the file it replaces.
 */

export interface BookingCalendarInput {
  bookingId: string;
  shopName: string;
  serviceTitle: string;
  startsAt: Date;
  endsAt: Date;
  seats: number;
  /** The staff member booked, when the service has staff. */
  staffName?: string | null;
  orderName: string | null;
  /** The shop's contact address, used as the event's organizer. */
  organizerEmail?: string | null;
  customerName?: string | null;
  customerEmail?: string | null;
  /** True for the cancellation file: METHOD:CANCEL, STATUS:CANCELLED. */
  cancelled?: boolean;
  /**
   * The booking's revision, incremented on every reschedule. Defaults to 0 —
   * a booking that has never moved. See the SEQUENCE note above.
   */
  sequence?: number;
  /** Fixed clock for DTSTAMP; tests pass one, callers don't. */
  now?: Date;
}

/** The filename the attachment is delivered under. */
export const ICS_FILENAME = "booking.ics";

/**
 * The attachment's content type. The `method` parameter is what makes mail
 * clients treat the file as an invitation rather than a plain download, and it
 * has to agree with the METHOD line inside the file.
 */
export function icsContentType(cancelled = false): string {
  return `text/calendar; charset=utf-8; method=${cancelled ? "CANCEL" : "REQUEST"}`;
}

/**
 * Escape a value for an iCalendar TEXT field (RFC 5545 §3.3.11). Backslash
 * first, or it would escape the escapes added after it. Colons are not escaped
 * in TEXT values.
 */
export function escapeIcsText(value: string): string {
  return value
    .replace(/\\/g, "\\\\")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,")
    .replace(/\r\n|\r|\n/g, "\\n");
}

/**
 * Escape a value for a property *parameter* (CN=...), which follows different
 * rules from a TEXT value (RFC 5545 §3.2): backslash escapes mean nothing
 * there, and a comma, semicolon or colon would end the parameter. Such a value
 * has to be wrapped in double quotes instead — and since a quoted string
 * cannot itself contain a quote, any are dropped.
 */
export function escapeIcsParam(value: string): string {
  const clean = value.replace(/"/g, "").replace(/\r\n|\r|\n/g, " ");
  return /[,;:]/.test(clean) ? `"${clean}"` : clean;
}

/**
 * Fold a content line to 75 octets (RFC 5545 §3.1), continuing with a leading
 * space. The limit counts bytes, not characters, so a multi-byte character is
 * never split across the fold.
 */
export function foldIcsLine(line: string): string {
  const bytes = Buffer.from(line, "utf8");
  if (bytes.length <= 75) return line;

  const parts: string[] = [];
  let start = 0;
  let limit = 75; // the first line has no leading space
  while (start < bytes.length) {
    let end = Math.min(start + limit, bytes.length);
    // Don't split a multi-byte character: continuation bytes are 10xxxxxx.
    while (end > start && end < bytes.length && (bytes[end] & 0xc0) === 0x80) end -= 1;
    parts.push(bytes.subarray(start, end).toString("utf8"));
    start = end;
    limit = 74; // later lines spend one octet on the leading space
  }
  return parts.join("\r\n ");
}

/** An instant as iCalendar UTC: 20261222T093000Z. */
function utcStamp(date: Date): string {
  return DateTime.fromJSDate(date, { zone: "utc" }).toFormat("yyyyLLdd'T'HHmmss'Z'");
}

/**
 * A stable, globally unique id for this booking's event. Calendars match
 * updates and cancellations on it, so it must not depend on anything that can
 * change (the time, the service name, the order).
 */
export function icsUid(bookingId: string): string {
  return `booking-${bookingId}@service-booking.app`;
}

export function buildBookingIcs(input: BookingCalendarInput): string {
  const cancelled = !!input.cancelled;
  // A negative or fractional revision would produce an invalid SEQUENCE.
  const sequence = Math.max(0, Math.trunc(input.sequence ?? 0));
  const bookingRef = input.orderName ?? input.bookingId;

  const description = [
    `Booking reference: ${bookingRef}`,
    ...(input.staffName ? [`With: ${input.staffName}`] : []),
    `Attendees: ${input.seats}`,
    ...(cancelled ? ["This appointment has been cancelled."] : []),
  ].join("\n");

  const lines: string[] = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//WeDesignTech//Service Booking//EN",
    "CALSCALE:GREGORIAN",
    `METHOD:${cancelled ? "CANCEL" : "REQUEST"}`,
    "BEGIN:VEVENT",
    `UID:${icsUid(input.bookingId)}`,
    `DTSTAMP:${utcStamp(input.now ?? new Date())}`,
    `DTSTART:${utcStamp(input.startsAt)}`,
    `DTEND:${utcStamp(input.endsAt)}`,
    // A cancellation must outrank the invitation it replaces, or calendars
    // keep showing the original event — including the invitation sent by the
    // most recent reschedule, hence +1 on the booking's own revision rather
    // than a hardcoded 1.
    `SEQUENCE:${cancelled ? sequence + 1 : sequence}`,
    `STATUS:${cancelled ? "CANCELLED" : "CONFIRMED"}`,
    `SUMMARY:${escapeIcsText(input.serviceTitle)}`,
    `DESCRIPTION:${escapeIcsText(description)}`,
    `LOCATION:${escapeIcsText(input.shopName)}`,
  ];

  if (input.organizerEmail) {
    lines.push(
      `ORGANIZER;CN=${escapeIcsParam(input.shopName)}:mailto:${input.organizerEmail}`,
    );
  }
  if (input.customerEmail) {
    const cn = input.customerName ? `;CN=${escapeIcsParam(input.customerName)}` : "";
    lines.push(
      `ATTENDEE${cn};ROLE=REQ-PARTICIPANT;PARTSTAT=${cancelled ? "DECLINED" : "ACCEPTED"}:mailto:${input.customerEmail}`,
    );
  }

  lines.push("END:VEVENT", "END:VCALENDAR");

  // RFC 5545 requires CRLF line endings, and a trailing one.
  return lines.map(foldIcsLine).join("\r\n") + "\r\n";
}
