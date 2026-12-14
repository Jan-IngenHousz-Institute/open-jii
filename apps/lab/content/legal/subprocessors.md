---
title: Suppliers and subprocessors
version: "2026-12-14"
legal_review_status: "Draft for service owner approval, 2026-12-14"
last_updated: 14 December 2026
description: openJII Lab providers under openJII's adopted processor and transfer rules.
---

## Adopted provider rules

Jan IngenHousz Institute, Bornsesteeg 48A, 6708 PE Wageningen, operates these services. Contact [openjii@jii.org](mailto:openjii@jii.org).

The service owner adopted [openJII's Privacy & Usage Policies](https://openjii.org/en-US/policies) and [Terms and Conditions](https://openjii.org/en-US/terms-and-conditions) on 13 November 2026. JII requires necessary processor agreements, limits providers to their tasks and applies appropriate international-transfer safeguards, including Standard Contractual Clauses, transfer-risk assessments and supplementary measures where required. These are the adopted requirements; listing a provider does not certify a particular signed agreement or verified transfer assessment. A provider may be a processor for one activity and a separate controller for another.

## openJII Lab inventory

| Provider/service | Actual role and information | Processing locations and arrangements |
| --- | --- | --- |
| Amazon Web Services | Hosts the app, Equipment/Seeds database, secrets, backups and operational logs. CloudFront handles traffic and WAF evaluates requests for abuse. SES delivers configured operational emails, including recipient addresses and minimised request data or an administrator overdue-custody digest containing borrower names and custody details. | App/database in eu-central-1, Frankfurt; global CloudFront/WAF processing. Support and onward processing can occur elsewhere. JII applies openJII's processor and transfer safeguards; operators maintain configuration and contract evidence. Email is optional. |
| Databricks | Read-only source of device status and measurement facts, including identifiers, operator references, discovered names and coordinates, which can be linked to custody. | Workspace/catalog arrangements determine actual locations and access. Lab stores normalised observations; upstream records have a separate retention/deletion path. Collection can be disabled. |
| GitHub | Selected sign-in provider: identifier, name, verified email and optional image; exchanged provider tokens can be stored in the account. Also private source repository and release/CI service. | US company. Identity and code/CI activities have distinct roles; JII applies the appropriate agreements and transfer safeguards to each. |
| Blacksmith | Build/release runners process private source, build material and short-lived workflow credentials. | Actual runner location, isolation, access and retention belong in JII's provider records. Not an equipment feature or research-data destination. |
| openJII identity service | When enabled, receives the one shared session-token cookie for sign-in, organisation verification and due session checks; returns verified profile/membership fields. The shared cookie reaches Lab's hostname even before activation, but Lab does not retain or log it. | JII's upstream identity service; adopted platform privacy rules apply. Separate Lab sessions and purpose-limited server requests remain in place. The current release selects GitHub only. |
| Slack | Configured channels receive minimised request/proposal reference, event, type/quantity/dates and authenticated link. No borrower names, emails, free-text notes, proposal titles or precise locations in these channel messages. | US provider; recipients can see the message independently of app access. Workspace/channel permissions and provider retention apply alongside JII's processor/transfer rules. Optional. |
| Discord | Receives the same minimised configured channel messages. | US provider. JII's relevant service agreement, recipients and transfer safeguards govern the enabled integration; channel copies have their own lifecycle. Optional. |
| PostHog Inc. | Feature checks and cookieless events before a choice or after a decline. With acceptance, page and action events, workflow counts, request IDs, filtered errors and masked Lab session recordings. PostHog may derive your approximate location from your IP address. Signed-in activity includes account ID and email. See the [cookie notice](/legal/cookies) for storage. | EU cloud at eu.i.posthog.com; US company. EU region is not a guarantee of EEA-only processing. JII applies adopted processor/transfer safeguards and records project retention/deletion settings before activation. |

Authorised Equipment members, proposal participants, collection members and administrators receive information according to the access rules in the [privacy notice](/legal/privacy). This does not make the register or seed collection public. Email/chat recipients retain their own copies; database cleanup cannot recall a sent message.

## Maintenance and rights

JII retains personal information only while needed for service or justified dispute, safety, security or legal purposes, following openJII's policy. Operators document actual provider roles, agreements, locations, safeguards and deletion routes in the processing record. Changes to a data flow require an updated notice. Ask [openjii@jii.org](mailto:openjii@jii.org) for applicable arrangements or to exercise rights. The [cookie notice](/legal/cookies) describes actual browser storage. Adoption does not claim an independent audit, certification or provider-contract examination.
