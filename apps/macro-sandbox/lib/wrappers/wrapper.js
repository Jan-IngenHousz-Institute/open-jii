const fs = require("fs");
const vm = require("vm");
const { isNativeError, isProxy } = require("node:util/types");

const { assign, create, freeze, getOwnPropertyDescriptor, keys } = Object;
const { isArray } = Array;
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

// Wrap user code in a function to allow top-level 'return' statements
const wrappedCode = `
function executeMacro() { 
${userCode} 
}
(() => {
    let invalidOutput = false;
    try {
        output = { __proto__: null };
        const result = executeMacro();
        invalidOutput = true;
        const serialized = stringifyMacroOutput(result === undefined ? output : result);
        if (serialized === undefined) throw "unsupported output";
        return serialized;
    } catch (error) {
        return { error, invalidOutput };
    }
})();
`;

// The VM timer has stopped. Inspect only own data properties on non-proxies.
function ownData(value, key) {
  if (value == null || isProxy(value)) return undefined;
  return getOwnPropertyDescriptor(value, key)?.value;
}

function errorMessage(thrown) {
  if (thrown === null || (typeof thrown !== "object" && typeof thrown !== "function")) {
    return String(thrown);
  }
  const message = ownData(thrown, "message");
  if (typeof message === "string") return message;
  if (isNativeError(thrown)) return "";
  return "the macro threw a value that cannot be read as an error message";
}

// Clone data preserving its type (array vs plain object).
function cloneData(data) {
  if (isArray(data)) return data.slice();
  if (data !== null && typeof data === "object") {
    const obj = create(null);
    assign(obj, data);
    return obj;
  }
  return data;
}

// Deep-clone and recursively freeze, so `ctx` is read-only to macro code and a
// mutation can never leak into the next item through the shared compiled context.
function deepFreezeClone(value) {
  if (isArray(value)) {
    return freeze(value.map(deepFreezeClone));
  }
  if (value !== null && typeof value === "object") {
    const obj = create(null);
    for (const key of keys(value)) {
      obj[key] = deepFreezeClone(value[key]);
    }
    return freeze(obj);
  }
  return value;
}

// 4. CREATE CONTEXT ONCE
// Minimal sandbox: no Date, performance, setTimeout, process, require, eval
const sandbox = {
  json: null,
  input_data: null,
  ctx: create(null),
  console: { log: () => {} },
  Date: undefined,
  performance: undefined,
  Temporal: undefined,
  setTimeout: undefined,
  setInterval: undefined,
  setImmediate: undefined,
  clearTimeout: undefined,
  clearInterval: undefined,
  clearImmediate: undefined,
  process: undefined,
  require: undefined,
  global: undefined,
  globalThis: undefined,
  Function: undefined,
  eval: undefined,
  Array: Array,
  String: String,
  Number: Number,
  Boolean: Boolean,
  Math: Math,
  JSON: create(null, {
    parse: { value: parse, enumerable: true },
    stringify: { value: stringify, enumerable: true },
  }),
};

const context = vm.createContext(sandbox, {
  codeGeneration: {
    strings: false,
    wasm: false,
  },
});

freeze(Object.prototype);
freeze(Array.prototype);
freeze(String.prototype);
freeze(Number.prototype);
freeze(Boolean.prototype);

try {
  vm.runInContext(helpersCode, context);
  // Node constructs timeout errors in the VM realm after interrupting the script.
  vm.runInContext(
    `
      let output;
      const stringifyMacroOutput = JSON.stringify;
      for (const type of [Object, Error, EvalError, RangeError, ReferenceError, SyntaxError,
                          TypeError, URIError, AggregateError, SuppressedError]) {
        Object.freeze(type.prototype);
      }
    `,
    context,
  );
} catch (e) {
  console.log(
    stringify({ status: "error", results: [], errors: [`Helper setup failed: ${e.message}`] }),
  );
  process.exit(0);
}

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

let results = [];

// 5. EXECUTION LOOP
for (const item of batchItems) {
  sandbox.json = cloneData(item.data);
  sandbox.input_data = cloneData(item.data);
  sandbox.ctx = item.context ? deepFreezeClone(item.context) : create(null);

  let errorKind = "runtime_error";
  try {
    const result = script.runInContext(context, { timeout: 1000, displayErrors: false });
    if (typeof result === "string") {
      results.push({ id: item.id, success: true, output: parse(result) });
    } else {
      const message = errorMessage(ownData(result, "error"));
      const invalid = ownData(result, "invalidOutput") === true;
      results.push({
        id: item.id,
        success: false,
        errorKind: invalid ? "invalid_output" : "runtime_error",
        error: invalid ? `output cannot be sent as JSON: ${message}` : message,
      });
    }
  } catch (e) {
    if (isNativeError(e) && ownData(e, "code") === "ERR_SCRIPT_EXECUTION_TIMEOUT") {
      errorKind = "timeout";
    }
    results.push({
      id: item.id,
      success: false,
      errorKind,
      error: errorMessage(e),
    });
  }
}

// 6. OUTPUT
console.log(stringify({ status: "success", results: results }));
