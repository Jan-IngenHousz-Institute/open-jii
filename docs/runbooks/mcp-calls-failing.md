# mcp-calls-failing

**More than a tenth of external agents' tool calls and address reads failed in the last hour.** An external agent is
an AI assistant outside openJII, such as Claude or VS Code, that a researcher connected to their
account. It calls tools and reads `openjii://` addresses through the backend's `/mcp` endpoint, and the
backend writes one `MCP call` line for each, with the tool or the kind of address (`resource`, such
as `experiment`, never the address itself), the agent's OAuth client, the researcher's account, the
outcome and the time taken (`apps/backend/src/mcp/mcp-calls.ts`). Two metric filters count all of
those lines and the failed ones. The rule needs ten calls and reads in the hour, so a quiet hour
with two failures does not page.

A failed call or read is one the server could not answer. A refused one (no access, nothing by that
ID, arguments the tool or address does not take, or an account that is closed) is the agent's side
and is not counted here. A rise in refusals from one agent shows a misconfigured agent, and it is on the
Platform dashboard's External agents section, not on this alert.

## See what happened

The Platform dashboard's **External agents** section charts calls and reads by agent, tool or
address, and outcome. To
read the lines themselves:

```bash
aws logs tail /aws/ecs/backend-service-<env> --since 1h \
  --filter-pattern '{ ($.msg = "MCP call") && ($.outcome = "failed") }'
```

Each line names the tool or kind of address and the agent, but never what the agent asked for or
what it was answered. Its `req.id` leads to the rest of that request's lines, and the error behind it is in
PostHog error tracking under the tool's or address kind's name, without its message.

## Likely causes, most common first

- **One tool or kind of address fails for everyone.** The failed lines share a `tool` or
  `resource`. An address read and the `fetch` tool load the same item, so they usually fail
  together. Its use case is failing on the
  web too, so look for the same error under the web route in PostHog and follow that issue's
  runbook, such as `dependency-health.md` for a store or database that is down.
- **The backend is failing as a whole.** `backend-5xx` and `dependency-health` fire too. Work from
  those.
- **One agent sends calls that crash a tool.** The failed lines share an agent. A crash is a bug in
  the tool, since an argument the tool does not take should be refused, not fail. Open a ticket with
  the tool's name and the PostHog issue.

## Closing

Say in the alert's Slack thread which tool failed, why, and when it recovered.
