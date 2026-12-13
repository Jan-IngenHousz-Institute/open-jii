import { expect, it } from "vitest";

import { parseSowingList } from "./sowing-list-parser.server.ts";

it("preserves exact quoted plot keys, BOM and leading zeros without numeric coercion", () => {
  expect(
    parseSowingList(
      '\ufeffplot_identifier,replicate,lot_code,amount,packet_code\r\n" 001, A ",01,L-000001,0.125,P-000001\r\n',
    ),
  ).toEqual([
    {
      row: 2,
      identifier: " 001, A ",
      replicate: "01",
      lotCode: "L-000001",
      amount: "0.125",
      packetCode: "P-000001",
    },
  ]);
});
it("rejects duplicate/missing headers, malformed records, unknown columns and more than 200 rows", () => {
  for (const csv of [
    "plot_identifier,replicate,lot_code\n001,01,L-1\n",
    "plot_identifier,replicate,lot_code,amount,amount\n001,01,L-1,1,1\n",
    "plot_identifier,replicate,lot_code,amount,actorId\n001,01,L-1,1,forged\n",
    'plot_identifier,replicate,lot_code,amount\n"unclosed,01,L-1,1\n',
    "plot_identifier,replicate,lot_code,amount\n",
  ])
    expect(() => parseSowingList(csv)).toThrow();
  expect(() =>
    parseSowingList(
      "plot_identifier,replicate,lot_code,amount\n" +
        Array.from({ length: 201 }, (_, i) => `${i},01,L-1,1`).join("\n"),
    ),
  ).toThrow("200");
});
