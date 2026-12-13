# Equipment

The Lab section where researchers borrow and return the institute's field instruments. It records which units exist, who holds them, what is planned and what researchers have asked for.

## Catalogue

**Instrument type**:
A kind of equipment the institute lends, such as Ambyte, MultispeQ, router or battery. It carries the fields recorded for each of its units and its kit role.
_Avoid_: Asset type, device type, model

**Unit**:
One physical, tagged item of an instrument type.
_Avoid_: Asset, device, item, instrument (when one specific item is meant)

**Instrument**:
Everyday word for equipment in general, as in "Research instrument loans". Use Unit for one specific item and Instrument type for the kind.

**Tag**:
The permanent human identifier printed on a unit's label. It is never reused, even after the unit is retired.
_Avoid_: Asset tag, code, ID

**Serial**:
The manufacturer or hardware identity of a unit (Wi-Fi MAC, eFuse MAC or Bluetooth address, depending on the type).
_Avoid_: Device ID, MAC (as a general term)

**Unit status**:
The saved lifecycle of a unit: available, allocated, deployed, maintenance, retired or lost. It is set by workflows, never derived from measurements.
_Avoid_: State, activity

**Retire**:
Permanently take a unit out of service while keeping its tag and history.
_Avoid_: Delete, archive

## Kits

**Kit**:
A unit whose type has the Gateway kit role, together with the child units attached to it, handed over and returned as one.
_Avoid_: Bundle, set

**Kit role**:
Whether an instrument type acts as a Gateway, a Kit child, or neither in a kit.

**Attach / Detach**:
Make a unit a child in a kit, or remove it again.
_Avoid_: Link, pair

**Kit rule**:
A rule that suggests proposal lines for a deployment from its site conditions and measurement plan. It does not describe a physical kit.
_Avoid_: Kit template, recipe

## Custody

**Custody**:
A period during which a person holds a unit for a project at a location, from checkout to return.
_Avoid_: Allocation, loan, assignment

**Checkout**:
Starting custody of one or more units.
_Avoid_: Allocate, lend, issue

**Return**:
Ending custody. Delivery already counted for a request stays counted.
_Avoid_: Check in, release

**Reservation**:
Planned custody of one named unit over a future window. A reservation alone does not fulfil a request.
_Avoid_: Booking, hold, planned allocation

**Borrower**:
The person who holds a unit in custody.
_Avoid_: User, member, owner

**Overdue**:
Custody that has passed its expected return without being returned.

**Loan days**:
The report of inclusive UTC calendar days of actual custody per project and instrument type. The name of the report only, not a domain object.

## Demand

**Request**:
A person's ask for a quantity of one instrument type over a date window and destination, decided by an operator and fulfilled through checkouts.
_Avoid_: Order, booking, loan request

**Delivered**:
The number of distinct units of the requested type ever checked out against a request. Kit children checked out with a unit do not add to that unit's request, but a kit child can fulfil its own request for its type.

**Fulfilled**:
A request whose quantity has been delivered. It says nothing about whether the units were returned.

**Capacity**:
The warning figure of units available for approved remaining quantity. It may be negative and guarantees nothing.

**Proposal**:
A researcher's plan for a deployment across one or more sites, reviewed by administrators. Approval creates the requests.
_Avoid_: Application, request (for the whole plan)

**Site**:
One place within a proposal where instruments will be deployed, linked to a location during review.

**Proposal line**:
One instrument type or consumable with a quantity for a site.

**Consumable**:
A proposal line item that is not tracked as a unit and creates no request.

## Reference data

**Person**:
A register record of someone who can hold custody. A person need not have a Lab account.
_Avoid_: User, member, contact

**Project**:
The research project custody and loan days are attributed to.

**Location**:
A named place with an address where units are stored or deployed: institute, storage, field site or external organisation.
_Avoid_: Site (a site belongs to a proposal), place (a place belongs to Seeds)

## Condition

**Panel polarity check**:
A measurement of a solar panel connector before checkout, recording the measuring person, time and correct or reversed polarity. It applies to one loan; a later checkout needs a fresh measurement. An unchecked panel warns without blocking checkout. A reversed panel enters maintenance and stays out of the handout. Attaching a panel to a kit already in custody records an unchecked inherited checkout and warns.


**Fault**:
A recorded problem with a unit, reported manually or raised from openJII measurements, open until resolved.
_Avoid_: Error, issue, incident

**Maintenance**:
The unit status while a unit is out of service for repair.

**Lost / Found**:
Recording that a unit cannot be located, and restoring it when it reappears, keeping any maintenance status it had.

**Attention**:
A derived flag on a unit that needs a look, such as overdue, open fault, deployed but idle, or available but reporting. Never saved.
_Avoid_: Alert, status

**Event**:
An entry in the append-only history of what happened to units and who did it.
_Avoid_: Log, audit row
