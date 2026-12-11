# mcp-tool-calls-failing

**More than a tenth of external agents' tool calls failed in the last hour.** An external agent is
an AI assistant outside openJII, such as Claude or VS Code, that a researcher connected to their
account. It calls the backend's `/mcp` endpoint, and the backend writes one `MCP tool call` line per
call with the tool, the agent's OAuth client, the researcher's account, the outcome and the time
taken (`apps/backend/src/mcp/mcp-tool-calls.ts`). Two metric filters count all of those lines and
the failed ones. The rule needs ten calls in the hour, so a quiet hour with two failures does not
page.

A failed call is one the server could not answer. A refused call (no access, nothing by that ID,
arguments the tool does not take, or an account that is closed) is the agent's side and is not
counted here. A rise in refusals from one agent shows a misconfigured agent, and it is on the
Platform dashboard's External agents section, not on this alert.

## See what happened

The Platform dashboard's **External agents** section charts calls by agent, tool and outcome. To
read the lines themselves:

```bash
aws logs tail /aws/ecs/backend-service-<env> --since 1h \
  --filter-pattern '{ ($.msg = "MCP tool call") && ($.outcome = "failed") }'
```

Each line names the tool and the agent but never what the agent asked for or what the tool
answered. Its `req.id` leads to the rest of that request's lines, and the error behind it is in
PostHog error tracking under the tool's name, without its message.

## Likely causes, most common first

- **One tool fails for everyone.** The failed lines share a tool. Its use case is failing on the
  web too, so look for the same error under the web route in PostHog and follow that issue's
  runbook, such as `dependency-health.md` for a store or database that is down.
- **The backend is failing as a whole.** `backend-5xx` and `dependency-health` fire too. Work from
  those.
- **One agent sends calls that crash a tool.** The failed lines share an agent. A crash is a bug in
  the tool, since an argument the tool does not take should be refused, not fail. Open a ticket with
  the tool's name and the PostHog issue.

## Closing

Say in the alert's Slack thread which tool failed, why, and when it recovered.
