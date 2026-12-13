# Glossary Map

openJII Lab has two product sections, Equipment and Seeds, plus the contexts that admit people, protect their data, notify them and observe instruments.

## Contexts

- [Equipment](./src/modules/equipment/GLOSSARY.md): units, kits, custody, reservations, requests and proposals
- [Seeds](./src/modules/seeds/GLOSSARY.md): genotypes, lots, packets, places, stock, trials, harvests and crosses
- [Identity](./src/modules/identity/GLOSSARY.md): sign-in, accounts, access status, roles and terms
- [Privacy](./src/modules/privacy/GLOSSARY.md): privacy requests, erasure, account closure and retention
- [Notifications](./src/modules/notifications/GLOSSARY.md): outbox, channels, preferences and digests
- [Telemetry](./src/modules/telemetry/GLOSSARY.md): fleet measurements, discoveries and sync
- [Analytics](./src/modules/analytics/GLOSSARY.md): consent and product events

## Relationships

- **Identity → every context**: every change names an Actor. Equipment register use requires an approved Member who accepted current terms. With OPEN_ACCESS enabled, a verified openJII identity may work on its own proposals after terms acceptance without register approval. Administration also needs live JII organisation membership on openJII. Seeds in organisation mode relies on live openJII organisation membership instead of approval. Account rights stay available before approval or terms acceptance.
- **Equipment ↔ Seeds**: none. A Seeds Place is not an Equipment Location, a Seeds Code is not an Equipment Tag, and a Stock unit is not an Equipment Unit.
- **Telemetry → Equipment**: measurements mark units active, raise and resolve openJII Faults, and propose kit membership; Equipment decides custody, status and kits.
- **Equipment → Notifications**: request and proposal changes queue messages in the same transaction.
- **Seeds → Identity**: Seed access in organisation mode needs live openJII organisation membership of the signed-in account.
- **Privacy → Equipment, Seeds, Identity**: privacy requests read and redact personal data held by each context.
