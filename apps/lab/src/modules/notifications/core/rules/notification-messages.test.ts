import { expect, it } from "vitest";

import { message } from "../../../../testing/notification-message-fixtures.ts";
import { formatEquipmentMessage as formatMessage } from "../../../equipment/core/rules/equipment-notification-messages.ts";
import { formatIdentityMessage } from "../../../identity/core/rules/identity-notification-messages.ts";
import { formatMessage as renderMessage } from "./notification-messages.ts";

it("formats Slack, Discord and multipart email with UTC dates and a working request filter", () => {
  const result = formatMessage(message, "https://equipment.example.invalid");
  expect(result.subject).toBe("openJII Lab: Equipment request approved");
  expect(result.text).toContain("2 × <script>");
  expect(result.text).toContain("UTC");
  expect(result.text).toContain("q=request-id");
  expect(result.html).toContain("&lt;script&gt; &amp; @everyone");
  expect(result.html).not.toContain("<script>");
  expect(result.slack.blocks[1]).toMatchObject({
    fields: expect.arrayContaining([{ type: "plain_text", text: `Request: ${message.requestId}` }]),
  });
  expect(result.discord.allowed_mentions).toEqual({ parse: [] });
  for (const path of ["//example.invalid/outside", "https://example.invalid/outside"])
    expect(() =>
      renderMessage(
        { subject: result.subject, action: "View", path, fields: [] },
        "https://equipment.example.invalid",
      ),
    ).toThrow("Invalid notification link");
});

it("formats access requests with a reference and an authenticated admin link only", () => {
  const formatted = formatIdentityMessage(
    { event: "access_requested", reference: "event-id" },
    "https://equipment.example.invalid",
  );
  expect(formatted.subject).toBe("openJII Lab: New register access request");
  expect(formatted.text).toBe(
    "openJII Lab: New register access request\nReference: event-id\nView administration: https://equipment.example.invalid/admin/users",
  );
  expect(formatted.html).not.toContain("/requests?");
  expect(formatted.discord.embeds[0].fields).toHaveLength(1);
});

it("formats contact-link notices without personal identifiers", () => {
  const result = formatMessage(
    { event: "contact_linked", reference: "event-reference" },
    "https://equipment.example.invalid",
  );
  expect(result.text).toBe(
    "openJII Lab: Borrower contact linked to an account\nReference: event-reference\nView administration: https://equipment.example.invalid/admin/reference#people",
  );
  expect(result.slack.blocks[1]).toMatchObject({
    fields: [{ type: "plain_text", text: "Reference: event-reference" }],
  });
});

it("labels the synthetic test as a lifecycle sample in all channel formats", () => {
  const result = formatMessage(
    {
      event: "test",
      requestId: null,
      items: "1 × Example instrument (synthetic)",
      startsAt: "2026-11-13T10:00:00.000Z",
      endsAt: "2026-11-14T10:00:00.000Z",
    },
    "https://equipment.example.invalid",
  );
  expect(result.subject).toBe("openJII Lab: [Test] New equipment request");
  expect(result.text).toContain("Test — no request created");
  expect(result.text).toContain("2026-11-13T10:00:00.000Z UTC");
  expect(result.slack.text).toBe(result.subject);
  expect(result.discord.embeds[0].title).toBe(result.subject);
});
