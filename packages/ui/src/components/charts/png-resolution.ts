const PHYSICAL_DIMENSIONS = "pHYs";
const PIXELS_PER_METER = 1 / 0.0254;

export async function setPngResolution(blob: Blob, dpi: number): Promise<Blob> {
  const bytes = await blob.arrayBuffer();
  const png = new DataView(bytes);
  const chunk = createResolutionChunk(Math.round(dpi * PIXELS_PER_METER));

  // Insert before IDAT, replacing any density supplied by the browser's encoder.
  for (let offset = 8; offset + 12 <= bytes.byteLength; ) {
    const length = png.getUint32(offset);
    const type = String.fromCharCode(...new Uint8Array(bytes, offset + 4, 4));
    const end = offset + length + 12;
    if (type === PHYSICAL_DIMENSIONS || type === "IDAT") {
      const remainder = type === PHYSICAL_DIMENSIONS ? end : offset;
      return new Blob([blob.slice(0, offset), chunk, blob.slice(remainder)], {
        type: "image/png",
      });
    }
    offset = end;
  }
  throw new Error("Could not set the PNG resolution.");
}

function createResolutionChunk(pixelsPerMeter: number): ArrayBuffer {
  const bytes = new ArrayBuffer(21);
  const chunk = new DataView(bytes);
  chunk.setUint32(0, 9);
  new Uint8Array(bytes, 4, 4).set(new TextEncoder().encode(PHYSICAL_DIMENSIONS));
  chunk.setUint32(8, pixelsPerMeter);
  chunk.setUint32(12, pixelsPerMeter);
  chunk.setUint8(16, 1);
  chunk.setUint32(17, crc32(new Uint8Array(bytes, 4, 13)));
  return bytes;
}

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) {
      crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}
