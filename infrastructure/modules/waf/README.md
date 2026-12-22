# WAF Module

Creates a WAFv2 Web ACL for CloudFront distributions with common security rules.

## What it does

- AWS Managed Rules: Common Rule Set + Known Bad Inputs
- Optional Bot Control rule set (opt-in, adds ~$10/month)
- Rate limiting per source address (configurable requests per 5-minute window), blocking or counting
- Optional per-token and per-IP rate limits for `POST /mcp` in 60-second windows
- Substitution of selected header values in web ACL outputs
- Optional geo-blocking by country code
- Large body bypass for specific routes (e.g., file upload endpoints)
- CloudWatch logging with configurable retention

## Usage

```hcl
module "backend_waf" {
  source = "../../modules/waf"

  service_name       = "backend"
  environment        = var.environment
  rate_limit         = 500
  log_retention_days = 365
  enable_bot_control = true

  large_body_bypass_routes = [
    {
      search_string         = "/upload"
      positional_constraint = "ENDS_WITH"
      method                = "POST"
    }
  ]

  tags = {
    Environment = var.environment
    Project     = "my-project"
  }
}
```

## Inputs

| Name                               | Description                                                                                                                                                    | Type           | Default  | Required |
| ---------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------- | -------- | -------- |
| `service_name`                     | Base name for the service                                                                                                                                      | `string`       | none     | yes      |
| `environment`                      | Environment name                                                                                                                                               | `string`       | none     | yes      |
| `rate_limit_action`                | Action for requests over the general or read limit. Options are `block` and `count`.                                                                           | `string`       | `block`  | no       |
| `rate_limit`                       | Requests per 5-min window per IP                                                                                                                               | `number`       | `500`    | no       |
| `read_rate_limit`                  | A higher `limit` for GET and POST requests on `path_regex`, which must match no write route; `rate_limit` leaves them out                                      | `object`       | `null`   | no       |
| `enable_mcp_rate_limit`            | Enable the Authorization and source IP rate rules for `POST /mcp`                                                                                              | `bool`         | `false`  | no       |
| `mcp_rate_limit`                   | Blocking limit for `POST /mcp` per lowercased Authorization header value in a 60-second window                                                                 | `number`       | `60`     | no       |
| `mcp_ip_rate_limit`                | Limit for `POST /mcp` per source IP in a 60-second window                                                                                                      | `number`       | `600`    | no       |
| `protected_request_headers`        | Lowercase header names whose values WAF replaces in the web ACL's outputs                                                                                      | `list(string)` | `[]`     | no       |
| `blocked_countries`                | ISO 3166-1 alpha-2 country codes to block                                                                                                                      | `list(string)` | `[]`     | no       |
| `log_retention_days`               | Days to retain WAF logs                                                                                                                                        | `number`       | `365`    | no       |
| `enable_bot_control`               | Enable AWS Bot Control rule set                                                                                                                                | `bool`         | `false`  | no       |
| `bot_control_inspection_level`     | `COMMON` or `TARGETED`                                                                                                                                         | `string`       | `COMMON` | no       |
| `large_body_bypass_routes`         | Routes that bypass body size restrictions                                                                                                                      | `list(object)` | `[]`     | no       |
| `count_generic_rfi_query_and_body` | On every route of this ACL, the GenericRFI query and body rules switch from block to count so native OAuth clients can send loopback redirect URIs (RFC 8252). | `bool`         | `false`  | no       |
| `oauth_loopback_api_domain`        | API hostname for desktop OAuth sign-in. Set on the backend and OpenNext ACLs only.                                                                             | `string`       | `null`   | no       |
| `allow_page_regeneration`          | Let OpenNext's regeneration HEAD requests through `NoUserAgent_HEADER`, and block every other request without a User-Agent                                     | `bool`         | `false`  | no       |
| `tags`                             | Tags to apply to resources                                                                                                                                     | `map(string)`  | `{}`     | no       |

## Outputs

| Name                     | Description                                              |
| ------------------------ | -------------------------------------------------------- |
| `web_acl_id`             | ID of the WAF Web ACL                                    |
| `cloudfront_web_acl_arn` | ARN of the WAF Web ACL (use for CloudFront `web_acl_id`) |
| `log_group_name`         | CloudWatch log group name for WAF logs                   |

## Counting before blocking

With `rate_limit_action = "count"`, the general and read rate rules let requests through and log each one over the limit under `nonTerminatingMatchingRules`; their metrics, `RateLimitRuleMetric` and `ReadRateLimitRuleMetric`, report it as `CountedRequests`. This CloudWatch Logs Insights query, run in us-east-1 on the `aws-waf-logs-<service_name>-<environment>` log groups, lists for each source address the requests WAF counted over a limit, and in how many 5-minute windows. It is not the address's traffic: WAF takes some seconds to detect a burst and never flags a short one. The windows are clock-aligned, while WAF's own window slides.

```
fields httpRequest.clientIp as ip
| filter @message like /"ruleId":\s*"(ReadRateLimitRule|RateLimitRule)"/
| parse @message /"ruleId":\s*"(?<rule>ReadRateLimitRule|RateLimitRule)"/
| stats count(*) as requests by @log, rule, ip, bin(5m)
| stats count(*) as windows, sum(requests) as over_limit by @log, rule, ip
| sort windows desc
```

Size the limits from every request a rule evaluated, which the same log groups hold, not from the matches above. A request a rule ahead of it ended, such as one `BlockSensitivePaths` blocked, never reaches the rate rule and its log line does not name it, so the filter leaves it out. This lists each address's busiest 5 minutes for `RateLimitRule`:

```
fields httpRequest.clientIp as ip
| filter @message like /"rateBasedRuleName":\s*"RateLimitRule"/
| stats count(*) as requests by @log, ip, bin(5m)
| stats max(requests) as peak by @log, ip
| sort peak desc
| limit 50
```

Where an ACL sets `read_rate_limit`, each rule counts its own requests, so size each from those alone. For the read limit name `ReadRateLimitRule` in the filter above and add this line after it, with the ACL's `path_regex` and its slashes escaped; for the general limit wrap the same condition in `not (...)`:

```
| filter httpRequest.httpMethod = "GET" and httpRequest.uri like /<path_regex>/
```

The peak is per clock-aligned bin and WAF's window slides, so one WAF window can hold up to twice the peak: 320 and 330 requests in adjacent bins read as 330 and can be 650 to WAF. Size from twice the peak. The list is ranked by single bins, so an address busy across a boundary can fall below the 50. For one of our own servers' addresses, list its bins in order. A bin with no requests has no row, so count a missing bin as zero: within a log group, take the larger of the busiest single bin and the busiest sum of two bins exactly five minutes apart. Where the ACL sets `read_rate_limit`, add the method-and-path line, or its `not (...)`, after the rule-name filter here too:

```
fields httpRequest.clientIp as ip
| filter @message like /"rateBasedRuleName":\s*"RateLimitRule"/
| filter ip = "<address>"
| stats count(*) as requests by @log, bin(5m) as window
| sort window asc
```

Set each limit above what it must allow, with headroom, and check the top addresses for our own servers. Counted by source address, server-to-server calls share one budget per AWS or Databricks egress address: the web app's server rendering calls the backend through the public API domain, the Databricks jobs call the backend's webhooks there, and OpenNext's revalidation requests pass the web ACL. Exempt those callers, with a scope-down or an IP set, and confirm the exemption covers each of them, or set the limit above their peak first, or a busy rendering instance is blocked and its pages fail for everyone it serves.

To block, set `rate_limit_action = "block"`, the default, on the environment's WAF modules in `infrastructure/env/<environment>/main.tf`.

## Desktop OAuth sign-in

A desktop client asks the browser to return to a local address. The local callback travels through API authorization, the web sign-in and consent pages, two requests from Next.js to the API and the final token exchange from the desktop client. Check both ACLs when investigating a 403.

On each configured ACL, the common managed rule group counts matches for `EC2MetaDataSSRF_QUERYARGUMENTS`. The next rule, `BlockMetadataQuery`, blocks that label unless the request matches the method, path and complete query for its service. All later controls still run.

- The backend checks `GET /api/v1/auth/oauth2/authorize`. It accepts the eight required fields in any order. `prompt=consent` can come last or just before the last field.
- OpenNext checks GET requests to `/login` and `/oauth/consent`, including the English and German routes. Next.js posts the decision to the localized consent URL. Only those two localized consent paths accept POST under this rule.

Both checks require an HTTPS client metadata URL or the UUID of a registered client, S256 PKCE, a single local callback on `127.0.0.1` or `localhost` with an explicit port and any plain path, and the environment's own MCP resource. The web check also requires the expiry, issue time, parameter list and signature format that Better Auth generates. Better Auth verifies the signature and expiry. A matching request grants no permissions.

On the backend only, the managed group also counts `EC2MetaDataSSRF_BODY` matches. `BlockMetadataBody` checks three POST routes. Each requires an empty URL query, an exact content type and a complete body within the inspection limit. The rule blocks every other request with that label.

- Next.js sends the client ID to `/api/v1/auth/oauth2/public-client-prelogin` to load the app name and the user's decision to `/api/v1/auth/oauth2/consent`. Both JSON messages include the signed query. Only the consent request can append the selected scopes. The provider checks them against the app registration and the signed request.
- The desktop client sends a URL-encoded form to `/api/v1/auth/oauth2/token`. The form needs exactly six fields in any order. They identify the authorization code grant, the 32-character code issued by Better Auth, the PKCE verifier, the client ID, the local callback and this environment's MCP resource. The provider still verifies the code and its binding to the client, callback and verifier.

If the page loads but the app lookup, decision or exchange fails, check `BlockMetadataBodyMetric` on the backend. For a blocked page, check the terminating rule and `BlockMetadataQueryMetric` on the affected service. Compare field order and encoding with the synthetic values in `tests/oauth-loopback.tftest.hcl`. Keep sign-in URLs and logs private. To restore the original managed actions on either ACL, remove `oauth_loopback_api_domain` from that module and reapply the environment.

## MCP request limit

On the dev and prod backend ACLs, `McpRateLimitRule` blocks `POST /mcp` above 60 requests per value of the `Authorization` header in a 60-second window. The rule compares the full header value in lowercase. One caller is one approved app acting for one researcher until its access token rotates. The access token lasts 15 minutes. A rotated token starts a fresh count when its lowercased header value changes. Confirm that callers with distinct lowercased header values have separate budgets on dev after the first apply.

`McpIpRateLimitRule` blocks `POST /mcp` above 600 requests per source IP in a 60-second window. It counts every matching request, including requests without an Authorization header. Both MCP rules block in dev and prod. AWS WAF estimates rates over sliding windows. [AWS WAF rate-based rule settings](https://docs.aws.amazon.com/waf/latest/developerguide/waf-rule-statement-type-rate-based-high-level-settings.html)

Both rules publish CloudWatch metrics and enable request sampling. Enabling them requires `authorization` and `mcp-name` in `protected_request_headers`. AWS WAF replaces those values with `REDACTED` in web ACL outputs, including logs, rate key details, and sampled requests. On the 2026-07-28 MCP revision, `Mcp-Name` repeats the tool a call names or the address a resource read asks for. [AWS WAF data protection](https://docs.aws.amazon.com/waf/latest/developerguide/waf-data-protection-and-logging.html)
