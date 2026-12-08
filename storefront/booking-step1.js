/*
 * The booking popup's first step: the month calendar and the chosen day's
 * times. Bundled into booking-step2.js (imported there), which booking.js
 * fetches once the page is idle or the popup opens. Keeping this drawing code
 * out of booking.js keeps it under theme check's 10,000-byte limit for an app
 * block's JavaScript (AssetSizeAppBlockJavaScript); until it arrives the
 * popup shows booking.js's skeleton grid.
 *
 * booking.js calls window.__sbStep1.calendar(ctx) / .times(ctx) whenever it
 * would redraw. ctx carries booking.js's state and helpers: state, el, t,
 * calEl, timesEl, locale, weekStart, weekdays, monthDate, shiftMonth,
 * loadMonth, selectDate, showDetails, formatTime.
 */
(function () {
  "use strict";

  var HOUR_PREF = "sb-hour-cycle"; // read by booking.js's readHourPref

  function writeHourPref(h24) {
    try {
      localStorage.setItem(HOUR_PREF, h24 ? "24" : "12");
    } catch (e) {}
  }

  /**
   * "3 / 10 available" (people) or "2 spots left" (bookings); none for
   * 1-per-slot, and none once a named staff member is chosen: the counts are
   * the service's seats, not that person's, so "4 / 4" with one stylist read
   * as four appointments with them.
   */
  function slotLabel(ctx, slot) {
    var state = ctx.state;
    var total = slot.capacity || state.capacity;
    if (total <= 1) return null;
    if (state.only && state.only !== "any") return null;
    var text = state.mode === "bookings"
      ? ctx.t("SpotsLeft", { count: slot.remaining })
      : ctx.t("Available", { count: slot.remaining, total: total });
    return ctx.el("small", { text: text });
  }

  function calendar(ctx) {
    var state = ctx.state;
    var el = ctx.el;
    var t = ctx.t;
    if (!state.month) return;
    var first = ctx.monthDate(state.month);
    var navBtn = function (label, text, delta, off) {
      return el("button", {
        type: "button",
        class: "sb-cal__nav",
        "aria-label": label,
        text: text,
        disabled: off ? "" : false,
        onclick: function () {
          ctx.loadMonth(ctx.shiftMonth(state.month, delta), true);
        },
      });
    };
    var title = new Intl.DateTimeFormat(ctx.locale, { month: "long", year: "numeric", timeZone: "UTC" }).format(first);
    var grid = el("div", { class: "sb-cal__grid", role: "group", "aria-label": title });
    ctx.weekdays(grid);
    for (var pad = (first.getUTCDay() - ctx.weekStart + 7) % 7; pad > 0; pad--) {
      grid.appendChild(el("span"));
    }
    var full = new Intl.DateTimeFormat(ctx.locale, { dateStyle: "full", timeZone: "UTC" });
    for (var d = new Date(first); d.getUTCMonth() === first.getUTCMonth(); d.setUTCDate(d.getUTCDate() + 1)) {
      var iso = d.toISOString().slice(0, 10);
      grid.appendChild(el("button", {
        type: "button",
        class: "sb-cal__day",
        text: String(d.getUTCDate()),
        "aria-label": full.format(d),
        "aria-pressed": String(state.date === iso),
        disabled: state.days.indexOf(iso) < 0 ? "" : false,
        onclick: ctx.selectDate.bind(null, iso),
      }));
    }
    var calEl = ctx.calEl;
    calEl.textContent = "";
    calEl.appendChild(el("div", { class: "sb-cal__head" }, [
      navBtn(t("PreviousMonth"), "‹", -1, state.month <= state.firstMonth),
      el("strong", { "aria-live": "polite", text: title }),
      navBtn(t("NextMonth"), "›", 1, state.month >= state.lastMonth),
    ]));
    calEl.appendChild(grid);
    if (!state.days.length && !state.pending) calEl.appendChild(el("p", { class: "sb-muted", text: t("NoDates") }));
  }

  function times(ctx) {
    var state = ctx.state;
    var el = ctx.el;
    var t = ctx.t;
    var timesEl = ctx.timesEl;
    timesEl.textContent = "";
    if (!state.date) return;
    var toggle = function (h24, label) {
      return el("button", {
        type: "button",
        "aria-pressed": String(state.h24 === h24),
        text: label,
        onclick: function () {
          state.h24 = h24;
          writeHourPref(h24);
          times(ctx);
        },
      });
    };
    timesEl.appendChild(el("div", { class: "sb-times__head" }, [
      el("strong", {
        text: new Intl.DateTimeFormat(ctx.locale, { dateStyle: "medium", timeZone: "UTC" }).format(
          new Date(state.date + "T00:00:00Z"),
        ),
      }),
      el("div", { class: "sb-toggle", role: "group" }, [toggle(false, t("Hour12")), toggle(true, t("Hour24"))]),
    ]));
    if (!state.slots) {
      timesEl.appendChild(el("p", { class: "sb-muted", text: t("Loading") }));
      return;
    }
    if (!state.slots.length) {
      timesEl.appendChild(el("p", { class: "sb-muted", text: t("NoTimes") }));
      return;
    }
    var list = el("div", { class: "sb-times__list", role: "group" });
    state.slots.forEach(function (slot) {
      list.appendChild(el("button", {
        type: "button",
        class: "sb-time",
        "aria-pressed": String(!!state.pick && state.pick.start === slot.start),
        // Booked out: shown struck through (/availability sends them), never picked.
        disabled: slot.remaining > 0 ? false : "",
        onclick: function () {
          ctx.showDetails(slot);
        },
      }, [
        el("span", { text: ctx.formatTime(slot.start) }),
        slotLabel(ctx, slot),
      ]));
    });
    timesEl.appendChild(list);
  }

  window.__sbStep1 = { calendar: calendar, times: times };
})();
