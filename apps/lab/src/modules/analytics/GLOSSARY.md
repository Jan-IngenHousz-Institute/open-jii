# Analytics

How openJII and Lab measure visits and actions through PostHog.

## Language

**Consent** is a choice shared by openJII and Lab in one browser for 365 days. Acceptance allows stored identifiers and session recordings. Before a choice or after a decline, PostHog discards cookieless events. Feature checks can still run.

**Product event** is a named record of a page visit or action, such as a completed checkout. Lab validates its named actions against event schemas. Telemetry refers to instrument data.

**Ingest proxy** routes requests from the site's `/ingest` path to PostHog. Vite does this during development. Hosted traffic needs routing at the edge.

**Withdrawal** stops identified events and recordings, cancels pending requests and clears analytics identifiers as each tab sees the change. A request already in progress may still reach the service. The choice and withdrawal time remain in cookies. On startup each site compares the shared acceptance time with its local copy. If the two differ, the site clears its previous identifiers before starting analytics.
