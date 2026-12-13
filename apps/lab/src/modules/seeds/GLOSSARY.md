# Seeds

The Lab section that keeps an organisation's seed collection: its genotypes, lots and packets, where they are stored, how much stock is left, and how lots are sown, harvested, crossed and observed in trials.

## Collection

**Collection**:
One organisation's set of seed records. Every seed record belongs to exactly one collection.
_Avoid_: Library, inventory, bank

**Genotype**:
A named genetic line, with aliases and an optional source reference.
_Avoid_: Variety, line, accession, strain

**Lot**:
Seed of one origin: one harvest, one cross offspring or one imported batch. It may have no genotype yet (unassigned).
_Avoid_: Seed lot (when a packet is meant), batch, sample

**Packet**:
A physical container holding part of a lot, with its own label, storage place and stock.
_Avoid_: Bag, envelope, lot

**Code**:
The permanent human identifier of a genotype (G-), lot (L-) or packet (P-), unique within the collection.
_Avoid_: Tag (a tag identifies an equipment unit), ID

**Origin**:
What is known about where a lot came from: trial, year, site, plot and replicate. Unknown parts stay empty.
_Avoid_: Provenance (as a field name), source

**Lot lifecycle**:
Whether a lot is active, quarantined or discarded.

## Storage and stock

**Place**:
A room, cabinet or box where packets are stored, nested room to cabinet to box.
_Avoid_: Location (a location belongs to Equipment), storage, shelf

**Stock**:
The amount left in a packet, or Unknown. Unknown is not zero.
_Avoid_: Quantity, balance (in prose), inventory

**Stock unit**:
Whether a packet's stock is counted in grams or in seeds. Fixed when the packet is created. Unrelated to an equipment Unit.
_Avoid_: Unit (on its own), measure

**Stock movement**:
One receipt, withdrawal or correction that changes a packet's stock. Corrections keep the original movement.
_Avoid_: Transaction, adjustment

**Lot stock**:
The total known stock of a lot's packets when they share one stock unit. It is unknown if any packet's stock is unknown or the packets mix stock units.

**Threshold**:
The amount at or below which a lot counts as low: the lot's own threshold if set, otherwise the collection default for its stock unit.

**Low stock**:
A lot whose lot stock is above zero and at or below its threshold.

**Used up**:
A lot whose lot stock is known to be zero.
_Avoid_: Empty, out of stock

## Trials

**Trial**:
A field or greenhouse experiment with a code, season and site, made of plots.
_Avoid_: Experiment (an experiment lives in openJII), study

**Plot**:
One identified position within a trial, with its replicate.
_Avoid_: Bed, cell, position

**Sowing**:
Putting seed from a packet into a plot, which withdraws stock when confirmed.
_Avoid_: Planting

**Sowing list**:
A planned set of sowings for a trial, prepared and confirmed as a whole.

**Harvest**:
A new lot taken from a sowing.

**Cross**:
A new offspring lot bred from a maternal and a paternal lot. Its genotype starts unassigned.
_Avoid_: Hybrid, pollination

**Parent**:
A lot an offspring lot came from, in the role sown, maternal or paternal.

**Observation**:
A recorded value of an observation type on a lot or on a confirmed sowing, such as germination. A re-sown plot keeps a separate observation history per sowing.
_Avoid_: Measurement (measurements come from instruments), reading

**Observation type**:
A versioned definition of what is observed and its value kind.

## Exchange

**Label**:
A printed code for a packet, scanned to open that packet. Plot identifiers are not labels.
_Avoid_: Sticker, tag

**Label code**:
The permanent scannable code printed on a packet's label, distinct from the packet's code.

**Metadata sheet**:
A workbook of plot and lot fields prepared for an openJII experiment, recorded as a receipt and never stored.
_Avoid_: Export (for this sheet), metadata file

**Import**:
Registering many genotypes, lots and packets from one file in one operation.

**History**:
The append-only timeline of seed events in a collection.

**Seed access**:
Whether an account may use Seeds for a collection, granted by the Seeds release setting and, in organisation mode, live organisation membership.
_Avoid_: Seeds pilot (for the access decision itself), seeds gate
