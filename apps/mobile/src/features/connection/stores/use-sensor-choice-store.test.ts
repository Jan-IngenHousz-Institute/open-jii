import { beforeEach, describe, expect, it } from "vitest";

import { useSensorChoiceStore } from "./use-sensor-choice-store";

const FIRST_SERIAL = "A4:CF:12:6B:3E:01";
const SECOND_SERIAL = "A4:CF:12:00:00:07";

function chosen() {
  return useSensorChoiceStore.getState().chosen;
}

beforeEach(() => {
  useSensorChoiceStore.setState({ chosen: {} });
});

describe("useSensorChoiceStore", () => {
  it("keeps a choice for each sensor, by the serial it reports", () => {
    const { choose } = useSensorChoiceStore.getState();

    choose(FIRST_SERIAL, "device-1");
    choose(SECOND_SERIAL, "device-2");

    expect(chosen()).toEqual({ [FIRST_SERIAL]: "device-1", [SECOND_SERIAL]: "device-2" });
  });

  it("takes a device from the sensor named before when another sensor is said to be it", () => {
    const { choose } = useSensorChoiceStore.getState();

    choose(FIRST_SERIAL, "device-1");
    choose(SECOND_SERIAL, "device-1");

    expect(chosen()).toEqual({ [SECOND_SERIAL]: "device-1" });
  });

  it("forgets only the choice that was undone", () => {
    const { choose, forget } = useSensorChoiceStore.getState();
    choose(FIRST_SERIAL, "device-1");
    choose(SECOND_SERIAL, "device-2");

    forget(FIRST_SERIAL);

    expect(chosen()).toEqual({ [SECOND_SERIAL]: "device-2" });
  });

  it("clears every choice", () => {
    const { choose, clear } = useSensorChoiceStore.getState();
    choose(FIRST_SERIAL, "device-1");
    choose(SECOND_SERIAL, "device-2");

    clear();

    expect(chosen()).toEqual({});
  });
});
