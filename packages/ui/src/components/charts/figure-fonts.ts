import type { Layout } from "plotly.js";

const CSS_VARIABLE = /\bvar\(/i;
const CUSTOM_PROPERTY = /^var\(\s*(--[\w-]+)\s*\)$/i;
const FALLBACK = "sans-serif";

export function resolveFigureFonts<T extends Partial<Layout>>(layout: T): T {
  const resolvedFamilies = new Map<string, string>();
  const rootStyles = getComputedStyle(document.documentElement);

  function resolveFamily(family: string): string {
    const cached = resolvedFamilies.get(family);
    if (cached) return cached;

    const property = CUSTOM_PROPERTY.exec(family)?.[1];
    let resolved = property ? rootStyles.getPropertyValue(property).trim() : "";
    if (!resolved || CSS_VARIABLE.test(resolved)) {
      // Let CSS resolve aliases and fallback lists for compound expressions.
      const sample = document.createElement("span");
      sample.hidden = true;
      sample.style.fontFamily = family;
      document.body.append(sample);
      try {
        resolved = getComputedStyle(sample).fontFamily;
      } finally {
        sample.remove();
      }
    }

    if (!resolved || CSS_VARIABLE.test(resolved)) resolved = FALLBACK;
    if (!/(^|,\s*)sans-serif$/i.test(resolved)) resolved += `, ${FALLBACK}`;
    resolvedFamilies.set(family, resolved);
    return resolved;
  }

  return mapFontFamilies(layout, resolveFamily) as T;
}

function mapFontFamilies(value: unknown, resolveFamily: (family: string) => string): unknown {
  if (Array.isArray(value)) {
    const items = value.map((item) => mapFontFamilies(item, resolveFamily));
    return items.some((item, index) => item !== value[index]) ? items : value;
  }
  if (!value || typeof value !== "object" || Object.getPrototypeOf(value) !== Object.prototype) {
    return value;
  }

  let updated = value;
  for (const [key, property] of Object.entries(value)) {
    const resolved =
      key === "family" && typeof property === "string" && CSS_VARIABLE.test(property)
        ? resolveFamily(property)
        : mapFontFamilies(property, resolveFamily);
    if (resolved !== property) updated = { ...updated, [key]: resolved };
  }
  return updated;
}
