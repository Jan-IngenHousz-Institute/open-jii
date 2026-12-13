// @vitest-environment happy-dom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, createElement as h } from "react";
import type { ReactNode } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";

import * as s from "../db/schema.ts";
import { runTrackedWorkflow } from "../modules/analytics/presentation/tracked-commands.ts";
import { executeWorkflow } from "../modules/equipment/application/services/register-workflow.server.ts";
import { bootstrapTypes } from "../modules/equipment/application/use-cases/bootstrap-instrument-types/bootstrap-instrument-types.server.ts";
import { readRegister } from "../modules/equipment/application/use-cases/read-register/read-register.server.ts";
import { testDatabase } from "../testing/database.ts";
import { WorkflowDialog } from "./workflow-dialog.tsx";

vi.mock("../modules/analytics/presentation/tracked-commands.ts", () => ({
  runTrackedWorkflow: vi.fn(),
}));
vi.mock("@tanstack/react-hotkeys", () => ({
  HotkeysProvider: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("@repo/ui/components/dialog", () => {
  const Container = ({ children }: { children: ReactNode }) => children;
  return {
    Dialog: Container,
    DialogContent: Container,
    DialogDescription: Container,
    DialogHeader: Container,
    DialogTitle: Container,
    DialogFooter: Container,
  };
});
vi.mock("./ui/choice.tsx", () => ({
  Choice: ({
    value,
    onChange,
    options,
    label,
    id,
  }: {
    value: string;
    onChange: (value: string) => void;
    options: { value: string; label: string }[];
    label: string;
    id: string;
  }) =>
    h(
      "select",
      {
        id,
        value,
        "aria-label": label,
        onChange: (event: React.ChangeEvent<HTMLSelectElement>) => onChange(event.target.value),
      },
      options.map((option) =>
        h("option", { key: option.value, value: option.value }, option.label),
      ),
    ),
}));

let store: Awaited<ReturnType<typeof testDatabase>>;
let register: Awaited<ReturnType<typeof readRegister>>;
let gateway: string;
let panel: string;
let reservationId: string;
let activeGateway: string;
let unattachedPanel: string;
let personId: string;
let locationId: string;
let root: Root;
let host: HTMLDivElement;
let client: QueryClient;
const close = vi.fn();
beforeAll(async () => {
  store = await testDatabase();
  await bootstrapTypes(store.db);
  const actor = { id: "panel-ui-operator", role: "user" };
  await store.db.insert(s.user).values({
    id: actor.id,
    name: "Panel operator",
    email: "panel-ui@example.invalid",
  });
  gateway = (
    await executeWorkflow(store.db, actor, {
      action: "register",
      assets: [{ typeKey: "ambyte", serialNumber: "20:6E:F1:97:00:01" }],
    })
  ).tags[0];
  panel = (
    await executeWorkflow(store.db, actor, {
      action: "register",
      assets: [
        {
          typeKey: "solar_panel",
          serialNumber: "ui-panel",
          parentTag: gateway,
        },
      ],
    })
  ).tags[0];
  const [person] = await store.db.insert(s.people).values({ name: "Panel borrower" }).returning();
  const [place] = await store.db
    .insert(s.locations)
    .values({ name: "Field", address: "Field", kind: "field_site" })
    .returning();
  personId = person.id;
  locationId = place.id;
  register = await readRegister(store.db);
  const [reservation] = await store.db
    .insert(s.allocations)
    .values({
      assetId: register.assets.find((unit) => unit.assetTag === gateway)?.id ?? "",
      personId,
      locationId,
      status: "planned",
      startsAt: new Date(),
      createdBy: actor.id,
    })
    .returning();
  reservationId = reservation.id;
  activeGateway = (
    await executeWorkflow(store.db, actor, {
      action: "register",
      assets: [{ typeKey: "ambyte", serialNumber: "20:6E:F1:97:00:02" }],
    })
  ).tags[0];
  unattachedPanel = (
    await executeWorkflow(store.db, actor, {
      action: "register",
      assets: [{ typeKey: "solar_panel", serialNumber: "unattached-ui-panel" }],
    })
  ).tags[0];
  await executeWorkflow(store.db, actor, {
    action: "allocate",
    tags: [activeGateway],
    personId,
    locationId,
  });
  register = await readRegister(store.db);
});
afterAll(async () => {
  await store?.dispose();
});
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  vi.mocked(runTrackedWorkflow).mockResolvedValue({ tags: [gateway, panel] });
});
afterEach(async () => {
  await act(async () => root.unmount());
  client.clear();
  host.remove();
  vi.clearAllMocks();
});
async function mount(reserved = false, tags = [gateway]) {
  await act(async () =>
    root.render(
      h(
        QueryClientProvider,
        { client },
        h(WorkflowDialog, {
          action: "allocate",
          tags,
          register,
          close,
          ...(reserved ? { reservationId } : { prefill: { personId, locationId } }),
        }),
      ),
    ),
  );
}
async function choose(value: string) {
  const choice = host.querySelector<HTMLSelectElement>(
    `select[aria-label="${panel} connector polarity"]`,
  );
  if (!choice) throw new Error("Missing panel polarity choice");
  await act(async () => {
    choice.value = value;
    choice.dispatchEvent(new Event("change", { bubbles: true }));
  });
}
async function submit() {
  await act(async () => {
    host
      .querySelector("form")
      ?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });
}
it.each([false, true])(
  "asks for a fresh connector measurement and submits it (reservation=%s)",
  async (reserved) => {
    await mount(reserved);
    expect(host.textContent).toContain("unchecked panel");
    expect(host.textContent).toContain("Check again for every loan");
    await choose("correct");
    expect(host.textContent).not.toContain("unchecked panel");
    await submit();
    expect(runTrackedWorkflow).toHaveBeenCalledWith({
      data: expect.objectContaining({
        action: "allocate",
        panelChecks: [{ tag: panel, polarity: "correct" }],
        ...(reserved ? { reservationId } : {}),
      }),
    });
    expect(close).toHaveBeenCalledOnce();
  },
);
it("allows unchecked checkout and displays the server warning without offering a duplicate save", async () => {
  vi.mocked(runTrackedWorkflow).mockResolvedValue({
    tags: [gateway, panel],
    warnings: [`${panel}: no connector polarity check recorded for this checkout.`],
  });
  await mount();
  await submit();
  expect(runTrackedWorkflow).toHaveBeenCalledWith({
    data: expect.objectContaining({ panelChecks: [] }),
  });
  expect(host.textContent).toContain("Checkout saved");
  expect(host.textContent).toContain("no connector polarity check recorded");
  expect(close).not.toHaveBeenCalled();
  expect(host.querySelector<HTMLButtonElement>('button[type="submit"]')?.disabled).toBe(true);
  await submit();
  expect(runTrackedWorkflow).toHaveBeenCalledOnce();
});
it("marks reversed panels for maintenance and drops checks for excluded children", async () => {
  await mount();
  await choose("reversed");
  expect(host.textContent).toContain("will go into maintenance and be left out");
  const id = register.assets.find((unit) => unit.assetTag === panel)?.id;
  const exclude = host.querySelector<HTMLButtonElement>(`#exclude-${id}`);
  if (!exclude) throw new Error("Missing panel exclusion checkbox");
  await act(async () => exclude.click());
  expect(host.querySelector(`select[aria-label="${panel} connector polarity"]`)).toBeNull();
  await submit();
  expect(runTrackedWorkflow).toHaveBeenCalledWith({
    data: expect.objectContaining({ panelChecks: [], excludeTags: [panel] }),
  });
});

it("says nothing was checked out when every selected panel was reversed", async () => {
  vi.mocked(runTrackedWorkflow).mockResolvedValue({
    tags: [],
    warnings: ["Panel moved to maintenance and left out of checkout"],
  });
  await mount(false, [panel]);
  await choose("reversed");
  await submit();
  expect(host.textContent).toContain("Nothing checked out");
  expect(host.textContent).not.toContain("Checkout saved");
});

it("warns before and after attaching an unchecked panel to a kit in custody", async () => {
  vi.mocked(runTrackedWorkflow).mockResolvedValue({
    tags: [unattachedPanel],
    warnings: [
      `${unattachedPanel}: no connector polarity check recorded for this inherited checkout.`,
    ],
  });
  await act(async () =>
    root.render(
      h(
        QueryClientProvider,
        { client },
        h(WorkflowDialog, {
          action: "attach",
          tags: [unattachedPanel],
          register,
          close,
          prefill: { parentTag: activeGateway },
        }),
      ),
    ),
  );
  expect(host.textContent).toContain(
    "will inherit the kit's custody without a recorded connector polarity check",
  );
  await submit();
  expect(host.textContent).toContain("Changes saved");
  expect(host.textContent).toContain(
    "no connector polarity check recorded for this inherited checkout",
  );
  expect(close).not.toHaveBeenCalled();
});
