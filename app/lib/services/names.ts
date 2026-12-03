/**
 * Shopify names a product's only variant "Default Title", and a variant's
 * `displayName` is "<product> - <variant>": "Bash Panic Mascara - Default
 * Title". Checkout shows just "Bash Panic Mascara", so the app does too.
 * Pure (also used in the browser): tested in names.test.ts.
 */
export function cleanVariantName(name: string): string {
  return name.trim().replace(/\s+-\s+Default Title$/i, "");
}
