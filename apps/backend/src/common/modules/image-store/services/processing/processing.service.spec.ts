import { Logger } from "@nestjs/common";
import { crc32 } from "node:zlib";
import sharp from "sharp";
import type { Sharp } from "sharp";

import { UPLOADED_IMAGE_MAX_BYTES, UPLOADED_IMAGE_MAX_SIDE } from "@repo/api/shared/uploaded-image";

import { assertFailure, assertSuccess } from "../../../../utils/fp-utils";
import { ImageProcessingService } from "./processing.service";

const RED = { r: 255, g: 0, b: 0 };
const GREEN = { r: 0, g: 255, b: 0 };
const BLUE = { r: 0, g: 0, b: 255 };

type Colour = typeof RED & { alpha?: number };

function solid(width: number, height: number, background: Colour): Sharp {
  const channels = background.alpha === undefined ? 3 : 4;
  return sharp({ create: { width, height, channels, background } });
}

/** `first` on the left half and `second` on the right, or top and bottom when stacked. */
async function twoColours(first: Colour, second: Colour, { stacked = false } = {}) {
  const [width, height] = stacked ? [200, 100] : [100, 200];
  const input = await solid(width, height, second).png().toBuffer();
  return solid(200, 200, first).composite([
    { input, left: stacked ? 0 : 100, top: stacked ? 100 : 0 },
  ]);
}

/** Noise does not compress away, so cutting the file cuts pixels. */
function noise(width: number, height: number): Sharp {
  return sharp({
    create: {
      width,
      height,
      channels: 3,
      background: RED,
      noise: { type: "gaussian", mean: 128, sigma: 60 },
    },
  });
}

function pngChunk(type: string, data: Buffer): Buffer {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, "latin1"), data]);
  const checksum = Buffer.alloc(4);
  checksum.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, checksum]);
}

/** Gives an image another size in its header and leaves its pixels as they are. */
async function claiming(format: "jpeg" | "png", side: number): Promise<Buffer> {
  const image = await solid(64, 64, RED).toFormat(format).toBuffer();
  if (format === "png") {
    const header = Buffer.from(image.subarray(16, 29));
    header.writeUInt32BE(side, 0);
    header.writeUInt32BE(side, 4);
    return Buffer.concat([image.subarray(0, 8), pngChunk("IHDR", header), image.subarray(33)]);
  }
  const frame = image.indexOf(Buffer.from([0xff, 0xc0]));
  image.writeUInt16BE(side, frame + 5);
  image.writeUInt16BE(side, frame + 7);
  return image;
}

function pngPixelData(png: Buffer): Buffer {
  const start = png.indexOf("IDAT", 0, "latin1");
  return png.subarray(start + 4, start + 4 + png.readUInt32BE(start - 4));
}

/** sharp writes no animated PNG, so the animation chunks are put around two still ones. */
async function animatedPng(first: Colour, second: Colour): Promise<Buffer> {
  const still = await solid(64, 64, first).png().toBuffer();
  const next = await solid(64, 64, second).png().toBuffer();
  const frameControl = (sequence: number) => {
    const data = Buffer.alloc(26);
    data.writeUInt32BE(sequence, 0);
    data.writeUInt32BE(64, 4);
    data.writeUInt32BE(64, 8);
    data.writeUInt16BE(1, 20);
    data.writeUInt16BE(10, 22);
    return pngChunk("fcTL", data);
  };
  const headerEnd = 8 + 25;
  return Buffer.concat([
    still.subarray(0, headerEnd),
    pngChunk("acTL", Buffer.from([0, 0, 0, 2, 0, 0, 0, 0])),
    frameControl(0),
    pngChunk("IDAT", pngPixelData(still)),
    frameControl(1),
    pngChunk("fdAT", Buffer.concat([Buffer.from([0, 0, 0, 2]), pngPixelData(next)])),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

function jpegSegment(code: number, ...data: number[]): Buffer {
  return Buffer.from([0xff, code, 0, data.length + 2, ...data]);
}

/**
 * A valid grey 64 px progressive JPEG with up to 2,647 scans: one for the blocks' averages, then
 * one for each bit of each frequency of each colour. sharp has no setting for it.
 */
function jpegWithScans(count: number, { restarts = false } = {}): Buffer {
  const zeros = (length: number) => Array<number>(length).fill(0);
  const averages = Array.from({ length: 8 }, (_, row) =>
    restarts && row < 7 ? [0, 0, 0, 0xff, 0xd0 + row] : [0, 0, 0],
  ).flat();
  const scans = [
    Buffer.concat([
      jpegSegment(0xda, 3, 1, 0, 2, 0, 3, 0, 0, 0, 0),
      Buffer.from(averages),
      // The scans after this one have no restarts.
      ...(restarts ? [jpegSegment(0xdd, 0, 0)] : []),
    ]),
  ];
  for (const colour of [1, 2, 3]) {
    for (let frequency = 1; frequency < 64; frequency++) {
      for (let bit = 13; bit >= 0; bit--) {
        const bits = ((bit === 13 ? 0 : bit + 1) << 4) | bit;
        const header = jpegSegment(0xda, 1, colour, 0, frequency, frequency, bits);
        // One code: all 64 blocks are zero.
        scans.push(Buffer.concat([header, Buffer.from([1])]));
      }
    }
  }
  return Buffer.concat([
    Buffer.from([0xff, 0xd8]),
    jpegSegment(0xdb, 0, ...Array<number>(64).fill(1)),
    jpegSegment(0xc2, 8, 0, 64, 0, 64, 3, 1, 0x11, 0, 2, 0x11, 0, 3, 0x11, 0),
    jpegSegment(0xc4, 0x00, 1, ...zeros(15), 0),
    jpegSegment(0xc4, 0x10, 1, ...zeros(15), 0x60),
    ...(restarts ? [jpegSegment(0xdd, 0, 8)] : []),
    ...scans.slice(0, count),
    Buffer.from([0xff, 0xd9]),
  ]);
}

async function pixelAt(image: Buffer, left: number, top: number): Promise<number[]> {
  const pixel = await sharp(image).extract({ left, top, width: 1, height: 1 }).raw().toBuffer();
  return [...pixel];
}

/** The colour channel that dominates, since WebP does not keep exact values. */
async function colourAt(image: Buffer, left: number, top: number): Promise<string> {
  const rgb = (await pixelAt(image, left, top)).slice(0, 3);
  return ["red", "green", "blue"][rgb.indexOf(Math.max(...rgb))];
}

describe("ImageProcessingService", () => {
  const service = new ImageProcessingService();

  beforeEach(() => {
    vi.spyOn(Logger.prototype, "warn").mockImplementation(() => undefined);
  });

  async function processed(bytes: Uint8Array): Promise<Buffer> {
    const result = await service.process("avatar", bytes);
    assertSuccess(result);
    const { format, width, height } = await sharp(result.value).metadata();
    expect({ format, width, height }).toEqual({ format: "webp", width: 256, height: 256 });
    return result.value;
  }

  async function refusalOf(bytes: Uint8Array) {
    const result = await service.process("avatar", bytes);
    assertFailure(result);
    return { status: result.error.statusCode, code: result.error.code };
  }

  describe("accepted images", () => {
    it.each(["jpeg", "png", "webp"] as const)("turns a %s into a 256 px WebP", async (format) => {
      const output = await processed(await solid(600, 600, GREEN).toFormat(format).toBuffer());

      expect(await colourAt(output, 128, 128)).toBe("green");
    });

    it("reads bytes that are a view into a larger buffer", async () => {
      const png = await solid(300, 300, GREEN).png().toBuffer();
      const around = new Uint8Array(png.length + 20);
      around.set(png, 10);

      await processed(around.subarray(10, 10 + png.length));
    });

    it("drops the location, the camera model and the colour profile", async () => {
      const photo = await solid(400, 400, GREEN)
        .withExif({
          IFD0: { Make: "Fairphone", Model: "FP5" },
          IFD3: { GPSLatitudeRef: "N", GPSLatitude: "51/1 58/1 0/1" },
        })
        .withXmp('<x:xmpmeta xmlns:x="adobe:ns:meta/"/>')
        .withIccProfile("p3")
        .jpeg()
        .toBuffer();
      const before = await sharp(photo).metadata();
      expect(before.exif?.includes("FP5")).toBe(true);
      // The tag that points at the GPS block.
      expect(before.exif?.includes(Buffer.from([0x25, 0x88]))).toBe(true);
      expect(before.icc).toBeDefined();
      expect(before.xmp).toBeDefined();

      const output = await processed(photo);

      const after = await sharp(output).metadata();
      expect(after.exif).toBeUndefined();
      expect(after.icc).toBeUndefined();
      expect(after.xmp).toBeUndefined();
      expect(after.iptc).toBeUndefined();
      expect(after.orientation).toBeUndefined();
      expect(output.includes("FP5")).toBe(false);
    });

    it("turns a photo stored sideways upright", async () => {
      // Orientation 6 asks for a quarter turn clockwise, which moves the top to the right.
      const sideways = await (await twoColours(RED, BLUE, { stacked: true }))
        .withMetadata({ orientation: 6 })
        .jpeg()
        .toBuffer();
      expect((await sharp(sideways).metadata()).orientation).toBe(6);

      const output = await processed(sideways);

      expect(await colourAt(output, 20, 128)).toBe("blue");
      expect(await colourAt(output, 235, 128)).toBe("red");
    });

    it("keeps the first frame of an animated WebP", async () => {
      const frames = await Promise.all(
        [RED, GREEN].map((colour) => solid(64, 64, colour).png().toBuffer()),
      );
      const animation = await sharp(frames, { join: { animated: true } })
        .webp()
        .toBuffer();
      expect((await sharp(animation).metadata()).pages).toBe(2);

      const output = await processed(animation);

      expect((await sharp(output).metadata()).pages).toBeUndefined();
      expect(await colourAt(output, 128, 128)).toBe("red");
    });

    it("keeps the first frame of an animated PNG", async () => {
      const output = await processed(await animatedPng(RED, GREEN));

      expect((await sharp(output).metadata()).pages).toBeUndefined();
      expect(await colourAt(output, 128, 128)).toBe("red");
    });

    it("keeps transparency", async () => {
      const output = await processed(
        await solid(300, 300, { ...GREEN, alpha: 0 })
          .png()
          .toBuffer(),
      );

      expect((await pixelAt(output, 128, 128))[3]).toBe(0);
    });

    it("reads a photo with stray bytes between two segments, which the library warns about", async () => {
      const photo = await noise(300, 300).jpeg().toBuffer();
      const afterFirstSegment = 4 + photo.readUInt16BE(4);
      const odd = Buffer.concat([
        photo.subarray(0, afterFirstSegment),
        Buffer.from([0, 0, 0]),
        photo.subarray(afterFirstSegment),
      ]);
      await expect(sharp(odd).stats()).rejects.toThrow("extraneous bytes");

      await processed(odd);
    });

    it("enlarges a small image", async () => {
      const output = await processed(await solid(20, 20, GREEN).png().toBuffer());

      expect(await colourAt(output, 250, 250)).toBe("green");
    });

    it("cuts a wide image to its centre", async () => {
      const middle = await solid(200, 200, GREEN).png().toBuffer();
      const wide = solid(600, 200, RED).composite([{ input: middle, left: 200, top: 0 }]);

      const output = await processed(await wide.png().toBuffer());

      expect(await colourAt(output, 5, 128)).toBe("green");
      expect(await colourAt(output, 250, 128)).toBe("green");
    });

    it("cuts a tall image to its centre", async () => {
      const middle = await solid(200, 200, GREEN).png().toBuffer();
      const tall = solid(200, 600, RED).composite([{ input: middle, left: 0, top: 200 }]);

      const output = await processed(await tall.png().toBuffer());

      expect(await colourAt(output, 128, 5)).toBe("green");
      expect(await colourAt(output, 128, 250)).toBe("green");
    });

    it("accepts a side of exactly the limit, however narrow the other is", async () => {
      await processed(await solid(UPLOADED_IMAGE_MAX_SIDE, 1, GREEN).png().toBuffer());
    });
  });

  describe("refused files", () => {
    const notSupported = { status: 400, code: "IMAGE_NOT_SUPPORTED" };

    it("refuses a file over the byte limit before looking at its content", async () => {
      expect(await refusalOf(Buffer.alloc(UPLOADED_IMAGE_MAX_BYTES + 1, "a"))).toEqual({
        status: 400,
        code: "IMAGE_TOO_LARGE",
      });
      expect(await refusalOf(Buffer.alloc(UPLOADED_IMAGE_MAX_BYTES, "a"))).toEqual(notSupported);
    });

    it.each([
      [
        "a text file, whatever it is called",
        () => Buffer.from("holiday notes, saved as photo.jpg"),
      ],
      ["an empty file", () => Buffer.alloc(0)],
      [
        "an SVG",
        () => Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="300" height="300"/>'),
      ],
      ["a GIF", () => solid(300, 300, RED).gif().toBuffer()],
      ["a TIFF", () => solid(300, 300, RED).tiff().toBuffer()],
      ["an AVIF", () => solid(300, 300, RED).avif().toBuffer()],
      ["a HEIC", () => Buffer.from("\0\0\0\x18ftypheic\0\0\0\0mif1heic", "latin1")],
    ])("refuses %s without decoding it", async (_, file) => {
      const decodeFailed = vi.spyOn(Logger.prototype, "warn");

      expect(await refusalOf(await file())).toEqual(notSupported);
      expect(decodeFailed).not.toHaveBeenCalled();
    });

    it.each(["jpeg", "png", "webp"] as const)("refuses a %s cut off halfway", async (format) => {
      const whole = await noise(300, 300).toFormat(format).toBuffer();

      expect(await refusalOf(whole.subarray(0, whole.length / 2))).toEqual(notSupported);
    });

    it.each(["jpeg", "png"] as const)(
      "refuses a tall %s whose missing end lies below the crop",
      async (format) => {
        const whole = await noise(200, 1600).toFormat(format).toBuffer();

        expect(await refusalOf(whole.subarray(0, whole.length * 0.9))).toEqual(notSupported);
      },
    );

    it.each([
      ["wide", UPLOADED_IMAGE_MAX_SIDE + 1, 2],
      ["tall", 2, UPLOADED_IMAGE_MAX_SIDE + 1],
    ])("refuses an image a pixel too %s", async (_, width, height) => {
      expect(await refusalOf(await solid(width, height, RED).png().toBuffer())).toEqual({
        status: 400,
        code: "IMAGE_DIMENSIONS_TOO_LARGE",
      });
    });

    it.each([
      ["png", 16384],
      ["jpeg", 20000],
    ] as const)(
      "gives the same answer for a %s of %i px a side, which the library refuses itself",
      async (format, side) => {
        const image = await claiming(format, side);
        await expect(sharp(image).metadata()).rejects.toThrow("exceeds pixel limit");
        const decode = vi.spyOn(sharp.prototype, "stats");

        expect(await refusalOf(image)).toEqual({
          status: 400,
          code: "IMAGE_DIMENSIONS_TOO_LARGE",
        });
        expect(decode).not.toHaveBeenCalled();
      },
    );

    it("reads the size from the header, before the pixels", async () => {
      const whole = await noise(UPLOADED_IMAGE_MAX_SIDE + 1, 50)
        .png()
        .toBuffer();

      expect((await refusalOf(whole.subarray(0, whole.length / 2))).code).toBe(
        "IMAGE_DIMENSIONS_TOO_LARGE",
      );
    });
  });

  describe("scans", () => {
    const LIMIT = 100;
    const refused = { status: 400, code: "IMAGE_NOT_SUPPORTED" };
    const markers = (count: number) => Buffer.alloc(count * 2, Buffer.from([0xff, 0xda]));
    /** Puts bytes right after the two that open a JPEG. */
    const withStart = (jpeg: Buffer, ...start: Buffer[]) =>
      Buffer.concat([jpeg.subarray(0, 2), ...start, jpeg.subarray(2)]);
    /** Puts one more FF before the last marker with this code. */
    const padded = (jpeg: Buffer, code: number) => {
      const at = jpeg.lastIndexOf(Buffer.from([0xff, code]));
      return Buffer.concat([jpeg.subarray(0, at), Buffer.from([0xff]), jpeg.subarray(at)]);
    };

    async function expectRefusedUnread(jpeg: Buffer) {
      const read = vi.spyOn(sharp.prototype, "metadata");
      const warn = vi.spyOn(Logger.prototype, "warn");

      expect(await refusalOf(jpeg)).toEqual(refused);
      expect(read).not.toHaveBeenCalled();
      expect(warn).not.toHaveBeenCalled();
    }

    it("accepts a progressive JPEG", async () => {
      const image = await noise(300, 300).jpeg({ progressive: true }).toBuffer();
      expect(image.toString("latin1").split("\xff\xda").length).toBeGreaterThan(2);

      await processed(image);
    });

    it("accepts a JPEG with the most scans allowed", async () => {
      await processed(jpegWithScans(LIMIT));
    });

    it.each([LIMIT + 1, 2647])("refuses a JPEG with %i scans unread", async (count) => {
      await expectRefusedUnread(jpegWithScans(count));
    });

    it.each([
      ["a comment", 0xfe],
      ["an application segment", 0xe1],
    ])("does not count scan markers inside %s", async (_, code) => {
      const image = await solid(64, 64, GREEN).jpeg().toBuffer();

      await processed(withStart(image, jpegSegment(code, ...markers(LIMIT + 1))));
    });

    it("does not count what follows the end of a JPEG", async () => {
      const image = await noise(300, 300).jpeg().toBuffer();
      expect(image.includes(Buffer.from([0xff, 0x00]))).toBe(true);

      await processed(Buffer.concat([image, markers(LIMIT + 1)]));
      await processed(Buffer.concat([jpegWithScans(1, { restarts: true }), markers(LIMIT + 1)]));
    });

    it("reads past the bytes that pad a marker", async () => {
      const image = await solid(64, 64, GREEN).jpeg().toBuffer();
      const comment = jpegSegment(0xfe, ...markers(LIMIT + 1));

      await processed(withStart(image, Buffer.from([0xff, 0xff]), comment));
    });

    it("reads past a padded restart marker inside a scan", async () => {
      const image = padded(jpegWithScans(LIMIT, { restarts: true }), 0xd0);
      const comment = jpegSegment(0xfe, ...markers(LIMIT + 1));

      await processed(Buffer.concat([image.subarray(0, -2), comment, image.subarray(-2)]));
    });

    it("still counts the scans after a padded restart marker", async () => {
      await expectRefusedUnread(padded(jpegWithScans(LIMIT + 1, { restarts: true }), 0xd0));
    });

    it("counts a scan whose marker is padded", async () => {
      await expectRefusedUnread(padded(jpegWithScans(LIMIT + 1), 0xda));
    });

    it("stops at a padded end of image", async () => {
      await processed(Buffer.concat([padded(jpegWithScans(LIMIT), 0xd9), markers(LIMIT + 1)]));
    });

    it.each([
      ["a segment is too short to hold its length", [0xff, 0xfe, 0, 1]],
      ["a marker is missing", [0]],
      ["a segment runs past the end", [0xff, 0xfe, 0xff, 0xff]],
    ])("still counts every scan where %s", async (_, start) => {
      await expectRefusedUnread(withStart(jpegWithScans(LIMIT + 1), Buffer.from(start)));
    });

    it("does not trust the structure after a scan header with no length", async () => {
      const image = await solid(64, 64, GREEN).jpeg().toBuffer();
      const comment = jpegSegment(0xfe, ...markers(LIMIT + 1));

      await expectRefusedUnread(withStart(image, Buffer.from([0xff, 0xda, 0, 0]), comment));
    });

    it.each([
      ["a reserved marker", 0x05],
      ["a restart marker", 0xd0],
      ["a second start", 0xd8],
    ])("does not let %s pass for a segment that hides the scans", async (_, code) => {
      const image = jpegWithScans(LIMIT + 1);
      const start = Buffer.from([0xff, code, 0, 0]);
      // Read as a length, this reaches exactly to the end-of-image marker.
      start.writeUInt16BE(image.length - 2, 2);

      await expectRefusedUnread(withStart(image, start));
    });

    it("adds the scans before a break to those after it", async () => {
      const image = jpegWithScans(LIMIT / 2 + 1);
      const broken = Buffer.concat([
        image.subarray(0, -2),
        Buffer.from([0xff, 0xfe, 0, 1]),
        markers(LIMIT / 2),
      ]);

      await expectRefusedUnread(broken);
    });

    it("does not count in a PNG or a WebP", async () => {
      const png = await solid(300, 300, GREEN).png().toBuffer();
      const end = png.length - 12;
      const webp = await solid(300, 300, GREEN).webp().toBuffer();

      await processed(
        Buffer.concat([
          png.subarray(0, end),
          pngChunk("prVt", markers(LIMIT + 1)),
          png.subarray(end),
        ]),
      );
      await processed(Buffer.concat([webp, markers(LIMIT + 1)]));
    });
  });

  describe("images sent together", () => {
    /** Logs each library call as it starts and as it settles. */
    function watchLibrary(): string[] {
      const events: string[] = [];
      const library = sharp.prototype as Record<string, (this: Sharp) => Promise<unknown>>;
      for (const method of ["metadata", "stats", "toBuffer"] as const) {
        const original = library[method];
        vi.spyOn(library, method).mockImplementation(async function (this: Sharp) {
          events.push(`${method} starts`);
          try {
            const result: unknown = await original.call(this);
            return result;
          } finally {
            events.push(`${method} ends`);
          }
        });
      }
      return events;
    }

    const whole = ["metadata", "stats", "toBuffer"].flatMap((method) => [
      `${method} starts`,
      `${method} ends`,
    ]);

    afterEach(() => {
      vi.restoreAllMocks();
    });

    it("go through the library one at a time", async () => {
      const image = await solid(300, 300, GREEN).png().toBuffer();
      const events = watchLibrary();

      const results = await Promise.all([
        service.process("avatar", image),
        service.process("avatar", image),
      ]);

      results.forEach((result) => assertSuccess(result));
      expect(events).toEqual([...whole, ...whole]);
    });

    it("do not wait for ever behind one that is refused", async () => {
      const image = await noise(300, 300).png().toBuffer();
      const events = watchLibrary();

      const [first, second] = await Promise.all([
        service.process("avatar", image.subarray(0, image.length / 2)),
        service.process("avatar", image),
      ]);

      assertFailure(first);
      assertSuccess(second);
      expect(events).toEqual([...whole.slice(0, 4), ...whole]);
    });

    /** Keeps the next image in the library until the answered function is called. */
    function holdNextImage(): () => void {
      let finish: () => void = () => undefined;
      vi.spyOn(sharp.prototype, "stats").mockReturnValueOnce(
        new Promise((resolve) => {
          finish = () => resolve({});
        }),
      );
      return () => finish();
    }

    it("are turned away once ten are waiting, until the line moves", async () => {
      const image = await solid(300, 300, GREEN).png().toBuffer();
      const finish = holdNextImage();
      const accepted = Array.from({ length: 11 }, () => service.process("avatar", image));

      expect(await refusalOf(image)).toEqual({ status: 503, code: "IMAGE_STORE_BUSY" });

      finish();
      (await Promise.all(accepted)).forEach((result) => assertSuccess(result));
      await processed(image);
    });

    it("leave one warning for each that is turned away, and none for the others", async () => {
      const warn = vi.spyOn(Logger.prototype, "warn");
      const image = await solid(300, 300, GREEN).png().toBuffer();
      const finish = holdNextImage();
      const accepted = Array.from({ length: 11 }, () => service.process("avatar", image));
      expect(warn).not.toHaveBeenCalled();

      await refusalOf(image);
      await refusalOf(image);
      finish();
      await Promise.all(accepted);

      const line = {
        msg: "An uploaded image was turned away because too many are waiting",
        errorCode: "IMAGE_STORE_BUSY",
        operation: "processImage",
        waiting: 10,
      };
      expect(warn.mock.calls).toEqual([[line], [line]]);
    });

    it("are refused for what they are, however long the line is", async () => {
      const image = await solid(300, 300, GREEN).png().toBuffer();
      const finish = holdNextImage();
      const accepted = Array.from({ length: 11 }, () => service.process("avatar", image));

      const codes = [
        await refusalOf(Buffer.from("text")),
        await refusalOf(Buffer.alloc(UPLOADED_IMAGE_MAX_BYTES + 1)),
        await refusalOf(jpegWithScans(101)),
      ].map(({ code }) => code);

      expect(codes).toEqual(["IMAGE_NOT_SUPPORTED", "IMAGE_TOO_LARGE", "IMAGE_NOT_SUPPORTED"]);
      finish();
      (await Promise.all(accepted)).forEach((result) => assertSuccess(result));
    });
  });
});
