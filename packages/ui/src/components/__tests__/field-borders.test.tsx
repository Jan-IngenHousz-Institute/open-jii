import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";

import { InputGroup, InputGroupInput, InputGroupTextarea } from "../input-group";
import { InputOTP, InputOTPSlot } from "../input-otp";
import { RadioGroup, RadioGroupItem } from "../radio-group";
import { RichTextarea } from "../rich-textarea";

it.each([
  [
    "code box",
    <InputOTP maxLength={1}>
      <InputOTPSlot index={0} />
    </InputOTP>,
  ],
  [
    "grouped input",
    <InputGroup>
      <InputGroupInput />
    </InputGroup>,
  ],
  [
    "grouped textarea",
    <InputGroup>
      <InputGroupTextarea />
    </InputGroup>,
  ],
  ["editor", <RichTextarea value="" onChange={() => {}} />],
  ["compact editor", <RichTextarea compact value="" onChange={() => {}} />],
  [
    "radio",
    <RadioGroup>
      <RadioGroupItem value="a" />
    </RadioGroup>,
  ],
] as const)("gives the %s a single high-contrast field border", (_, field) => {
  const host = document.createElement("div");
  host.innerHTML = renderToStaticMarkup(field);
  const borders = host.querySelectorAll(".border");
  expect(borders).toHaveLength(1);
  expect(borders[0]).toHaveClass("border-muted-foreground");
});
