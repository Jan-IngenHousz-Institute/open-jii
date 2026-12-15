import type { Page } from "@playwright/test";
import { expect } from "@playwright/test";

// Keep the interval reference and the waits visible together in the editor.
export const pulseExample = `[
  {
    "v_arrays": [[1000, 2000]],
    "set_repeats": 4,
    "_protocol_set_": [
      {
        "label": "Probe",
        "pulses": [10],
        "pulse_distance": ["@s0"],
        "pulse_length": [[30]],
        "pulsed_lights": [[3]],
        "pulsed_lights_brightness": [[80]],
        "detectors": [[1]],
        "protocols_delay": 250
      }
    ]
  }
]`;

export async function enterPulseExample(page: Page, code = pulseExample) {
  await page.getByRole("combobox", { name: "Sensor Family" }).click();
  await page.getByRole("option", { name: /MultispeQ/i }).click();
  await page.getByRole("textbox", { name: "Name", exact: true }).fill("Pulse interval test");
  await page.getByRole("button", { name: "Next", exact: true }).click();
  const editor = page.locator('.cm-content[contenteditable="true"]');
  // Wait for CodeMirror's starter text, then replace it without a pending mouse selection.
  await expect(editor).toHaveText(/\[\s*\{\s*\}\s*\]/);
  await editor.focus();
  await editor.press("ControlOrMeta+a");
  await page.keyboard.insertText(code);
  return editor;
}
