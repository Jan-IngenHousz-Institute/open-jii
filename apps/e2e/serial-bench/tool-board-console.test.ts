import { describe, expect, it } from "vitest";

import { BenchModel } from "./bench-model.ts";
import type { LedTruth } from "./bench-model.ts";
import { MultispeqConsole } from "./multispeq-console.ts";
import { ToolBoardConsole } from "./tool-board-console.ts";

const LED_1: LedTruth = { channel: 3, slope: 0.12, intercept: -6 };

function boardOnBench() {
  const panel = new BenchModel(17).ledPanel(new Map([[1, LED_1]]), 0);
  const board = new ToolBoardConsole("tool-board", panel);
  return { panel, board };
}

function fitLine(xs: number[], ys: number[]): { slope: number; intercept: number } {
  const meanX = xs.reduce((a, b) => a + b, 0) / xs.length;
  const meanY = ys.reduce((a, b) => a + b, 0) / ys.length;
  const covariance = xs.reduce((sum, x, i) => sum + (x - meanX) * ((ys[i] ?? 0) - meanY), 0);
  const variance = xs.reduce((sum, x) => sum + (x - meanX) ** 2, 0);
  const slope = covariance / variance;
  return { slope, intercept: meanY - slope * meanX };
}

/** Everything the board prints in reply, whenever it prints it. */
function answer(board: ToolBoardConsole, text: string): string {
  return board
    .receive(text)
    .map((segment) => segment.text)
    .join("");
}

describe("ToolBoardConsole", () => {
  it("answers *IDN? with its three-line greeting, whatever ends the line", () => {
    const { board } = boardOnBench();
    const greeting = "CaliTool\r\nVersion 1.0.0\r\nBuild date: Dec 11 2025 16:12:02\r\n";

    expect(answer(board, "*IDN?\n")).toBe(greeting);
    expect(answer(board, "*IDN?\r")).toBe(greeting);
  });

  it("answers the bench's identity probes in their order, the lamp supply's first", () => {
    const { board } = boardOnBench();

    // The lamp supply's probe is the same query, so the board names itself to both.
    expect(answer(board, "*IDN?\n")).toMatch(/^CaliTool\r\n/);
    expect(answer(board, "*IDN?\n")).toMatch(/^CaliTool\r\n/);
  });

  it("answers the MiniPAR's and the MicroPython board's probes as the firmware does", () => {
    const { board } = boardOnBench();

    expect(answer(board, "hello\n")).toBe("CMD not recognized: hello\r\n");
    expect(answer(board, "get_name\n")).toBe("CMD not recognized: get_name\r\n");
    // Control bytes are kept as part of a line that never ends.
    expect(answer(board, "\x01")).toBe("");
    expect(answer(board, "\x02\x04")).toBe("");
  });

  it("answers an unknown command with its first word only", () => {
    const { board } = boardOnBench();

    expect(answer(board, "frobnicate 3 4\r")).toBe("CMD not recognized: frobnicate\r\n");
    expect(answer(board, "  frobnicate 3\r")).toBe("CMD not recognized:   frobnicate\r\n");
  });

  it("answers the empty line after a CR as an unrecognised empty command", () => {
    const { board } = boardOnBench();

    expect(answer(board, "setled 0\r\n")).toBe("OK\r\nCMD not recognized: \r\n");
  });

  it("waits for the line's end before it answers", () => {
    const { board } = boardOnBench();

    expect(answer(board, "setGa")).toBe("");
    expect(answer(board, "in 1\r")).toBe("OK\r\n");
  });

  it("sets the LED current, darkens it at zero and refuses above 258 mA", () => {
    const { board } = boardOnBench();

    expect(board.state.ledEnabled).toBe(true);
    expect(answer(board, "setled 0\r")).toBe("OK\r\n");
    expect(board.state).toMatchObject({ ledEnabled: false, ledCurrentMa: 0 });
    expect(answer(board, "setled 258\r")).toBe("OK\r\n");
    expect(answer(board, "setled 259\r")).toBe(
      "Error: LED current must be between 0 and 250 mA\r\n",
    );
    expect(answer(board, "setled\r")).toBe("Error: Need to provide LED current in mA (0-100)\r\n");
  });

  it("sets the gain register up to 10", () => {
    const { board } = boardOnBench();

    expect(answer(board, "setGain 1\r")).toBe("OK\r\n");
    expect(board.state.gain).toBe(1);
    expect(answer(board, "setGain 11\r")).toBe("Error: Gain value must be between 0 and 10\r\n");
  });

  it("sets ATIME as a byte, so 256 wraps to a refused zero", () => {
    const { board } = boardOnBench();

    expect(answer(board, "setAtime 200\r")).toBe("OK\r\n");
    expect(board.state.atime).toBe(200);
    expect(answer(board, "setAtime 256\r")).toBe(
      "Error: ATIME value must be between 1 and 255\r\n",
    );
  });

  it("sets ASTEP and refuses zero", () => {
    const { board } = boardOnBench();

    expect(answer(board, "setAstep 200\r")).toBe("OK\r\n");
    expect(board.state.astep).toBe(200);
    expect(answer(board, "setAstep 0\r")).toBe(
      "Error: ASTEP value must be between 1 and 65535\r\n",
    );
  });

  it("measures after both integrations and keeps the readings until the next measure", () => {
    const { panel, board } = boardOnBench();
    answer(board, "setGain 1\rsetAtime 200\rsetAstep 200\r");
    panel.drive(1, 500);

    const reply = board.receive("measure\r");

    expect(reply).toEqual([{ afterMs: 2 * 201 * 201 * 2.78e-3, text: "OK\r\n" }]);
    const expected = Math.round((0.12 * 500 - 6) * 201 * 201 * 2.78e-3);
    expect(answer(board, "get 3\r")).toBe(`Channel 3 reading: ${expected}\r\n`);
    panel.drive(1, 0);
    expect(answer(board, "get 3\r")).toBe(`Channel 3 reading: ${expected}\r\n`);
  });

  it("reads a channel the LED does not reach as dark, and refuses one past 11", () => {
    const { panel, board } = boardOnBench();
    panel.drive(1, 500);
    answer(board, "measure\r");

    expect(answer(board, "get 4\r")).toBe("Channel 4 reading: 0\r\n");
    expect(answer(board, "get 12\r")).toBe("Error: Channel number must be between 0 and 11\r\n");
    expect(answer(board, "get\r")).toBe("Error: Need to provide channel number (0-11)\r\n");
  });

  it("clips a reading at the integration's full scale", () => {
    const { panel, board } = boardOnBench();
    answer(board, "setAtime 1\rsetAstep 9\r");
    panel.drive(1, 4000);
    answer(board, "measure\r");

    expect(answer(board, "get 3\r")).toBe("Channel 3 reading: 20\r\n");
  });

  it("fails loudly on a command the firmware knows but the simulator does not answer", () => {
    const { board } = boardOnBench();

    expect(() => answer(board, "print\r")).toThrow(/does not answer/);
  });

  it("gives back each LED's line within 1 percent over the seeded procedure's sweep", () => {
    const leds = new Map<number, LedTruth>([
      [1, { channel: 3, slope: 0.21, intercept: -9.4 }],
      [4, { channel: 1, slope: 0.094, intercept: -7.5 }],
      [5, { channel: 5, slope: 0.058, intercept: -11.6 }],
    ]);
    const panel = new BenchModel(2884).ledPanel(leds);
    const board = new ToolBoardConsole("tool-board", panel);
    const multispeq = new MultispeqConsole("multispeq", panel, {
      deviceId: 1,
      batteryPercent: 90,
    });
    answer(board, "setled 0\rsetGain 1\rsetAtime 200\rsetAstep 200\r");

    for (const [led, truth] of leds) {
      const from = led === 5 ? 300 : 100;
      const levels = Array.from({ length: 10 }, (_, i) =>
        Math.round(from + ((800 - from) * i) / 9),
      );
      const counts = levels.map((level) => {
        multispeq.receive(`ledDac+${String(led)}+${String(level)}+\r\n`);
        answer(board, "measure\r");
        return Number(answer(board, `get ${String(truth.channel)}\r`).split(": ")[1]);
      });
      multispeq.receive(`ledDac+${String(led)}+0+\r\n`);

      const fit = fitLine(levels, counts);
      const scale = board.countsPerBasicCount;
      expect(Math.abs(fit.slope / (truth.slope * scale) - 1)).toBeLessThan(0.01);
      expect(Math.abs(fit.intercept / (truth.intercept * scale) - 1)).toBeLessThan(0.01);
    }
  });
});
