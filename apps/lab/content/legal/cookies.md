---
title: Cookies and browser storage
version: "2026-12-14"
legal_review_status: "Draft for service owner approval, 2026-12-14"
last_updated: 14 December 2026
description: Sign-in and display preferences work without optional analytics.
---

This notice adopts [openJII’s Cookie Policy](https://openjii.org/en-US/cookie-policy) for openJII Lab, by service-owner decision on 13 November 2026. The authentication and storage inventory below describes this app. Necessary service storage follows openJII’s contract/service-operation rule; optional analytics requires separate consent. Your analytics choice covers openJII and Lab for 365 days. No advertising storage is enabled.

## Necessary storage

openJII Lab uses first-party cookies for sign-in security and local preferences for the interface you choose. These do not serve advertising. Lab keeps its own session cookies on its own hostname, using the jii-assets prefix. Its session-token and OAuth-state cookies also start with __Secure- on HTTPS. The openJII return cookie uses __Host- on HTTPS. These cookies use HttpOnly, Secure and SameSite=Lax protections. Local HTTP development omits the secure prefixes and flag.

| Name | Type | Purpose | Lifetime |
| --- | --- | --- | --- |
| jii-assets.session_token | Cookie | Identifies your authenticated session | Normally seven days, renewed during use; removed on sign-out. A non-persistent session ends with the browser session. |
| jii-assets.state | Cookie | Binds an OAuth sign-in attempt to your browser and prevents sign-in forgery | Up to five minutes, cleared when the callback succeeds. |
| jii-assets.dont_remember | Cookie, only for a non-persistent session | Tells authentication to avoid remembering the session | Browser session. |
| __Host-jii-assets.openjii-return | Host-only cookie, when returning through openJII login | Signed, random sign-in nonce bound to your Lab return page; prevents automatic sign-in from an old return link | Up to five minutes, cleared after the return attempt or Lab sign-out. Local HTTP uses jii-assets.openjii-return. |
| jii-assets.openjii-ended | Host-only cookie | Shows a short explanation when an openJII-backed Lab session ends | Up to five minutes; cleared by a successful openJII sign-in. Contains only the value 1. |
| __Secure-better-auth.prod.session_token | Shared openJII cookie, Domain=.openjii.org, set by openJII | When openJII sign-in is enabled, Lab forwards this one cookie to openJII at sign-in and each due session check | Set by openJII, normally up to 30 days. Lab neither sets nor persists its value. |
| sidebar_state | Cookie | Remembers whether the sidebar is open | Seven days. |
| theme | Local storage | Remembers light, dark or system theme | Until you change it or clear site data. |
| openjii.sidebar | Local storage | Remembers sidebar width and collapsed state | Until you change it or clear site data. |
| instrument-shortcuts | Local storage | Remembers whether keyboard shortcuts are enabled | Until you change it or clear site data. |

The sidebar cookie contains a display preference, not an account identifier. Authentication session-data and account-data cookie caching are not enabled in this app. Sign-in providers can set their own cookies when you visit their sites; their notices apply there.

## openJII sign-in and session checks

When Lab runs at equipment.openjii.org or lab.openjii.org, your browser sends openJII's shared session cookie to it whenever you visit, including while Lab offers only GitHub. Lab keeps no copy of that cookie and does not log it. When openJII sign-in is enabled and you choose Continue with openJII, Lab asks openJII to verify that session. If you need to sign in there, you return to Lab once. A direct visit to an old return link requires a new click.

After sign-in, Lab uses its own host-only session. On your first request after five minutes since the last successful check, it checks the shared openJII session again. A missing, revoked or different session ends the Lab session. During an openJII outage, existing access can continue for at most 60 minutes after the last successful check. Lab forwards only the session-token cookie, never the session-data cache cookie or other browser cookies, and does not relay openJII's response cookies. It does not store or log the upstream session answer; the verified profile and membership result are described in the [privacy notice](/legal/privacy).

Signing out of Lab ends only the Lab session. Signing out of openJII ends its Lab session at the next due check. GitHub-created Lab accounts keep using GitHub and are not linked or moved automatically. The adopted policy covers this optional sign-in; selecting it still requires the configured release and identity controls. The current release setting remains GitHub-only.

## Analytics and feature checks

Lab loads PostHog only when the service owner configures it. You can borrow equipment and use Lab whether you accept or decline. Before you choose and after you decline, PostHog receives cookieless events with no persistent visitor ID. Our project discards those events. Feature checks can still run. Lab sends no organisation list for these checks.

If you accept, Lab and openJII keep separate visitor identifiers. PostHog can link your signed-in visits when you use the same openJII account. When you sign in, we send your email and openJII account ID, or your Lab ID prefixed with `lab:` if you use GitHub alone. Lab records page visits and departures, clicks without their text, scrolling, page performance and errors. Lab actions include request IDs and quantities, checkout, return and fault counts, scan method and search result counts.

PostHog can replay the layout of Lab pages and your interactions. Lab masks page text, form inputs and attributes such as labels and image descriptions. It keeps class and style information for layout. Lab blocks the contents of administration and account pages, proposals, dialogs, dropdowns and tooltips. It excludes canvas images, console output, request and response bodies and headers. The openJII website has its own recording settings.

Lab substitutes route patterns for page and network addresses and removes query strings from recorded network addresses. It keeps the referring site's origin and campaign source, medium, campaign, content and term. Lab filters recognised patterns such as email addresses, equipment tags and some record identifiers from errors. Other details in free text, including names, may remain in error messages and stack traces.

Your browser sends requests to the site you are visiting. The service owner must configure Lab's hosting to route analytics and scripts to PostHog's EU cloud before enabling analytics. Requests can disclose your IP address and browser type. PostHog can estimate your approximate location from the address, including city and coordinates. PostHog Inc. is a US company. JII applies openJII's processor and international transfer safeguards. The service owner must record the project's masking, retention and deletion settings before activation. See the [supplier list](/legal/subprocessors).

| Name | Type | Purpose | Lifetime |
| --- | --- | --- | --- |
| `openjii_analytics_consent` | Cookie | Your shared choice, 1 for accept or 0 for decline | 365 days |
| `openjii_analytics_consent_accepted_at` | Cookie and local storage | Time of acceptance. Each site keeps its own copy to recognise a new choice and clear earlier identifiers. This time alone never grants consent. | Cookie for 365 days or until withdrawal. Each site clears or replaces its copy when it next sees a change. |
| `openjii_analytics_consent_out_at` | Cookie | Time of the last decline or withdrawal, so other tabs can clear old identifiers | 365 days, including if you accept again |
| `ph_lab_prod` | Cookie and local storage | Lab analytics identity and preferences after acceptance | Cookie for 365 days. Local storage until cleared. |
| `ph_<project>_posthog` | Cookie | The openJII website sets this analytics identifier after acceptance. Your browser also sends it to Lab, which ignores it. | 365 days |
| `ph_lab_prod`, `ph_lab_prod_window_id`, `ph_lab_prod_primary_window_exists`, `ph_lab_prod_session_registered_properties` | Session storage | Tab and session details after acceptance | Until the tab closes or storage is cleared |
| `ph_lab_prod_cookie_identity_change_pending` | Session storage | Signals that another Lab tab changed the visitor identifier | Until processed, cleared or the tab closes |
| `ph_replay_pending_buffer_["lab_prod","<project>"]` | Session storage | Recording data kept between pages after acceptance, for example until the minimum recording duration is reached | Until processed, cleared or the tab closes |
| `ph_debug` | Local storage | Old debugging preference. Lab disables debugging and clears this key during cleanup. | Until cleared |
| `_postHogToolbarParams` | Local storage | Staff toolbar settings for a toolbar link after acceptance | Until cleared |

The choice, acceptance time and withdrawal time cookies use Domain=openjii.org, Path=/, SameSite=Lax and Secure. The browser sends them and the openJII website’s analytics cookie to openjii.org and its subdomains. Lab’s own analytics cookie is host-only. Your browser sends it only to lab.openjii.org. Local and session storage belong to each site separately. We carry forward previous declines. If we find no previous decline, we ask again for the shared choice even if you accepted on both sites.

## Cookie settings

When Lab offers analytics, open **Cookie settings** on this page, in the footer or in the register sidebar to change your choice. Withdrawal stops recording and identified analytics. Each open tab cancels pending requests and removes analytics identifiers as it sees your choice. During that brief interval, a request your browser was already preparing may still be sent. If a site was closed when you withdrew or your choice expired, it clears the old identifiers before starting analytics on your next visit. This also happens if you accepted again on the other site in the meantime. The choice and withdrawal time remain. Withdrawal cannot recall data already sent.

You can also delete cookies and local storage through your browser's site-data settings. Clearing the choice cookie makes the service ask again when analytics is configured. Clearing the session cookie signs you out. Blocking sign-in cookies can prevent login; blocking preference storage can reset the interface to its defaults.

## Questions and changes

Contact JII at [openjii@jii.org](mailto:openjii@jii.org). The [privacy notice](/legal/privacy) explains personal-data rights. The version and date above identify this inventory; it needs updating whenever storage or analytics behaviour changes.
