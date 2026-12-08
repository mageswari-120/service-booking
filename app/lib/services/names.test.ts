import { describe, expect, it } from "vitest";

import { cleanVariantName, shortLabel } from "./names";

describe("cleanVariantName", () => {
  it("drops Shopify's Default Title placeholder", () => {
    expect(cleanVariantName("Bash Panic Mascara - Default Title")).toBe("Bash Panic Mascara");
    expect(cleanVariantName("  Consult with Nutritionist - default title ")).toBe("Consult with Nutritionist");
  });

  it("keeps real variant names and plain titles", () => {
    expect(cleanVariantName("Beanie - Navy")).toBe("Beanie - Navy");
    expect(cleanVariantName("Appointment for Nutritionist")).toBe("Appointment for Nutritionist");
  });
});

describe("shortLabel", () => {
  it("keeps short names", () => {
    expect(shortLabel("Signature Cut & Finish")).toBe("Signature Cut & Finish");
  });
  it("cuts long names at a word, with an ellipsis", () => {
    const label = shortLabel("Beanie (varying quantity tracker settings) - Navy - Blue");
    expect(label).toBe("Beanie (varying quantity tracker…");
    expect(label.length).toBeLessThanOrEqual(40);
  });
  it("cuts mid-word when there is no space to break at", () => {
    expect(shortLabel("x".repeat(50), 10)).toBe("xxxxxxxxx…");
  });
});
