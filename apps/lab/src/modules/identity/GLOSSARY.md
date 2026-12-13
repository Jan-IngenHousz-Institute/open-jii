# Identity

Who may use openJII Lab and as what: how people sign in, how an account is admitted, and which role it holds.

## Language

**Lab**:
openJII Lab, the product, with an Equipment section and a Seeds section.
_Avoid_: Equipment (for the product), asset register, instrument tracking

**Account**:
A person's Lab sign-in record, created on first sign-in through one sign-in provider.
_Avoid_: User (in prose), profile, login

**Sign-in provider**:
The service that proves who is signing in: GitHub, or an existing openJII session.
_Avoid_: IdP, OAuth provider (openJII is not OAuth here)

**Account connection**:
An explicit, previewed link that lets a GitHub account also sign in with one openJII identity.
_Avoid_: Account linking, merge

**Member**:
An account whose access has been approved.
_Avoid_: User, operator (for the role)

**Access status**:
Whether an account's access is pending, approved, rejected or revoked.
_Avoid_: Admission state, membership state

**Access request**:
The single request an unapproved account may submit asking to be approved.
_Avoid_: Application, signup

**Preapproval**:
A rule that approves an account at creation only, such as a listed GitHub ID or openJII organisation membership.
_Avoid_: Allowlist (for the decision), auto-approval

**Role**:
What an account may do: user or admin.

**Administrator**:
An account with the admin role, managing references, imports, users, sync and privacy decisions. Administration works only while the account's own openJII session proves current JII organisation membership.
_Avoid_: Admin user, owner, superuser

**Terms acceptance**:
An account's recorded acceptance of the current terms, required before Equipment and Seeds while the terms requirement is on. Account rights stay available without it.

**Ban**:
An administrator's block on an account that ends its sessions.

**Actor**:
The account a change is attributed to in history, or a named system process.
_Avoid_: User, principal (in history)
