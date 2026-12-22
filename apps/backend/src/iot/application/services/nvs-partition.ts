import { crc32 } from "node:zlib";

const PAGE_SIZE = 4096;
const ENTRY_SIZE = 32;
const BITMAP_OFFSET = 32;
const FIRST_ENTRY_OFFSET = 64;
const MAX_ENTRIES = 126;
const MAX_STRING_BYTES = 4000;
const KEY_BYTES = 16;
const MAX_KEY_LENGTH = 15;

const PAGE_ACTIVE = 0xfffffffe;
const PAGE_FULL = 0xfffffffc;
const FORMAT_VERSION_2 = 0xfe;
const CHUNK_ANY = 0xff;

const TYPE_U8 = 0x01;
const TYPE_U32 = 0x04;
const TYPE_STRING = 0x21;

/**
 * An ESP-IDF settings (NVS) partition in format version 2, unencrypted, laid out entry for entry
 * as Espressif's `nvs_partition_gen.py generate` lays it out, so the same entries in the same
 * order give the generator's bytes. One page stays reserved for the firmware's own use.
 */
export class NvsPartition {
  private readonly pages: Buffer[] = [];
  private page: Buffer;
  private entryCount = 0;
  private namespaceCount = 0;

  constructor(private readonly size: number) {
    this.page = this.openPage();
  }

  namespace(name: string): this {
    this.namespaceCount += 1;
    this.writePrimitive(0, name, TYPE_U8, (entry) => entry.writeUInt8(this.namespaceCount, 24));
    return this;
  }

  u8(key: string, value: number): this {
    this.writePrimitive(this.namespaceCount, key, TYPE_U8, (entry) => entry.writeUInt8(value, 24));
    return this;
  }

  u32(key: string, value: number): this {
    this.writePrimitive(this.namespaceCount, key, TYPE_U32, (entry) =>
      entry.writeUInt32LE(value, 24),
    );
    return this;
  }

  string(key: string, value: string): this {
    const data = Buffer.from(`${value}\0`, "utf8");
    if (data.length > MAX_STRING_BYTES) {
      throw new RangeError(`NVS string ${key} is ${data.length} bytes, over ${MAX_STRING_BYTES}`);
    }

    const dataEntries = Math.ceil(data.length / ENTRY_SIZE);
    // The generator moves on when the string would reach the last entry, not only past it.
    const isPageFull = this.entryCount + dataEntries + 1 >= MAX_ENTRIES;
    if (isPageFull) {
      this.page = this.openPage();
    }

    const entry = this.entryHeader(this.namespaceCount, key, TYPE_STRING, dataEntries + 1);
    entry.writeUInt16LE(data.length, 24);
    entry.writeUInt32LE(crc32(data, 0xffffffff), 28);
    this.sealEntry(entry);

    this.writeEntries(entry, 1);
    this.writeEntries(data, dataEntries);
    return this;
  }

  toBuffer(): Buffer {
    const written = Buffer.concat(this.pages);
    const erased = Buffer.alloc(this.size - written.length, 0xff);

    return Buffer.concat([written, erased]);
  }

  private writePrimitive(
    namespaceIndex: number,
    key: string,
    type: number,
    writeValue: (entry: Buffer) => void,
  ): void {
    if (this.entryCount >= MAX_ENTRIES) {
      this.page = this.openPage();
    }

    const entry = this.entryHeader(namespaceIndex, key, type, 1);
    writeValue(entry);
    this.sealEntry(entry);

    this.writeEntries(entry, 1);
  }

  private openPage(): Buffer {
    const usablePages = this.size / PAGE_SIZE - 1;
    if (this.pages.length >= usablePages) {
      throw new RangeError(`NVS entries need more than ${usablePages} pages`);
    }

    const previous = this.pages.at(-1);
    if (previous?.readUInt32LE(0) === PAGE_ACTIVE) {
      previous.writeUInt32LE(PAGE_FULL, 0);
    }

    const page = Buffer.alloc(PAGE_SIZE, 0xff);
    page.writeUInt32LE(PAGE_ACTIVE, 0);
    page.writeUInt32LE(this.pages.length, 4);
    page.writeUInt8(FORMAT_VERSION_2, 8);
    page.writeUInt32LE(crc32(page.subarray(4, 28), 0xffffffff), 28);

    this.pages.push(page);
    this.entryCount = 0;
    return page;
  }

  private entryHeader(namespaceIndex: number, key: string, type: number, span: number): Buffer {
    if (key.length > MAX_KEY_LENGTH) {
      throw new RangeError(`NVS key ${key} is longer than ${MAX_KEY_LENGTH} characters`);
    }

    const entry = Buffer.alloc(ENTRY_SIZE, 0xff);
    entry.writeUInt8(namespaceIndex, 0);
    entry.writeUInt8(type, 1);
    entry.writeUInt8(span, 2);
    entry.writeUInt8(CHUNK_ANY, 3);
    entry.fill(0, 8, 8 + KEY_BYTES);
    entry.write(key, 8, "ascii");
    return entry;
  }

  private sealEntry(entry: Buffer): void {
    const covered = Buffer.concat([entry.subarray(0, 4), entry.subarray(8, ENTRY_SIZE)]);
    entry.writeUInt32LE(crc32(covered, 0xffffffff), 4);
  }

  private writeEntries(data: Buffer, count: number): void {
    data.copy(this.page, FIRST_ENTRY_OFFSET + ENTRY_SIZE * this.entryCount);

    for (let i = 0; i < count; i++) {
      const bit = this.entryCount * 2;
      const byte = BITMAP_OFFSET + (bit >> 3);
      this.page.writeUInt8(this.page.readUInt8(byte) & ~(1 << (bit & 7)) & 0xff, byte);
      this.entryCount += 1;
    }
  }
}
