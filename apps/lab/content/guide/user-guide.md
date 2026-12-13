---
title: "User guide"
version: "2026-11-26"
last_updated: "2026-11-26"
---

openJII Lab has two sections. **Equipment** is where researchers borrow and return the Jan IngenHousz Institute's field instruments, and see which ones are sending data to openJII. **Seeds** keeps the seed collection's genotypes, lots and packets. Instrument labels open https://lab.openjii.org. Labels printed with the old `equipment.openjii.org` address, or the earlier trial address, no longer open from a phone camera; reprint them from [Labels](/labels). The [Scan](/scan) page still reads the `equipment.openjii.org` form.

The register is for approved JII and partner researchers. It is shared: members can see people, locations and custody history, so enter only information needed for equipment work. Keep passwords, sensitive research data and private personal details out of notes.

Lab has three kinds of signed-in user:

- **Signed in without approval.** When JII has opened proposals, an openJII account can propose deployments straight away. You see your own proposals, the replies of the JII staff who handle them, with their names, and the tag, type, status and dates of equipment lent to you. You do not see the register, other people or custody locations. A GitHub account without approval can only request access.
- **Approved member.** Register, people and projects, custody history and custody workflows.
- **Administrator.** An approved member with the administrator role who is a current member of the JII organisation on openJII. Administrators review proposals and manage access and the register.

Before requesting access, read [how borrowing works](/how-it-works). The [contact page](/contact) has the current service address for loan, account and privacy questions.

## Sign in and find an instrument

When offered on [Sign in](/login), choose Continue with openJII to use the openJII session you already have. If you are not signed in there, sign in at openJII and return to the Lab page you asked for. A new JII organisation member is preapproved; others can request register access. GitHub is the fallback for Lab accounts already created with GitHub. Keep using your original method: matching emails do not move or link accounts. The current deployment can offer GitHub alone until openJII sign-in is enabled.

Equipment checks an openJII-backed session on the next request after five minutes. Signing out of openJII, revoking that session or changing openJII user ends Equipment's session at the next check. During an openJII outage, existing sessions can continue for up to 60 minutes after the last good check; new openJII sign-ins cannot. Signing out of Equipment leaves you signed in to openJII. If you return through an old sign-in link, choose Continue again.

Choose an available provider. Accept the current terms when asked after signing in. New identities then usually reach Request access before the register. When proposals are open, an openJII account also sees My deployment proposals there and can propose without requesting access. Enter your name, organisation and reason, read the [Terms of Service](/legal/terms), then submit once. An administrator reviews the request. After approval, sign in again. You can still use [Your account and data](/account) before approval or terms acceptance. Declined or removed accounts need an administrator to reconsider the saved decision. A matching email under a different provider does not link accounts. Use your original sign-in method. If sign-in fails, contact the service owner through `openjii@jii.org`.

Open [Assets](/assets) to search by tag or serial and filter by type, status, holder, project or location. Select a tag to open identity, custody, expected return, faults and timeline. All displayed times are UTC. The lifecycle status, recent measurement activity and attention badges describe different things. A recent measurement does not mean a unit is available to borrow.

## Register genotypes and lots in Seeds

Seeds appears beside Equipment for every approved Lab account that has accepted the current terms. The same approval opens both sections. Lab administrators manage the collection's settings, such as observation types and stock thresholds. If the operator closes Seeds, its pages and server calls refuse access while the saved records remain.

Open Seeds to see genotypes and lots. Choose **New genotype**, enter its name and optionally aliases (one per line) and a source reference. Its permanent code opens a page listing that genotype's lots across trials and years.

Choose **Register lot** from the collection, or **New lot** from a genotype. Select the genotype, or leave it **Unassigned** while unknown. Record whatever is known about the origin trial, year, site, plot and replicate. Leave unknown fields empty. Plot and replicate are text: leading zeros and spaces are preserved. An optional agreement summary and document link stay with the lot.

Choose **grams** or **seeds** for the packet's stock unit. Each new lot creates one packet; its unit and codes are permanent. New stock is **Unknown**, not zero, until an amount is recorded through a stock workflow. Registration does not invent opening stock or a storage place. The lot page shows its origin, agreement and packet, and links back to its genotype. If a save response is lost, retrying the same submission records it once.

Seed records are private to their owning collection. Do not enter people's names, contact details, credentials or other personal information in seed names, aliases, origins or agreements.


## Assign a genotype to cross offspring

A cross creates an offspring lot with **Genotype unassigned**. Open that lot and choose **Assign genotype**. Choose an existing genotype from the same collection, or switch **Genotype source** to **Register a new genotype** and enter a name, optional aliases and source reference. Saving a new genotype also assigns it to this lot in the same operation.

The assignment is permanent. After saving, the lot links to its genotype and its history shows **Genotype assigned**, the time in UTC and the member's display name. If a response is lost, retry with the same values to recover the saved result. Refresh the lot if another member assigned it first. The action is available only for unassigned cross offspring, not for other lots or lots that already have a genotype. It does not change packet stock or parent relationships.

## Link trial measurements to seed lots

On a Seeds trial, choose **Download metadata**. The default **Minimal public** sheet includes only `plot_id`, `lot_code` and `sowing_state`. **Genotype, origin and date** adds optional provenance; **Full fields · private experiment** selects all allowed fields, including trial code and replicate. You can deselect optional fields. Check the experiment's visibility in openJII yourself: Lab does not verify its privacy or your manage permission. Notes, agreements and user details never go into the sheet.

The Excel workbook uses one worksheet, `Metadata`, with headers in row 1. Every value is a text cell, preserving a plot such as `001`, exact letter case and spaces. Formula-looking identifiers are literal strings too. Upload the `.xlsx` file directly rather than pasting or converting it to CSV.

A plot with exactly one confirmed sowing gets one row; a later cancellation is shown as `sowing_state=cancelled`. Plots without confirmed sowings are omitted. A plot cancelled and re-sown has more than one confirmed sowing in its history and is excluded, even if both use the same lot: openJII cannot tell which readings belong to which lot. The picker lists excluded plot identifiers and reasons; you can download the remaining rows. Choosing a particular sowing for a reused plot is a later feature.

In the experiment's **Data** tab, upload metadata, set `plot_id` as the identifier and choose the question whose recorded answer is the plot identifier. You need manage permission. Matching is exact, including case and spaces: readings with a matching answer show the lot fields; unmatched readings stay empty. Uploaded data tables do not receive these columns.

A later sheet replaces matching fields, but omitted fields and omitted plot mappings can keep older uploaded values. Review or remove the old metadata in openJII before relying on a smaller or corrected upload. Exporting fewer fields is not a way to erase an earlier upload.

The trial's **Metadata downloads** lists prepared time in UTC, author and selected field keys. It records file preparation, not confirmed browser delivery. Workbooks are not stored. A fresh download uses current facts and creates a new receipt; retrying an already-prepared request asks you to start a new download. Large trials are bounded to 5,000 plots and a 2 MB text budget; split the trial or request operator help if it exceeds those limits.

## Propose a deployment

Open [Proposals](/proposals) and choose New proposal. Each person can submit or resubmit at most five proposals and send at most 30 proposal messages in any 24 hours. If you propose without register approval, describe your project in free text; the team links it to a register project when it approves the proposal. A product page's Propose a deployment button opens the same wizard with that instrument selected. MiniPAR starts as Something else: MiniPAR until it has a catalogue type.

1. Give the experiment a title and one-line aim, choose its setting and collection/return dates, and optionally link an openjii.org experiment. Dates cover whole UTC days, including return day.
2. Add each site, its place in words, plots and continuously measured plots, or the number of people taking spot measurements. Do not put other people's names or precise coordinates in free text.
3. Answer the conditions for each site. Labs skip conditions; growth chambers ask about internet. Field and greenhouse sites ask about mains, internet, mobile coverage, exposure and shade.
4. Choose the measurements. The suggested kit shows a quantity and reason for every item. Changes to a suggestion and extra items need your reason. Team-added lines are read-only and keep their team note through revisions.
5. Review and submit. Drafts save as you edit. An unchanged draft is deleted after 90 days. The worker queues a reminder after 60 days when email updates and the email channel are enabled. Opening a draft does not reset its age; editing it does. Submitted proposals are retained separately.

Only you and administrators can open your proposal. Follow its status in Proposals. If the team asks for changes, edit and submit again. Recomputed suggestions use today's rules; the review shows what changed. A site with team-added lines must be changed through the conversation.

An approval can change quantities. Each changed line has a team note, and the decision stands without another confirmation from you. Each approved tracked line becomes an ordinary request. Ambits travel within an Ambyte kit without a separate request; consumables are quantities the team ticks off at handover. Use the conversation to ask about a change or an extension. An extension request does not change custody dates until the team approves it.

Before checkout, Cancel proposal cancels outstanding requests and reservations. After checkout, Cancel the rest stops undelivered demand and keeps active custody. The team still records returns. Closure follows completed handovers and returns, with lost units recorded separately.

## Review proposals and prepare a kit

Administrators open Requests, then the Proposals tab in Board or Table. Open a submitted proposal, link each site to a location or create one, and check its lines. Set approved quantities and leave a note for each change. Named units are optional; leaving them empty lets the team choose at handover. Capacity is a warning. A shortage needs an explicit acknowledgement, including when using Add line to add a supplemental item.

Approve creates the ordinary requests together. Ask for changes or Decline sends the reason to the researcher. Add line requires a note and a proposal site; after approval a tracked item also creates its own approved request. A consumable creates no asset or request.

Attach tagged batteries, routers, solar panels and other compatible accessories through the Ambyte's Attach action before checkout. Only a Gateway accepts Kit child units. An accessory fulfils its own approved request from the same proposal and site, within its remaining quantity. Named reservations are assigned first. Existing compatible custody keeps its request; an unlinked active accessory needs matching approved demand, otherwise return it first or add a proposal line. Check the physical selection before allocating the kit. Attaching or registering a new solar panel into a kit already checked out starts inherited custody without a recorded connector measurement and warns; measure its polarity before handing it out.

The team records returns. Damaged requires a description, opens a fault and leaves the returned unit in maintenance. A lost included child stays recorded as lost rather than appearing returned. The proposal shows custody, delivery, overdue units and the conversation. Administrators check all unit conflicts before extending active custody.

## Edit kit rules

Administrators open [Kit rules](/admin/kit-rules) for parameters, rule rows and consumables. Edit the settings, condition, quantity basis, quantity, researcher-facing reason and active choice. Counting roles are fixed. Default continuous-kit guards are also fixed; custom rules can edit theirs. Submitted suggestions keep their saved quantities and reasons.

A type mapping shows its current kit role and requires acknowledgement. Ambyte mappings set Gateway; Ambit, router and default accessory mappings set Kit child. Standalone and custom rules leave the role unchanged. Mapping clears a catalogue-clash notice. Review the Active choice separately when resolving an inactive rule.

An active rule's role requirement cannot conflict with another active mapping or a change on Types. The error names the rule to remap or disable first. Re-enabling checks the type's current role too. Existing custody and attached children can also prevent a role change. Reload settings after another administrator changes them. Every saved change is audited.

Consumables have a name, key and active choice, with no tagged units. Disable or remap active rules using a consumable before deactivating it.

## Make a direct request and track delivery

1. Open [Requests](/requests) and choose Request instruments.
2. Choose the requester, instrument type, quantity, destination and start/end. Add a project if needed. Check UTC dates before saving.
3. The request starts in Requested. An authorised operator approves or declines it. Approval plans capacity but does not check out a unit or guarantee a particular serial number.
4. Follow it in Board or Table. Requested and Approved narrow the view; All includes closed requests. Filters stay in the URL.
5. A partial delivery stays Approved and shows delivered and remaining quantities. Fulfilled means the requested quantity has been checked out at least once. The borrower must still return it.

Cancel request closes the remaining quantity. It does not return units already checked out. Contact the operator if dates, quantities or the named person are wrong. Do not create a duplicate request just to hide the first one.

## Collect equipment using its label

Scan the printed QR label with your phone or open [Scan](/scan). Choose Start camera if your browser supports QR detection. If camera scanning is unavailable, enter the printed tag, such as `AMB-0001`, and choose Open instrument. Opening a label does not check out the unit.

On the unit page, choose Allocate. Confirm the holder, location, project, expected return and purpose. For an Ambyte kit, check Include attached units against the units physically handed over. For each solar panel, measure the connector and choose **Measured: correct polarity** or **Measured: reversed polarity**. The check records you and the checkout time in history and applies only to this loan. An unchecked panel shows a warning but does not block checkout. A reversed panel goes into maintenance with the connector reason and is left out of the handout; any existing reservation stays planned, so cancel or reassign it. Submit once, read any saved warnings and verify the resulting holder and timeline. A conflict rejects the whole selection, so refresh and resolve it before retrying.

A quantity request is fulfilled by checking out selected units through its Fulfil action. Attached kit children keep the request link but do not count as extra requested units. Returning and checking out the same root again does not increase its delivered quantity.

## Reserve a particular unit

Use Reserve this unit on its page for future custody. Reservations name individual units; they do not automatically reserve a changing kit. Reserve attached children separately when needed.

Upcoming reservations on Requests lists planned custody. On the unit page or Requests, Check out now opens the Allocate dialog to review attached units and panel checks before converting the planned reservation into actual custody. Saved custody details, purpose and notes are retained. Early checkout keeps the planned end and checks the expanded period for conflicts. Cancel a planned reservation on the unit page if it is no longer needed. A reservation alone does not deliver a quantity request.

## Return, move and report a fault

Choose Return on the unit page or select active units under [Allocations](/allocations) and choose Return selected. Confirm return location, condition and whether attached units are included. Good restores ordinary availability; maintenance records the need for work. Add an issue description if needed and verify that active custody ended.

Automatically included kit children without active custody are skipped on return. An explicitly selected inactive unit rejects the whole command. Return a unit before an administrator retires it.

Choose Report error on the unit page, enter an issue code, describe what is wrong and choose info, warning or fault. A fault report is separate from Return. Use Resolve with a resolution when work is complete. A newer source observation can clear its own telemetry fault; it does not resolve a manual fault for you.

Use Move to record a new destination, Maintenance to record work, Mark lost or Found when needed, and Add note for useful equipment context. Lost/found retains the maintenance state that applied before loss. Review the timeline after a change. If you made a mistake, ask the operator to record a correction rather than trying to erase history.

## Measurements and discoveries

When telemetry is enabled, the dashboard and unit history show Measurements, last seen, firmware and observed health. These are warehouse observations and may lag physical use. Unknown instruments appear in [Discoveries](/unregistered) for explicit registration. A discovery does not establish JII ownership or current custody.

When telemetry is disabled, the app says measurements and discovery are unavailable and keeps earlier history. Unavailable is not a zero measurement count. An administrator can inspect sync outcomes; a green health check does not prove a successful sync.

## Email updates

On Requests, Email me when my equipment requests change controls your own request and proposal updates. It does not mute new-request alerts you receive as an administrator. Delivery requires a verified app account and an enabled/configured channel. The service may have notifications disabled. A provider's acceptance of an email is not proof it reached your mailbox.

Proposal notifications contain a reference, status, dates and an authenticated link. Proposal titles may appear in email to verified recipients. Slack and Discord omit titles, site names and free text. Researchers receive email; administrators receive configured chat and email alerts for researcher actions. Overdue proposal equipment produces one notice per proposal each UTC day until resolved. Approval sends one proposal notice instead of created/approved notices for each line. Later request-delivery notices still apply. Direct request notices retain their equipment type and quantity.

## Download, correct or delete personal data

Open [Your account and data](/account) to Download my data, Request account closure or Request account deletion. These controls are available to authenticated identities even before register approval or terms acceptance. The download covers safely linked records, your proposal answers, sites, lines and authored messages. Other authors' thread bodies and team notes are omitted; their role, time and message type remain. Ask for the full thread through the privacy contact. Shared notes and other people's details may be omitted, so ask the privacy owner for a complete rights response when needed.

Closure and erasure are separate requests. An independent administrator reviews each case. Outstanding custody can block closure or reviewed erasure execution, but it does not prevent access, correction, restriction or a human erasure decision. Return equipment through the normal workflow and contact the service owner if the case needs review. Closure ends sign-in and retains justified history. Erasure needs a separate approved owner operation; it is not instant deletion from every system or backup.

The [Privacy notice](/legal/privacy) gives the purposes, rights contact and purpose-based retention. Contact `openjii@jii.org` even if someone else entered your details and you have no account, or if you need correction, restriction, objection or help after closure. Do not send passwords or identity documents unless the privacy owner explains why more evidence is needed. You may complain directly to the Autoriteit Persoonsgegevens.

## Analytics choice and legal pages

Optional website analytics is available only when the service owner configures the separate PostHog project. When a banner appears, accept or decline. Declining does not stop borrowing workflows. No analytics SDK, requests or PostHog storage run before consent. Cookie settings in the footer/sidebar/cookie notice reopens the choice; withdrawal stops future capture and clears memory identifiers. Signed-in analytics uses the internal account ID only. Session replay is disabled. If analytics is unconfigured, the banner and settings control are absent.

Read the [Terms](/legal/terms), [Privacy notice](/legal/privacy), [Cookie notice](/legal/cookies), [supplier list](/legal/subprocessors) and [security reporting page](/legal/responsible-disclosure). The service owner adopted them from openJII's policies on 13 November 2026, and the terms and privacy notice were updated for open proposals on 26 November 2026. Accepting terms records the contract version and time, and a new version asks you to accept again; it is separate from analytics consent. Ask the service owner if the deployed UI differs from this guide.

## Watch the local walkthrough

This silent recording uses synthetic accounts, instruments and locations in a
local production build. The green label labels all telemetry as simulated.
Live telemetry sync is disabled. It shows the real request, approval and custody
screens; it does not prove production sign-in or live measurement delivery.

Watch the [MP4 walkthrough](/media/walkthrough/equipment-local-walkthrough.mp4)
or [WebM walkthrough](/media/walkthrough/equipment-local-walkthrough.webm).
The [WebVTT chapter file](/media/walkthrough/chapters.vtt) gives the same chapter
boundaries as the list below. Both formats show only the app viewport, with no
audio or third-party video service.

### Walkthrough chapters

<!-- walkthrough-chapters:start -->
- 00:00 Browse and find an asset.
- 00:16 Request an instrument.
- 00:32 Administrator approval.
- 00:48 Collect and record custody.
- 01:04 Return the instrument.
- 01:20 Admin sync and discovered equipment.
- 01:36 Account and privacy controls.
<!-- walkthrough-chapters:end -->

A signed-in production walkthrough is a separate human follow-up. The sandbox
has been retired. An owner must approve the account, recording scope and every
frame before a production recording is published. Keep credentials, real member
details and unrelated personal data outside the recorded viewport.

## Seed observations

If Seeds is available for your account, open a lot's
Observations panel. Choose an observation type, enter the date and method, and
record the result. Germination is provided with tested and germinated seed counts;
the rate is calculated as a percentage. Tested count must be positive and the
number germinated cannot exceed it.

Recording a test does not remove seed from stock. Record seed used for testing as
a separate withdrawal.

Collection managers can open Observation types under Seeds collection settings to define a name and a
text, number, boolean or date value. Numeric types can have a unit and an inclusive
minimum and maximum. Save an edit as a new version. Earlier observations keep
the name, unit, value type and range used when they were recorded.

Use Correct observation to add a replacement with a reason. The original result,
method and author remain visible. Corrections use the original definition version.

Numeric lot filters use the latest observation that has not been corrected, by
observed date and then recording order. A change of unit or value type starts a
separate filter group. Values are not converted between units; an older matching
result does not replace a newer result in another unit.

### Observations on a sown plot

Open the trial under **Seeds → Trials**. On a confirmed sowing, choose
**Observations for plot … sown …** to open its observation form and history.
Choose a type, enter the date and method, and record the value or germination
counts. A draft must be confirmed before observations can be recorded.

A cancelled sowing keeps its observations and accepts new ones. **Sowing
cancelled** appears beside its history. If the plot is sown again, the new sowing
has separate observations, even when its plot label is unchanged. Check the
sowing date before recording. Corrections retain the original value and
definition and require a reason, as on a lot.

Sowing observations do not change stock and do not contribute to the lot list's
numeric observation filter. Withdraw seed used for a test separately.


## Seed packet labels

In Seeds, use **Queue all packet labels** on a lot, **Queue genotype labels** on a genotype, or **Queue imported packet labels** after a successful import. Each packet keeps its permanent code when reprinted. Open **Labels** to check the QR, lot, packet, genotype and origin plot. The tab's queue holds up to 250 packets; oversized selections are refused together. Reloading or changing accounts clears it.

Choose **Download printable sheet**, open the downloaded HTML in a browser and print at actual size on A4, or save as PDF. Confirm printer and label stock before use. **Download scan list (CSV)** keeps the full scan URL and recorded text, including plot identifiers with leading zeros. The fixed-size paper label may shorten long text.

[Scan a seed label](/seeds/scan) with an optional camera or enter its printed `S` code or QR URL. Access and current terms are checked before opening the exact packet on its lot page. Instrument labels still open their instruments under the normal Equipment access checks. Scanning and printing do not move stock.
