import { act, fireEvent, render, screen } from "@testing-library/react-native";
import React from "react";
import { Image, StyleSheet, View } from "react-native";
import type { StyleProp, ViewStyle } from "react-native";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { DayField } from "~/features/home/components/day-field";

import { clouds, crops } from "../../../../assets/day/day-pictures";

interface Phone {
  motion: string;
  /** The move to the real sun: its target and its end, for the test to call. */
  moves: { to: number; end: () => void }[];
  pan: Record<string, (event: { x: number }) => void>;
}
const phone = vi.hoisted((): Phone => ({ motion: "full", moves: [], pan: {} }));

vi.mock("~/shared/i18n", () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock("~/shared/ui/hooks/use-motion-level", () => ({ useMotionLevel: () => phone.motion }));
vi.mock("react-native-worklets", () => ({
  scheduleOnRN: (fn: (...args: unknown[]) => void, ...args: unknown[]) => fn(...args),
}));
vi.mock("react-native-gesture-handler", () => {
  const pan: Record<string, unknown> = {};
  for (const name of ["activeOffsetX", "failOffsetY"]) pan[name] = () => pan;
  for (const name of ["onStart", "onUpdate", "onFinalize"])
    pan[name] = (fn: (event: { x: number }) => void) => {
      phone.pan[name] = fn;
      return pan;
    };
  return {
    GestureDetector: ({ children }: { children?: React.ReactNode }) => children,
    Gesture: { Pan: () => pan },
  };
});
vi.mock("react-native-reanimated", async () => {
  const react = await import("react");
  return {
    default: { View },
    Easing: { linear: (t: number) => t },
    ZoomIn: { duration: () => undefined },
    useSharedValue: <T,>(first: T) => react.useRef({ value: first }).current,
    useDerivedValue: <T,>(fn: () => T) => ({
      get value() {
        return fn();
      },
    }),
    useAnimatedStyle: (fn: () => unknown) => fn(),
    withDelay: (_ms: number, value: unknown) => value,
    // Stays at the start until the test ends the move.
    withTiming: (to: number, _config: unknown, end: (finished: boolean) => void) => {
      phone.moves.push({ to, end: () => end(true) });
      return to - 1;
    },
  };
});

const WAGENINGEN = { latitude: 51.97, longitude: 5.67 };
const at = (hour: number, minute = 0, day = 22) => new Date(2026, 5, day, hour, minute).getTime();

type Props = Partial<React.ComponentProps<typeof DayField>>;
const field = (props: Props = {}) => (
  <DayField
    compact={false}
    place={WAGENINGEN}
    rows={[]}
    now={at(13)}
    selected={null}
    onSelect={vi.fn()}
    spokenSummary="3 readings"
    {...props}
  />
);

const style = (value: unknown) => StyleSheet.flatten(value as StyleProp<ViewStyle>);
/** The field pictures that are mounted, with how much of each can be seen. */
const pictures = () =>
  screen
    .UNSAFE_getAllByType(Image)
    .filter((image) => image.props.source !== clouds)
    .map((image) => ({
      index: crops.findIndex(({ source }) => source === image.props.source),
      opacity: style(image.parent?.parent?.props.style)?.opacity,
      load: () => fireEvent(image, "load"),
    }));
const loadAll = () => {
  for (const { index } of pictures())
    pictures()
      .find((p) => p.index === index)
      ?.load();
};
const handle = () => screen.getByRole("adjustable");

beforeEach(() => {
  phone.motion = "full";
  phone.moves = [];
});

describe("the move to the real sun", () => {
  it("starts when Home opens, over the dawn field, and ends once", () => {
    const { rerender } = render(field());
    expect(phone.moves).toHaveLength(1);
    expect(pictures()[0].index).toBe(0);
    act(() => phone.moves[0].end());
    expect(pictures().some(({ index }) => index === 0)).toBe(false);

    for (let minute = 1; minute < 5; minute++) rerender(field({ now: at(13, minute) }));
    expect(phone.moves).toHaveLength(1);
  });

  it("runs again for another place or day", () => {
    const { rerender } = render(field());
    act(() => phone.moves[0].end());
    rerender(field({ place: { latitude: -0.18, longitude: -78.47 } }));
    expect(phone.moves.map(({ to }) => to)).toEqual([1, 2]);
    act(() => phone.moves[1].end());
    rerender(field({ place: { latitude: -0.18, longitude: -78.47 }, now: at(0, 1, 23) }));
    expect(phone.moves.map(({ to }) => to)).toEqual([1, 2, 3]);
  });

  it("takes a position that arrives during the first move without a new start", () => {
    const { rerender } = render(field());
    rerender(field({ place: { latitude: 52.5, longitude: 5.7 } }));
    expect(phone.moves).toHaveLength(1);
  });

  it("shows the real sun at once with reduced motion", () => {
    phone.motion = "none";
    // A fixed moment: 13:00 in Wageningen, in any time zone the tests run in.
    render(field({ now: Date.UTC(2026, 5, 22, 11) }));
    // Only the two pictures for this hour, no dawn field below them.
    expect(pictures().map(({ index }) => index)).toEqual([3, 4]);
  });
});

describe("the field pictures", () => {
  beforeEach(() => {
    phone.motion = "none";
  });

  it("keeps a decoded picture in view until the next one is decoded", () => {
    const { rerender } = render(field({ selected: at(7) }));
    loadAll();
    rerender(field({ selected: at(12, 30) }));
    const waiting = pictures().filter(({ opacity }) => opacity === 1);
    expect(waiting).toHaveLength(1);
    loadAll();
    rerender(field({ selected: at(12, 30) }));
    expect(pictures().filter(({ opacity }) => opacity === 1)).toHaveLength(1);
    expect(pictures().length).toBeLessThanOrEqual(4);
  });

  it("shows the field when two pictures are decoded in the same moment", () => {
    render(field({ selected: at(9) }));
    act(() => pictures().forEach(({ load }) => load()));
    expect(pictures().filter(({ opacity }) => opacity === 1)).toHaveLength(1);
  });

  it("never holds more than five pictures during a long drag", () => {
    const { rerender } = render(field({ now: at(21) }));
    for (let time = at(6); time < at(21); time += 1_800_000) {
      rerender(field({ now: at(21), selected: time }));
      expect(pictures().length).toBeLessThanOrEqual(5);
    }
  });
});

describe("dragging the sun", () => {
  beforeEach(() => {
    phone.motion = "none";
  });

  it("goes back in time, stops at now, and ends exactly where the finger was", () => {
    const onSelect = vi.fn();
    render(field({ onSelect }));
    act(() => {
      phone.pan.onStart({ x: 300 });
      phone.pan.onUpdate({ x: 200 });
      phone.pan.onUpdate({ x: 100 });
      phone.pan.onFinalize({ x: 100 });
    });
    const chosen = onSelect.mock.calls.map(([time]) => time as number);
    expect(chosen.at(-1)).toBeLessThan(chosen[0]);
    expect(chosen.at(-1)).toBeLessThan(at(13));
    expect((chosen.at(-1) ?? 1) % 60_000).toBe(0);

    act(() => {
      phone.pan.onStart({ x: 100 });
      phone.pan.onUpdate({ x: 10_000 });
      phone.pan.onFinalize({ x: 10_000 });
    });
    expect(onSelect).toHaveBeenLastCalledWith(null);
  });

  it("does nothing for a touch that never became a drag", () => {
    const onSelect = vi.fn();
    render(field({ onSelect }));
    act(() => phone.pan.onFinalize({ x: 100 }));
    expect(onSelect).not.toHaveBeenCalled();
  });

  it("tells the numbers below at most every tenth of a second", () => {
    const onSelect = vi.fn();
    render(field({ onSelect }));
    act(() => {
      phone.pan.onStart({ x: 300 });
      for (let x = 300; x > 200; x--) phone.pan.onUpdate({ x });
    });
    expect(onSelect.mock.calls.length).toBeLessThan(10);
  });

  it("works with a screen reader in steps of ten minutes", () => {
    const onSelect = vi.fn();
    render(field({ onSelect }));
    expect(handle().props.accessibilityValue).toEqual({ text: "13:00. 3 readings" });
    fireEvent(handle(), "accessibilityAction", { nativeEvent: { actionName: "decrement" } });
    expect(onSelect).toHaveBeenLastCalledWith(at(12, 50));
    fireEvent(handle(), "accessibilityAction", { nativeEvent: { actionName: "increment" } });
    expect(onSelect).toHaveBeenLastCalledWith(null);
  });
});
