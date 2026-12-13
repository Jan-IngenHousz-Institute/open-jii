# Privacy

How the Lab honours people's rights over their personal data: downloading it, closing an account, erasing or redacting it, and deciding what is retained and why.

## Language

**Personal data export**:
The automated, scoped JSON copy of the signed-in account's own records, generated on request and never stored. It is not a complete rights response; shared or unlinked records go through reviewed access.
_Avoid_: Data dump, backup, full access response

**Reviewed access**:
An administrator's manual, verified response to an access request covering what the automated export leaves out.

**Privacy request**:
A person's request to close their account or to have their data erased, reviewed by an administrator.
_Avoid_: Ticket, deletion request (for closure)

**Account closure**:
Ending an account's sessions and sign-in for good while keeping custody and audit history.
_Avoid_: Deletion, deactivation, ban

**Erasure**:
Removing an account's personal data after an approved privacy request and pseudonymising its links in retained history, run only through the owner command. It does not claim anonymity.
_Avoid_: Anonymisation, deletion, purge, account closure

**Redaction**:
Replacing a person's identifying text in retained history while keeping the facts.
_Avoid_: Masking, scrubbing

**Retention**:
Keeping personal data past a request because a stated purpose still needs it, with a review date.
_Avoid_: Archive, hold

**Retention decision**:
An approved choice for one subject: erase an account, redact a person, or retain until a review date.

**Retention set**:
A reviewed batch of retention decisions, identified by its manifest and frozen in the database when first previewed. Executing it again changes nothing already applied.
_Avoid_: Job, batch (on its own)

**Manifest**:
The digest-identified list of retention decisions an owner executes, kept as an external version alongside the frozen database copy.
_Avoid_: Plan, script

**Owner command**:
The privileged command-line path, separate from the running app, that executes erasure and retention sets.
_Avoid_: Admin action, migration

**Non-account person**:
A Person record with no Lab account, whose data can be exported on a verified request.
_Avoid_: Guest, contact
