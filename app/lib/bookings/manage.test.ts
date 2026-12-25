import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  cancelFromLink,
  rescheduleFromLink,
  viewBooking,
  type ManageBooking,
  type ManageDeps,
  type MoveOutcome,
} from "./manage";
import { DEFAULT_CUTOFF_HOURS } from "./manage-policy";
import { signManageToken } from "./manage-token";

const SECRET = "a".repeat(64);
const NOW = new Date("2026-12-20T10:00:00Z");
const START = new Date("2026-12-25T10:00:00Z");

function booking(overrides: Partial<ManageBooking> = {}): ManageBooking {
  return {
    id: "bk_1",
    status: "CONFIRMED",
    startsAt: START,
    endsAt: new Date(START.getTime() + 60 * 60_000),
    durationMinutes: 60,
    serviceTitle: "Haircut",
    timezone: "Asia/Kolkata",
    seats: 1,
    staffName: "Anitha R.",
    orderName: "#1001",
    rescheduleCount: 0,
    policy: { enabled: true, cutoffHours: DEFAULT_CUTOFF_HOURS, maxReschedules: null },
    ...overrides,
  };
}

function deps(overrides: Partial<ManageDeps> = {}, row: ManageBooking = booking()): ManageDeps {
  return {
    loadBooking: vi.fn(async (id: string) => (id === row.id ? row : null)),
    cancel: vi.fn(async () => true),
    move: vi.fn(
      async (_id: string, at: Date): Promise<MoveOutcome> => ({
        ok: true,
        startsAt: at,
        endsAt: new Date(at.getTime() + 60 * 60_000),
        sequence: 1,
      }),
    ),
    notify: vi.fn(async () => ({ ok: true })),
    secret: SECRET,
    now: () => NOW,
    ...overrides,
  };
}

const cancelToken = (id = "bk_1") => signManageToken(id, "cancel", SECRET);
const moveToken = (id = "bk_1") => signManageToken(id, "reschedule", SECRET);

beforeEach(() => vi.clearAllMocks());

describe("viewBooking", () => {
  it("returns the booking and the action the link authorises", async () => {
    const result = await viewBooking(cancelToken(), deps());
    expect(result.ok && result.value.action).toBe("cancel");
    expect(result.ok && result.value.allowed).toBe(true);
    expect(result.ok && result.value.booking.serviceTitle).toBe("Haircut");
  });

  it("still shows the appointment when it is too late to act on it", async () => {
    const result = await viewBooking(
      cancelToken(),
      deps({ now: () => new Date("2026-12-25T09:00:00Z") }),
    );
    expect(result.ok && result.value.allowed).toBe(false);
    expect(result.ok && result.value.refusal).toBe("past-cutoff");
    // The point of showing it: the customer can read their own details and
    // ring the shop.
    expect(result.ok && result.value.booking.startsAt).toEqual(START);
  });

  it("reports the reschedule cap only against a reschedule link", async () => {
    const capped = booking({ rescheduleCount: 2, policy: { enabled: true, cutoffHours: 24, maxReschedules: 2 } });
    const onMove = await viewBooking(moveToken(), deps({}, capped));
    expect(onMove.ok && onMove.value.refusal).toBe("reschedule-limit");
    const onCancel = await viewBooking(cancelToken(), deps({}, capped));
    expect(onCancel.ok && onCancel.value.allowed).toBe(true);
  });
});

describe("identical refusal for a forged token and an unknown booking", () => {
  it("gives invalid-link for both, so the endpoint can't be used to probe ids", async () => {
    const forged = await viewBooking("bk_1.cancel.not-a-signature", deps());
    const unknown = await viewBooking(cancelToken("bk_missing"), deps());
    expect(forged).toEqual({ ok: false, refusal: "invalid-link" });
    expect(unknown).toEqual({ ok: false, refusal: "invalid-link" });
  });

  it("does not even look the booking up when the signature is bad", async () => {
    const d = deps();
    await viewBooking("bk_1.cancel.nope", d);
    expect(d.loadBooking).not.toHaveBeenCalled();
  });
});

describe("cancelFromLink", () => {
  it("cancels and notifies", async () => {
    const d = deps();
    const result = await cancelFromLink(cancelToken(), d);
    expect(result.ok).toBe(true);
    expect(d.cancel).toHaveBeenCalledWith("bk_1");
    expect(d.notify).toHaveBeenCalledWith("bk_1", "cancelled");
  });

  it("refuses a reschedule token", async () => {
    const d = deps();
    expect(await cancelFromLink(moveToken(), d)).toEqual({ ok: false, refusal: "invalid-link" });
    expect(d.cancel).not.toHaveBeenCalled();
  });

  it("refuses after the cutoff, without touching the booking", async () => {
    const d = deps({ now: () => new Date("2026-12-24T10:00:00Z") });
    expect(await cancelFromLink(cancelToken(), d)).toEqual({ ok: false, refusal: "past-cutoff" });
    expect(d.cancel).not.toHaveBeenCalled();
  });

  it("refuses when the merchant has switched self-service off", async () => {
    const off = booking({ policy: { enabled: false, cutoffHours: 24, maxReschedules: null } });
    expect(await cancelFromLink(cancelToken(), deps({}, off))).toEqual({
      ok: false,
      refusal: "disabled",
    });
  });

  it("reports an already-cancelled booking rather than cancelling twice", async () => {
    const gone = booking({ status: "CANCELLED" });
    const d = deps({}, gone);
    expect(await cancelFromLink(cancelToken(), d)).toEqual({
      ok: false,
      refusal: "already-cancelled",
    });
    expect(d.cancel).not.toHaveBeenCalled();
  });

  it("refuses a booking the merchant has already closed", async () => {
    for (const status of ["COMPLETED", "NO_SHOW"] as const) {
      const d = deps({}, booking({ status }));
      expect(await cancelFromLink(cancelToken(), d)).toEqual({ ok: false, refusal: "closed" });
      expect(d.cancel).not.toHaveBeenCalled();
      vi.clearAllMocks();
    }
  });

  it("reports a lost race with the merchant as already-cancelled", async () => {
    const d = deps({ cancel: vi.fn(async () => false) });
    expect(await cancelFromLink(cancelToken(), d)).toEqual({
      ok: false,
      refusal: "already-cancelled",
    });
  });

  it("still succeeds when the email fails, and says so", async () => {
    const d = deps({ notify: vi.fn(async () => ({ ok: false, error: "smtp down" })) });
    const result = await cancelFromLink(cancelToken(), d);
    expect(result.ok && result.value.emailError).toBe("smtp down");
  });
});

describe("rescheduleFromLink", () => {
  const NEW = new Date("2026-12-27T10:00:00Z");

  it("moves the booking and returns the new window", async () => {
    const d = deps();
    const result = await rescheduleFromLink(moveToken(), NEW, d);
    expect(result.ok && result.value.startsAt).toEqual(NEW);
    expect(d.move).toHaveBeenCalledWith("bk_1", NEW);
    expect(d.notify).toHaveBeenCalledWith("bk_1", "rescheduled", 1);
  });

  it("refuses a cancel token", async () => {
    const d = deps();
    expect(await rescheduleFromLink(cancelToken(), NEW, d)).toEqual({
      ok: false,
      refusal: "invalid-link",
    });
    expect(d.move).not.toHaveBeenCalled();
  });

  it("rejects a missing or unparseable time", async () => {
    const d = deps();
    expect(await rescheduleFromLink(moveToken(), null, d)).toEqual({ ok: false, refusal: "bad-time" });
    expect(await rescheduleFromLink(moveToken(), new Date("nonsense"), d)).toEqual({
      ok: false,
      refusal: "bad-time",
    });
    expect(d.move).not.toHaveBeenCalled();
  });

  it("makes the NEW time clear the cutoff too", async () => {
    // 5 days of notice on the old slot, but hopping to one 10 minutes away.
    const d = deps();
    const soon = new Date(NOW.getTime() + 10 * 60_000);
    expect(await rescheduleFromLink(moveToken(), soon, d)).toEqual({
      ok: false,
      refusal: "new-time-past-cutoff",
    });
    expect(d.move).not.toHaveBeenCalled();
  });

  it("allows a new time just outside the cutoff", async () => {
    const d = deps();
    const ok = new Date(NOW.getTime() + DEFAULT_CUTOFF_HOURS * 3_600_000 + 60_000);
    expect((await rescheduleFromLink(moveToken(), ok, d)).ok).toBe(true);
  });

  it("refuses once the reschedule cap is used up", async () => {
    const capped = booking({
      rescheduleCount: 2,
      policy: { enabled: true, cutoffHours: 24, maxReschedules: 2 },
    });
    const d = deps({}, capped);
    expect(await rescheduleFromLink(moveToken(), NEW, d)).toEqual({
      ok: false,
      refusal: "reschedule-limit",
    });
    expect(d.move).not.toHaveBeenCalled();
  });

  it("turns a lost slot into slot-unavailable", async () => {
    const d = deps({ move: vi.fn(async (): Promise<MoveOutcome> => ({ ok: false, reason: "unavailable" })) });
    expect(await rescheduleFromLink(moveToken(), NEW, d)).toEqual({
      ok: false,
      refusal: "slot-unavailable",
    });
  });

  it("turns a transaction-level clash into slot-unavailable too", async () => {
    const d = deps({ move: vi.fn(async (): Promise<MoveOutcome> => ({ ok: false, reason: "conflict" })) });
    expect(await rescheduleFromLink(moveToken(), NEW, d)).toEqual({
      ok: false,
      refusal: "slot-unavailable",
    });
  });

  it("does not roll the move back when the email fails", async () => {
    const d = deps({ notify: vi.fn(async () => ({ ok: false, error: "smtp down" })) });
    const result = await rescheduleFromLink(moveToken(), NEW, d);
    expect(result.ok).toBe(true);
    expect(result.ok && result.value.startsAt).toEqual(NEW);
    expect(result.ok && result.value.emailError).toBe("smtp down");
  });

  it("passes the bumped sequence on, so a second move isn't ignored by calendars", async () => {
    const d = deps({
      move: vi.fn(async (_id, at): Promise<MoveOutcome> => ({
        ok: true,
        startsAt: at,
        endsAt: at,
        sequence: 4,
      })),
    });
    await rescheduleFromLink(moveToken(), NEW, d);
    expect(d.notify).toHaveBeenCalledWith("bk_1", "rescheduled", 4);
  });
});
