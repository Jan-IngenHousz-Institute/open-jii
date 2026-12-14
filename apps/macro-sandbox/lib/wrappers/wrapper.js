const fs = require("fs");
const vm = require("vm");
const { isNativeError } = require("node:util/types");

const { parse, stringify } = JSON;

// 1. PATHS
const args = process.argv.slice(2);
const scriptPath = args[0];
const inputPath = args[1];

if (!scriptPath || !inputPath) {
  console.log(
    stringify({
      status: "error",
      results: [],
      errors: ["Missing required arguments: expected <script_path> and <input_path>"],
    }),
  );
  process.exit(0);
}

// 2. LOAD HELPERS
let helpersCode = "";
try {
  const path = require("path");
  const helpersPath = path.join(__dirname, "../src/helpers/helpers.js");
  helpersCode = fs.readFileSync(helpersPath, "utf8");
} catch (e) {
  console.log(
    stringify({
      status: "error",
      results: [],
      errors: [`Failed to load helpers: ${e.message}`],
    }),
  );
  process.exit(0);
}

// 3. READ DATA & SCRIPT
let batchItems = [];
let userCode = "";

try {
  const inputContent = fs.readFileSync(inputPath, "utf8");
  batchItems = parse(inputContent);
  userCode = fs.readFileSync(scriptPath, "utf8");
} catch (e) {
  console.log(stringify({ status: "error", results: [], errors: [`IO Error: ${e.message}`] }));
  process.exit(0);
}

// Compiled once, evaluated in each row's own realm. Only JSON strings cross
// the boundary, including the result of a user-defined toJSON or a thrown value.
const wrappedCode = `
${helpersCode}
function executeMacro() {
${userCode}
}

// Top-level var preserves this.json, this.input_data and this.ctx in non-strict macros.
var json, input_data, ctx, output;
(() => {
  const { getOwnPropertyDescriptor, freeze, values, setPrototypeOf } = Object;
  const { isArray } = Array;
  const { parse, stringify } = JSON;
  const isError = Error.isError;
  const asString = String;
  const unreadable = "the macro threw a value that cannot be read as an error message";

  // Node constructs timeout errors after interrupting the script. Prevent new
  // setters on the prototypes while allowing subclasses to override name/message.
  for (const type of [Object, Error, EvalError, RangeError, ReferenceError, SyntaxError,
                      TypeError, URIError, AggregateError, SuppressedError]) {
    Object.preventExtensions(type.prototype);
  }

  // Descriptor inspection itself would invoke a proxy trap.
  const proxies = new WeakSet();
  const isProxy = proxies.has.bind(proxies);
  const mark = proxies.add.bind(proxies);
  const NativeProxy = Proxy;
  const revocable = NativeProxy.revocable;
  Proxy = new NativeProxy(NativeProxy, {
    construct(_, args) {
      const proxy = new NativeProxy(args[0], args[1]);
      mark(proxy);
      return proxy;
    },
  });
  Proxy.revocable = (target, handler) => {
    const pair = revocable(target, handler);
    mark(pair.proxy);
    return pair;
  };

  function errorMessage(error) {
    if (error === null || (typeof error !== "object" && typeof error !== "function")) {
      return asString(error);
    }
    if (isProxy(error)) return unreadable;
    const message = getOwnPropertyDescriptor(error, "message")?.value;
    if (typeof message === "string") return message;
    return isError(error) ? "" : unreadable;
  }

  function freezeContext(value) {
    if (value !== null && typeof value === "object") {
      if (!isArray(value)) setPrototypeOf(value, null);
      for (const entry of values(value)) freezeContext(entry);
      freeze(value);
    }
    return value;
  }

  let invalidOutput = false;
  try {
    const item = parse(inputJSON);
    json = item.data;
    input_data = parse(inputJSON).data;
    ctx = freezeContext(item.context ?? {});
    output = { __proto__: null };
    const result = executeMacro();
    invalidOutput = true;
    return stringify({ __proto__: null, output: result === undefined ? output : result });
  } catch (error) {
    const message = errorMessage(error);
    return stringify({
      __proto__: null,
      errorKind: invalidOutput ? "invalid_output" : "runtime_error",
      error: invalidOutput ? "output cannot be sent as JSON: " + message : message,
    });
  }
})();
`;

let script;
try {
  script = new vm.Script(wrappedCode);
} catch (e) {
  console.log(
    stringify({
      status: "error",
      results: [],
      errorKind: "runtime_error",
      errors: [`Script compilation failed: ${e.message}`],
    }),
  );
  process.exit(0);
}

const results = [];

for (const item of batchItems) {
  const context = vm.createContext(vm.constants.DONT_CONTEXTIFY, {
    codeGeneration: { strings: false, wasm: false },
    microtaskMode: "afterEvaluate",
  });
  Object.assign(context, {
    inputJSON: stringify(item),
    Date: undefined,
    performance: undefined,
    Temporal: undefined,
    FinalizationRegistry: undefined,
    WeakRef: undefined,
    globalThis: undefined,
    Function: undefined,
    eval: undefined,
  });

  try {
    const text = script.runInContext(context, { timeout: 1000, displayErrors: false });
    const row = typeof text === "string" ? parse(text) : null;
    if (row && Object.hasOwn(row, "output")) {
      results.push({ id: item.id, success: true, output: row.output });
    } else {
      results.push({
        id: item.id,
        success: false,
        errorKind: row?.errorKind ?? "invalid_output",
        error: row?.error ?? "output cannot be sent as JSON",
      });
    }
  } catch (e) {
    const timedOut =
      isNativeError(e) &&
      Object.getOwnPropertyDescriptor(e, "code")?.value === "ERR_SCRIPT_EXECUTION_TIMEOUT";
    results.push({
      id: item.id,
      success: false,
      errorKind: timedOut ? "timeout" : "runtime_error",
      error: timedOut ? "Script execution timed out after 1000ms" : "Macro execution failed",
    });
  }
}

// Wait for the pipe to flush before exiting, including for large batches.
process.stdout.write(stringify({ status: "success", results }) + "\n", () => process.exit(0));
