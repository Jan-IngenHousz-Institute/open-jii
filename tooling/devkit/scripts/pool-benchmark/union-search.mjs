import { AsyncLocalStorage } from "node:async_hooks";

const sourceTypes = new Map([
  ["experiments", "experiment"],
  ["protocols", "protocol"],
  ["macros", "macro"],
  ["workbooks", "workbook"],
  ["calibration_definitions", "calibration_definition"],
  ["organizations", "organization"],
  ["iot_devices", "device"],
  ["experiment_dashboards", "dashboard"],
  ["experiment_visualizations", "visualization"],
]);
const metaColumns = {
  protocol: "family",
  macro: "language",
  calibration_definition: "family",
  organization: "type",
  device: "device_type",
};

function sourceType(statement) {
  const tokens = statement.matchAll(/'(?:''|[^'])*'|"(?:""|[^"])*"|[()]|\bfrom\b/gi);
  let depth = 0;
  let nextIsSource = false;
  for (const [token] of tokens) {
    if (nextIsSource) return sourceTypes.get(token.slice(1, -1));
    if (token === "(") depth++;
    if (token === ")") depth--;
    if (depth === 0 && token.toLowerCase() === "from") nextIsSource = true;
  }
}

export function captureSearchQueries(client) {
  const traces = new AsyncLocalStorage();
  const unsafe = client.unsafe;
  client.unsafe = (statement, parameters, options) => {
    const pending = unsafe(statement, parameters, options);
    const trace = traces.getStore();
    if (!trace) return pending;

    const type = sourceType(statement);
    if (!type) throw new Error("Unrecognized search query");

    const values = pending.values.bind(pending);
    pending.values = async () => {
      const queuedAt = performance.now();
      const rows = await values();
      trace.push({
        type,
        statement,
        parameters,
        columns: rows.columns.map((column) => column.name),
        pid: rows.state.pid,
        queuedAt,
        completeAt: performance.now(),
      });
      return rows;
    };
    return pending;
  };
  return async (execute) => {
    const queries = [];
    const result = await traces.run(queries, execute);
    if (!result.isSuccess()) return { result, queries };
    if (queries.length !== 9 || new Set(queries.map((row) => row.type)).size !== 9) {
      throw new Error(
        "Expected one query for each of the nine searchable types, got " +
          queries.map((row) => row.type),
      );
    }
    return { result, queries };
  };
}

export function unionQuery(queries, limit) {
  const parameters = [];
  const branches = queries.map(({ type, statement, parameters: args, columns }) => {
    const column = (name) => {
      const index = columns.indexOf(name);
      if (index < 0) throw new Error(type + " query is missing column " + name);
      return "c" + index;
    };
    const position = (fromEnd) => "c" + (columns.length - fromEnd);
    const parented = type === "dashboard" || type === "visualization";
    const name = column("name");
    const id = column("id");
    const meta = metaColumns[type] ? column(metaColumns[type]) + "::text" : "NULL::text";
    const title =
      type === "device" ? "COALESCE(" + name + ", " + column("serial_number") + ")" : name;
    const subtitle =
      type === "device"
        ? "CASE WHEN " + name + " IS NOT NULL THEN " + column("serial_number") + " END"
        : column("description");
    const parent = parented
      ? "json_build_object('type', 'experiment', 'id', " +
        position(2) +
        ", 'title', " +
        position(1) +
        ")"
      : "NULL::json";
    const score = position(parented ? 3 : 1);
    const shifted = statement.replace(
      /\$(\d+)/g,
      (_, index) => "$" + (parameters.length + Number(index)),
    );
    parameters.push(...args);
    return `SELECT '${type}' AS type, ${id} AS id, ${title} AS title, ${subtitle} AS subtitle,
             ${meta} AS meta, ${parent} AS parent, ${score} AS score
             FROM (${shifted}) AS candidate(${columns.map((_, i) => "c" + i).join(", ")})`;
  });
  parameters.push(limit);
  return {
    statement:
      branches.join("\nUNION ALL\n") + "\nORDER BY score DESC, id LIMIT $" + parameters.length,
    parameters,
  };
}
