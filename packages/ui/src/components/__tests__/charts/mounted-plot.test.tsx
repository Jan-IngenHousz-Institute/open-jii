import { render } from "@testing-library/react";
import type { PlotParams } from "react-plotly.js";
import { describe, expect, it, vi } from "vitest";

import { MountedPlot } from "../../charts/mounted-plot";

function createPlot() {
  const errorHandlers: NonNullable<PlotParams["onError"]>[] = [];
  const Plot = ({ onError }: PlotParams) => {
    if (onError) {
      errorHandlers.push(onError);
    }
    return null;
  };
  return { Plot, errorHandlers };
}

describe("MountedPlot", () => {
  it("drops a late error from a Plot replaced by another type", () => {
    const lazy = createPlot();
    const loaded = createPlot();
    const onError = vi.fn();

    const { rerender } = render(
      <MountedPlot Plot={lazy.Plot} data={[]} layout={{}} onError={onError} />,
    );
    rerender(<MountedPlot Plot={loaded.Plot} data={[]} layout={{}} onError={onError} />);
    expect(lazy.errorHandlers).not.toHaveLength(0);
    lazy.errorHandlers.at(-1)?.(new Error("purged draw"));

    expect(onError).not.toHaveBeenCalled();

    loaded.errorHandlers.at(-1)?.(new Error("current draw"));

    expect(onError).toHaveBeenCalledOnce();
    expect(onError).toHaveBeenCalledWith(new Error("current draw"));
  });
});
