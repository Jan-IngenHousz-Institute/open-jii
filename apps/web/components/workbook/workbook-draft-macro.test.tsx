import { createMacroCell, createMacroDetail, createQuestionCell } from "@/test/factories";
import { server } from "@/test/msw/server";
import { render, screen, userEvent, waitFor } from "@/test/test-utils";
import { it, expect } from "vitest";

import { contract } from "@repo/api/contract";

import { WorkbookDraftEditor } from "./workbook-draft-editor";

it("runs the displayed language and unsaved UTF-8 code from a draft macro cell", async () => {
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
  let finishSave!: () => void;
  const unblock = new Promise<void>((resolve) => (finishSave = resolve));
  const save = server.mount(contract.macros.updateMacro, { body: macro, unblock });
  const savedRun = server.mount(contract.macros.executeMacro);
  const inline = server.mount(contract.macros.executeMacroInline, {
    body: {
      success: true,
      macro_id: crypto.randomUUID(),
      codeSource: "inline",
      output: { value: 12 },
    },
  });
  const user = userEvent.setup();
  render(
    <WorkbookDraftEditor id="workbook" name="Draft" initialCells={[question, cell]} canEdit />,
  );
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
