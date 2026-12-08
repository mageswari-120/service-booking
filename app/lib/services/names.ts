/**
 * Shopify names a product's only variant "Default Title", and a variant's
 * `displayName` is "<product> - <variant>": "Bash Panic Mascara - Default
 * Title". Checkout shows just "Bash Panic Mascara", so the app does too.
 * Pure (also used in the browser): tested in names.test.ts.
 */
export function cleanVariantName(name: string): string {
  return name.trim().replace(/\s+-\s+Default Title$/i, "");
}

/**
 * A name short enough for a chip: cut at a word boundary with "…" past
 * `max` characters. Show the full name alongside (a hover title).
 */
export function shortLabel(name: string, max = 40): string {
  const text = name.trim();
  if (text.length <= max) return text;
  const cut = text.slice(0, max - 1);
  const space = cut.lastIndexOf(" ");
  return `${(space > max / 2 ? cut.slice(0, space) : cut).trimEnd()}…`;
}
