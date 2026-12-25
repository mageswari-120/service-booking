import { describe, expect, it } from "vitest";

import {
  MANAGE_ACTIONS,
  manageUrl,
  manageUrls,
  signManageToken,
  verifyManageToken,
  type ManageAction,
} from "./manage-token";

const SECRET = "a".repeat(64);
const OTHER = "b".repeat(64);

describe("signManageToken / verifyManageToken", () => {
  it("round-trips every action", () => {
    for (const action of MANAGE_ACTIONS) {
      const token = signManageToken("bk_1", action, SECRET);
      expect(verifyManageToken(token, SECRET)).toEqual({ bookingId: "bk_1", action });
    }
  });

  it("puts the booking id and action in the token, so it can be read in a log", () => {
    expect(signManageToken("bk_1", "cancel", SECRET)).toMatch(/^bk_1\.cancel\./);
  });

  it("rejects a token signed with another secret", () => {
    expect(verifyManageToken(signManageToken("bk_1", "cancel", OTHER), SECRET)).toBeNull();
  });

  it("rejects a tampered booking id", () => {
    const token = signManageToken("bk_1", "cancel", SECRET);
    expect(verifyManageToken(token.replace("bk_1", "bk_2"), SECRET)).toBeNull();
  });

  it("will not let a cancel token be re-pointed at reschedule", () => {
    const cancel = signManageToken("bk_1", "cancel", SECRET);
    const signature = cancel.slice(cancel.lastIndexOf(".") + 1);
    expect(verifyManageToken(`bk_1.reschedule.${signature}`, SECRET)).toBeNull();
  });

  it("issues different tokens per action for the same booking", () => {
    expect(signManageToken("bk_1", "cancel", SECRET)).not.toBe(
      signManageToken("bk_1", "reschedule", SECRET),
    );
  });

  it("rejects an unknown action", () => {
    expect(verifyManageToken(signManageToken("bk_1", "delete" as ManageAction, SECRET), SECRET))
      .toBeNull();
  });

  it("rejects empty, malformed and missing tokens", () => {
    for (const bad of [null, undefined, "", ".", "bk_1", "bk_1.cancel", ".cancel.sig", "bk_1..sig"]) {
      expect(verifyManageToken(bad, SECRET)).toBeNull();
    }
  });

  it("rejects a signature of the wrong length without throwing", () => {
    const token = signManageToken("bk_1", "cancel", SECRET);
    expect(verifyManageToken(`${token}xx`, SECRET)).toBeNull();
    expect(verifyManageToken(token.slice(0, -4), SECRET)).toBeNull();
  });

  it("keeps working for ids containing dots", () => {
    const token = signManageToken("bk.1.2", "reschedule", SECRET);
    expect(verifyManageToken(token, SECRET)).toEqual({
      bookingId: "bk.1.2",
      action: "reschedule",
    });
  });
});

describe("manageUrl", () => {
  it("points at the shop's own domain through the app proxy path", () => {
    const url = manageUrl("demo.myshopify.com", "bk_1", "cancel", SECRET);
    expect(url.startsWith("https://demo.myshopify.com/apps/booking/manage?token=")).toBe(true);
  });

  it("round-trips through the query string, encoding and all", () => {
    const url = new URL(manageUrl("demo.myshopify.com", "bk_1", "reschedule", SECRET));
    expect(verifyManageToken(url.searchParams.get("token"), SECRET)).toEqual({
      bookingId: "bk_1",
      action: "reschedule",
    });
  });

  it("builds one link per action, and they differ", () => {
    const urls = manageUrls("demo.myshopify.com", "bk_1", SECRET);
    expect(Object.keys(urls).sort()).toEqual([...MANAGE_ACTIONS].sort());
    expect(urls.cancel).not.toBe(urls.reschedule);
  });
});
