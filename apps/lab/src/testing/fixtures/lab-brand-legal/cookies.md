---
title: Cookies and browser storage
version: "2026-11-13"
legal_review_status: "Adopted from openJII's policies (service owner decision, 2026-11-13)"
last_updated: 13 November 2026
description: Sign-in and display preferences work without optional analytics.
---

This notice adopts [openJII’s Cookie Policy](https://openjii.org/en-US/cookie-policy) for Equipment/Lab, by service-owner decision on 13 November 2026. The authentication and storage inventory below describes this app. Necessary service storage follows openJII’s contract/service-operation rule; optional analytics requires separate consent. Equipment keeps its actual 180-day consent preference, shorter than the general policy’s twelve months. No advertising storage is enabled.

## Necessary storage

openJII Equipment uses first-party cookies for sign-in security and local preferences for the interface you choose. These do not serve advertising. Equipment keeps its own session cookies on its own hostname, using the jii-assets prefix. Its session-token and OAuth-state cookies also start with __Secure- on HTTPS. The openJII return cookie uses __Host- on HTTPS. These cookies use HttpOnly, Secure and SameSite=Lax protections. Local HTTP development omits the secure prefixes and flag.

| Name | Type | Purpose | Lifetime |
| --- | --- | --- | --- |
| jii-assets.session_token | Cookie | Identifies your authenticated session | Normally seven days, renewed during use; removed on sign-out. A non-persistent session ends with the browser session. |
| jii-assets.state | Cookie | Binds an OAuth sign-in attempt to your browser and prevents sign-in forgery | Up to five minutes, cleared when the callback succeeds. |
| jii-assets.dont_remember | Cookie, only for a non-persistent session | Tells authentication to avoid remembering the session | Browser session. |
| __Host-jii-assets.openjii-return | Host-only cookie, when returning through openJII login | Signed, random sign-in nonce bound to your Equipment return page; prevents automatic sign-in from an old return link | Up to five minutes, cleared after the return attempt or Equipment sign-out. Local HTTP uses jii-assets.openjii-return. |
| jii-assets.openjii-ended | Host-only cookie | Shows a short explanation when an openJII-backed Equipment session ends | Up to five minutes; cleared by a successful openJII sign-in. Contains only the value 1. |
| __Secure-better-auth.prod.session_token | Shared openJII cookie, Domain=.openjii.org, set by openJII | When openJII sign-in is enabled, Equipment forwards this one cookie to openJII at sign-in and each due session check | Set by openJII, normally up to 30 days. Equipment neither sets nor persists its value. |
| sidebar_state | Cookie | Remembers whether the sidebar is open | Seven days. |
| theme | Local storage | Remembers light, dark or system theme | Until you change it or clear site data. |
| openjii.sidebar | Local storage | Remembers sidebar width and collapsed state | Until you change it or clear site data. |
| instrument-shortcuts | Local storage | Remembers whether keyboard shortcuts are enabled | Until you change it or clear site data. |

The sidebar cookie contains a display preference, not an account identifier. Authentication session-data and account-data cookie caching are not enabled in this app. Sign-in providers can set their own cookies when you visit their sites; their notices apply there.

## openJII sign-in and session checks

When Equipment runs at equipment.openjii.org, your browser sends openJII's shared session cookie to it whenever you visit, including while Equipment offers only GitHub. Equipment keeps no copy of that cookie and does not log it. When openJII sign-in is enabled and you choose Continue with openJII, Equipment asks openJII to verify that session. If you need to sign in there, you return to Equipment once. A direct visit to an old return link requires a new click.

After sign-in, Equipment uses its own host-only session. On your first request after five minutes since the last successful check, it checks the shared openJII session again. A missing, revoked or different session ends the Equipment session. During an openJII outage, existing access can continue for at most 60 minutes after the last successful check. Equipment forwards only the session-token cookie, never the session-data cache cookie or other browser cookies, and does not relay openJII's response cookies. It does not store or log the upstream session answer; the verified profile and membership result are described in the [privacy notice](/legal/privacy).

Signing out of Equipment ends only the Equipment session. Signing out of openJII ends its Equipment session at the next due check. GitHub-created Equipment accounts keep using GitHub and are not linked or moved automatically. The adopted policy covers this optional sign-in; selecting it still requires the configured release and identity controls. The current release setting remains GitHub-only.

## Optional analytics for launch

PostHog analytics is optional. It is not active in deployments without an analytics project key. When configured, a consent banner offers a choice before the analytics SDK loads or sends any events. Declining leaves sign-in and equipment workflows available. Session replay is not used.

When enabled with your consent, the analytics integration sends data to PostHog's EU cloud at eu.i.posthog.com. PostHog Inc. is a US company. EU data hosting does not settle international-transfer questions. JII applies openJII’s processor and international-transfer safeguards to this supplier; the provider inventory records the actual flow. See the [supplier list](/legal/subprocessors).

| Name | Type | Purpose | Lifetime |
| --- | --- | --- | --- |
| equipment_analytics_consent | First-party cookie | Records your analytics choice, 1 for accepted or 0 for declined | 180 days. Host-only, Path=/, SameSite=Lax, Secure on HTTPS. |

The integration uses memory-only PostHog persistence. It sets no PostHog identifier cookie, local-storage key or session-storage key. Anonymous identifiers last until a page reload. A signed-in analytics identity uses the internal account ID, not your name or email. The choice cookie records a preference; it does not identify your register account.

Analytics events describe route templates, selected interface actions, equipment-request UUIDs and quantities, checkout, return and fault counts, scan method, and search result counts. Search text, form values, URL queries and fragments, asset tags, referrers, names, emails and organisations are excluded. The integration records event time, event identifiers and redacted exception types. It does not record exception messages. It disables IP and geolocation properties.

Events pass through a same-origin proxy that forwards no browser cookies, authorisation, client IP, user-agent or referrer headers to PostHog. This minimises the information the analytics service receives. Analytics records follow openJII’s purpose-based necessity rule and the project’s configured deletion controls. The service owner must record the project settings when activating analytics.

## Cookie settings

When analytics is configured, Cookie settings on this page, in the footer and in the register sidebar reopens your choice. You can decline or withdraw consent there. Withdrawal stops further capture, clears in-memory identifiers, disables exception capture and aborts pending transport. The declined choice cookie remains so the service remembers your decision. It does not undo processing that happened lawfully before withdrawal.

You can also delete cookies and local storage through your browser's site-data settings. Clearing the choice cookie makes the service ask again when analytics is configured. Clearing the session cookie signs you out. Blocking sign-in cookies can prevent login; blocking preference storage can reset the interface to its defaults.

## Questions and changes

Contact JII at [openjii@jii.org](mailto:openjii@jii.org). The [privacy notice](/legal/privacy) explains personal-data rights. The version and date above identify this inventory; it needs updating whenever storage or analytics behaviour changes.
