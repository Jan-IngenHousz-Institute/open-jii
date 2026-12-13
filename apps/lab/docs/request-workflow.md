# Requests and reservations

Open **Requests** for the board. **Board** and **Table** share the same status and text filters; the URL preserves `view`, `tab` and `q`. **All** shows every lane. **Requested** and **Approved** narrow either layout. **Upcoming reservations** lists specific units with planned custody.

1. **Request instruments.** Choose a person, instrument type, quantity, date window and destination. The request starts in Requested. No unit is checked out yet.
2. **Approve or decline.** Any authorized register member/operator can make this decision. Approval includes the remaining quantity in capacity planning. The capacity figure is a warning, not a guarantee that any particular unit is available.
3. **Fulfil.** Select specific available units, continue to checkout and confirm the person, destination and custody details. The server validates expiry, unit type, remaining quantity and allocation conflicts atomically.
4. **Track partial delivery.** A request for two units stays Approved after the first checkout, with **1 delivered · 1 remaining**. A second distinct requested-type unit completes it. Attached kit children retain the request link for audit but do not increase delivered quantity.
5. **Return units.** Fulfilled means the requested quantity has been checked out. It does not mean the units have been returned. Use **Return** on each unit when custody ends; delivery history stays counted.

**Cancel request** closes any undelivered quantity. It does not return units already checked out. Declined and cancelled cards remain in All with their quantities and history. Cards have explicit actions rather than status dragging, so board movement cannot bypass the server's workflow rules.

**Reserve a unit** creates a planned allocation for one named unit. **Check out now** opens Allocate for review of attached units and panel polarity checks, then converts that same reservation into actual custody using its saved custody details, purpose and notes; early checkout is allowed only when the expanded custody window has no conflict. A reservation alone does not fulfil a quantity request. Overlap and expiry failures appear inline, and a rejected transaction leaves the existing state unchanged.

All displayed windows use UTC. Location choices and cards include the address so equal location names remain distinguishable.

Each solar panel needs a fresh connector polarity measurement for each loan. The check records the measuring operator and time. An unchecked panel warns without blocking checkout. Reversed panels enter maintenance and are excluded from custody; their reservations remain planned and must be cancelled or reassigned. Attaching or registering a panel into an already checked-out kit records an unchecked inherited checkout and shows a warning.
