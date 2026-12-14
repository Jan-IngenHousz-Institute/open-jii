/**
 * Reads bytes as UTF-8 text, or as one character per byte when they are not valid
 * UTF-8: source saved by the old web path (`btoa` on Latin-1 text, e.g. "25°C").
 * Not `TextDecoder("latin1")`, which is windows-1252 and differs for 0x80 to 0x9F.
 */
export function bytesToText(bytes: Uint8Array): string {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return Array.from(bytes, (byte) => String.fromCharCode(byte)).join("");
  }
}

/** Decodes base64 text such as a macro's stored source. Throws on invalid base64. */
export function decodeBase64Text(content: string): string {
  return bytesToText(Uint8Array.from(atob(content), (c) => c.charCodeAt(0)));
}
