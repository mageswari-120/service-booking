import { describe, expect, it } from "vitest";

import { timezoneChoices } from "./timezones";

describe("timezoneChoices", () => {
  const supported = ["America/New_York", "Asia/Calcutta", "Europe/Paris"];

  it("keeps the list when the saved zone is in it, or none is saved", () => {
    expect(timezoneChoices(supported, "Europe/Paris")).toEqual(supported);
    expect(timezoneChoices(supported, null)).toEqual(supported);
    expect(timezoneChoices(supported, "")).toEqual(supported);
  });

  it("adds a saved alias the list lacks, so the Select can show it", () => {
    expect(timezoneChoices(supported, "Asia/Kolkata")).toEqual([
      "America/New_York",
      "Asia/Calcutta",
      "Asia/Kolkata",
      "Europe/Paris",
    ]);
  });
});
