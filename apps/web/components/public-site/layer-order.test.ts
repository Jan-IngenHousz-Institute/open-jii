import { globSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";

const FOLDERS = [
  join(import.meta.dirname, ".."),
  join(import.meta.dirname, "../../../../packages/ui/src/styles"),
];

// Our stylesheets can load before Tailwind's, and the first one decides the order of the layers.
// Browsers without `margin-trim`, such as Safari, reset Tailwind's variables in `properties`, so
// that layer has to stay below all others. Chrome does not show the difference.
it("puts Tailwind's `properties` layer first wherever a stylesheet sets the order", () => {
  const orders = FOLDERS.flatMap((folder) =>
    globSync("**/*.css", { cwd: folder }).flatMap((file) =>
      [...readFileSync(join(folder, file), "utf8").matchAll(/^@layer ([\w, -]+);/gm)].map(
        ([, layers]) => `${file}: ${layers}`,
      ),
    ),
  );
  expect(orders.length).toBeGreaterThan(0);
  expect(orders.filter((order) => !order.includes(": properties, theme, base,"))).toEqual([]);
});
