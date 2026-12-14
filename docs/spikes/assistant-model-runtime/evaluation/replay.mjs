import { isDeepStrictEqual } from "node:util";

// Keep one instance per task. The SDK's reconstructed call omits Gemini's opaque state.
export function geminiReplay() {
  const items = new Map();
  function observe(item) {
    if (item?.type !== "function_call") return;
    if (!item.call_id) throw Error("Missing Gemini call id");
    if (typeof item.encrypted_content !== "string" || !item.encrypted_content.trim()) return;
    const previous = items.get(item.call_id);
    if (previous && previous.encrypted_content !== item.encrypted_content)
      throw Error("Conflicting Gemini signatures");
    items.set(item.call_id, structuredClone(item));
  }
  return {
    observeEvent(event) {
      if (event.type === "response.output_item.done") observe(event.item);
      if (event.type === "response.completed") event.response.output.forEach(observe);
    },
    restore(input) {
      return input.map((item) => {
        if (item.type !== "function_call") return item;
        const saved = items.get(item.call_id);
        if (
          !saved ||
          saved.name !== item.name ||
          !isDeepStrictEqual(JSON.parse(saved.arguments), JSON.parse(item.arguments))
        ) {
          throw Error("Cannot replay the original Gemini call");
        }
        return structuredClone(saved);
      });
    },
  };
}
