# OJD-2857 | Operation catalogue spike

## Answer

Yes. The same Nest HTTP pipeline ran the experiment, protocol and device reads for MCP and for REST. Each route kept its own `CanAccess` rule and returned the same data or refusal. The public REST API returned 401 when sent the MCP token for any of the three routes.

## How it works

1. The MCP endpoint checks the token's `/mcp` audience and read scope. `McpCaller` resolves the researcher and checks that their account is open.
2. The catalogue exposes three named contract procedures. `find_operation` searches names and descriptions and returns their JSON Schemas. `call_operation` validates the input with the contract's Zod schema and builds the GET path from that same contract.
3. The backend sends the GET to an ephemeral listener on `127.0.0.1`. A one-use nonce ties the request to the resolved researcher and exact path. The receiver consumes the nonce, puts the researcher in a `WeakMap` keyed by the actual request object, and hands the request to the main Nest HTTP listener. The public listener has no way to set that entry.
4. The global `SessionGuard` supplies the researcher to Better Auth's Nest guard through its session lookup interface. There is no web session or active organization to supply. Express fills `request.params`, and `CanAccessGuard`, oRPC and the controller run as usual. The device guard reads `deviceId`, just as it does for REST.

The bridge forwards no bearer token, session cookie or API key. The only route-specific entries in the prototype are the selected contracts and their search descriptions. The MCP audience restriction follows the [MCP authorization specification](https://modelcontextprotocol.io/specification/draft/basic/authorization).

## Permission evidence

The database-backed specs used the real controllers and a private item of each type. Both MCP revisions used the same researcher as the corresponding cookie-authenticated REST request. The successful tool payload matched the REST JSON in each case.

| Private item | Owner via MCP and REST | Outsider via REST                      | Outsider via MCP                              | Owner's MCP token sent to REST |
| ------------ | ---------------------- | -------------------------------------- | --------------------------------------------- | ------------------------------ |
| Experiment   | Same JSON, REST 200    | 403, `You cannot read this experiment` | Tool error, `You cannot read this experiment` | 401                            |
| Protocol     | Same JSON, REST 200    | 403, `You cannot read this protocol`   | Tool error, `You cannot read this protocol`   | 401                            |
| Device       | Same JSON, REST 200    | 403, `You cannot read this device`     | Tool error, `You cannot read this device`     | 401                            |

MCP carries the refusal text in the tool result with `isError: true`. The outer HTTP response to the MCP request is 200. The specs also sent a forged dispatch header to the public REST URLs and still received 401. All three routes returned the same data when the researcher supplied an extra input field. The contract schemas accept the field and strip it before dispatch.

On the running stack, the maintained OAuth check obtained a token and a web cookie for each seed researcher through the normal authorization code flow. It reproduced all three successful reads and all three REST 401s. It reproduced the experiment and device refusals. The seeded protocol is public, so the protocol refusal above comes from the private spec fixture.

## Search output

Sizes count characters in the compact JSON of the tool's `structuredContent`.

| Query               | Operation names             | Characters |
| ------------------- | --------------------------- | ---------: |
| `experiment`        | `experiments.getExperiment` |        385 |
| `get protocol`      | `protocols.getProtocol`     |        341 |
| `registered device` | `iot.getIotDevice`          |        394 |
| `read`              | All three                   |      1,088 |
| `delete`            | Empty list                  |         17 |

The result for `registered device` includes the required field and its UUID format and pattern.

```json
{
  "operations": [
    {
      "name": "iot.getIotDevice",
      "description": "Read a registered IoT device by ID.",
      "inputSchema": {
        "$schema": "https://json-schema.org/draft/2020-12/schema",
        "type": "object",
        "properties": {
          "deviceId": {
            "type": "string",
            "format": "uuid",
            "pattern": "^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})$",
            "description": "ID of the device"
          }
        },
        "required": ["deviceId"]
      }
    }
  ]
}
```

These are small, path-only schemas. For a larger catalogue, cap the number of matches and offer an exact name lookup so one broad search cannot pull in every schema. A method alone is insufficient to decide what to expose. For example, the IoT credential endpoint is a GET.

## Local latency

One Node 26 backend served all measured calls, with seeded Postgres and a local feature flag stub. The check made 10 warmup pairs and 40 measured pairs for each operation, alternating which call went first. It timed from the client through receipt and parsing of the result. MCP used revision 2026-07-28 with a warm client and token. The timings include the full MCP request, token checks and internal dispatch.

| Operation  |   REST p50 / p95 |    MCP p50 / p95 | Extra p50 |
| ---------- | ---------------: | ---------------: | --------: |
| Experiment |   5.14 / 8.13 ms |  9.36 / 12.71 ms |   4.22 ms |
| Protocol   |  7.54 / 10.52 ms | 11.49 / 13.90 ms |   3.95 ms |
| Device     | 48.64 / 54.40 ms | 52.68 / 57.06 ms |   4.04 ms |

The differences measure end-to-end overhead on this local setup.

## Coupling and alternatives

- **Loopback dispatch.** The spike uses Nest's public `HttpAdapterHost` and Node's HTTP request event. It assumes the app still uses the Express/Node adapter and passes the same request object through middleware and guards. It also relies on the global auth guard running before the route guard and on Better Auth's Nest guard setting `request.session.user`. The bridge does not supply a persisted session, active organization, or Better Auth role. Check routes that depend on those fields individually. Keep permission parity and REST token rejection in the upgrade tests.
- **In-memory Express injection.** A smoke test with `light-my-request` 7.0.0 reached an Express route with the marker on its request, but the injected response body was empty after the route called `res.json()`. Express replaced the request and response prototypes. An injector that preserves its capture methods through Express would remove the listener, nonce and TCP hop. Hand-building those objects adds compatibility work with Express, body parsing and Node streams. [light-my-request](https://github.com/fastify/light-my-request)
- **Call the oRPC procedure directly.** That path skips the Nest guards. A durable alternative is to move the authorization rule into an explicit operation entry point that both the controller and MCP call. That is a wider refactor. Calling use cases directly while leaving the rules on controllers would leave two sites to maintain for each operation.

## What fits

Start with bounded JSON reads. The prototype only supports UUID path parameters, with a 10-second dispatch deadline and a 1 MiB response limit. Use the existing oRPC request encoding for query parameters and JSON bodies before expanding. `watchExperimentTables`, native multipart data uploads and binary downloads need dedicated tools or a link handoff. Longer requests need a job ID with later status and result retrieval. Work already running in a controller needs its own cancellation support.

Writes need a separate scope. Show the proposed change to the researcher before executing it. Use a server-verifiable confirmation tied to the exact operation, parameters, researcher and client. Apply the route's current authorization at execution time. Store an idempotency key and result with the mutation so retries cannot repeat it. Audit who approved and ran the operation, what it changed and the outcome. Keep secrets and large payloads out of the audit record.

## Recommendation

Continue with the two tools for explicitly enrolled JSON reads. Keep an allowlist and test permission parity as each route is added. Reuse the contract serializer, test routes that depend on web-session state and measure limits under load before widening the catalogue. If the HTTP bridge proves too coupled to support or the route contracts cannot be represented safely, ship generated groups enabled by the researcher's consented scopes. Each group still needs a shared authorization entry point between MCP and REST.

## Reproduce

Use Node 26 and build the workspace packages first. Use the private test database at port 5542 and the private ClickHouse instance at port 8242. Set `DATABASE_URL` and `SERVING_STORE_URL` to those instances. The specs live in [mcp.module.spec.ts](../../apps/backend/src/mcp/mcp.module.spec.ts).

```sh
pnpm build:packages
pnpm --filter backend exec vitest run src/mcp/mcp.module.spec.ts
```

Follow the [backend MCP check setup](../../apps/backend/README.md#check-the-mcp-endpoint) with the seeded spike database on 5541, the API on 3721, a second backend on 3722, the flag stub on 3729 and the web app on 3720. The catalogue mode uses the check's existing sign-in, consent and token helpers.

```sh
pnpm --filter backend mcp:check --operation-catalogue
```
