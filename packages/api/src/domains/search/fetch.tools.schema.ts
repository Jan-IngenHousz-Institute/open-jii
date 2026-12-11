import { z } from "zod";

export const FETCH_MAX_CHARACTERS = 50_000;

export const zFetchItemType = z.enum(["experiment", "protocol", "macro", "workbook"]);
export type FetchItemType = z.infer<typeof zFetchItemType>;

export function fetchItemUri(type: FetchItemType, id: string): string {
  return `openjii://${type}/${id}`;
}

// The shared access check validates the ID and returns the same refusal as REST.
export const zFetchToolInput = z.strictObject({
  id: z
    .string()
    .describe("ID of the item, as search or list_experiments returned it")
    .meta({ format: "uuid" }),
  type: zFetchItemType.optional().describe("The type search returned with the ID"),
  offset: z
    .number()
    .int()
    .min(0)
    .default(0)
    .describe(
      "Where to start reading the content, in UTF-16 code units; pass the previous part's nextOffset",
    ),
  revision: z
    .string()
    .optional()
    .describe("The revision the earlier parts returned; required when offset is above 0"),
});

export const zFetchToolOutput = z.object({
  type: zFetchItemType,
  id: z.guid(),
  title: z.string(),
  url: z.url(),
  uri: z.string().regex(/^openjii:\/\//),
  content: z.string().describe("The item as JSON, or this part of it"),
  offset: z.number().int().min(0),
  length: z.number().int().min(0).describe("Characters in the whole content"),
  nextOffset: z
    .number()
    .int()
    .min(1)
    .nullable()
    .describe("Where the next part starts, or null when this part ends the content"),
  revision: z
    .string()
    .min(1)
    .describe("Identifies this version of the content; pass it back to read the next part"),
});

export type FetchToolOutput = z.infer<typeof zFetchToolOutput>;
