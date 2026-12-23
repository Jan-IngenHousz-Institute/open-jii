import { expect, it } from "vitest";

import {
  UPLOADED_IMAGE_MAX_BYTES,
  UPLOADED_IMAGE_MAX_SIDE,
  UPLOADED_IMAGE_TYPES,
} from "./uploaded-image.ts";

it("accepts JPEG, PNG and WebP, up to 5 MB and 4096 pixels a side", () => {
  expect(UPLOADED_IMAGE_TYPES).toEqual(["image/jpeg", "image/png", "image/webp"]);
  expect(UPLOADED_IMAGE_MAX_BYTES).toBe(5_242_880);
  expect(UPLOADED_IMAGE_MAX_SIDE).toBe(4096);
});
