/**
 * Reading the booking line items out of an orders/create payload. Pure (no DB)
 * so it is unit-tested in order.test.ts.
 *
 * The storefront widget (storefront/booking-step2.js) adds each booking to the
 * cart with these line item properties: `_booking_hold` (signed hold token),
 * `_booking_start` (ISO start), `_booking_seats` and `_booking_tz` (the
 * customer's browser timezone).
 */

import { cleanVariantName } from "../services/names";

export interface OrderPayload {
  id?: number | string;
  admin_graphql_api_id?: string;
  name?: string;
  email?: string | null;
  contact_email?: string | null;
  phone?: string | null;
  customer?: {
    email?: string | null;
    first_name?: string | null;
    last_name?: string | null;
    phone?: string | null;
  } | null;
  billing_address?: { first_name?: string | null; last_name?: string | null; phone?: string | null } | null;
  line_items?: {
    id?: number | string;
    variant_id?: number | string | null;
    product_id?: number | string | null;
    quantity?: number | null;
    /** "Product" or "Product - Variant": what checkout showed. */
    name?: string | null;
    title?: string | null;
    properties?: { name?: string; value?: unknown }[] | null;
  }[];
}

export interface BookingLine {
  lineItemId: string;
  variantId: string | null;
  productId: string | null;
  /** Units bought on this line: the party size for a per-person service. */
  quantity: number;
  holdToken: string | null;
  start: Date | null;
  seats: number;
  /**
   * `_booking_staff`: the staff id the customer booked. A fallback only —
   * the hold's own staff wins, since line properties can be edited.
   */
  staffId: string | null;
  /** `_booking_tz`: the customer's IANA timezone, when valid. */
  timezone: string | null;
  /** The line's name as at checkout ("Bash Panic Mascara"), when the order has one. */
  title: string | null;
}

export interface OrderCustomer {
  name: string | null;
  email: string | null;
  phone: string | null;
}

/** Line items that carry a booking (a `_booking_hold` or `_booking_start`). */
export function bookingLines(order: OrderPayload): BookingLine[] {
  const out: BookingLine[] = [];
  for (const item of order.line_items ?? []) {
    const props: Record<string, string> = {};
    for (const p of item.properties ?? []) {
      if (p && typeof p.name === "string" && p.value != null) props[p.name] = String(p.value);
    }
    const holdToken = props._booking_hold?.trim() || null;
    const startRaw = props._booking_start?.trim();
    if (!holdToken && !startRaw) continue;
    if (item.id == null) continue;

    const start = startRaw ? new Date(startRaw) : null;
    const seats = Number(props._booking_seats);
    out.push({
      lineItemId: String(item.id),
      variantId: item.variant_id != null ? String(item.variant_id) : null,
      productId: item.product_id != null ? String(item.product_id) : null,
      quantity: Number.isInteger(item.quantity) && item.quantity! > 0 ? item.quantity! : 1,
      holdToken,
      start: start && !Number.isNaN(start.getTime()) ? start : null,
      seats: Number.isInteger(seats) && seats > 0 ? seats : 1,
      staffId: props._booking_staff?.trim() || null,
      timezone: validZone(props._booking_tz),
      title: cleanVariantName(String(item.name ?? item.title ?? "")) || null,
    });
  }
  return out;
}

function validZone(raw: string | undefined): string | null {
  const zone = raw?.trim();
  if (!zone || zone.length > 64) return null;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: zone });
    return zone;
  } catch {
    return null;
  }
}

export function orderCustomer(order: OrderPayload): OrderCustomer {
  const c = order.customer ?? {};
  const b = order.billing_address ?? {};
  const join = (first?: string | null, last?: string | null) =>
    [first, last].filter((s) => s && s.trim()).join(" ").trim() || null;
  return {
    name: join(c.first_name, c.last_name) ?? join(b.first_name, b.last_name),
    email: order.email || order.contact_email || c.email || null,
    phone: order.phone || c.phone || b.phone || null,
  };
}

/** The service fields lineMismatch compares an order line against. */
export interface LineService {
  shopifyVariantId: string;
  chargePerPerson: boolean;
  addonProductIds: unknown;
}

/**
 * Why an order line doesn't pay for the booking its hold describes, or null
 * when it does. Line item properties can be edited in the cart (/cart/add.js),
 * so a hold token alone proves nothing about what was bought:
 *
 * - the line must be the service's own variant, or a product the merchant
 *   offers the service on as an add-on (the add-on card puts the appointment
 *   on that product's line — see storefront/booking-step2.js);
 * - on the service's own variant, a per-person service needs one unit per seat.
 */
export function lineMismatch(line: BookingLine, service: LineService, seats: number): string | null {
  const variantGid = line.variantId ? `gid://shopify/ProductVariant/${line.variantId}` : null;
  const onServiceVariant = variantGid === service.shopifyVariantId;
  if (!onServiceVariant) {
    const addonProducts = Array.isArray(service.addonProductIds) ? service.addonProductIds : [];
    const productGid = line.productId ? `gid://shopify/Product/${line.productId}` : null;
    if (!productGid || !addonProducts.includes(productGid)) {
      return "This order line is for a different product than the booked service; check what the customer paid for.";
    }
    return null;
  }
  if (service.chargePerPerson && line.quantity < seats) {
    return `Booked for ${seats} people but paid for ${line.quantity}; check the payment before the appointment.`;
  }
  // The cart's quantity box raised the line after the hold was taken: the
  // customer paid for more than was reserved (the booking keeps the held seats).
  const expected = service.chargePerPerson ? seats : 1;
  if (line.quantity > expected) {
    const held = `${seats} ${seats === 1 ? "person" : "people"}`;
    return `Paid for a quantity of ${line.quantity} but only ${held} were reserved; refund the difference or add the seats by hand.`;
  }
  return null;
}
