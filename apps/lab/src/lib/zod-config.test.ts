import { expect, it, vi } from "vitest";

it("validates object schemas without attempting code generation under CSP", async () => {
  vi.resetModules();
  const { z } = await import("zod");
  const blockedEval = vi.spyOn(globalThis, "Function").mockImplementation(() => {
    throw new EvalError("Code generation blocked by CSP");
  });
  try {
    await import("./zod-config.ts");
    const schema = z.object({
      name: z.string().min(1),
      count: z.number().int(),
    });
    expect(schema.parse({ name: "Ambit", count: 1 })).toEqual({
      name: "Ambit",
      count: 1,
    });
    expect(schema.safeParse({ name: "", count: 1.5 }).success).toBe(false);
    expect(blockedEval).not.toHaveBeenCalled();
  } finally {
    blockedEval.mockRestore();
  }
});
