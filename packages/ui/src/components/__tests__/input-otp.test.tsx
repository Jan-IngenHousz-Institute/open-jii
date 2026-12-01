import { act, render } from "@testing-library/react";
import React from "react";

import { InputOTP, InputOTPGroup, InputOTPSlot } from "../input-otp";

describe("InputOTPSlot", () => {
  const elementFromPoint = document.elementFromPoint;

  beforeAll(() => {
    // input-otp looks for password-manager badges by position, which jsdom cannot answer.
    document.elementFromPoint = () => null;
  });

  afterAll(() => {
    document.elementFromPoint = elementFromPoint;
  });

  it("removes no node when the field loses focus", () => {
    const { container } = render(
      <>
        <InputOTP maxLength={6} aria-label="Code">
          <InputOTPGroup>
            {Array.from({ length: 6 }, (_, index) => (
              <InputOTPSlot key={index} index={index} />
            ))}
          </InputOTPGroup>
        </InputOTP>
        <button type="button">Next</button>
      </>,
    );
    const input = container.querySelector("input");
    const next = container.querySelector("button");
    if (!input || !next) throw new Error("Expected the field and the button");
    act(() => input.focus());

    const removed: Node[] = [];
    const observer = new MutationObserver((mutations) => {
      for (const mutation of mutations) removed.push(...mutation.removedNodes);
    });
    observer.observe(container, { childList: true, subtree: true });
    act(() => next.focus());
    removed.push(...observer.takeRecords().flatMap((mutation) => [...mutation.removedNodes]));
    observer.disconnect();

    expect(document.activeElement).toBe(next);
    expect(removed).toEqual([]);
  });
});
