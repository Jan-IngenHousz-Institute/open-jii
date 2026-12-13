import { expect, it } from "vitest";

import { message } from "../../../../../testing/notification-message-fixtures.ts";
import { formatEquipmentMessage as formatMessage } from "../../../../equipment/core/rules/equipment-notification-messages.ts";
import { retryState } from "./deliver-outbox.server.ts";

it("caps provider fields and uses a bounded retry schedule ending on attempt eight", () => {
  const result = formatMessage(
    { ...message, items: "a".repeat(10000) },
    "https://equipment.example.invalid",
  );
  expect(result.discord.embeds[0].fields[1].value).toHaveLength(700);
  const now = new Date(0);
  expect(retryState(1, now)).toMatchObject({
    status: "pending",
    availableAt: new Date(30000),
  });
  expect(retryState(7, now)).toMatchObject({
    status: "pending",
    availableAt: new Date(1920000),
  });
  expect(retryState(8, now)).toMatchObject({
    status: "failed",
    finishedAt: now,
  });
});
