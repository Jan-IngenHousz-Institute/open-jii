# Whole-trial sowing lists

Open a trial and choose **Import sowing list**. Choose one sowing date (UTC), upload a comma-separated CSV, and choose **Preview list**. Preview writes nothing and never reserves seed. Confirm only when every row is ready. **Confirm all sowings** records the entire list and all withdrawals in one transaction; a failure on any row leaves no plots, sowings, movements, events or receipt from that import.

A file contains 1–200 data records and is at most 200 KB. Larger files are rejected before confirmation. The 200-row bound matches the existing atomic draft-confirmation workflow. Files with errors are never partially imported. Export spreadsheets to CSV, storing plot identifiers and replicates as text before export: a CSV cannot restore leading zeros already removed by a spreadsheet.

```csv
plot_identifier,replicate,lot_code,amount,packet_code
001,01,L-000001,5,P-000001
002,01,L-000002,0.125,
```

Required headers are `plot_identifier`, `replicate`, `lot_code` and `amount`; `packet_code` is optional. Headers must appear once; their order may vary. Quoted commas, quoted newlines, UTF-8 BOM and CRLF are supported. Plot identifiers and replicates retain their exact text, including whitespace, case and leading zeros. Lot and packet codes and amounts have surrounding whitespace removed. A plot identifier may occur only once per list, matching the permanent per-trial plot key.

Amounts use the selected packet's permanent unit: positive whole seeds, or positive grams with up to three decimal places. No floating-point arithmetic is used. Without `packet_code`, a lot must have exactly one packet. With it, the code must identify a packet of that lot in the authorized collection. The importer never chooses between packets or spreads an amount across them. Ambiguous lots need an explicit packet code or the individual draft flow. Unknown stock must be established first. Stock checks include the cumulative demand of every earlier row for the same packet.

Existing drafts are not overwritten. An active confirmed sowing blocks import for its plot; cancel it through the ordinary sowing workflow before recording a new sowing. An existing permanent plot must have the exact saved replicate. The final confirmation repeats every scope, plot and stock check under the domain lock, because a ready preview can become stale.

## Re-upload and recovery

Successful content is remembered permanently for its trial and UTC date. Re-uploading or confirming the same rows again reuses the original immutable receipt, including after a cancellation or a lost response. Row order, CSV quoting and header order do not change its identity. Plot/replicate text, lot/packet selection, amount text and date are part of the identity. Changing the date denotes a different intended sowing. Another authorized member sees that the list was already imported and cannot withdraw it again. Intentional resowing uses a changed list/date and retains all earlier confirmations and cancellations.

The server derives a SHA-256 content digest and its collection-scoped receipt UUID. The complete digest is included in the canonical command payload hash. Input never accepts actor, organization or collection identifiers. No uploaded file or raw CSV is persisted; the existing command receipt retains only the payload hash and structural result ids. Browser previews expose row content, resolved packet codes, units and safe errors, never internal tenancy, actor or receipt fields.

Both draft confirmation and CSV confirmation use `applySeedSowings` inside one `seedWrite` and one `runSeedCommand`. The shared effect uses the existing stock primitive and emits the unchanged `sowing_confirmed` event payload. It never authorizes, opens a transaction or inserts a nested receipt. No schema migration or second withdrawal path is introduced.
