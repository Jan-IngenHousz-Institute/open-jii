export function responses(step, call, signed, answer = "9") {
  const id = "fc_" + step;
  const item = call
    ? {
        type: "function_call",
        status: "completed",
        name: call[0],
        arguments: JSON.stringify(call[1]),
        call_id: "call_" + step,
        id,
      }
    : {
        type: "message",
        status: "completed",
        role: "assistant",
        id,
        content: [{ type: "output_text", text: answer, annotations: [] }],
      };
  const response = {
    id: "resp_" + step,
    model: "fixture",
    created_at: 1,
    status: "completed",
    output: [item],
    usage: { input_tokens: 1000, output_tokens: 10, total_tokens: 1010 },
  };
  return [
    { type: "response.created", response: { ...response, status: "in_progress", output: [] } },
    {
      type: "response.output_item.added",
      output_index: 0,
      item: call ? { ...item, arguments: "" } : { ...item, content: [] },
    },
    call
      ? {
          type: "response.function_call_arguments.delta",
          output_index: 0,
          item_id: id,
          delta: item.arguments,
        }
      : {
          type: "response.output_text.delta",
          output_index: 0,
          content_index: 0,
          item_id: id,
          delta: answer,
        },
    {
      type: "response.output_item.done",
      output_index: 0,
      item: signed && call ? { ...item, encrypted_content: "synthetic-" + step } : item,
    },
    { type: "response.completed", response },
  ];
}
