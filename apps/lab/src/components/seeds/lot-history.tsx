import { useSuspenseQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";

import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@repo/ui/components/select";

import { seedHistoryFilter } from "../../modules/seeds/core/models/history.ts";
import type {
  SeedHistoryEvent,
  SeedHistoryFilter,
} from "../../modules/seeds/core/models/history.ts";
import { groupSeedHistory } from "../../modules/seeds/core/rules/history.ts";
import { seedLotHistoryQuery } from "../../modules/seeds/presentation/seeds-history-query.ts";
import type { SeedQueryScope } from "../../modules/seeds/presentation/seeds-query.ts";

const filters = {
  all: "All events",
  stock: "Stock changes",
  moves: "Moves",
  observations: "Observations",
} as const;
function utc(value: Date) {
  return `${value.toISOString().replace("T", " ").slice(0, 19)} UTC`;
}
function EventFacts({
  event,
  lotCode,
  filter,
}: {
  event: SeedHistoryEvent;
  lotCode: string;
  filter: SeedHistoryFilter;
}) {
  const amount = event.stock?.delta;
  return (
    <div id={`seed-history-event-${event.id}`} className="scroll-mt-24 space-y-2 break-words">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-base font-semibold">
          {event.title}
          {event.stock &&
            ` · ${amount?.startsWith("-") && event.title === "Stock withdrawn" ? amount.slice(1) : amount} ${event.stock.unit}`}
        </h3>
        <time dateTime={event.createdAt.toISOString()} className="text-xs text-muted-foreground">
          {utc(event.createdAt)}
        </time>
      </div>
      <p className="text-sm text-muted-foreground">{event.actorName}</p>
      {event.genotypeAssignment && (
        <p>
          {event.genotypeAssignment.createdGenotype ? "Registered and assigned " : "Assigned "}
          <Link
            to="/seeds/genotypes/$code"
            params={{ code: event.genotypeAssignment.code }}
            className="text-primary underline underline-offset-4"
          >
            {event.genotypeAssignment.code} · {event.genotypeAssignment.name}
          </Link>
        </p>
      )}
      {event.stock && (
        <p>
          {event.stock.before ?? "Unknown"} → {event.stock.after} {event.stock.unit}
        </p>
      )}
      {event.move && (
        <p>
          {event.move.from} → {event.move.to}
        </p>
      )}
      {event.reason && <p className="whitespace-pre-wrap">{event.reason}</p>}
      <div className="flex flex-wrap gap-x-4 gap-y-2 text-sm">
        <Link
          to="/seeds/lots/$code"
          params={{ code: lotCode }}
          search={(prev) => ({ ...prev, history: filter })}
          className="text-primary underline underline-offset-4"
        >
          Lot {lotCode}
        </Link>
        {event.trial && (
          <Link
            to="/seeds/trials/$trialId"
            params={{ trialId: event.trial.id }}
            className="text-primary underline underline-offset-4"
          >
            Trial {event.trial.code} · Plot {event.trial.plot}
            {event.trial.replicate && ` · Replicate ${event.trial.replicate}`}
          </Link>
        )}
        {event.packet && (
          <Link
            to="/seeds/lots/$code"
            params={{ code: lotCode }}
            search={(prev) => ({ ...prev, history: filter })}
            hash={`seed-packet-${event.packet.id}`}
            className="text-primary underline underline-offset-4"
          >
            Packet {event.packet.code}
          </Link>
        )}
      </div>
    </div>
  );
}
export function SeedLotHistory({
  lotId,
  seedQueryScope,
  filter,
  onFilterChange,
}: {
  lotId: string;
  seedQueryScope: SeedQueryScope;
  filter: SeedHistoryFilter;
  onFilterChange: (filter: SeedHistoryFilter) => void;
}) {
  const { data } = useSuspenseQuery(seedLotHistoryQuery(seedQueryScope, lotId));
  const groups = groupSeedHistory(data.events, filter);
  const visibleEvents = groups.reduce((n, g) => n + 1 + g.corrections.length, 0);
  return (
    <section
      aria-labelledby="lot-history-heading"
      className="space-y-5 rounded-lg border bg-card p-4 sm:p-6"
    >
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div className="space-y-1">
          <h2 id="lot-history-heading" className="scroll-mt-24">
            Lot history
          </h2>
          <p className="text-sm text-muted-foreground">
            Recorded order, oldest first. All times UTC.
          </p>
        </div>
        <div className="space-y-2 sm:w-48">
          <label htmlFor="seed-history-filter" className="text-sm font-medium">
            Show events
          </label>
          <Select
            value={filter}
            onValueChange={(value) => onFilterChange(seedHistoryFilter.parse(value))}
          >
            <SelectTrigger id="seed-history-filter" aria-label="Show events">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {Object.entries(filters).map(([value, label]) => (
                <SelectItem key={value} value={value}>
                  {label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>
      <output aria-live="polite" className="block text-sm text-muted-foreground">
        {visibleEvents}{" "}
        {filter === "all"
          ? `recorded ${visibleEvents === 1 ? "event" : "events"}`
          : `${visibleEvents === 1 ? "event" : "events"}, including correction context`}
      </output>
      {groups.length === 0 ? (
        <p>No {filter === "all" ? "events" : filters[filter].toLowerCase()} recorded.</p>
      ) : (
        <ol className="divide-y">
          {groups.map((group) => (
            <li key={group.event.id} className="space-y-4 py-5 first:pt-0">
              <EventFacts event={group.event} lotCode={data.lot.code} filter={filter} />
              {group.corrections.length > 0 && (
                <>
                  <p className="text-xs text-muted-foreground">
                    Corrected later ·{" "}
                    {utc(group.corrections[group.corrections.length - 1].createdAt)}
                  </p>
                  <ol
                    aria-label="Corrections"
                    className="ml-2 space-y-4 border-l pl-3 sm:ml-4 sm:pl-4"
                  >
                    {group.corrections.map((event) => (
                      <li key={event.id} className="space-y-3 rounded-md bg-muted p-3 sm:p-4">
                        <p className="text-xs font-medium">
                          Correction ·{" "}
                          <Link
                            to="/seeds/lots/$code"
                            params={{ code: data.lot.code }}
                            search={(prev) => ({ ...prev, history: filter })}
                            hash={`seed-history-event-${event.correctsId}`}
                            className="text-primary underline underline-offset-4"
                          >
                            Original entry
                          </Link>
                        </p>
                        <EventFacts event={event} lotCode={data.lot.code} filter={filter} />
                      </li>
                    ))}
                  </ol>
                </>
              )}
            </li>
          ))}
        </ol>
      )}
      <p className="text-xs text-muted-foreground">
        Corrections are shown with the original entry; their own times show when they were recorded.
      </p>
    </section>
  );
}
