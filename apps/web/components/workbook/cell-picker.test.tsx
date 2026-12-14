import { createMacro, createProtocol } from "@/test/factories";
import { server } from "@/test/msw/server";
import { render, screen, userEvent, waitFor, within } from "@/test/test-utils";
import { I18nextProvider } from "react-i18next";
import { describe, expect, it, vi } from "vitest";

import { contract } from "@repo/api/contract";
import { createInstance } from "@repo/i18n/client";
import deCommon from "@repo/i18n/locales/de-DE/common.json";
import deWorkbook from "@repo/i18n/locales/de-DE/workbook.json";
import enCommon from "@repo/i18n/locales/en-US/common.json";
import enWorkbook from "@repo/i18n/locales/en-US/workbook.json";
import nlCommon from "@repo/i18n/locales/nl-NL/common.json";
import nlWorkbook from "@repo/i18n/locales/nl-NL/workbook.json";

import { MacroPicker } from "./macro-picker";
import { ProtocolPicker } from "./protocol-picker";

vi.unmock("@repo/i18n");
vi.unmock("@repo/i18n/client");

const locales = [
  { lng: "en-US", common: enCommon, workbook: enWorkbook, byline: "by Ada Lovelace" },
  { lng: "de-DE", common: deCommon, workbook: deWorkbook, byline: "von Ada Lovelace" },
  { lng: "nl-NL", common: nlCommon, workbook: nlWorkbook, byline: "door Ada Lovelace" },
];

describe.each([
  {
    kind: "macro",
    Picker: MacroPicker,
    list: contract.macros.listMacros,
    create: contract.macros.createMacro,
    rows: [
      createMacro({
        id: "m1",
        name: "NDVI Calculator",
        language: "python",
        createdByName: "Ada Lovelace",
      }),
      createMacro({ id: "m2", name: "Data Processor", language: "r", createdByName: undefined }),
    ],
    details: ["Python", "R"],
    payload: { macroId: "m1", language: "python" },
    created: createMacro({ id: "new-m1", name: "New Macro", language: "python" }),
    createdPayload: { macroId: "new-m1", language: "python" },
  },
  {
    kind: "protocol",
    Picker: ProtocolPicker,
    list: contract.protocols.listProtocols,
    create: contract.protocols.createProtocol,
    rows: [
      createProtocol({
        id: "p1",
        name: "Leaf Absorbance",
        family: "multispeq",
        sortOrder: 0,
        createdByName: "Ada Lovelace",
      }),
      createProtocol({
        id: "p2",
        name: "SPAD Measurement",
        family: "minipar",
        sortOrder: null,
        createdByName: undefined,
      }),
    ],
    details: ["MultispeQ", "MiniPAR"],
    payload: { protocolId: "p1", version: 1 },
    created: createProtocol({ id: "new-p1", name: "New Protocol" }),
    createdPayload: { protocolId: "new-p1", version: 1 },
  },
] as const)(
  "$kind cell picker",
  ({ kind, Picker, list, create, rows, details, payload, created, createdPayload }) => {
    async function open({ lng, common, workbook } = locales[0]) {
      const i18n = createInstance();
      await i18n.init({
        lng,
        fallbackLng: false,
        defaultNS: "common",
        resources: { [lng]: { common, workbook } },
        interpolation: { escapeValue: false },
      });
      const onSelect = vi.fn();
      const user = userEvent.setup();
      render(
        <I18nextProvider i18n={i18n}>
          <Picker onSelect={onSelect}>
            <button>Add cell</button>
          </Picker>
        </I18nextProvider>,
      );
      const trigger = screen.getByRole("button", { name: "Add cell" });
      await user.click(trigger);
      return { user, onSelect, trigger };
    }

    describe.each(locales)("$lng", (locale) => {
      const { workbook, common, byline } = locale;
      const copy = workbook.cellPicker[kind];

      it("renders translated controls and distinguishes empty lists from searches without matches", async () => {
        const request = server.mount(list, { body: [] });
        const { user } = await open(locale);
        const search = screen.getByRole("textbox", { name: copy.search });
        expect(search).toHaveAttribute("placeholder", copy.search);
        expect(await screen.findByText(copy.empty)).toBeInTheDocument();
        if (kind === "macro") {
          expect(
            screen.getByRole("combobox", { name: workbook.cellPicker.macro.language }),
          ).toHaveTextContent(workbook.cellPicker.macro.all);
        }
        await user.type(search, "  leaf  ");
        await waitFor(() => expect(request.calls.at(-1)?.query.search).toBe("leaf"));
        expect(await screen.findByText(copy.noMatches)).toBeInTheDocument();
        expect(screen.queryByText(copy.empty)).not.toBeInTheDocument();

        await user.click(screen.getByRole("button", { name: copy.create }));
        expect(screen.getByText(copy.create)).toBeInTheDocument();
        const input = screen.getByRole("textbox", { name: copy.name });
        expect(input).toHaveAttribute("placeholder", copy.name);
        if (kind === "protocol") {
          const family = screen.getByRole("combobox", { name: common.protocols.family });
          expect(family).toHaveTextContent("MultispeQ");
          await user.click(family);
          expect(
            screen.getByRole("option", { name: workbook.cellPicker.protocol.mobile }),
          ).toHaveAttribute("aria-disabled", "true");
          await user.click(
            screen.getByRole("option", { name: workbook.cellPicker.protocol.generic }),
          );
          expect(family).toHaveTextContent(workbook.cellPicker.protocol.generic);
        } else {
          expect(
            screen.getByRole("combobox", { name: workbook.cellPicker.macro.language }),
          ).toHaveTextContent("Python");
        }
        const submit = screen.getByRole("button", { name: common.common.create });
        expect(submit).toBeDisabled();
        expect(submit.querySelector(".lucide-plus")).toBeInTheDocument();
        await user.type(input, "Draft");
        await user.click(screen.getByRole("button", { name: common.common.back }));
        expect(screen.getByPlaceholderText(copy.search)).toHaveValue("  leaf  ");
        await user.click(screen.getByRole("button", { name: copy.create }));
        expect(screen.getByPlaceholderText(copy.name)).toHaveValue("Draft");
      });

      it("shows loading, failure and retry in the active locale, then recovers", async () => {
        const { promise, resolve } = Promise.withResolvers<void>();
        server.mount(list, { status: 500, unblock: promise });
        const { user } = await open(locale);
        try {
          expect(screen.getByRole("status")).toHaveTextContent(copy.loading);
          expect(screen.queryByText(copy.empty)).not.toBeInTheDocument();
        } finally {
          resolve();
        }
        expect(await screen.findByRole("alert")).toHaveTextContent(copy.error);
        const retry = server.mount(list, { body: rows });
        await user.click(screen.getByRole("button", { name: common.errors.tryAgain }));
        expect(await screen.findByText(rows[0].name)).toBeInTheDocument();
        expect(retry.callCount).toBe(1);
        expect(screen.queryByRole("alert")).not.toBeInTheDocument();
      });

      it("credits only named authors, preserves product labels and selects a complete cell", async () => {
        server.mount(list, { body: rows });
        const { user, trigger, onSelect } = await open(locale);
        const first = await screen.findByRole("button", { name: new RegExp(rows[0].name) });
        const second = screen.getByRole("button", { name: new RegExp(rows[1].name) });
        expect(within(first).getByText(details[0])).toBeInTheDocument();
        expect(within(second).getByText(details[1])).toBeInTheDocument();
        expect(within(first).getByText(byline)).toBeInTheDocument();
        expect(screen.getAllByText(byline)).toHaveLength(1);
        expect(within(second).queryByText(common.common.unknown)).not.toBeInTheDocument();
        if (kind === "protocol") {
          expect(within(first).getByText(common.common.preferred)).toBeInTheDocument();
          expect(within(second).queryByText(common.common.preferred)).not.toBeInTheDocument();
        }
        await user.click(first);
        expect(onSelect).toHaveBeenCalledOnce();
        expect(onSelect.mock.lastCall).toMatchObject([
          { type: kind, isCollapsed: false, payload: { ...payload, name: rows[0].name } },
        ]);
        expect(trigger).toHaveAttribute("aria-expanded", "false");
      });
    });

    it("trims a new name, creates the resource once and returns a cell", async () => {
      server.mount(list, { body: [] });
      const request = server.mount(create, { body: created, status: 201 });
      const { user, onSelect, trigger } = await open();
      const copy = enWorkbook.cellPicker[kind];
      await user.click(screen.getByRole("button", { name: copy.create }));
      const input = screen.getByPlaceholderText(copy.name);
      await user.type(input, `  ${created.name}  `);
      await user.click(screen.getByRole("button", { name: "Create" }));
      await waitFor(() => expect(onSelect).toHaveBeenCalledOnce());
      expect(request.callCount).toBe(1);
      expect(request.body).toMatchObject({ name: created.name });
      expect(onSelect.mock.lastCall).toMatchObject([
        { type: kind, isCollapsed: false, payload: { ...createdPayload, name: created.name } },
      ]);
      expect(trigger).toHaveAttribute("aria-expanded", "false");
    });
  },
);
