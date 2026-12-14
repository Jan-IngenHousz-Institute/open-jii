import { useForm, useStore } from "@tanstack/react-form";
import { useQueryClient } from "@tanstack/react-query";
import { Link, useBlocker, useNavigate } from "@tanstack/react-router";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { z } from "zod";

import { Button } from "@repo/ui/components/button";
import { Card, CardContent, CardHeader, CardTitle } from "@repo/ui/components/card";
import { Checkbox } from "@repo/ui/components/checkbox";
import { Input } from "@repo/ui/components/input";
import { Label } from "@repo/ui/components/label";
import { Textarea } from "@repo/ui/components/textarea";

import type { ProposalPreview } from "../modules/equipment/core/models/proposal-preview.ts";
import { experimentUrl, proposalSettingLabels } from "../modules/equipment/core/models/proposal.ts";
import type { ProposalDraftState } from "../modules/equipment/core/models/proposal.ts";
import {
  completeProposalAnswers,
  emptyProposalDraft,
} from "../modules/equipment/core/rules/proposal-answers.ts";
import { loanDays } from "../modules/equipment/core/rules/proposal-loan.ts";
import type {
  ProposalCatalogue as Catalogue,
  ProposalDetail,
} from "../modules/equipment/presentation/proposals-query.ts";
import {
  getProposalPreview,
  saveDraft,
  submitDraft,
} from "../modules/equipment/presentation/proposals.functions.ts";
import { Choice } from "./ui/choice.tsx";

type ProposalCatalogue = Omit<Catalogue, "parameters"> & {
  parameters: NonNullable<Catalogue["parameters"]>;
};

type Draft = ProposalDraftState;
type Answers = Draft["answers"];
type Site = Answers["sites"][number];
const steps = [
  "Experiment",
  "Scale",
  "Site conditions",
  "What to measure",
  "Suggested kit",
  "Review and submit",
];
export const proposalError = (error: unknown) =>
  error instanceof z.ZodError
    ? error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`).join("; ")
    : error instanceof Error
      ? error.message
      : "Could not save the proposal";
function Field({
  label,
  value,
  onChange,
  type = "text",
  hint,
  multiline = false,
  disabled = false,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  type?: string;
  hint?: string;
  multiline?: boolean;
  disabled?: boolean;
}) {
  const id = useId();
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      {multiline ? (
        <Textarea
          id={id}
          aria-describedby={hint ? `${id}-hint` : undefined}
          value={value}
          disabled={disabled}
          onChange={(event) => onChange(event.target.value)}
        />
      ) : (
        <Input
          id={id}
          aria-describedby={hint ? `${id}-hint` : undefined}
          type={type}
          value={value}
          disabled={disabled}
          onChange={(event) => onChange(event.target.value)}
        />
      )}
      {hint && (
        <p id={`${id}-hint`} className="text-sm text-muted-foreground">
          {hint}
        </p>
      )}
    </div>
  );
}
function SelectField({
  label,
  value,
  onChange,
  options,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: { value: string; label: string }[];
}) {
  const id = useId();
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      <Choice
        id={id}
        label={label}
        value={value}
        onChange={onChange}
        options={[{ value: "", label: "Choose…" }, ...options]}
      />
    </div>
  );
}
function Tick({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: (value: boolean) => void;
}) {
  const id = useId();
  return (
    <label htmlFor={id} className="flex items-center gap-2 text-sm">
      <Checkbox id={id} checked={checked} onCheckedChange={(value) => onChange(value === true)} />
      {label}
    </label>
  );
}
function AutoSave({
  state,
  save,
  enabled,
}: {
  state: Draft;
  save: (state: Draft) => Promise<void>;
  enabled: boolean;
}) {
  useEffect(() => {
    if (!enabled) return;
    const timer = setTimeout(() => {
      void save(state).catch(() => {});
    }, 700);
    return () => clearTimeout(timer);
  }, [state, save, enabled]);
  return null;
}
function kitRows(kit: ProposalPreview | null, state: Draft, catalogue: ProposalCatalogue) {
  const rows = (kit?.lines ?? []).map((line) => ({
    siteKey: line.siteKey,
    itemKind: line.itemKind,
    itemKey: line.itemKey,
    label: line.itemName,
    suggested: line.quantity,
    quantity: String(line.quantity),
    reason: "",
    reasons: line.reasons,
  }));
  for (const edit of state.edits) {
    const row = rows.find(
      (row) =>
        row.siteKey === edit.siteKey &&
        row.itemKind === edit.itemKind &&
        row.itemKey === edit.itemKey,
    );
    if (row) {
      row.quantity = edit.quantity;
      row.reason = edit.reason;
    } else {
      const item = (edit.itemKind === "asset_type" ? catalogue.types : catalogue.consumables).find(
        (item) => item.key === edit.itemKey,
      );
      rows.push({
        ...edit,
        label: item?.name ?? edit.itemKey,
        suggested: 0,
        reasons: [],
      });
    }
  }
  return rows;
}
function TeamAddedLines({
  lines,
  sites,
}: {
  lines: ProposalDetail["lines"];
  sites: { key: string; name: string }[];
}) {
  if (!lines.length) return null;
  return (
    <section aria-label="Items added by the team" className="space-y-3 rounded-md border p-4">
      <h3 className="font-medium">Added by the team</h3>
      <p className="text-sm text-muted-foreground">
        These lines stay separate from your kit changes. Discuss them with the team in the
        conversation.
      </p>
      {lines.map((line) => (
        <div key={line.id} className="space-y-1 text-sm">
          <p className="font-medium">
            {line.requestedQuantity} {line.itemName} ·{" "}
            {sites.find((site) => site.key === line.siteKey)?.name}
          </p>
          <p className="whitespace-pre-wrap">{line.teamNote}</p>
        </div>
      ))}
    </section>
  );
}
export function ProposalWizard({
  id,
  initial,
  catalogue,
  instrument,
  onSaved,
}: {
  id: string;
  initial?: ProposalDetail;
  catalogue: ProposalCatalogue;
  instrument?: Parameters<typeof emptyProposalDraft>[0];
  onSaved: (id: string) => Promise<void>;
}) {
  const teamLines = (initial?.lines ?? []).filter((line) => line.adminAdded);
  const navigate = useNavigate();
  const client = useQueryClient();
  const [step, setStep] = useState(0);
  const stepContent = useRef<HTMLFieldSetElement>(null);
  const previousStep = useRef(step);
  useEffect(() => {
    if (previousStep.current !== step) {
      stepContent.current?.focus();
      previousStep.current = step;
    }
  }, [step]);
  const [kit, setKit] = useState<ProposalPreview | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [saveStatus, setSaveStatus] = useState(
    initial ? "Draft saved" : "Your changes will be saved automatically",
  );
  const version = useRef<number | null>(initial?.proposal.version ?? null);
  const lastSaved = useRef(JSON.stringify(initial?.editState ?? emptyProposalDraft(instrument)));
  const pending = useRef<Draft | null>(null);
  const running = useRef<Promise<void> | null>(null);
  const submitted = useRef(false);
  const save = useCallback(
    async (state: Draft) => {
      if (submitted.current || (!running.current && JSON.stringify(state) === lastSaved.current))
        return;
      pending.current = structuredClone(state);
      running.current ??= (async () => {
        try {
          while (pending.current) {
            const snapshot = pending.current;
            pending.current = null;
            setSaveStatus("Saving…");
            const saved = await saveDraft({
              data: { id, version: version.current, state: snapshot },
            });
            version.current = saved.version;
            lastSaved.current = JSON.stringify(snapshot);
            setSaveStatus("Draft saved");
            await client.invalidateQueries({
              queryKey: ["proposals"],
              refetchType: "none",
            });
          }
        } catch (reason) {
          pending.current = null;
          setSaveStatus("Draft could not be saved");
          setError(proposalError(reason));
          throw reason;
        } finally {
          running.current = null;
        }
      })();
      await running.current;
      await onSaved(id);
    },
    [id, client, onSaved],
  );
  const form = useForm({
    defaultValues: initial?.editState ?? emptyProposalDraft(instrument),
    onSubmit: async ({ value }) => {
      setBusy(true);
      setError("");
      try {
        await save(value);
        if (version.current === null) throw new Error("Save the draft before submitting");
        const result = await submitDraft({
          data: { id, version: version.current },
        });
        submitted.current = true;
        await client.invalidateQueries({ queryKey: ["proposals"] });
        await navigate({ to: "/proposals/$id", params: { id: result.id } });
      } catch (reason) {
        setError(proposalError(reason));
      } finally {
        setBusy(false);
      }
    },
  });
  const value = useStore(form.store, (state) => state.values);
  useBlocker({
    shouldBlockFn: async ({ next }) => {
      if (
        submitted.current ||
        (next.pathname === "/proposals/new" && "draft" in next.search && next.search.draft === id)
      )
        return false;
      try {
        do {
          await save(form.state.values);
        } while (JSON.stringify(form.state.values) !== lastSaved.current);
        return false;
      } catch {
        return true;
      }
    },
    enableBeforeUnload: () =>
      !submitted.current && JSON.stringify(form.state.values) !== lastSaved.current,
  });
  const update = <K extends keyof Answers>(key: K, next: Answers[K]) =>
    form.setFieldValue("answers", (previous) => ({ ...previous, [key]: next }));
  const setSite = (index: number, patch: Partial<Site>) =>
    update(
      "sites",
      value.answers.sites.map((site, i) => (i === index ? { ...site, ...patch } : site)),
    );
  const editLine = (
    row: ReturnType<typeof kitRows>[number],
    patch: Partial<Draft["edits"][number]>,
  ) =>
    form.setFieldValue("edits", (edits) => {
      const index = edits.findIndex(
        (edit) =>
          edit.siteKey === row.siteKey &&
          edit.itemKind === row.itemKind &&
          edit.itemKey === row.itemKey,
      );
      const next = {
        siteKey: row.siteKey,
        itemKind: row.itemKind,
        itemKey: row.itemKey,
        quantity: row.quantity,
        reason: row.reason,
        ...patch,
      };
      return index < 0 ? [...edits, next] : edits.map((edit, i) => (i === index ? next : edit));
    });
  const rows = kitRows(kit, value, catalogue);
  const [addSite, setAddSite] = useState(value.answers.sites[0].key);
  const [addItem, setAddItem] = useState("");
  const [addReason, setAddReason] = useState("");
  const [addQuantity, setAddQuantity] = useState("1");
  const indoor = value.answers.setting === "lab" || value.answers.setting === "growth_chamber";
  async function advance() {
    setError("");
    setBusy(true);
    try {
      const a = form.state.values.answers;
      if (step === 0) {
        if (!a.title.trim() || !a.aim.trim() || !a.setting)
          throw new Error("Add a title, aim and setting");
        experimentUrl.parse(a.experimentUrl);
        loanDays(a.collectOn, a.returnBy);
      }
      if (step === 1)
        for (const [index, site] of a.sites.entries()) {
          const scale = index > 0 && site.sameScale ? a.sites[0] : site;
          if (!site.name.trim() || !site.place.trim())
            throw new Error(`Add a name and place for site ${index + 1}`);
          const n = Number(scale.plots),
            c = Number(scale.continuousPlots),
            p = Number(scale.spotPeople);
          if (
            !scale.plots ||
            !scale.continuousPlots ||
            !scale.spotPeople ||
            !Number.isInteger(n) ||
            n < 1 ||
            n > 10000 ||
            !Number.isInteger(c) ||
            c < 0 ||
            c > n ||
            !Number.isInteger(p) ||
            p < 0 ||
            p > 1000
          )
            throw new Error(
              `Check site ${index + 1}: plots 1 to 10,000, continuous plots no greater than plots, and spot people 0 to 1,000`,
            );
        }
      if (step === 2)
        for (const [index, site] of a.sites.entries()) {
          const c = index > 0 && site.sameConditions ? a.sites[0] : site;
          if (
            !c.internet ||
            (!indoor &&
              (c.mainsNearby === null || !c.mobile || c.exposed === null || c.shaded === null))
          )
            throw new Error(`Answer the site conditions for ${site.name}`);
        }
      if (step === 3) {
        completeProposalAnswers(form.state.values);
        const nextKit = await getProposalPreview({ data: form.state.values });
        setKit(nextKit);
        form.setFieldValue("suggestionFingerprint", nextKit.fingerprint);
      }
      if (step === 4)
        for (const row of rows) {
          const quantity = Number(row.quantity);
          if (
            row.quantity === "" ||
            !Number.isInteger(quantity) ||
            quantity < 0 ||
            quantity > 10000
          )
            throw new Error("Quantities must be whole numbers from 0 to 10,000");
          if ((quantity !== row.suggested || row.suggested === 0) && !row.reason.trim())
            throw new Error(`Give a reason for changing or adding ${row.label}`);
        }
      await save(form.state.values);
      setStep(step === 1 && a.setting === "lab" ? 3 : step + 1);
    } catch (reason) {
      setError(proposalError(reason));
    } finally {
      setBusy(false);
    }
  }
  if (initial && !["draft", "changes_requested"].includes(initial.proposal.status))
    return (
      <main className="ph-no-capture">
        <h1>This proposal cannot be edited</h1>
        <Link to="/proposals/$id" params={{ id }}>
          View proposal
        </Link>
      </main>
    );
  return (
    <main className="ph-no-capture">
      <div>
        <h1>
          {initial?.proposal.status === "changes_requested" ? "Edit proposal" : "New proposal"}
        </h1>
        <p className="mt-1 text-sm text-muted-foreground" aria-live="polite">
          {saveStatus}
        </p>
      </div>
      <nav aria-label="Proposal steps">
        <ol className="flex flex-wrap gap-2">
          {steps.map((label, index) => (
            <li key={label}>
              <Button
                type="button"
                size="sm"
                variant={step === index ? "default" : "outline"}
                aria-current={step === index ? "step" : undefined}
                disabled={busy || index > step || (index === 2 && value.answers.setting === "lab")}
                onClick={() => setStep(index)}
              >
                {index + 1} {label}
              </Button>
            </li>
          ))}
        </ol>
      </nav>
      <AutoSave state={value} save={save} enabled={!busy} />
      {error && (
        <p
          role="alert"
          className="rounded-md border border-destructive p-3 text-sm text-destructive"
        >
          {error}
        </p>
      )}
      <form
        className="space-y-6"
        onSubmit={(event) => {
          event.preventDefault();
          if (step === 5) void form.handleSubmit();
          else void advance();
        }}
      >
        <fieldset
          ref={stepContent}
          tabIndex={-1}
          aria-label={steps[step]}
          disabled={busy}
          className="min-w-0 space-y-6"
        >
          {step === 0 && (
            <Card>
              <CardHeader>
                <CardTitle>
                  <h2>The experiment</h2>
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-4">
                <Field
                  label="Title"
                  value={value.answers.title}
                  onChange={(v) => update("title", v)}
                />
                <Field
                  label="Aim, one line"
                  value={value.answers.aim}
                  onChange={(v) => update("aim", v)}
                />
                <SelectField
                  label="Setting"
                  value={value.answers.setting}
                  options={Object.entries(proposalSettingLabels).map(([value, label]) => ({
                    value,
                    label,
                  }))}
                  onChange={(v) => update("setting", v as Answers["setting"])}
                />
                <Field
                  label="openJII experiment link, optional"
                  value={value.answers.experimentUrl}
                  onChange={(v) => update("experimentUrl", v)}
                  hint="Use an openjii.org link if the experiment already exists."
                />
                {"openAccess" in catalogue ? (
                  <p className="text-sm text-muted-foreground">
                    Describe the project in your notes. The equipment team links it to a register
                    project during review.
                  </p>
                ) : (
                  <SelectField
                    label="Project, optional"
                    value={value.answers.projectId}
                    options={catalogue.projects.map((p) => ({
                      value: p.id,
                      label: p.name,
                    }))}
                    onChange={(v) => update("projectId", v)}
                  />
                )}
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field
                    label="Collect on"
                    type="date"
                    value={value.answers.collectOn}
                    onChange={(v) => update("collectOn", v)}
                  />
                  <Field
                    label="Return by"
                    type="date"
                    value={value.answers.returnBy}
                    onChange={(v) => update("returnBy", v)}
                  />
                </div>
                <p className="text-sm text-muted-foreground">
                  These are loan dates in UTC. Include the days you need for setup and takedown.
                </p>
              </CardContent>
            </Card>
          )}
          {step === 1 && (
            <>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h2>
                  {value.answers.sites.length} {value.answers.sites.length === 1 ? "site" : "sites"}
                </h2>
                <Button
                  type="button"
                  variant="outline"
                  disabled={value.answers.sites.length >= 20}
                  onClick={() =>
                    update("sites", [
                      ...value.answers.sites,
                      {
                        ...emptyProposalDraft().answers.sites[0],
                        key: crypto.randomUUID(),
                      },
                    ])
                  }
                >
                  Add site
                </Button>
              </div>
              <p className="text-sm text-muted-foreground">
                A site is one place where a kit stands. Describe the place in words; leave out names
                and phone numbers.
              </p>
              {value.answers.sites.map((site, index) => {
                const scale = index > 0 && site.sameScale ? value.answers.sites[0] : site;
                return (
                  <Card key={site.key}>
                    <CardHeader>
                      <div className="flex items-center justify-between gap-3">
                        <CardTitle>
                          <h2>Site {index + 1}</h2>
                        </CardTitle>
                        {index > 0 && (
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            disabled={teamLines.some((line) => line.siteKey === site.key)}
                            onClick={() => {
                              update(
                                "sites",
                                value.answers.sites.filter((row) => row.key !== site.key),
                              );
                              form.setFieldValue(
                                "edits",
                                value.edits.filter((row) => row.siteKey !== site.key),
                              );
                            }}
                          >
                            Remove site
                          </Button>
                        )}
                      </div>
                    </CardHeader>
                    <CardContent className="space-y-4">
                      {teamLines.some((line) => line.siteKey === site.key) && (
                        <p className="text-sm text-muted-foreground">
                          Keep this site while it has items added by the team. Discuss a site change
                          in the conversation.
                        </p>
                      )}
                      <Field
                        label="Site name"
                        value={site.name}
                        onChange={(v) => setSite(index, { name: v })}
                      />
                      <Field
                        label="Where, in words"
                        value={site.place}
                        onChange={(v) => setSite(index, { place: v })}
                      />
                      {index > 0 && (
                        <Tick
                          label="Same numbers as site 1"
                          checked={site.sameScale}
                          onChange={(v) => setSite(index, { sameScale: v })}
                        />
                      )}
                      <div className="grid gap-4 md:grid-cols-3">
                        <Field
                          label="Plots or plants"
                          type="number"
                          value={scale.plots}
                          disabled={index > 0 && site.sameScale}
                          onChange={(v) => setSite(index, { plots: v })}
                        />
                        <Field
                          label="Measured continuously"
                          type="number"
                          value={scale.continuousPlots}
                          disabled={index > 0 && site.sameScale}
                          onChange={(v) => setSite(index, { continuousPlots: v })}
                          hint="Plots with their own sensor throughout the loan."
                        />
                        <Field
                          label="People measuring by hand at once"
                          type="number"
                          value={scale.spotPeople}
                          disabled={index > 0 && site.sameScale}
                          onChange={(v) => setSite(index, { spotPeople: v })}
                        />
                      </div>
                    </CardContent>
                  </Card>
                );
              })}
            </>
          )}
          {step === 2 &&
            value.answers.sites.map((site, index) => {
              const conditions = index > 0 && site.sameConditions ? value.answers.sites[0] : site;
              return (
                <Card key={site.key}>
                  <CardHeader>
                    <CardTitle>
                      <h2>{site.name}</h2>
                    </CardTitle>
                  </CardHeader>
                  <CardContent className="space-y-4">
                    {index > 0 && (
                      <Tick
                        label={`Same conditions as ${value.answers.sites[0].name}`}
                        checked={site.sameConditions}
                        onChange={(v) => setSite(index, { sameConditions: v })}
                      />
                    )}
                    <fieldset disabled={index > 0 && site.sameConditions} className="space-y-4">
                      {!indoor && (
                        <SelectField
                          label={`Mains power within ${catalogue.parameters.mainsDistanceMetres} m of the plots`}
                          value={
                            conditions.mainsNearby === null
                              ? ""
                              : conditions.mainsNearby
                                ? "yes"
                                : "no"
                          }
                          options={[
                            { value: "yes", label: "Yes" },
                            { value: "no", label: "No" },
                          ]}
                          onChange={(v) =>
                            setSite(index, {
                              mainsNearby: v ? v === "yes" : null,
                            })
                          }
                        />
                      )}
                      <SelectField
                        label="Internet at the plots"
                        value={conditions.internet}
                        options={[
                          { value: "institute_wifi", label: "Institute Wi-Fi" },
                          { value: "other_wifi", label: "Other Wi-Fi" },
                          { value: "none", label: "None" },
                        ]}
                        onChange={(v) => setSite(index, { internet: v as Site["internet"] })}
                      />
                      {!indoor && (
                        <>
                          <SelectField
                            label="Mobile coverage"
                            value={conditions.mobile}
                            options={[
                              { value: "good", label: "Good" },
                              { value: "patchy", label: "Patchy" },
                              { value: "none", label: "None" },
                            ]}
                            onChange={(v) => setSite(index, { mobile: v as Site["mobile"] })}
                          />
                          <p className="text-sm text-muted-foreground">
                            Check coverage at the plots.
                          </p>
                          {(
                            [
                              ["exposed", "Exposed to rain and sun"],
                              ["shaded", "Shaded all day"],
                            ] as const
                          ).map(([key, label]) => (
                            <SelectField
                              key={key}
                              label={label}
                              value={conditions[key] === null ? "" : conditions[key] ? "yes" : "no"}
                              options={[
                                { value: "yes", label: "Yes" },
                                { value: "no", label: "No" },
                              ]}
                              onChange={(v) =>
                                setSite(index, {
                                  [key]: v ? v === "yes" : null,
                                })
                              }
                            />
                          ))}
                        </>
                      )}
                    </fieldset>
                    {indoor && (
                      <p className="text-sm text-muted-foreground">
                        Mains power is available in the chamber.
                      </p>
                    )}
                  </CardContent>
                </Card>
              );
            })}
          {step === 3 && (
            <Card>
              <CardHeader>
                <CardTitle>
                  <h2>What do you want to measure?</h2>
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-4">
                <SelectField
                  label="Measurements"
                  value={value.answers.measure}
                  options={[
                    {
                      value: "continuous",
                      label: "Continuous photosynthesis and environment",
                    },
                    { value: "spot", label: "Spot leaf measurements" },
                    {
                      value: "both",
                      label: "Continuous and spot measurements",
                    },
                    { value: "other", label: "Something else" },
                  ]}
                  onChange={(v) => update("measure", v as Answers["measure"])}
                />
                <p className="text-sm text-muted-foreground">
                  Ambytes with Ambits measure continuously. MultispeQs take spot leaf measurements
                  and sync through the phone app.
                </p>
                <Field
                  label="Something else, optional"
                  value={value.answers.otherMeasurement}
                  onChange={(v) => update("otherMeasurement", v)}
                  multiline
                  hint="Describe another measurement for the equipment team."
                />
                <Field
                  label="Anything the team should know, optional"
                  value={value.answers.text}
                  onChange={(v) => update("text", v)}
                  multiline
                  hint="Leave out other people's names and phone numbers."
                />
              </CardContent>
            </Card>
          )}
          {step === 4 && (
            <>
              <div>
                <h2>Suggested kit</h2>
                <p className="text-sm text-muted-foreground">
                  Change any quantity and say why. Removed suggestions stay visible to the team.
                </p>
              </div>
              <TeamAddedLines lines={teamLines} sites={value.answers.sites} />
              {value.answers.sites.map((site) => (
                <Card key={site.key}>
                  <CardHeader>
                    <CardTitle>
                      <h2>{site.name}</h2>
                    </CardTitle>
                  </CardHeader>
                  <CardContent className="space-y-5">
                    {rows
                      .filter((row) => row.siteKey === site.key)
                      .map((row) => (
                        <div
                          key={`${row.itemKind}:${row.itemKey}`}
                          className="space-y-2 border-b pb-4 last:border-0"
                        >
                          <div className="flex flex-wrap items-center gap-3">
                            <h3
                              className={`mr-auto font-medium ${Number(row.quantity) === 0 ? "line-through" : ""}`}
                            >
                              {row.label}
                            </h3>
                            <span className="text-sm text-muted-foreground">
                              Suggested: {row.suggested}
                            </span>
                            <div className="w-28">
                              <Field
                                label="Requested"
                                type="number"
                                value={row.quantity}
                                onChange={(v) => editLine(row, { quantity: v })}
                              />
                            </div>
                          </div>
                          {row.reasons.map((reason) => (
                            <p key={reason} className="text-sm text-muted-foreground">
                              {reason}
                            </p>
                          ))}
                          {(Number(row.quantity) !== row.suggested ||
                            row.suggested === 0 ||
                            !!row.reason) && (
                            <Field
                              label={
                                row.suggested === 0
                                  ? "Reason for adding this item"
                                  : "Reason for changing the suggestion"
                              }
                              value={row.reason}
                              onChange={(v) => editLine(row, { reason: v })}
                            />
                          )}
                          {Number(row.quantity) === 0 && row.suggested > 0 && (
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              onClick={() =>
                                editLine(row, {
                                  quantity: String(row.suggested),
                                })
                              }
                            >
                              Restore suggestion
                            </Button>
                          )}
                        </div>
                      ))}
                    {kit?.notices
                      .filter((notice) => notice.siteKey === site.key)
                      .map((notice) => (
                        <p key={notice.ruleKey} className="rounded-md border p-3 text-sm">
                          {notice.reason}
                        </p>
                      ))}
                    {!rows.some((row) => row.siteKey === site.key) && (
                      <p className="text-sm text-muted-foreground">
                        No items suggested. The team will read your measurement request.
                      </p>
                    )}
                  </CardContent>
                </Card>
              ))}
              <Card>
                <CardHeader>
                  <CardTitle>
                    <h2>Add an item from the catalogue</h2>
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div className="grid gap-4 md:grid-cols-3">
                    <SelectField
                      label="Site"
                      value={addSite}
                      options={value.answers.sites.map((site) => ({
                        value: site.key,
                        label: site.name,
                      }))}
                      onChange={setAddSite}
                    />
                    <SelectField
                      label="Item"
                      value={addItem}
                      options={[
                        ...catalogue.types.map((type) => ({
                          value: `asset_type:${type.key}`,
                          label: type.name,
                        })),
                        ...catalogue.consumables.map((item) => ({
                          value: `consumable:${item.key}`,
                          label: `${item.name} (consumable)`,
                        })),
                      ]}
                      onChange={setAddItem}
                    />
                    <Field
                      label="Quantity to add"
                      type="number"
                      value={addQuantity}
                      onChange={setAddQuantity}
                    />
                  </div>
                  <Field label="Reason for adding" value={addReason} onChange={setAddReason} />
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => {
                      const [kind, key] = addItem.split(":");
                      if (
                        !addReason.trim() ||
                        !addItem ||
                        !value.answers.sites.some((site) => site.key === addSite) ||
                        (kind !== "asset_type" && kind !== "consumable")
                      ) {
                        setError("Choose a site and item, and add a reason");
                        return;
                      }
                      if (
                        rows.some(
                          (row) =>
                            row.siteKey === addSite && row.itemKind === kind && row.itemKey === key,
                        )
                      ) {
                        setError(
                          "That item is already listed at this site. Change its requested quantity above.",
                        );
                        return;
                      }
                      form.setFieldValue("edits", [
                        ...value.edits,
                        {
                          siteKey: addSite,
                          itemKind: kind,
                          itemKey: key,
                          quantity: addQuantity,
                          reason: addReason,
                        },
                      ]);
                      setAddItem("");
                      setAddReason("");
                    }}
                  >
                    Add item
                  </Button>
                </CardContent>
              </Card>
            </>
          )}
          {step === 5 && (
            <>
              <Card>
                <CardHeader>
                  <CardTitle>
                    <h2>Review the proposal</h2>
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div className="flex flex-wrap justify-between gap-2">
                    <h3 className="font-medium">{value.answers.title}</h3>
                    <Button type="button" variant="outline" size="sm" onClick={() => setStep(0)}>
                      Edit experiment
                    </Button>
                  </div>
                  <p>{value.answers.aim}</p>
                  <p className="text-sm">
                    {value.answers.setting && proposalSettingLabels[value.answers.setting]} ·{" "}
                    {value.answers.collectOn} to {value.answers.returnBy} UTC · {kit?.loanDays} loan
                    days
                  </p>
                  {value.answers.experimentUrl && (
                    <a
                      className="underline"
                      href={value.answers.experimentUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      openJII experiment
                    </a>
                  )}
                  {value.answers.setting === "lab" && (
                    <p className="text-sm text-muted-foreground">
                      Site conditions were skipped for the lab. Mains power and the institute
                      network are available.
                    </p>
                  )}
                  <div className="flex flex-wrap justify-between gap-2">
                    <h3 className="font-medium">Sites</h3>
                    <Button type="button" variant="outline" size="sm" onClick={() => setStep(1)}>
                      Edit sites
                    </Button>
                  </div>
                  {completeProposalAnswers(value).sites.map((site) => (
                    <p key={site.key} className="text-sm">
                      <strong>{site.name}</strong> · {site.place} · {site.plots} plots or plants,{" "}
                      {site.continuousPlots} continuous, {site.spotPeople}{" "}
                      {site.spotPeople === 1 ? "person" : "people"} measuring by hand
                      {!indoor &&
                        ` · ${site.mainsNearby ? "mains nearby" : "no nearby mains"}, ${{ none: "no Wi-Fi", institute_wifi: "institute Wi-Fi", other_wifi: "other Wi-Fi" }[site.internet]}, mobile ${site.mobile}, ${site.exposed ? "exposed" : "sheltered"}, ${site.shaded ? "shaded all day" : "not shaded all day"}`}
                    </p>
                  ))}
                  <div className="flex flex-wrap justify-between gap-2">
                    <h3 className="font-medium">Kit</h3>
                    <Button type="button" variant="outline" size="sm" onClick={() => setStep(4)}>
                      Edit kit
                    </Button>
                  </div>
                  {rows.map((row) => (
                    <p
                      key={`${row.siteKey}:${row.itemKind}:${row.itemKey}`}
                      className={`text-sm ${Number(row.quantity) === 0 ? "text-muted-foreground" : ""}`}
                    >
                      {value.answers.sites.find((site) => site.key === row.siteKey)?.name}:{" "}
                      {row.quantity} {row.label}
                      {row.reason && ` · ${row.reason}`}
                    </p>
                  ))}
                  <TeamAddedLines lines={teamLines} sites={value.answers.sites} />
                  {value.answers.otherMeasurement && (
                    <p className="text-sm">Other measurement: {value.answers.otherMeasurement}</p>
                  )}
                  {value.answers.text && (
                    <p className="text-sm whitespace-pre-wrap">
                      For the team: {value.answers.text}
                    </p>
                  )}
                </CardContent>
              </Card>
              <p className="text-sm text-muted-foreground">
                Your proposal is visible to you and Equipment administrators. Submitting creates
                your borrower record. The team replies on the proposal page.{" "}
                <Link to="/legal/terms" className="underline">
                  Terms
                </Link>{" "}
                ·{" "}
                <Link to="/legal/privacy" className="underline">
                  Privacy
                </Link>
              </p>
            </>
          )}
          <div className="flex flex-wrap justify-between gap-3">
            <Button
              type="button"
              variant="outline"
              onClick={() =>
                step > 0
                  ? setStep(step === 3 && value.answers.setting === "lab" ? 1 : step - 1)
                  : void navigate({ to: "/proposals" })
              }
            >
              {step > 0 ? "Back" : "Back to proposals"}
            </Button>
            <div className="flex gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  void save(form.state.values)
                    .then(() => navigate({ to: "/proposals" }))
                    .catch(() => {});
                }}
              >
                Save draft
              </Button>
              <Button type="submit">
                {busy
                  ? "Saving…"
                  : step === 5
                    ? "Submit proposal"
                    : step === 3
                      ? "See the suggested kit"
                      : "Continue"}
              </Button>
            </div>
          </div>
        </fieldset>
      </form>
    </main>
  );
}
