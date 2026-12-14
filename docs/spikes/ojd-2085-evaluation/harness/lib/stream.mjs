// One assistant turn over the frozen contract, timed on the client side of the backend.

/**
 * @param {object} o
 * @param {string} o.url  Full URL of POST /assistant-spike/stream.
 * @param {string} o.cookie  Session cookie pair; never stored in the record.
 * @param {{message: string, threadId?: string, runtime: string}} o.body
 * @param {{on: string, afterMs?: number}} [o.abortWhen]  Abort after the first chunk of this type.
 * @param {(chunk: object, ms: number) => void|Promise<void>} [o.onChunk]  Called per parsed chunk.
 * @param {number} [o.timeoutMs]  Hard client timeout; the turn is recorded as `clientTimeout`.
 */
export async function streamTurn({ url, cookie, body, abortWhen, onChunk, timeoutMs = 180_000 }) {
  const controller = new AbortController();
  const t0 = performance.now();
  const ms = () => Math.round(performance.now() - t0);
  const rec = {
    startedAt: new Date().toISOString(),
    status: null,
    turnId: null,
    contentType: null,
    streamHeader: null,
    preStreamBody: null,
    events: [],
    ttfbMs: null,
    ttftMs: null,
    turnMs: null,
    done: false,
    finished: false,
    error: null,
    transportError: null,
    aborted: null,
    clientTimeout: false,
  };
  let abortTimer = null;
  const hardTimer = setTimeout(() => {
    rec.clientTimeout = true;
    controller.abort();
  }, timeoutMs);
  const abort = (reason) => {
    if (rec.aborted) return;
    rec.aborted = { atMs: ms(), reason };
    controller.abort();
  };

  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "text/event-stream", cookie },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    rec.status = res.status;
    rec.turnId = res.headers.get("x-assistant-turn-id");
    rec.contentType = res.headers.get("content-type");
    rec.streamHeader = res.headers.get("x-vercel-ai-ui-message-stream");
    if (res.status !== 200 || !res.body) {
      rec.preStreamBody = (await res.text()).slice(0, 2000);
      rec.turnMs = ms();
      return rec;
    }
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      if (rec.ttfbMs === null) rec.ttfbMs = ms();
      buffer += decoder.decode(value, { stream: true });
      let cut;
      while ((cut = buffer.indexOf("\n\n")) >= 0) {
        const block = buffer.slice(0, cut);
        buffer = buffer.slice(cut + 2);
        const data = block
          .split("\n")
          .filter((l) => l.startsWith("data:"))
          .map((l) => l.slice(5).replace(/^ /, ""))
          .join("\n");
        if (!data) continue;
        const at = ms();
        if (data === "[DONE]") {
          rec.done = true;
          rec.events.push({ ms: at, chunk: "[DONE]" });
          continue;
        }
        let chunk;
        try {
          chunk = JSON.parse(data);
        } catch {
          chunk = { type: "unparsed", raw: data.slice(0, 500) };
        }
        rec.events.push({ ms: at, chunk });
        if (chunk.type === "text-delta" && rec.ttftMs === null) rec.ttftMs = at;
        if (chunk.type === "finish") rec.finished = true;
        if (chunk.type === "error") rec.error = chunk.errorText ?? "";
        if (onChunk) await onChunk(chunk, at);
        if (abortWhen && chunk.type === abortWhen.on && !abortTimer && !rec.aborted) {
          abortTimer = setTimeout(() => abort(`after ${abortWhen.on}`), abortWhen.afterMs ?? 0);
        }
      }
    }
  } catch (err) {
    if (!rec.aborted && !rec.clientTimeout)
      rec.transportError = String(err?.cause?.code ?? err?.name ?? err);
  } finally {
    clearTimeout(hardTimer);
    clearTimeout(abortTimer);
    rec.turnMs = ms();
  }
  return rec;
}

/** Derived views of a recorded turn, shared by the runner and the scorer. */
export function digest(rec) {
  const chunks = rec.events.map((e) => e.chunk).filter((c) => c !== "[DONE]");
  const text = chunks
    .filter((c) => c.type === "text-delta")
    .map((c) => c.delta ?? c.textDelta ?? "")
    .join("");
  const calls = chunks
    .filter((c) => c.type === "tool-input-available")
    .map((c) => ({ id: c.toolCallId, name: c.toolName, input: c.input }));
  const outputs = Object.fromEntries(
    chunks.filter((c) => c.type === "tool-output-available").map((c) => [c.toolCallId, c.output]),
  );
  const toolErrors = Object.fromEntries(
    chunks.filter((c) => c.type === "tool-output-error").map((c) => [c.toolCallId, c.errorText]),
  );
  const usage = chunks.find((c) => c.type === "data-usage")?.data ?? null;
  const deltas = rec.events.filter((e) => e.chunk?.type === "text-delta");
  return {
    text,
    calls,
    outputs,
    toolErrors,
    usage,
    deltaCount: deltas.length,
    deltaSpreadMs: deltas.length ? deltas.at(-1).ms - deltas[0].ms : null,
  };
}
