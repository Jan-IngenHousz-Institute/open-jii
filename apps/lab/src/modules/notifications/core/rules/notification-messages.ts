import type { NotificationContent } from "../models/notification-content.ts";

const escapeHtml = (value: string) =>
  value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
export function formatMessage(message: NotificationContent, origin: string) {
  const base = new URL(origin);
  if (!["https:", "http:"].includes(base.protocol) || base.username || base.password)
    throw new Error("Invalid notification app origin");
  const { subject, action, fields } = message;
  const emailFields = message.emailFields ?? fields;
  const link = new URL(message.path, base.origin);
  if (link.origin !== base.origin) throw new Error("Invalid notification link");
  const text = [
    subject,
    ...emailFields.map(([key, value]) => `${key}: ${value}`),
    `${action}: ${link}`,
  ].join("\n");
  const html = `<h1>${escapeHtml(subject)}</h1><dl>${emailFields.map(([key, value]) => `<dt>${key}</dt><dd>${escapeHtml(value)}</dd>`).join("")}</dl><p><a href="${escapeHtml(link.toString())}">${action}</a></p>`;
  return {
    subject,
    text,
    html,
    slack: {
      text: subject,
      blocks: [
        { type: "header", text: { type: "plain_text", text: subject } },
        // plain_text prevents user-supplied mentions and Slack formatting.
        {
          type: "section",
          fields: fields.map(([key, value]) => ({
            type: "plain_text",
            text: `${key}: ${value}`.slice(0, 1900),
          })),
        },
        {
          type: "actions",
          elements: [
            {
              type: "button",
              text: { type: "plain_text", text: action },
              url: link.toString(),
            },
          ],
        },
      ],
    },
    discord: {
      allowed_mentions: { parse: [] },
      embeds: [
        {
          title: subject,
          url: link.toString(),
          fields: fields.map(([name, value]) => ({
            name,
            value: value.slice(0, 700) || "Not set",
            inline: true,
          })),
        },
      ],
    },
  };
}
