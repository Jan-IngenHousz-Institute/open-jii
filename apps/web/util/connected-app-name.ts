export function connectedAppName(name: string | undefined, fallback: string) {
  const clean = name?.replace(/[\p{Bidi_Control}\p{Cc}]/gu, "").trim();
  return clean && /[^\p{Cf}\s]/u.test(clean) ? clean : fallback;
}
