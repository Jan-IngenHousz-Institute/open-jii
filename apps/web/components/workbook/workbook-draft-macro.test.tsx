import { createMacroCell, createMacroDetail, createQuestionCell } from "@/test/factories";
import { server } from "@/test/msw/server";
import { render, screen, userEvent, waitFor } from "@/test/test-utils";
import { it, expect } from "vitest";

import { contract } from "@repo/api/contract";

import { WorkbookDraftEditor } from "./workbook-draft-editor";

function renderDraftMacro() {
  const macro = createMacroDetail({
    name: "Light",
    language: "javascript",
    code: btoa("output.value = 1"),
  });
  const cell = createMacroCell({
    payload: { macroId: macro.id, language: "python", name: macro.name },
  });
  const question = createQuestionCell({
    name: "Note",
    answer: "A",
    isAnswered: true,
    isCollapsed: true,
  });
  server.mount(contract.protocols.listProtocols, { body: [] });
  server.mount(contract.macros.listMacros, { body: [] });
  server.mount(contract.macros.getMacro, { body: macro });
  const savedRun = server.mount(contract.macros.executeMacro);
  const user = userEvent.setup();
  render(
    <WorkbookDraftEditor id="workbook" name="Draft" initialCells={[question, cell]} canEdit />,
  );
  return { macro, user, savedRun };
}

it("runs the displayed language and unsaved UTF-8 code from a draft macro cell", async () => {
  const { macro, user, savedRun } = renderDraftMacro();
  let finishSave!: () => void;
  const unblock = new Promise<void>((resolve) => (finishSave = resolve));
  const save = server.mount(contract.macros.updateMacro, { body: macro, unblock });
  const inline = server.mount(contract.macros.executeMacroInline, {
    body: {
      success: true,
      macro_id: crypto.randomUUID(),
      codeSource: "inline",
      output: { value: 12 },
    },
  });
  const editor = await screen.findByDisplayValue("output.value = 1");
  await user.type(editor, "2 // µ");
  await waitFor(() => expect(save.called).toBe(true), { timeout: 3000 });
  try {
    await user.click(screen.getByRole("button", { name: "Run Light" }));
    await waitFor(() => expect(inline.called).toBe(true));
  } finally {
    finishSave();
  }
  expect(inline.body).toEqual({
    language: "javascript",
    code: Buffer.from("output.value = 12 // µ").toString("base64"),
    data: {},
    context: { note: { answer: "A" } },
  });
  expect(save.callCount).toBe(1);
  expect(savedRun.called).toBe(false);
});

it("runs the empty source after a successful clear and lets the researcher edit again", async () => {
  const { macro, user, savedRun } = renderDraftMacro();
  const editor = await screen.findByDisplayValue("output.value = 1");
  const empty = { ...macro, code: "" };
  const save = server.mount(contract.macros.updateMacro, { body: empty });
  const refetch = server.mount(contract.macros.getMacro, { body: empty });
  const inline = server.mount(contract.macros.executeMacroInline, { status: 400 });
  await user.clear(editor);
  await waitFor(() => expect(refetch.called).toBe(true), { timeout: 3000 });
  expect(save.body).toEqual({ code: "" });
  await waitFor(() => expect(screen.getByLabelText("autosave.saved")).toBeInTheDocument());
  expect(editor).toHaveValue("");
  await user.click(screen.getByRole("button", { name: "Run Light" }));
  await waitFor(() => expect(inline.body).toMatchObject({ code: "" }));
  expect(savedRun.called).toBe(false);
  await user.type(editor, "output.value = 2");
  expect(editor).toHaveValue("output.value = 2");
  await waitFor(() => expect(save.body).toEqual({ code: btoa("output.value = 2") }), {
    timeout: 3000,
  });
});
