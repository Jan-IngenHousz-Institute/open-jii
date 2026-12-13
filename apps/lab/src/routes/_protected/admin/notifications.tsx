import { useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";

import { Button } from "../../../components/ui/button.tsx";
import { Checkbox } from "../../../components/ui/checkbox.tsx";
import { Input } from "../../../components/ui/input.tsx";
import { ensureAdmin } from "../../../modules/identity/presentation/auth.functions.ts";
import { notificationEvents } from "../../../modules/notifications/core/models/notification.ts";
import type {
  Channel,
  NotificationEvent,
} from "../../../modules/notifications/core/models/notification.ts";
import {
  getNotificationSettings,
  testNotification,
  updateNotificationSettings,
} from "../../../modules/notifications/presentation/notifications.functions.ts";

const query = {
  queryKey: ["notification-settings"],
  queryFn: () => getNotificationSettings(),
};
export const Route = createFileRoute("/_protected/admin/notifications")({
  beforeLoad: () => ensureAdmin(),
  loader: ({ context }) => context.queryClient.ensureQueryData(query),
  component: Notifications,
});
type Setting = Awaited<ReturnType<typeof getNotificationSettings>>["settings"][number];
const eventLabels: Record<NotificationEvent, string> = {
  openjii_account_connected: "openJII sign-in connected (account-holder email)",
  proposal_submitted: "Proposal submitted",
  proposal_resubmitted: "Proposal resubmitted",
  proposal_changes_requested: "Proposal changes requested",
  proposal_message_posted: "Proposal message",
  proposal_approved: "Proposal approved",
  proposal_declined: "Proposal declined",
  proposal_cancelled: "Proposal cancelled",
  proposal_closed: "Proposal closed",
  proposal_draft_reminder: "Proposal draft reminder",
  allocation_overdue: "Weekly overdue loans (admin email)",
  access_requested: "Access requested",
  contact_linked: "Contact linked by verified email",
  request_created: "Created",
  request_approved: "Approved",
  request_declined: "Declined",
  request_cancelled: "Cancelled",
  request_partially_fulfilled: "Partly delivered",
  request_fulfilled: "Delivered",
};
function ChannelSettings({ channel, setting }: { channel: Channel; setting?: Setting }) {
  const client = useQueryClient();
  const [enabled, setEnabled] = useState(setting?.enabled ?? false);
  const [events, setEvents] = useState<NotificationEvent[]>(
    setting?.events ?? [...notificationEvents],
  );
  const [webhook, setWebhook] = useState("");
  const [clearWebhook, setClearWebhook] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  async function run(test: boolean) {
    setBusy(true);
    setNotice("");
    setError("");
    try {
      if (test) {
        const { id } = await testNotification({ data: { channel } });
        setNotice(
          `Test ${id} queued. Follow its status in Recent deliveries; this refreshes every 15 seconds.`,
        );
      } else {
        await updateNotificationSettings({
          data: { channel, enabled, events, webhook, clearWebhook },
        });
        setWebhook("");
        setClearWebhook(false);
        setNotice("Settings saved.");
      }
      await client.invalidateQueries({ queryKey: query.queryKey });
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not save notification settings");
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="space-y-4 rounded-lg border p-5">
      <h2 className="capitalize">{channel === "email" ? "Email" : channel}</h2>
      <label htmlFor={`${channel}-enabled`} className="flex items-center gap-2 text-sm">
        <Checkbox
          id={`${channel}-enabled`}
          aria-label={`Enable ${channel}`}
          checked={enabled}
          disabled={busy}
          onCheckedChange={(value) => setEnabled(value === true)}
        />
        Enabled
      </label>
      {channel !== "email" ? (
        <div className="space-y-2">
          <label htmlFor={`${channel}-webhook`} className="text-sm">
            Replace webhook URL
          </label>
          <Input
            id={`${channel}-webhook`}
            type="password"
            autoComplete="new-password"
            value={webhook}
            disabled={busy}
            onChange={(event) => setWebhook(event.target.value)}
            placeholder={
              setting?.webhookSuffix
                ? `Saved URL ends in ${setting.webhookSuffix}`
                : "No webhook saved"
            }
          />
          <p className="text-sm text-muted-foreground">
            Leave blank to keep the saved URL. Only its last four characters are shown.
          </p>
          {setting?.webhookSuffix && (
            <label htmlFor={`${channel}-clear`} className="flex items-center gap-2 text-sm">
              <Checkbox
                id={`${channel}-clear`}
                aria-label={`Remove ${channel} webhook`}
                checked={clearWebhook}
                disabled={busy}
                onCheckedChange={(value) => setClearWebhook(value === true)}
              />
              Remove saved webhook
            </label>
          )}
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">
          Admins receive new requests. Requesters with a linked account and verified email receive
          updates, unless they turn them off on Requests. Delivery uses the server's email
          configuration.
        </p>
      )}
      <fieldset className="flex min-w-0 flex-wrap gap-4">
        <legend className="mb-2 text-sm font-medium">Events</legend>
        {notificationEvents.map((event) => (
          <label
            key={event}
            htmlFor={`${channel}-${event}`}
            className="flex items-center gap-2 text-sm"
          >
            <Checkbox
              id={`${channel}-${event}`}
              aria-label={`${channel} ${eventLabels[event]}`}
              checked={events.includes(event)}
              disabled={busy}
              onCheckedChange={(checked) =>
                setEvents((previous) =>
                  checked ? [...previous, event] : previous.filter((value) => value !== event),
                )
              }
            />
            {eventLabels[event]}
          </label>
        ))}
      </fieldset>
      <div className="flex flex-wrap gap-2">
        <Button disabled={busy} onClick={() => void run(false)}>
          Save {channel} settings
        </Button>
        <Button
          variant="outline"
          disabled={busy || !setting?.enabled}
          onClick={() => void run(true)}
        >
          Send test lifecycle message
        </Button>
      </div>
      {notice && <output className="text-sm">{notice}</output>}
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
    </section>
  );
}
function Notifications() {
  const { data, error } = useQuery({ ...query, refetchInterval: 15000 });
  return (
    <main className="space-y-6">
      <div>
        <h1>Notifications</h1>
        <p className="mt-2 text-muted-foreground">
          Choose where equipment updates go. Save changes before sending a test lifecycle message.
          Tests use synthetic equipment details and create no request.
        </p>
      </div>
      {(["slack", "discord", "email"] as const).map((channel) => (
        <ChannelSettings
          key={channel}
          channel={channel}
          setting={data?.settings.find((setting) => setting.channel === channel)}
        />
      ))}
      <section className="space-y-3">
        <h2>Recent deliveries</h2>
        <p className="text-sm text-muted-foreground">
          Failures retry up to eight times. A skipped delivery means the channel, event or recipient
          was disabled before delivery. Delivery can repeat if a worker stops after the provider
          accepts a message. A sent status records provider acceptance; confirm receipt in the
          destination.
        </p>
        {error && <p role="alert">Could not refresh delivery status.</p>}
        <ul className="space-y-2">
          {data?.recent.map((row) => (
            <li key={row.id} className="rounded border p-3 text-sm">
              <p>
                {row.event === "test" ? "Lifecycle test" : "Lifecycle notification"} · {row.channel}{" "}
                · {row.status}
              </p>
              <p className="break-all">ID: {row.id}</p>
              {row.createdAt.toISOString()} UTC · {row.attempts} attempts
              {row.finishedAt && <p>Finished: {row.finishedAt.toISOString()} UTC</p>}
              {row.lastError && <p>{row.lastError}</p>}
            </li>
          ))}
        </ul>
        {!data?.recent.length && <p className="text-sm">No notifications queued yet.</p>}
      </section>
    </main>
  );
}
