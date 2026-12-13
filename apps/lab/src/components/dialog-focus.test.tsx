// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it } from "vitest";

import { useDialogFocus } from "./dialog-focus.tsx";

let focus: ReturnType<typeof useDialogFocus>;
function Fixture() {
  focus = useDialogFocus();
  return null;
}

beforeEach(async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const root = createRoot(document.createElement("div"));
  await act(async () => root.render(<Fixture />));
  return async () => {
    await act(async () => root.unmount());
  };
});

afterEach(() => {
  document.body.replaceChildren();
});

function open() {
  const opener = document.createElement("button");
  const fallback = document.createElement("main");
  fallback.id = "equipment-content";
  fallback.tabIndex = -1;
  document.body.append(opener, fallback);
  opener.focus();
  focus.onOpenAutoFocus(new Event("open"));
  opener.blur();
  return { opener, fallback };
}

function close() {
  const event = new Event("close", { cancelable: true });
  focus.onCloseAutoFocus(event);
  return event;
}

it("returns focus to a connected opener", () => {
  const { opener } = open();
  expect(close().defaultPrevented).toBe(true);
  expect(document.activeElement).toBe(opener);
});

it("focuses the content when the opener has been removed", () => {
  const { opener, fallback } = open();
  opener.remove();
  expect(close().defaultPrevented).toBe(true);
  expect(document.activeElement).toBe(fallback);
});

it("leaves default focus handling to Radix when both targets are gone", () => {
  const { opener, fallback } = open();
  opener.remove();
  fallback.remove();
  expect(close().defaultPrevented).toBe(false);
});
