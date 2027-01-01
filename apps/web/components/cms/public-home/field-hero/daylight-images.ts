export const PHONE = "(max-width: 960px)";
export const NOON = 5;
export const END = 12;

export const renderSet = {
  minutes: 30,
  format: "avif",
  desktop: [1600, 2400, 3200, 5120],
  phone: [830, 1200, 1920],
};

/** Widths of the mask, for a wide window and a phone. The smallest has no width in its name. */
const maskWidths = { desktop: [1600, 3200, 5120], phone: [830, 1200, 1920] };

/** The most a picture needs while it moves or before the visitor's sun is there. */
export const MOVING_WIDTH = 3200;

/** From this many real pixels on, a screen gains from the largest picture. Laptops stay below it. */
const LARGE_SCREEN = 4200;

export const isLargeScreen = (pixels: number) => pixels >= LARGE_SCREEN;

const upTo = (sizes: number[], isLarge: boolean) =>
  sizes.filter((size) => size <= MOVING_WIDTH || isLarge);

function widths(phone: boolean) {
  return phone ? renderSet.phone : renderSet.desktop;
}

export const PER_HOUR = 60 / renderSet.minutes;
export const NOON_INDEX = NOON * PER_HOUR;

function stem(index: number, phone: boolean) {
  const hour = String(7 + Math.floor(index / PER_HOUR)).padStart(2, "0");
  const minute = String((index * renderSet.minutes) % 60).padStart(2, "0");
  return `/barley-day/${hour}${minute}${phone ? "-m" : ""}`;
}

export function frameUrl(index: number, phone: boolean) {
  return `${stem(index, phone)}.${renderSet.format}`;
}

export function fallbackUrl(phone: boolean) {
  return `${stem(NOON_INDEX, phone)}-${widths(phone)[0]}.webp`;
}

/**
 * A phone is said to be narrower than it is, so that it keeps the picture of 1200 pixels. The next
 * one weighs twice as much and looks the same there. A tablet gets it.
 */
export const PHONE_SIZES = "(max-width: 480px) 340px, 100vw";

/** One picture in the sizes that the screen may choose from. */
export function stillSources(index: number, phone: boolean, isLarge = false) {
  return upTo(widths(phone), isLarge)
    .map((width) => `${stem(index, phone)}-${width}.${renderSet.format} ${width}w`)
    .join(", ");
}

/** Where the crop stands in front of the sky, in the size nearest to the picture on the screen. */
export function maskUrl(phone: boolean, pixels: number, isLarge: boolean) {
  const sizes = upTo(phone ? maskWidths.phone : maskWidths.desktop, isLarge);
  const width = sizes.find((size) => size * 1.1 >= pixels) ?? sizes[sizes.length - 1];
  return `/barley-day/mask${phone ? "-m" : ""}${width === sizes[0] ? "" : `-${width}`}.webp`;
}
