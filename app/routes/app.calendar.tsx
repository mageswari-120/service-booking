import type { ActionFunctionArgs, LoaderFunctionArgs } from "@remix-run/node";
import { useFetcher, useLoaderData, useSearchParams } from "@remix-run/react";
import { useAppBridge } from "@shopify/app-bridge-react";
import { useEffect, useState } from "react";
import {
  Badge,
  Banner,
  BlockStack,
  Box,
  Button,
  ButtonGroup,
  Card,
  InlineStack,
  Link,
  Modal,
  Page,
  Select,
  Text,
} from "@shopify/polaris";
import { DateTime } from "luxon";

import db from "../db.server";
import { authenticate } from "../shopify.server";
import { getOrCreateShop } from "../lib/shop.server";
import {
  isBookingActionIntent,
  runBookingAction,
  type BookingActionResult,
} from "../lib/bookings/admin-actions.server";
import {
  calendarRange,
  gridBounds,
  isCalendarView,
  layoutDay,
  safeZone,
  splitByDay,
  type CalendarView,
} from "../lib/calendar/grid";

/**
 * The day/week/month calendar: what the shop actually has booked, laid out on a time
 * axis, which a list of rows can't show. Answers the questions a list can't —
 * where the gaps are, who is double-booked, how full tomorrow is. Day and week
 * have the time axis; month is a grid of days for the overview, each opening
 * its own day view.
 *
 * Times are the SHOP's, not the viewer's. That differs from the Bookings list
 * on purpose: a list is a record and reads best in the reader's own zone, but a
 * calendar is the shop's working day, and an owner checking Tuesday from
 * another country wants to see their salon's Tuesday, not a grid shifted by
 * five and a half hours. The zone is named in the subtitle so it is never a
 * guess.
 *
 * The layout maths lives in lib/calendar/grid.ts and runs here on the server,
 * so the page ships positions rather than recomputing them in the browser.
 */

/** Pixels per minute of grid. 60 minutes = 54px: an hour row that fits a name. */
const PX_PER_MINUTE = 0.9;

/** Bookings drawn at once. A busy shop is far below this in each view. */
const MAX_BOOKINGS: Record<CalendarView, number> = { day: 500, week: 500, month: 2000 };

/** Appointments listed in a month cell before "+N more". */
const MONTH_CELL_EVENTS = 3;

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { admin, session } = await authenticate.admin(request);
  const shop = await getOrCreateShop(session.shop, admin);
  const zone = safeZone(shop.timezone);

  const url = new URL(request.url);
  const viewParam = url.searchParams.get("view");
  const view: CalendarView = isCalendarView(viewParam) ? viewParam : "week";
  const staffId = url.searchParams.get("staff") ?? "";
  const serviceId = url.searchParams.get("service") ?? "";

  const range = calendarRange(view, url.searchParams.get("date"), zone, new Date());

  const [bookings, staff, services] = await Promise.all([
    db.booking.findMany({
      where: {
        shopId: shop.id,
        // A cancelled booking is not on the shop's day any more; it stays on
        // the Bookings list, which is the record.
        status: { not: "CANCELLED" },
        // Anything overlapping the window, not only starting in it: an
        // appointment running past midnight belongs to both days it touches.
        startsAt: { lt: range.to },
        endsAt: { gt: range.from },
        ...(staffId ? { staffId } : {}),
        ...(serviceId ? { serviceId } : {}),
      },
      orderBy: { startsAt: "asc" },
      take: MAX_BOOKINGS[view],
      select: {
        id: true,
        startsAt: true,
        endsAt: true,
        seats: true,
        status: true,
        lineTitle: true,
        customerName: true,
        customerEmail: true,
        customerPhone: true,
        shopifyOrderId: true,
        shopifyOrderName: true,
        confirmationSentAt: true,
        rescheduleCount: true,
        service: { select: { title: true } },
        staff: { select: { name: true } },
      },
    }),
    db.staff.findMany({
      where: { shopId: shop.id, active: true },
      orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
      select: { id: true, name: true },
    }),
    db.service.findMany({
      where: { shopId: shop.id, active: true },
      orderBy: { title: "asc" },
      select: { id: true, title: true },
    }),
  ]);

  // The pure layout, run once on the server (see grid.ts).
  const byDay = splitByDay(bookings, range.days, zone);
  const bounds = gridBounds(byDay);

  const hhmm = (minute: number) =>
    DateTime.fromObject({ hour: Math.floor(minute / 60) % 24, minute: minute % 60 }).toFormat("h:mm a");

  return {
    view,
    zone,
    staffId,
    serviceId,
    anchor: range.anchor,
    monthLabel: DateTime.fromISO(range.anchor, { zone }).toFormat("LLLL yyyy"),
    previous: range.previous,
    next: range.next,
    today: range.today,
    bounds,
    staff,
    services,
    limit: MAX_BOOKINGS[view],
    truncated: bookings.length === MAX_BOOKINGS[view],
    // The axis labels, on whole hours.
    hours: Array.from(
      { length: Math.ceil((bounds.endMinute - bounds.startMinute) / 60) },
      (_, i) => {
        const minute = bounds.startMinute + i * 60;
        return { minute, label: hhmm(minute) };
      },
    ),
    days: byDay.map(({ day, segments }) => {
      const date = DateTime.fromISO(day, { zone });
      return {
        day,
        weekday: date.toFormat("ccc"),
        dayOfMonth: date.toFormat("d LLL"),
        isToday: day === range.today,
        // False for the neighbouring months' days that fill a month's weeks.
        inPeriod: view !== "month" || day.slice(0, 7) === range.anchor.slice(0, 7),
        count: segments.length,
        events: layoutDay(segments).map((placed) => {
          const b = placed.event;
          return {
            id: b.id,
            column: placed.column,
            columns: placed.columns,
            startMinute: placed.startMinute,
            endMinute: placed.endMinute,
            drawnEndMinute: placed.drawnEndMinute,
            continuesBefore: placed.continuesBefore,
            continuesAfter: placed.continuesAfter,
            // The clock times of the appointment itself, not of this segment,
            // so a split appointment still reads as one booking.
            from: DateTime.fromJSDate(b.startsAt, { zone }).toFormat("h:mm a"),
            to: DateTime.fromJSDate(b.endsAt, { zone }).toFormat("h:mm a"),
            onDay: DateTime.fromJSDate(b.startsAt, { zone }).toFormat("ccc d LLL"),
            title: b.lineTitle ?? b.service.title,
            serviceTitle: b.service.title,
            staffName: b.staff?.name ?? null,
            customerName: b.customerName,
            customerEmail: b.customerEmail,
            customerPhone: b.customerPhone,
            seats: b.seats,
            status: b.status,
            emailSent: !!b.confirmationSentAt,
            rescheduled: b.rescheduleCount > 0,
            orderName: b.shopifyOrderName,
            orderId: b.shopifyOrderId.split("/").pop() ?? null,
          };
        }),
      };
    }),
  };
};

/**
 * One appointment block, as the component sees it.
 *
 * Derived from `useLoaderData`, not from the loader's return type: Remix
 * serialises loader data to JSON, so what the component receives is the
 * jsonified shape (Dates would be strings, among other things). Taking the
 * type from the hook keeps the two in step; taking it from the loader puts
 * them one `JsonifyObject` apart, which only shows up when a value is stored
 * in state.
 */
type CalendarLoaderData = ReturnType<typeof useLoaderData<typeof loader>>;
type CalendarEventView = CalendarLoaderData["days"][number]["events"][number];

/** Cancel / resend, shared with the Bookings list. */
export const action = async ({ request }: ActionFunctionArgs): Promise<BookingActionResult> => {
  const { admin, session } = await authenticate.admin(request);
  const form = await request.formData();
  const intent = form.get("intent");
  if (!isBookingActionIntent(intent)) return { ok: false, error: "Unknown action" };

  return runBookingAction(intent, String(form.get("bookingId") ?? ""), {
    admin,
    shopDomain: session.shop,
  });
};

const STATUS_BADGE: Record<string, { label: string; tone?: "success" | "critical" | "warning" | "info" }> = {
  CONFIRMED: { label: "Confirmed", tone: "success" },
  CONFLICT: { label: "Conflict", tone: "critical" },
  CANCELLED: { label: "Cancelled" },
  COMPLETED: { label: "Completed", tone: "info" },
  NO_SHOW: { label: "No-show", tone: "warning" },
};

/** Block colour by status: a conflict has to be obvious at a glance. */
const EVENT_STYLE: Record<string, { background: string; border: string; text: string }> = {
  CONFIRMED: { background: "#eaf4ff", border: "#3b82f6", text: "#10243e" },
  CONFLICT: { background: "#fff0f0", border: "#d82c0d", text: "#4a0d02" },
  COMPLETED: { background: "#f1f1f1", border: "#8c9196", text: "#303030" },
  NO_SHOW: { background: "#fff6e6", border: "#b98900", text: "#4d3600" },
};

export default function Calendar() {
  const data = useLoaderData<typeof loader>();
  const [searchParams, setSearchParams] = useSearchParams();
  const [selected, setSelected] = useState<CalendarEventView | null>(null);

  const setParams = (changes: Record<string, string>) => {
    const next = new URLSearchParams(searchParams);
    for (const [key, value] of Object.entries(changes)) {
      if (value) next.set(key, value);
      else next.delete(key);
    }
    setSearchParams(next);
  };

  const totalMinutes = data.bounds.endMinute - data.bounds.startMinute;
  const gridHeight = totalMinutes * PX_PER_MINUTE;
  const booked = data.days.reduce((sum, day) => sum + (day.inPeriod ? day.count : 0), 0);

  // Going to or from a month: stay on today when it is on show, so switching
  // from this month doesn't land on the 1st.
  const showsToday = data.days.some((day) => day.isToday && day.inPeriod);
  const focusDay = showsToday ? data.today : data.anchor;

  const heading =
    data.view === "month"
      ? data.monthLabel
      : data.view === "day"
      ? data.days[0]?.dayOfMonth ?? data.anchor
      : `${data.days[0]?.dayOfMonth ?? ""} – ${data.days[data.days.length - 1]?.dayOfMonth ?? ""}`;

  return (
    <Page
      title="Calendar"
      subtitle={`${booked} booked · times in the store's timezone (${data.zone})`}
    >
      <BlockStack gap="400">
        {data.truncated ? (
          <Banner tone="warning" title="Not everything is shown">
            <p>
              This view is capped at {data.limit} appointments. Narrow it with the
              staff or service filter, or switch to a single day.
            </p>
          </Banner>
        ) : null}

        <Card>
          <BlockStack gap="300">
            <InlineStack gap="300" blockAlign="center" align="space-between" wrap>
              <InlineStack gap="200" blockAlign="center">
                <ButtonGroup variant="segmented">
                  <Button
                    pressed={data.view === "day"}
                    onClick={() =>
                      setParams({ view: "day", date: data.view === "month" ? focusDay : data.anchor })
                    }
                  >
                    Day
                  </Button>
                  <Button
                    pressed={data.view === "week"}
                    onClick={() =>
                      setParams({ view: "week", date: data.view === "month" ? focusDay : data.anchor })
                    }
                  >
                    Week
                  </Button>
                  <Button
                    pressed={data.view === "month"}
                    onClick={() => setParams({ view: "month", date: focusDay })}
                  >
                    Month
                  </Button>
                </ButtonGroup>
                <ButtonGroup variant="segmented">
                  <Button onClick={() => setParams({ date: data.previous })} accessibilityLabel="Previous">
                    ‹
                  </Button>
                  <Button onClick={() => setParams({ date: data.today })}>Today</Button>
                  <Button onClick={() => setParams({ date: data.next })} accessibilityLabel="Next">
                    ›
                  </Button>
                </ButtonGroup>
                <Text as="h2" variant="headingMd">
                  {heading}
                </Text>
              </InlineStack>

              <InlineStack gap="200" blockAlign="end" wrap={false}>
                {data.staff.length ? (
                  <Select
                    label="Staff"
                    labelHidden
                    value={data.staffId}
                    onChange={(value) => setParams({ staff: value })}
                    options={[
                      { label: "All staff", value: "" },
                      ...data.staff.map((s) => ({ label: s.name, value: s.id })),
                    ]}
                  />
                ) : null}
                <Select
                  label="Service"
                  labelHidden
                  value={data.serviceId}
                  onChange={(value) => setParams({ service: value })}
                  options={[
                    { label: "All services", value: "" },
                    ...data.services.map((s) => ({ label: s.title, value: s.id })),
                  ]}
                />
              </InlineStack>
            </InlineStack>

            {data.view === "month" ? (
              <MonthGrid
                days={data.days}
                onSelect={setSelected}
                onOpenDay={(day) => setParams({ view: "day", date: day })}
              />
            ) : (
            /* Hour labels in their own column, then one column per day. */
            <div style={{ display: "flex", overflowX: "auto" }}>
              <div style={{ width: 62, flex: "0 0 62px" }}>
                {/* Spacer matching the day headers, so the axis lines up. */}
                <div style={{ height: 44 }} />
                <div style={{ position: "relative", height: gridHeight }}>
                  {data.hours.map((hour) => (
                    <div
                      key={hour.minute}
                      style={{
                        position: "absolute",
                        top: (hour.minute - data.bounds.startMinute) * PX_PER_MINUTE,
                        right: 8,
                        transform: "translateY(-50%)",
                        whiteSpace: "nowrap",
                      }}
                    >
                      <Text as="span" variant="bodySm" tone="subdued">
                        {hour.label}
                      </Text>
                    </div>
                  ))}
                </div>
              </div>

              <div style={{ display: "flex", flex: 1, minWidth: data.view === "week" ? 760 : 320 }}>
                {data.days.map((day) => (
                  <div
                    key={day.day}
                    style={{
                      flex: 1,
                      minWidth: 0,
                      borderLeft: "1px solid #e3e3e3",
                      background: day.isToday ? "#fbfbfb" : undefined,
                    }}
                  >
                    <div
                      style={{
                        height: 44,
                        display: "flex",
                        flexDirection: "column",
                        alignItems: "center",
                        justifyContent: "center",
                        borderBottom: "1px solid #e3e3e3",
                      }}
                    >
                      <Text as="span" variant="bodySm" tone="subdued">
                        {day.weekday}
                      </Text>
                      <Text as="span" fontWeight={day.isToday ? "bold" : "regular"}>
                        {day.dayOfMonth}
                      </Text>
                    </div>

                    <div style={{ position: "relative", height: gridHeight }}>
                      {/* Hour lines. */}
                      {data.hours.map((hour) => (
                        <div
                          key={hour.minute}
                          style={{
                            position: "absolute",
                            top: (hour.minute - data.bounds.startMinute) * PX_PER_MINUTE,
                            left: 0,
                            right: 0,
                            borderTop: "1px solid #f1f1f1",
                          }}
                        />
                      ))}

                      {day.events.map((event) => {
                        const style = EVENT_STYLE[event.status] ?? EVENT_STYLE.CONFIRMED;
                        const top = (event.startMinute - data.bounds.startMinute) * PX_PER_MINUTE;
                        const height = (event.drawnEndMinute - event.startMinute) * PX_PER_MINUTE;
                        const width = 100 / event.columns;
                        return (
                          <button
                            key={`${event.id}-${day.day}`}
                            type="button"
                            onClick={() => setSelected(event)}
                            title={`${event.from} – ${event.to} · ${event.title}${
                              event.customerName ? ` · ${event.customerName}` : ""
                            }`}
                            style={{
                              position: "absolute",
                              top,
                              height: Math.max(height - 2, 14),
                              left: `${event.column * width}%`,
                              width: `calc(${width}% - 3px)`,
                              margin: 0,
                              padding: "2px 5px",
                              textAlign: "left",
                              overflow: "hidden",
                              cursor: "pointer",
                              background: style.background,
                              color: style.text,
                              border: `1px solid ${style.border}`,
                              borderLeft: `3px solid ${style.border}`,
                              // A segment that carries on is cut square on
                              // that side, so it reads as continuing.
                              borderTopLeftRadius: event.continuesBefore ? 0 : 6,
                              borderTopRightRadius: event.continuesBefore ? 0 : 6,
                              borderBottomLeftRadius: event.continuesAfter ? 0 : 6,
                              borderBottomRightRadius: event.continuesAfter ? 0 : 6,
                              borderTopStyle: event.continuesBefore ? "dashed" : "solid",
                              borderBottomStyle: event.continuesAfter ? "dashed" : "solid",
                              font: "inherit",
                              fontSize: 12,
                              lineHeight: 1.25,
                            }}
                          >
                            <span style={{ fontWeight: 600, display: "block" }}>
                              {event.continuesBefore ? "↑ " : ""}
                              {event.from}
                            </span>
                            <span style={{ display: "block", overflowWrap: "anywhere" }}>
                              {event.customerName ?? event.title}
                            </span>
                            {event.staffName && event.columns === 1 ? (
                              <span style={{ display: "block", opacity: 0.75 }}>
                                {event.staffName}
                              </span>
                            ) : null}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
            </div>
            )}

            {booked === 0 ? (
              <Box paddingBlock="400">
                <Text as="p" tone="subdued" alignment="center">
                  Nothing booked{data.staffId || data.serviceId ? " for this filter" : ""} in this{" "}
                  {data.view}.
                </Text>
              </Box>
            ) : null}
          </BlockStack>
        </Card>
      </BlockStack>

      <BookingDetails event={selected} onClose={() => setSelected(null)} />
    </Page>
  );
}

/** Whole weeks of days, each listing its first appointments. */
function MonthGrid({
  days,
  onSelect,
  onOpenDay,
}: {
  days: CalendarLoaderData["days"];
  onSelect: (event: CalendarEventView) => void;
  onOpenDay: (day: string) => void;
}) {
  return (
    <div style={{ overflowX: "auto" }}>
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(7, minmax(0, 1fr))",
          minWidth: 760,
          borderTop: "1px solid #e3e3e3",
          borderLeft: "1px solid #e3e3e3",
        }}
      >
        {days.slice(0, 7).map((day) => (
          <div
            key={day.weekday}
            style={{
              padding: 6,
              textAlign: "center",
              borderRight: "1px solid #e3e3e3",
              borderBottom: "1px solid #e3e3e3",
            }}
          >
            <Text as="span" variant="bodySm" tone="subdued">
              {day.weekday}
            </Text>
          </div>
        ))}

        {days.map((day) => {
          const hidden = day.events.length - MONTH_CELL_EVENTS;
          return (
            <div
              key={day.day}
              style={{
                minHeight: 118,
                padding: 6,
                display: "flex",
                flexDirection: "column",
                alignItems: "stretch",
                gap: 3,
                borderRight: "1px solid #e3e3e3",
                borderBottom: "1px solid #e3e3e3",
                background: day.inPeriod ? undefined : "#f7f7f7",
              }}
            >
              <div>
                <button
                  type="button"
                  onClick={() => onOpenDay(day.day)}
                  aria-label={`Open ${day.weekday} ${day.dayOfMonth}, ${day.count} booked`}
                  aria-current={day.isToday ? "date" : undefined}
                  style={{
                    minWidth: 24,
                    height: 24,
                    padding: "0 6px",
                    border: 0,
                    borderRadius: 12,
                    cursor: "pointer",
                    font: "inherit",
                    fontWeight: day.isToday ? 700 : 500,
                    background: day.isToday ? "#303030" : "transparent",
                    color: day.isToday ? "#ffffff" : day.inPeriod ? "#303030" : "#616161",
                  }}
                >
                  {Number(day.day.slice(8))}
                </button>
              </div>

              {day.events.slice(0, MONTH_CELL_EVENTS).map((event) => {
                const style = EVENT_STYLE[event.status] ?? EVENT_STYLE.CONFIRMED;
                return (
                  <button
                    key={event.id}
                    type="button"
                    onClick={() => onSelect(event)}
                    title={`${event.from} – ${event.to} · ${event.title}${
                      event.customerName ? ` · ${event.customerName}` : ""
                    }`}
                    style={{
                      margin: 0,
                      padding: "2px 5px",
                      textAlign: "left",
                      overflow: "hidden",
                      whiteSpace: "nowrap",
                      textOverflow: "ellipsis",
                      cursor: "pointer",
                      background: style.background,
                      color: style.text,
                      border: 0,
                      borderLeft: `3px solid ${style.border}`,
                      borderRadius: 4,
                      font: "inherit",
                      fontSize: 12,
                      lineHeight: 1.35,
                    }}
                  >
                    <span style={{ fontWeight: 600 }}>
                      {event.continuesBefore ? "↑ " : ""}
                      {event.from}
                    </span>{" "}
                    {event.customerName ?? event.title}
                  </button>
                );
              })}

              {hidden > 0 ? (
                <button
                  type="button"
                  onClick={() => onOpenDay(day.day)}
                  aria-label={`${hidden} more on ${day.weekday} ${day.dayOfMonth}`}
                  style={{
                    padding: "0 5px",
                    border: 0,
                    background: "transparent",
                    color: "#005bd3",
                    textAlign: "left",
                    cursor: "pointer",
                    font: "inherit",
                    fontSize: 12,
                  }}
                >
                  +{hidden} more
                </button>
              ) : null}
            </div>
          );
        })}
      </div>
    </div>
  );
}

/** The clicked appointment: who, what, and the same two actions as the list. */
function BookingDetails({
  event,
  onClose,
}: {
  event: CalendarEventView | null;
  onClose: () => void;
}) {
  const fetcher = useFetcher<BookingActionResult>();
  const shopify = useAppBridge();
  const [confirmingCancel, setConfirmingCancel] = useState(false);
  const busy = fetcher.state !== "idle";

  useEffect(() => {
    if (fetcher.state !== "idle" || !fetcher.data) return;
    if (fetcher.data.ok) {
      shopify.toast.show(fetcher.data.message ?? "Done", { isError: !!fetcher.data.warning });
      setConfirmingCancel(false);
      onClose();
    } else {
      shopify.toast.show(fetcher.data.error, { isError: true });
    }
    // onClose is stable enough here; re-running on it would close the modal
    // again on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fetcher.state, fetcher.data, shopify]);

  // Reset the inner confirmation whenever a different booking is opened.
  useEffect(() => setConfirmingCancel(false), [event?.id]);

  if (!event) return null;
  const badge = STATUS_BADGE[event.status] ?? { label: event.status };
  const canAct = event.status === "CONFIRMED" || event.status === "CONFLICT";

  const submit = (intent: string) =>
    fetcher.submit({ intent, bookingId: event.id }, { method: "post" });

  return (
    <Modal
      open
      onClose={() => {
        if (!busy) onClose();
      }}
      title={event.title}
      primaryAction={
        canAct
          ? {
              content: confirmingCancel ? "Yes, cancel booking" : "Cancel booking",
              destructive: true,
              loading: busy && confirmingCancel,
              onAction: () =>
                confirmingCancel ? submit("cancel-booking") : setConfirmingCancel(true),
            }
          : undefined
      }
      secondaryActions={[
        ...(canAct && event.customerEmail
          ? [
              {
                content: event.emailSent ? "Resend email" : "Send email",
                loading: busy && !confirmingCancel,
                onAction: () => submit("resend-confirmation"),
              },
            ]
          : []),
        { content: "Close", disabled: busy, onAction: onClose },
      ]}
    >
      <Modal.Section>
        <BlockStack gap="300">
          <InlineStack gap="200" blockAlign="center" wrap>
            <Badge tone={badge.tone}>{badge.label}</Badge>
            {event.rescheduled ? <Badge tone="attention">Rescheduled</Badge> : null}
            {event.customerEmail ? (
              <Badge tone={event.emailSent ? "success" : "warning"}>
                {event.emailSent ? "Email sent" : "Email not sent"}
              </Badge>
            ) : null}
          </InlineStack>

          <BlockStack gap="100">
            <Text as="p" fontWeight="semibold">
              {event.onDay}, {event.from} – {event.to}
            </Text>
            {event.serviceTitle !== event.title ? (
              <Text as="p" tone="subdued">
                Service: {event.serviceTitle}
              </Text>
            ) : null}
            {event.staffName ? <Text as="p">With {event.staffName}</Text> : null}
            {event.seats > 1 ? <Text as="p">{event.seats} people</Text> : null}
          </BlockStack>

          <BlockStack gap="100">
            <Text as="p">{event.customerName ?? "No name on the order"}</Text>
            {event.customerEmail ? (
              <Text as="p" tone="subdued">
                {event.customerEmail}
              </Text>
            ) : null}
            {event.customerPhone ? (
              <Text as="p" tone="subdued">
                {event.customerPhone}
              </Text>
            ) : null}
          </BlockStack>

          {event.orderId ? (
            <Link url={`shopify://admin/orders/${event.orderId}`} target="_top">
              {event.orderName ?? `Order ${event.orderId}`}
            </Link>
          ) : null}

          {confirmingCancel ? (
            <Banner tone="critical" title="Cancel this booking?">
              <p>
                The time becomes free for other customers
                {event.customerEmail ? `, and ${event.customerEmail} gets a cancellation email` : ""}.
                This can&apos;t be undone. The Shopify order isn&apos;t changed — refund or cancel
                it from the order page if needed.
              </p>
            </Banner>
          ) : null}
        </BlockStack>
      </Modal.Section>
    </Modal>
  );
}
