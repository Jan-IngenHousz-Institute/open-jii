# mcp-calls-failing

**More than a tenth of external agents' tool calls and address reads failed in the last hour.** An
external agent is an AI assistant outside openJII, such as Claude or VS Code, that a researcher
connected to their account. It calls tools and reads `openjii://` addresses through the backend's
`/mcp` endpoint. The rule needs ten calls and reads in the hour, so a quiet hour with two failures
does not page.

## What is recorded

The backend writes exactly one `MCP call` line for each tool call or address read that reached the
MCP SDK's dispatch (`apps/backend/src/common/modules/mcp/services/calls/mcp-calls.ts`). Outside that boundary there is no line:

- A request turned away before dispatch: no token or a bad one (401), a body that is not MCP, or a
  2026-07-28 request whose `Mcp-Name` header does not match its body (400). The backend logs no
  request line for these, since request logging is off; the WAF log has the request, with
  `Authorization` and `Mcp-Name` substituted.
- A call whose dispatch completed but whose answer the connection failed to deliver. It is written
  as it ended, usually `succeeded`.

Each line carries:

| Field                | What it holds                                                                                                                                                                              |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `tool` or `resource` | The tool, or the kind of address such as `experiment`, never the address. `unknown` when the agent named a tool or address openJII does not have.                                          |
| `clientId`, `userId` | The agent's OAuth client and the researcher's account, from the verified token.                                                                                                            |
| `outcome`, `reason`  | `succeeded`; `refused` with a reason; or `failed` with `invalid_result` or `error`.                                                                                                        |
| `durationMs`         | From the moment the call was dispatched to its outcome.                                                                                                                                    |
| `req.id`             | The request id: the ALB trace root when the agent sent a well-formed one, otherwise generated. A line written outside the request's context, such as from work that outlives it, has none. |

A **failed** call is one the server could not answer: an error inside the tool, or an answer that
does not match the tool's own output schema (`invalid_result`). A **refused** one is the agent's
side and is not counted here. Its reasons are `unauthorized`, `forbidden`, `insufficient_scope`,
`not_found` (also for an unknown tool or address), `invalid_argument` (also for arguments past the
size limit), `conflict` (a later part of an item that changed since its first part), `rejected`
(any other 4xx) and `cancelled`. A dropped connection ends the call as `cancelled` on either
protocol revision, and so does a cancel on the 2026-07-28 revision. On the older stateless revision
a cancel notification cannot reach the running call, so the line shows how the tool finished.

A rise in refusals from one agent shows a misconfigured agent. It is on the Platform dashboard's
External agents row, not on this alert.

Backend logs and PostHog keep UUIDs and 32-letter client IDs as they appear in the verified token.
They also keep HTTPS metadata URLs with a path and no query, fragment or credentials. For other
IDs, they use a keyed digest of the full ID. The prefix is `cimd-` for HTTPS URLs with a query
string and `client-` for the rest, including custom IDs with punctuation. Grafana groups calls by
the same `clientId`. Rotating the backend auth secret changes the digest, so the same client
appears in a new group after rotation.

## See what happened

The backend's log group is the source of truth. Start there:

```bash
aws logs tail /aws/ecs/backend-service-<env> --since 1h \
  --filter-pattern '{ ($.msg = "MCP call") && ($.outcome = "failed") }'
```

Each failed line's `req.id` finds the rest of that request: an `MCP request failed` line with the
failure's `errorCode` (such as `REPOSITORY_ERROR`) and, for a database failure, a
`Repository operation failed` line with the same `errorCode` and the driver's `databaseCode`:

```bash
aws logs tail /aws/ecs/backend-service-<env> --since 1h \
  --filter-pattern '{ $.req.id = "<req.id>" }'
```

To see how widespread one failure is, search by its code:

```bash
aws logs tail /aws/ecs/backend-service-<env> --since 1h \
  --filter-pattern '{ $.errorCode = "<errorCode>" }'
```

The backend's CloudWatch logs and PostHog analytics omit tool arguments, resource addresses,
and results. PostHog error tracking records failures the error filter saw with the tool's or
address kind's name, the error class, stack frames, `errorCode` and `request_id`. It substitutes
a fixed error message. An answer outside the tool's schema (`invalid_result`) skips the filter,
and only deployed environments report.

AWS WAF substitutes `Authorization` and `Mcp-Name` in its logs and sampled requests. The query
string goes into `httpRequest.args`, and every other header is outside that protection. When a
managed SQL injection or cross-site scripting rule blocks a request, its match details can quote
a snippet of the body. The load balancer and CloudFront access logs can also record the query
string.

Postgres statement logs are not covered. They still record bind values for writes and for
statements that take over a second, so a value an agent sent can appear there. The fix is tracked
in OJD-2883.

The Platform dashboard's **External agents** row starts collapsed. Open it for calls and reads by
agent, tool or address, and outcome. Its table lists the 200 largest groups only.

## Likely causes, most common first

- **One tool or kind of address fails for everyone.** The failed lines share a `tool` or
  `resource`. An address read and the `fetch` tool load the same item, so they usually fail
  together. Its use case is failing on the web too, so look for the same `errorCode` under the web
  route and follow that issue's runbook, such as `dependency-health.md` for a store or database that
  is down.
- **The backend is failing as a whole.** `backend-5xx` and `dependency-health` fire too. Work from
  those.
- **A tool answers outside its schema.** The failed lines have `reason` `invalid_result`. A change
  to the tool or the API it calls broke its output. Open a ticket with the tool's name.
- **One agent sends calls that crash a tool.** The failed lines share an agent. A crash is a bug in
  the tool, since an argument the tool does not take should be refused, not fail. Open a ticket with
  the tool's name, the `errorCode` and the PostHog issue.

## Closing

Say in the alert's Slack thread which tool failed, why, and when it recovered.
