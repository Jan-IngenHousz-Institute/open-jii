---
title: Privacy notice
version: "2026-11-13.1"
legal_review_status: "Adopted from openJII's policies (service owner decision, 2026-11-13)"
last_updated: 13 November 2026
description: How JII processes personal information in openJII Equipment and the Lab Seeds service.
---

## Controller and adopted policy

Jan IngenHousz Institute (JII), Bornsesteeg 48A, 6708 PE Wageningen, is the controller. Contact [openjii@jii.org](mailto:openjii@jii.org) for privacy questions and data rights, including if you have no account.

The service owner adopted [openJII's Privacy & Usage Policies](https://openjii.org/en-US/policies) and the privacy provisions of [openJII's Terms and Conditions](https://openjii.org/en-US/terms-and-conditions) for Equipment and Lab on 13 November 2026. This notice applies those rules to the actual services. Equipment records loans and instruments; Seeds records collection and seed workflows. Private operational records are access-controlled and are not automatically published as open research datasets.

## Information and sources

- **Identity and access:** GitHub supplies a provider identifier, name, verified email and optional profile image; its account row may hold provider tokens. When enabled, openJII supplies verified profile fields, registration flag and a matching organisation identifier. Saved admission decisions, roles, bans, access applications and technical session information, including IP address and browser user agent, support access administration. A sign-in account alone does not grant membership.
- **openJII sessions:** at equipment.openjii.org, the browser sends openJII's shared session-token cookie even when Equipment offers GitHub only. The Equipment application does not retain or log that cookie or raw upstream answers; the WAF logging qualifications below concern the separate hosting security layer. When openJII sign-in is selected, it forwards only that cookie for sign-in, the configured-organisation check and due session checks. Equipment keeps a separate host-only session and the time of its last successful check. A due check occurs on the next request after five minutes. Missing, revoked or different upstream identity ends that session; outages allow at most sixty minutes after the last successful check. GitHub sessions are independent. Equipment sign-out does not sign out openJII.
- **Equipment work:** people and institutions provide borrower contacts, affiliations, projects, investigators, locations, addresses, requests, decisions, reservations, purpose, custody dates, faults and notes. Proposals include experiment title, aim, optional experiment link, setting, places, conditions, quantities, dates and messages. A person may appear without an account. A verified email can link a single eligible unlinked borrower contact; conflicting ownership is not reassigned automatically.
- **Telemetry:** when enabled, Databricks supplies device identifiers, firmware, health, measurement counts, last-seen times, operator identifiers, discovered names, source references and coordinates. These can identify people through custody or other records. A disabled collector makes no new source requests; saved history can remain.
- **Lab Seeds:** collection membership, genotype names/aliases, lot and packet codes, provenance, trial/year/site/plot references, storage places, balances, units, agreement summaries and document links, commands and actor-linked history support collection work. Members’ downloads include only their own structural action references. Approved offline erasure pseudonymises actor links while preserving seed identities, relationships and amounts. Identifying protected identifiers or personal text without a safe reviewed redaction path require manual rights review. Additional seed workflows use this same notice when available. Seed facts and free text can identify researchers, collaborators or institutions; do not add unnecessary personal details or special-category data.
- **Audit and agreement evidence:** actor links, before/after changes, timestamps, reasons and terms acceptance (account identifier, version and server time) record what happened. Account closure and erasure requests contain notes, decisions, reasons and review dates. Append-only history does not exempt personal information from data rights.
- **Communications:** messages to JII, notification preferences, recipient references, request/proposal updates and delivery results support the service. Request channel messages omit borrower names, emails, free-text notes and precise locations. Proposal email can include a title. The weekly Monday UTC administrator digest includes borrower names, including contacts without accounts, equipment, overdue dates and custody details. It goes to configured administrator recipients; it is not a marketing subscription.
- **Security and usage:** the app and its hosting/security providers process request metadata, IP addresses, browser information and error/security events to operate and protect the service. Authentication rate limiting stores a hash of the normalised client-IP/endpoint key, a counter and expiry, shared across app tasks. Windows normally last sixty seconds; accepted requests prune bounded batches whose expiry is over one day old. These hashes are pseudonymous security data, not anonymous statistics. AWS WAF evaluates requests for abuse and request sampling remains disabled. When the separately configured WAF logging is enabled, COUNT/BLOCK events (including counted rule matches whose final action is ALLOW) are kept in a us-east-1 CloudWatch log group for fourteen days; plain ALLOW traffic is dropped. Query strings and Cookie, Authorization and Referer headers are redacted at their structured fields. This is not a field allowlist: URI paths, which may contain Equipment identifiers, client IP, country, user agent, other unredacted headers/metadata and ruleMatchDetails remain. Matched data can include body fragments, such as CSV content, and transformed copies of values from otherwise redacted fields. WAF cannot redact the request body. AWS-managed CloudWatch encryption applies; existing account administrators and the reserved CI plan role can read those logs, while app/runtime and deploy roles gain no new read access. Live whole-event redaction acceptance is separate from the configuration change. Optional analytics uses only consented, allowlisted events as described in the [cookie notice](/legal/cookies).

We do not collect birth dates merely because the general openJII policy lists them. Provide only what is needed for access and the task. Do not submit passwords, session tokens, special-category information or unnecessary information about others. JII removes special-category data when it becomes aware of it, following openJII's terms. Institutions supplying other people's details must ensure lawful disclosure; JII provides the rights and notice route for those people as well.

## Purposes and lawful bases

We adopt openJII's choices and apply their closest service analogue:

| Purpose | Application here | Basis adopted from openJII |
| --- | --- | --- |
| Provide and maintain the service | Accounts, equipment requests, custody, proposal/seed features, transactional notifications and terms evidence | Contract, Article 6(1)(b), for the person's service agreement. Where institutional participants are not themselves parties, JII's legitimate interest in providing and operating the service, Article 6(1)(f), follows the terms' service-operation rule. |
| Secure the service and prevent abuse | Authentication, membership decisions, WAF/security metadata, audit evidence, instrument maintenance and locating equipment | Legitimate interests, Article 6(1)(f). A legal obligation, Article 6(1)(c), applies when an applicable obligation actually requires processing. |
| Handle rights and legal requests | Verify identity, locate records, correct, restrict, erase and respond; retain necessary decision evidence | Compliance with applicable data-protection obligations, Article 6(1)(c). Necessary dispute/security evidence follows openJII's legitimate-interest retention rule. |
| Optional analytics | Measure usage and improve features through configured PostHog events | Consent, Article 6(1)(a). No analytics before opt-in; withdrawal stops future capture. |

Terms acceptance is not consent to optional analytics or to every processing activity. Equipment/Lab does not use marketing or personalized advertising merely because the general policy describes them. Telemetry is used for equipment operation, not staff-performance scoring. A changed purpose requires review and notice.

## Access, providers and transfers

Approved Equipment members can see shared directory, contact, location, request and custody records. Proposals and their conversations are limited to their requester and administrators. Seeds access is separately scoped to an authorised organisation/collection; being an Equipment administrator does not bypass that boundary. Operators have access needed to maintain the service and handle reviewed cases.

The [provider inventory](/legal/subprocessors) names AWS, Databricks, GitHub, Blacksmith, openJII, Slack, Discord and optional PostHog and describes actual flows. Email and channel recipients can retain their copies. JII applies openJII's provider rules: necessary processor agreements, purpose-limited access and appropriate safeguards for international transfers, including EU Standard Contractual Clauses where required, transfer-risk assessment and supplementary measures. EU database hosting does not imply EEA-only processing. The inventory distinguishes these adopted requirements from evidence of a particular provider contract.

## Retention

Following openJII, JII retains personal information **as long as needed** to provide the service or for legitimate purposes such as disputes, safety, security or compliance. The purpose, nature, sensitivity, risk and applicable obligations determine the period. The service owner applies this rule to each category; there is no invented universal two-year or ninety-day personal-record lifetime.

Accounts and borrower contacts remain only while needed for service/access, unresolved obligations or justified retention. Requests, custody, seed history, terms evidence and audit links retain necessary structural facts; identifying details remain subject to reviewed correction, restriction or erasure. Research provenance is not a blanket reason to retain personal details indefinitely. Pseudonymisation preserves some links and is not anonymity.

Existing technical limits continue: expired sessions/verification rows are cleaned daily; abandoned proposal drafts are reminded after sixty days without edits and removed after ninety; terminal notification outbox rows use the configured period, normally ninety days. Logs and backups follow configured recovery/security periods (normally thirty days for app/database logs and automated backups). These operational settings implement particular purposes; they are not statutory periods or guarantees that external copies expire with a database row. No age limit for every possible snapshot or external analytics dataset is implied.

JII records specific retention/deletion decisions and review dates where the general necessity rule needs casework. Active custody may justify retaining particular evidence while arranging return; it does not suspend every data right. Rights decisions and any temporary reviewed export are kept only for the response, required evidence or a recorded continuing need. A restore must reapply completed deletions and restrictions before access reopens. The processing record and operator runbooks describe implementation and external-provider actions.

## Your rights

Email [openjii@jii.org](mailto:openjii@jii.org) to request access, correction, erasure, restriction, objection or portability where applicable, or to withdraw consent. Include enough context to locate your records; JII verifies identity proportionately and protects other people. An account, membership or terms acceptance is not required. JII responds without undue delay, normally within one month, and explains any permitted extension or refusal.

[Your account and data](/account) provides a subject-linked download and separate closure/erasure requests before terms acceptance or membership approval. The download is not a full search of every shared note or external service: reviewed casework can locate indirect, shared and non-account records. Closing an account stops sign-in; erasure is a separate reviewed operation that can pseudonymise retained links and remove matched personal fields. External copies and upstream openJII records require their respective processes.

You can complain directly to a competent supervisory authority, including the [Autoriteit Persoonsgegevens](https://www.autoriteitpersoonsgegevens.nl/en). Contacting JII first is welcome but is not a prerequisite under GDPR Article 77. This preserves the statutory right while adopting openJII's contact and rights process.

JII does not make solely automated decisions with legal or similarly significant effects. Access rules are automatic controls; administrators decide applications and equipment workflows. The service is not directed to children; the safeguards for under-sixteens in openJII's terms apply where relevant.

## Changes and contact

JII posts an updated version and gives email and/or prominent service notice of material changes before they take effect, following openJII's policy. The current terms version requires a fresh acceptance. For privacy questions, requests and applicable transfer safeguards, contact [openjii@jii.org](mailto:openjii@jii.org).
