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

export function messages(step, call, answer = "9") {
  const block = call
    ? { type: "tool_use", id: "tool_" + step, name: call[0], input: {} }
    : { type: "text", text: "" };
  return [
    {
      type: "message_start",
      message: {
        id: "msg_" + step,
        model: "fixture",
        type: "message",
        role: "assistant",
        content: [],
        usage: { input_tokens: 1000, output_tokens: 0 },
      },
    },
    { type: "content_block_start", index: 0, content_block: block },
    {
      type: "content_block_delta",
      index: 0,
      delta: call
        ? { type: "input_json_delta", partial_json: JSON.stringify(call[1]) }
        : { type: "text_delta", text: answer },
    },
    { type: "content_block_stop", index: 0 },
    {
      type: "message_delta",
      delta: { stop_reason: call ? "tool_use" : "end_turn", stop_sequence: null },
      usage: { output_tokens: 10 },
    },
    { type: "message_stop" },
  ];
}
export function chat(step, call, answer = "9") {
  const meta = {
    id: "chat_" + step,
    model: "fixture",
    created: 1,
    object: "chat.completion.chunk",
  };
  const delta = call
    ? {
        tool_calls: [
          {
            index: 0,
            id: "call_" + step,
            type: "function",
            function: { name: call[0], arguments: JSON.stringify(call[1]) },
          },
        ],
      }
    : { content: answer };
  return [
    {
      ...meta,
      choices: [{ index: 0, delta: { role: "assistant", ...delta }, finish_reason: null }],
    },
    { ...meta, choices: [{ index: 0, delta: {}, finish_reason: call ? "tool_calls" : "stop" }] },
    {
      ...meta,
      choices: [],
      usage: { prompt_tokens: 1000, completion_tokens: 10, total_tokens: 1010 },
    },
  ];
}
