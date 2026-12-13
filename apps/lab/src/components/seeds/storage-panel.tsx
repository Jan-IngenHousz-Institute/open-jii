import { useForm } from "@tanstack/react-form";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useId, useRef, useState } from "react";
import { z } from "zod";

import { Button } from "@repo/ui/components/button";
import {
  Dialog,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@repo/ui/components/dialog";
import { Input } from "@repo/ui/components/input";
import { Label } from "@repo/ui/components/label";
import { Textarea } from "@repo/ui/components/textarea";

import {
  createSeedPlaceSchema,
  moveSeedPacketSchema,
  removeSeedPlaceSchema,
} from "../../modules/seeds/core/models/storage.ts";
import type { SeedQueryScope } from "../../modules/seeds/presentation/seeds-query.ts";
import {
  createSeedPlace,
  getSeedPacketStorage,
  getSeedStorage,
  moveSeedPacket,
  removeSeedPlace,
} from "../../modules/seeds/presentation/seeds-storage.functions.ts";
import { LabDialogContent } from "../dialog-focus.tsx";

type Place = Awaited<ReturnType<typeof getSeedStorage>>["places"][number];
type PlaceChoice = Pick<Place, "id" | "name" | "kind" | "parentId" | "path">;
type Packet = Awaited<ReturnType<typeof getSeedPacketStorage>>;
type Submission =
  | { action: "create"; data: z.infer<typeof createSeedPlaceSchema> }
  | { action: "move"; data: z.infer<typeof moveSeedPacketSchema> }
  | { action: "remove"; data: z.infer<typeof removeSeedPlaceSchema> };
const selectClass =
  "h-9 w-full rounded-md border border-muted-foreground bg-background px-3 text-sm focus-visible:outline-2 focus-visible:outline-ring";

function StorageCommandDialog({
  action,
  places,
  packet,
  place,
  onChanged,
  refresh,
  disabled = false,
}: {
  action: Submission["action"];
  places: PlaceChoice[];
  packet?: Packet;
  place?: Place;
  onChanged: () => Promise<void>;
  refresh: () => void;
  disabled?: boolean;
}) {
  const id = useId(),
    errorRef = useRef<HTMLParagraphElement>(null);
  const create = useServerFn(createSeedPlace),
    move = useServerFn(moveSeedPacket),
    remove = useServerFn(removeSeedPlace);
  const [open, setOpen] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const [pending, setPending] = useState<Submission | null>(null),
    [requestId, setRequestId] = useState(() => crypto.randomUUID());
  const [fields, setFields] = useState<Record<string, string>>({});
  const title =
    action === "move"
      ? "Move packet"
      : action === "create"
        ? "Create storage place"
        : "Remove storage place";
  // Radix reads each control.disabled, so mirror the fieldset lock on controls.
  const controlsDisabled = busy || !!pending;
  const initial = {
    kind: "room",
    name: "",
    parentId: "",
    toPlaceId: packet?.placeId ?? "",
    reason: "",
  };
  const form = useForm({
    defaultValues: initial,
    onSubmit: async ({ value }) => {
      try {
        const submission: Submission =
          action === "create"
            ? {
                action,
                data: createSeedPlaceSchema.parse({
                  requestId,
                  kind: value.kind,
                  name: value.name,
                  parentId: value.parentId || null,
                }),
              }
            : action === "move"
              ? {
                  action,
                  data: moveSeedPacketSchema.parse({
                    requestId,
                    packetId: packet?.id,
                    toPlaceId: value.toPlaceId || null,
                    reason: value.reason,
                  }),
                }
              : {
                  action,
                  data: removeSeedPlaceSchema.parse({
                    requestId,
                    placeId: place?.id,
                  }),
                };
        setFields({});
        await send(submission);
      } catch (reason) {
        if (reason instanceof z.ZodError) {
          const errors: Record<string, string> = {};
          for (const issue of reason.issues) {
            const key = String(issue.path[0]);
            errors[key] =
              key === "reason"
                ? "Enter a reason"
                : key === "name"
                  ? "Enter a name without surrounding spaces (up to 200 characters)"
                  : issue.message;
          }
          setFields(errors);
          requestAnimationFrame(() =>
            document
              .querySelector<HTMLElement>(`#${CSS.escape(id)}-form [aria-invalid="true"]`)
              ?.focus(),
          );
        } else {
          setError("Check the storage details");
          focusError();
        }
      }
    },
  });
  function focusError() {
    requestAnimationFrame(() => errorRef.current?.focus());
  }
  async function send(submission: Submission) {
    setBusy(true);
    setError("");
    setPending(submission);
    try {
      const result =
        submission.action === "create"
          ? await create({ data: submission.data })
          : submission.action === "move"
            ? await move({ data: submission.data })
            : await remove({ data: submission.data });
      if (!result.ok) {
        setPending(null);
        if (result.code === "command_conflict") {
          setRequestId(crypto.randomUUID());
          form.reset();
          setError(
            "An earlier attempt was already recorded. Check storage and history before recording another change.",
          );
        } else setError(result.error);
        refresh();
        focusError();
        return;
      }
      setPending(null);
      setRequestId(crypto.randomUUID());
      form.reset();
      setOpen(false);
      await onChanged();
    } catch {
      setError(
        "The result could not be confirmed. Retry the same submission before leaving this page to avoid recording twice.",
      );
      focusError();
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button
          variant={action === "remove" ? "outline" : "default"}
          disabled={disabled && !pending}
        >
          {pending ? (action === "move" ? "Retry move" : "Retry storage record") : title}
        </Button>
      </DialogTrigger>
      <LabDialogContent>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>
            {action === "move"
              ? `Packet ${packet?.code}. Current: ${disabled ? "Unavailable" : (places.find((row) => row.id === packet?.placeId)?.path ?? "Not stored")}. Every move is retained in history.`
              : action === "remove"
                ? `${place?.path}. Only empty places with no child places or move history can be removed.`
                : "Create a room, a cabinet inside a room, or a box inside a cabinet. Names are exact within their parent."}
          </DialogDescription>
        </DialogHeader>
        <form
          id={`${id}-form`}
          className="space-y-4"
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            event.stopPropagation();
            if (!busy) {
              if (pending) void send(pending);
              else void form.handleSubmit();
            }
          }}
        >
          <form.Subscribe selector={(state) => state.values}>
            {(values) => (
              <fieldset disabled={controlsDisabled} className="min-w-0 space-y-4">
                {action === "create" && (
                  <>
                    <form.Field name="kind">
                      {(field) => (
                        <div className="space-y-2">
                          <Label htmlFor={`${id}-kind`}>Kind</Label>
                          <select
                            disabled={controlsDisabled}
                            id={`${id}-kind`}
                            className={selectClass}
                            value={field.state.value}
                            onChange={(event) => {
                              field.handleChange(event.target.value);
                              form.setFieldValue("parentId", "");
                            }}
                          >
                            <option value="room">Room</option>
                            <option value="cabinet">Cabinet</option>
                            <option value="box">Box</option>
                          </select>
                        </div>
                      )}
                    </form.Field>
                    {values.kind !== "room" && (
                      <form.Field name="parentId">
                        {(field) => (
                          <div className="space-y-2">
                            <Label htmlFor={`${id}-parent`}>
                              {values.kind === "cabinet" ? "Room" : "Cabinet"}
                            </Label>
                            <select
                              disabled={controlsDisabled}
                              id={`${id}-parent`}
                              className={selectClass}
                              value={field.state.value}
                              onChange={(event) => field.handleChange(event.target.value)}
                            >
                              <option value="">Choose a parent</option>
                              {places
                                .filter(
                                  (row) =>
                                    row.kind === (values.kind === "cabinet" ? "room" : "cabinet"),
                                )
                                .map((row) => (
                                  <option key={row.id} value={row.id}>
                                    {row.path}
                                  </option>
                                ))}
                            </select>
                          </div>
                        )}
                      </form.Field>
                    )}
                    <form.Field name="name">
                      {(field) => (
                        <div className="space-y-2">
                          <Label htmlFor={`${id}-name`}>Name</Label>
                          <Input
                            disabled={controlsDisabled}
                            id={`${id}-name`}
                            value={field.state.value}
                            onChange={(event) => field.handleChange(event.target.value)}
                            aria-invalid={!!fields.name}
                            aria-describedby={fields.name ? `${id}-name-error` : undefined}
                          />
                          {fields.name && (
                            <p
                              id={`${id}-name-error`}
                              className="text-sm text-foreground"
                              role="alert"
                            >
                              {fields.name}
                            </p>
                          )}
                        </div>
                      )}
                    </form.Field>
                  </>
                )}
                {action === "move" && (
                  <>
                    <form.Field name="toPlaceId">
                      {(field) => (
                        <div className="space-y-2">
                          <Label htmlFor={`${id}-destination`}>Destination</Label>
                          <select
                            disabled={controlsDisabled}
                            id={`${id}-destination`}
                            className={selectClass}
                            value={field.state.value}
                            onChange={(event) => field.handleChange(event.target.value)}
                          >
                            <option value="">Not stored</option>
                            {places.map((row) => (
                              <option key={row.id} value={row.id}>
                                {row.path}
                              </option>
                            ))}
                          </select>
                        </div>
                      )}
                    </form.Field>
                    <form.Field name="reason">
                      {(field) => (
                        <div className="space-y-2">
                          <Label htmlFor={`${id}-reason`}>Reason</Label>
                          <Textarea
                            disabled={controlsDisabled}
                            id={`${id}-reason`}
                            value={field.state.value}
                            onChange={(event) => field.handleChange(event.target.value)}
                            aria-invalid={!!fields.reason}
                            aria-describedby={fields.reason ? `${id}-reason-error` : undefined}
                          />
                          {fields.reason && (
                            <p
                              id={`${id}-reason-error`}
                              role="alert"
                              className="text-sm text-foreground"
                            >
                              {fields.reason}
                            </p>
                          )}
                        </div>
                      )}
                    </form.Field>
                  </>
                )}
              </fieldset>
            )}
          </form.Subscribe>
          {error && (
            <p
              ref={errorRef}
              tabIndex={-1}
              role="alert"
              className="rounded-sm text-sm focus-visible:outline-2 focus-visible:outline-ring"
            >
              {error}
            </p>
          )}
          <div className="flex flex-wrap justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setOpen(false)}>
              Close
            </Button>
            <Button type="submit" disabled={busy}>
              {busy
                ? "Recording…"
                : pending
                  ? "Retry same submission"
                  : action === "move"
                    ? "Record move"
                    : action === "create"
                      ? "Create place"
                      : "Remove place"}
            </Button>
          </div>
        </form>
      </LabDialogContent>
    </Dialog>
  );
}

export function SeedStoragePanel({
  packetId,
  queryScope,
  onChanged,
}: {
  packetId: string;
  queryScope: SeedQueryScope;
  onChanged: () => Promise<void>;
}) {
  const client = useQueryClient(),
    [notice, setNotice] = useState("");
  const storage = useQuery({
    queryKey: [...queryScope, "storage", packetId],
    queryFn: () => getSeedPacketStorage({ data: { packetId } }),
    gcTime: 0,
    retry: false,
  });
  return (
    <section
      id={`seed-storage-${packetId}`}
      className="min-w-0 space-y-4 rounded-lg border bg-card p-4 sm:p-6"
      aria-label={storage.data ? `Storage for packet ${storage.data.code}` : "Packet storage"}
    >
      <h2>Storage{storage.data && ` · ${storage.data.code}`}</h2>
      {storage.data ? (
        <>
          <p className="break-words">
            {storage.isError
              ? "Current storage unavailable"
              : (storage.data.places.find((place) => place.id === storage.data.placeId)?.path ??
                "Not stored")}
          </p>
          <StorageCommandDialog
            action="move"
            packet={storage.data}
            places={storage.data.places}
            disabled={storage.isError}
            refresh={() => void storage.refetch()}
            onChanged={async () => {
              setNotice("Storage recorded.");
              try {
                await client.invalidateQueries(
                  { queryKey: [...queryScope, "storage", packetId] },
                  { throwOnError: true },
                );
                await onChanged();
              } catch {
                setNotice("Storage recorded. Refresh to see the current place.");
              }
            }}
          />
        </>
      ) : (
        !storage.isError && <output>Loading storage…</output>
      )}
      {storage.isError && (
        <div className="space-y-2">
          <p role="alert">Storage could not be refreshed. Check your access or retry.</p>
          <Button variant="outline" onClick={() => void storage.refetch()}>
            Refresh storage
          </Button>
        </div>
      )}
      {notice && <output className="block text-sm">{notice}</output>}
    </section>
  );
}

export function SeedStorageManager({
  queryScope,
  onChanged,
}: {
  queryScope: SeedQueryScope;
  onChanged: () => Promise<void>;
}) {
  const client = useQueryClient(),
    [notice, setNotice] = useState("");
  const storage = useQuery({
    queryKey: [...queryScope, "storage-places"],
    queryFn: () => getSeedStorage(),
    gcTime: 0,
    retry: false,
  });
  async function changed() {
    setNotice("Storage recorded.");
    try {
      await client.invalidateQueries(
        { queryKey: [...queryScope, "storage-places"] },
        { throwOnError: true },
      );
      await onChanged();
    } catch {
      setNotice("Storage recorded. Refresh to see the latest places.");
    }
  }
  const packets = (rows: Place["packets"]) =>
    rows.length ? (
      <ul className="space-y-2">
        {rows.map((packet) => (
          <li key={packet.id}>
            <Link
              to="/seeds/lots/$code"
              params={{ code: packet.lotCode }}
              hash={`seed-storage-${packet.id}`}
              className="break-words text-primary underline underline-offset-4"
            >
              {packet.code} · Lot {packet.lotCode}
            </Link>
          </li>
        ))}
      </ul>
    ) : (
      <p className="text-sm text-muted-foreground">No packets</p>
    );
  return (
    <div className="space-y-6">
      {storage.isError && storage.data && (
        <p>Previously loaded storage. Places and packet lists may have changed.</p>
      )}
      {storage.data && (
        <>
          <StorageCommandDialog
            action="create"
            places={storage.data.places}
            refresh={() => void storage.refetch()}
            onChanged={changed}
            disabled={storage.isError}
          />
          <p className="text-sm text-muted-foreground">
            Create rooms, cabinets and boxes. Places used in move history are kept; occupied places
            cannot be removed.
          </p>
          {!storage.data.places.length && <p>No storage places yet. Create the first room.</p>}
          {[...storage.data.places]
            .sort((a, b) => a.path.localeCompare(b.path))
            .map((place) => (
              <section
                key={place.id}
                className="min-w-0 space-y-4 rounded-lg border bg-card p-4 sm:p-6"
              >
                <h2 className="break-words">{place.path}</h2>
                <p className="text-sm text-muted-foreground">
                  {place.kind} · {place.packets.length} packets
                </p>
                {packets(place.packets)}
                <StorageCommandDialog
                  action="remove"
                  place={place}
                  places={storage.data.places}
                  refresh={() => void storage.refetch()}
                  onChanged={changed}
                  disabled={storage.isError}
                />
              </section>
            ))}
          <section className="space-y-4 rounded-lg border bg-card p-4 sm:p-6">
            <h2>Not stored</h2>
            {packets(storage.data.notStored)}
          </section>
        </>
      )}
      {storage.isError ? (
        <div className="space-y-2">
          <p role="alert">
            Storage could not be loaded. Places and packet lists shown above were loaded earlier and
            may have changed. Check your access or retry.
          </p>
          <Button variant="outline" onClick={() => void storage.refetch()}>
            Refresh storage
          </Button>
        </div>
      ) : (
        !storage.data && <output>Loading storage places…</output>
      )}
      {notice && <output className="block text-sm">{notice}</output>}
    </div>
  );
}
