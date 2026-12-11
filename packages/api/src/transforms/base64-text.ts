/**
 * Decodes base64 text such as a macro's stored source. Throws on invalid base64.
 * Source saved by the old web path (`btoa` on Latin-1 text, e.g. "25°C") is not
 * valid UTF-8, so it is read as Latin-1 instead.
 */
export function decodeBase64Text(content: string): string {
  const binary = atob(content);
  const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return binary;
  }
}
