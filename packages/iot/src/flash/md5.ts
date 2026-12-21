/**
 * MD5 (RFC 1321) over bytes. The ESP ROM and stub report a written region's MD5, Web Crypto has
 * no MD5, and esptool-js leaves the hash to its caller.
 */
const SHIFTS = [
  7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14,
  20, 5, 9, 14, 20, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 6, 10, 15, 21, 6,
  10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21,
];

const CONSTANTS = Array.from({ length: 64 }, (_, i) =>
  Math.floor(Math.abs(Math.sin(i + 1)) * 2 ** 32),
);

export class Md5 {
  static hex(data: Uint8Array): string {
    const words = Md5.paddedWords(data);
    const state = [0x67452301, 0xefcdab89, 0x98badcfe, 0x10325476];

    for (let block = 0; block < words.length; block += 16) {
      Md5.compress(state, words.subarray(block, block + 16));
    }

    const digest = new Uint8Array(new Uint32Array(state).buffer);
    return Array.from(digest, (byte) => byte.toString(16).padStart(2, "0")).join("");
  }

  private static paddedWords(data: Uint8Array): Uint32Array {
    const paddedLength = Math.ceil((data.length + 9) / 64) * 64;
    const bytes = new Uint8Array(paddedLength);
    bytes.set(data);
    bytes[data.length] = 0x80;

    const view = new DataView(bytes.buffer);
    const bitLength = data.length * 8;
    view.setUint32(paddedLength - 8, bitLength >>> 0, true);
    view.setUint32(paddedLength - 4, Math.floor(bitLength / 2 ** 32), true);

    return new Uint32Array(bytes.buffer);
  }

  private static compress(state: number[], block: Uint32Array): void {
    let [a, b, c, d] = [state[0] ?? 0, state[1] ?? 0, state[2] ?? 0, state[3] ?? 0];

    for (let i = 0; i < 64; i++) {
      const [mixed, index] = Md5.round(i, b, c, d);
      const rotated = (a + mixed + (CONSTANTS[i] ?? 0) + (block[index] ?? 0)) >>> 0;
      const shift = SHIFTS[i] ?? 0;
      [a, d, c] = [d, c, b];
      b = (b + ((rotated << shift) | (rotated >>> (32 - shift)))) >>> 0;
    }

    state[0] = ((state[0] ?? 0) + a) >>> 0;
    state[1] = ((state[1] ?? 0) + b) >>> 0;
    state[2] = ((state[2] ?? 0) + c) >>> 0;
    state[3] = ((state[3] ?? 0) + d) >>> 0;
  }

  private static round(i: number, b: number, c: number, d: number): [number, number] {
    if (i < 16) {
      return [(b & c) | (~b & d), i];
    }
    if (i < 32) {
      return [(d & b) | (~d & c), (5 * i + 1) % 16];
    }
    if (i < 48) {
      return [b ^ c ^ d, (3 * i + 5) % 16];
    }
    return [c ^ (b | ~d), (7 * i) % 16];
  }
}
