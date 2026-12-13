# Notifications

How the Lab tells people that something happened: which events are announced, on which channels, and what became of each message.

## Language

**Notification**:
One message about one event, addressed to one channel or recipient.
_Avoid_: Alert, notice, email (for the general case)

**Event**:
A kind of change that can be announced, such as a request created, a proposal decided or an access request submitted.
_Avoid_: Trigger, topic

**Outbox**:
The queue of notifications written in the same transaction as the change they announce, waiting to be delivered.
_Avoid_: Queue (on its own), inbox

**Channel**:
Where a notification goes: Slack, Discord or email.
_Avoid_: Provider, transport, integration

**Notification settings**:
An administrator's choice of which events each channel announces and whether it is enabled.
_Avoid_: Integration settings, subscriptions

**Email preference**:
A member's own choice to receive email updates about their requests and proposals.
_Avoid_: Subscription, opt-in

**Delivery**:
Handing a notification to its channel. Acceptance by the channel is not proof that a person received it.
_Avoid_: Sending, receipt

**Attempt**:
One try at delivery. A failed attempt is retried later until the attempt limit is reached.

**Overdue digest**:
A periodic email summary of overdue custody sent to administrators.
_Avoid_: Reminder, overdue alert

**Pruning**:
Removing finished notifications once their retention period has passed.
_Avoid_: Cleanup, deletion
