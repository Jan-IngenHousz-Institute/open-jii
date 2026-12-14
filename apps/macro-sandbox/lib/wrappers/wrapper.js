const fs = require("fs");
const vm = require("vm");
const { isNativeError, isProxy } = require("node:util/types");

// 1. PATHS
const args = process.argv.slice(2);
const scriptPath = args[0];
const inputPath = args[1];

if (!scriptPath || !inputPath) {
  console.log(
    JSON.stringify({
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
    JSON.stringify({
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
  batchItems = JSON.parse(inputContent);
  userCode = fs.readFileSync(scriptPath, "utf8");
} catch (e) {
  console.log(JSON.stringify({ status: "error", results: [], errors: [`IO Error: ${e.message}`] }));
  process.exit(0);
}

// Wrap user code in a function to allow top-level 'return' statements
const wrappedCode = `
function executeMacro() { 
${userCode} 
}
try {
    var macroResult = executeMacro();
    if (macroResult !== undefined) {
        output = macroResult;
    }
    null;
} catch (error) {
    ({ error });
}
`;

// The VM timer has stopped. Inspect only own data properties on non-proxies.
function errorMessage(thrown) {
  if (thrown === null || (typeof thrown !== "object" && typeof thrown !== "function")) {
    return String(thrown);
  }
  if (!isProxy(thrown)) {
    const message = Object.getOwnPropertyDescriptor(thrown, "message")?.value;
    if (typeof message === "string") return message;
  }
  return "the macro threw a value that cannot be read as an error message";
}

// Clone data preserving its type (array vs plain object).
function cloneData(data) {
  if (Array.isArray(data)) return data.slice();
  if (data !== null && typeof data === "object") {
    const obj = Object.create(null);
    Object.assign(obj, data);
    return obj;
  }
  return data;
}

// Deep-clone and recursively freeze, so `ctx` is read-only to macro code and a
// mutation can never leak into the next item through the shared compiled context.
function deepFreezeClone(value) {
  if (Array.isArray(value)) {
    return Object.freeze(value.map(deepFreezeClone));
  }
  if (value !== null && typeof value === "object") {
    const obj = Object.create(null);
    for (const key of Object.keys(value)) {
      obj[key] = deepFreezeClone(value[key]);
    }
    return Object.freeze(obj);
  }
  return value;
}

// 4. CREATE CONTEXT ONCE
// Minimal sandbox: no Date, performance, setTimeout, process, require, eval
const sandbox = {
  json: null,
  input_data: null,
  ctx: Object.create(null),
  output: Object.create(null),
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
  Object: Object,
  Array: Array,
  String: String,
  Number: Number,
  Boolean: Boolean,
  Math: Math,
  JSON: Object.create(null, {
    parse: { value: JSON.parse, enumerable: true },
    stringify: { value: JSON.stringify, enumerable: true },
  }),
};

const context = vm.createContext(sandbox, {
  codeGeneration: {
    strings: false,
    wasm: false,
  },
});

Object.freeze(Object.prototype);
Object.freeze(Array.prototype);
Object.freeze(String.prototype);
Object.freeze(Number.prototype);
Object.freeze(Boolean.prototype);

try {
  vm.runInContext(helpersCode, context);
} catch (e) {
  console.log(
    JSON.stringify({ status: "error", results: [], errors: [`Helper setup failed: ${e.message}`] }),
  );
  process.exit(0);
}

let script;
try {
  script = new vm.Script(wrappedCode);
} catch (e) {
  console.log(
    JSON.stringify({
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
  sandbox.ctx = item.context ? deepFreezeClone(item.context) : Object.create(null);
  sandbox.output = Object.create(null);

  let errorKind = "runtime_error";
  try {
    // Node 26 creates timeout errors in the VM realm. A macro throw completes
    // the in-context catch above, whereas a VM timeout interrupts the script.
    const failure = script.runInContext(context, { timeout: 1000, displayErrors: false });
    if (failure) {
      results.push({ id: item.id, success: false, errorKind, error: errorMessage(failure.error) });
      continue;
    }
    // Serialised per item, so an output JSON cannot carry, such as a BigInt or a cycle, fails its
    // own item instead of the whole batch.
    try {
      JSON.stringify(sandbox.output);
    } catch (e) {
      errorKind = "invalid_output";
      throw new Error(`output cannot be sent as JSON: ${errorMessage(e)}`);
    }
    results.push({
      id: item.id,
      success: true,
      output: sandbox.output,
    });
  } catch (e) {
    if (
      isNativeError(e) &&
      Object.getOwnPropertyDescriptor(e, "code")?.value === "ERR_SCRIPT_EXECUTION_TIMEOUT"
    ) {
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
console.log(JSON.stringify({ status: "success", results: results }));
