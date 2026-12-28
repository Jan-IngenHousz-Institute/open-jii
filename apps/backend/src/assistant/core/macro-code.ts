import { isUtf8 } from "node:buffer";
import { z } from "zod";

import { bytesToText } from "@repo/api/transforms/base64-text";

type Fields = Record<string, unknown>;

/** The API takes and gives a macro's code as base64, which a model can neither read nor write well. */
export const encodeCode = (code: string) => Buffer.from(code, "utf8").toString("base64");
export const decodeCode = (code: string) => bytesToText(Buffer.from(code, "base64"));

const zEncodedCode = z
  .string()
  .transform((code) => code.replace(/\s/g, ""))
  .pipe(z.base64().min(1))
  .transform((packed) => Buffer.from(packed, "base64"))
  .refine((bytes) => isUtf8(bytes))
  // eslint-disable-next-line no-control-regex
  .refine((bytes) => !/[\u0000-\u0008\u000e-\u001f\u007f]/.test(bytes.toString()));

/** Whether a text is encoded already. Real code with no other characters decodes to no text. */
export const isEncodedCode = (code: string) => zEncodedCode.safeParse(code).success;

const zEncoded = z.object({ contentEncoding: z.literal("base64") });
const zProperties = z.object({ properties: z.record(z.string(), z.unknown()) });
const zFields = z.record(z.string(), z.unknown());
const zMacroFields = z.object({ language: z.string(), code: z.string() });

/** The fields with `change` made to each text that the contract sends as base64. */
export function changeEncoded(
  inputSchema: unknown,
  fields: Fields,
  change: (code: string) => string,
): Fields {
  const { properties = {} } = zProperties.safeParse(inputSchema).data ?? {};
  return Object.fromEntries(
    Object.entries(fields).map(([name, value]) => [
      name,
      typeof value === "string" && zEncoded.safeParse(properties[name]).success
        ? change(value)
        : value,
    ]),
  );
}

/** Whether results of this schema hold encoded code. Rows of measurements only look like it. */
export function hasEncodedCode(schema: unknown): boolean {
  if (typeof schema !== "object" || schema === null) return false;
  return zEncoded.safeParse(schema).success || Object.values(schema).some(hasEncodedCode);
}

/** A copy in which the code of every macro is plain text. */
export function withPlainCode(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(withPlainCode);
  const fields = zFields.safeParse(value).data;
  if (!fields) return value;
  const plain = Object.entries(fields).map(([name, child]) => [name, withPlainCode(child)]);
  const macro = zMacroFields.safeParse(fields).data;
  return { ...Object.fromEntries(plain), ...(macro && { code: decodeCode(macro.code) }) };
}
