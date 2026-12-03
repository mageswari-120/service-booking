import { describe, expect, it } from "vitest";

import { cleanVariantName } from "./names";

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
