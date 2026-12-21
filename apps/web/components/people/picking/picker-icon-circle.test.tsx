import { render } from "@/test/test-utils";
import { Building2 } from "lucide-react";
import { describe, expect, it } from "vitest";

import { PickerIconCircle } from "./picker-icon-circle";

describe("<PickerIconCircle />", () => {
  it("draws the icon in a round frame", () => {
    const { container } = render(<PickerIconCircle icon={Building2} />);

    const frame = container.firstElementChild;
    expect(frame).toHaveClass("rounded-full");
    expect(frame?.querySelector("svg")).toHaveClass("lucide-building2");
  });
});
