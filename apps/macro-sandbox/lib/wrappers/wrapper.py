import ast
from functools import cache
import sys
import json
import traceback
import os
import signal
import textwrap
import types

# 1. SETUP PATHS
# Add src/helpers to path
current_dir = os.path.dirname(os.path.abspath(__file__))
helpers_path = os.path.join(current_dir, "../src/helpers")
sys.path.insert(0, helpers_path)

# Import helper functions
try:
    from helpers import (
        ArrayNth, ArrayRange, ArrayUnZip, ArrayZip,
        GetIndexByLabel, GetLabelLookup, GetProtocolByLabel,
        MathLINREG, MathLN, MathLOG, MathMAX, MathMEAN, MathMEDIAN,
        MathMIN, MathROUND, MathSTDERR, MathSTDEV, MathSTDEVS,
        MathSUM, MathVARIANCE, info, warning, danger,
        MathMULTREG, MathEXPINVREG, MathPOLYREG, TransformTrace, calcSunAngle,
        NUMPY_HELPERS, SCIPY_HELPERS, load_numpy, load_scipy,
    )
except ImportError as e:
    print(json.dumps({"status": "error", "results": [], "errors": [f"Helper import failed: {e}"]}))
    sys.exit(0)

# Paths passed as command-line arguments from Lambda handler
if len(sys.argv) < 3:
    print(json.dumps({"status": "error", "results": [], "errors": ["Usage: python_wrapper.py <script_path> <input_json_path>"]}))
    sys.exit(0)

script_path = sys.argv[1]
input_path = sys.argv[2]

# 2. READ INPUT BATCH
try:
    with open(input_path, 'r') as f:
        batch_items = json.load(f)
except Exception as e:
    print(json.dumps({"status": "error", "results": [], "errors": [f"Failed to read input: {str(e)}"]}))
    sys.exit(0)

# 3. READ USER SCRIPT
try:
    with open(script_path, 'r') as f:
        user_code_str = f.read()

    # Wrap the macro in a function to allow 'return' statements
    wrapped_code = f"""
def execute_macro():
{textwrap.indent(user_code_str, '    ')}

__macro_result__ = execute_macro()
if isinstance(__macro_result__, dict):
    output.update(__macro_result__)
"""

    # Pre-compile the script once
    compiled_code = compile(wrapped_code, script_path, 'exec')
except Exception as e:
    print(json.dumps({"status": "error", "errorKind": "runtime_error", "results": [], "errors": [f"Failed to compile script: {str(e)}"]}))
    sys.exit(0)


@cache
def _input_lookups():
    # Match the failing instruction to json[...] without replacing the input dict.
    # A KeyError from ctx, a nested value or a local dict is not a missing input.
    return {
        (node.lineno, node.end_lineno, node.col_offset, node.end_col_offset)
        for node in ast.walk(ast.parse(wrapped_code))
        if isinstance(node, ast.Subscript) and isinstance(node.value, ast.Name)
        and node.value.id == "json" and isinstance(node.ctx, ast.Load)
    }


def _missing_input_key(error, data, original_keys):
    if original_keys is None or len(error.args) != 1 or type(error.args[0]) is not str:
        return None
    if error.args[0] in original_keys:
        return None
    tb = error.__traceback__
    while tb.tb_next:
        tb = tb.tb_next
    frame = tb.tb_frame
    if (frame.f_code.co_filename != script_path
            or frame.f_locals.get("json", frame.f_globals.get("json")) is not data):
        return None
    location = traceback.extract_tb(tb)[0]
    if (location.lineno, location.end_lineno, location.colno, location.end_colno) in _input_lookups():
        return error.args[0]


def _referenced_names(code):
    names = set(code.co_names)
    for const in code.co_consts:
        if isinstance(const, types.CodeType):
            names |= _referenced_names(const)
    return names


# Importing numpy, pandas and scipy is most of a call's start-up, so only a macro that
# names them pays for it. A macro has no getattr, globals or __import__ and can reach a
# library only by its name. The import happens here, ahead of the audit hook and
# outside the per-item timer that it could otherwise spend.
macro_names = _referenced_names(compiled_code)
libraries = {}
try:
    if "np" in macro_names or not NUMPY_HELPERS.isdisjoint(macro_names):
        load_numpy()
        import numpy as np
        libraries["np"] = np
    if "scipy" in macro_names or not SCIPY_HELPERS.isdisjoint(macro_names):
        load_scipy()
        import scipy
        libraries["scipy"] = scipy
    if "pd" in macro_names:
        # pandas imports SciPy itself for methods such as Kendall correlation and
        # spline interpolation, which would spend the timer.
        load_scipy()
        import pandas as pd
        libraries["pd"] = pd
except ImportError as e:
    print(json.dumps({"status": "error", "results": [], "errors": [f"Helper import failed: {e}"]}))
    sys.exit(0)

class SafeModule:
    """Blocks introspection on wrapped modules."""
    BLOCKED_ATTRS = {
        '__globals__', '__code__', '__builtins__', '__dict__', 
        '__class__', '__bases__', '__subclasses__', '__init__',
        '__loader__', '__spec__', '__package__'
    }
    
    def __init__(self, module):
        object.__setattr__(self, '_module', module)
        object.__setattr__(self, '_name', getattr(module, '__name__', 'SafeModule'))
    
    def __getattribute__(self, name):
        module = object.__getattribute__(self, '_module')
        
        if name in object.__getattribute__(self, 'BLOCKED_ATTRS'):
            raise AttributeError(f"access to '{name}' is restricted")
        
        if name.startswith('__') and name.endswith('__'):
            if name not in {'__name__', '__doc__'}:
                raise AttributeError(f"access to '{name}' is restricted")
        
        attr = getattr(module, name)
        
        if isinstance(attr, types.ModuleType):
            return SafeModule(attr)
        
        if isinstance(attr, (types.FunctionType, types.MethodType, types.BuiltinFunctionType)):
            return SafeCallable(attr)
        
        if isinstance(attr, type):
            return SafeClass(attr)
        
        return attr
    
    def __setattr__(self, name, value):
        raise AttributeError("Cannot modify module attributes")
    
    def __repr__(self):
        module = object.__getattribute__(self, '_module')
        return f"<SafeModule({getattr(module, '__name__', 'unknown')})>"

class SafeCallable:
    """Blocks __globals__ and other introspection on wrapped callables."""
    BLOCKED_ATTRS = {
        '__globals__', '__code__', '__builtins__', '__dict__',
        '__closure__', '__class__', '__func__', '__self__'
    }
    
    def __init__(self, func):
        object.__setattr__(self, '_func', func)
    
    def __call__(self, *args, **kwargs):
        func = object.__getattribute__(self, '_func')
        return func(*args, **kwargs)
    
    def __getattribute__(self, name):
        if name in ('_func',):
            return object.__getattribute__(self, name)
        
        if name in object.__getattribute__(self, 'BLOCKED_ATTRS'):
            raise AttributeError(f"access to '{name}' is restricted")
        
        if name.startswith('__') and name.endswith('__'):
            if name not in {'__name__', '__doc__', '__call__'}:
                raise AttributeError(f"access to '{name}' is restricted")
        
        func = object.__getattribute__(self, '_func')
        return getattr(func, name)
    
    def __repr__(self):
        func = object.__getattribute__(self, '_func')
        return f"<SafeCallable({func.__name__ if hasattr(func, '__name__') else 'unknown'})>"

class SafeClass:
    """Blocks __init__.__globals__ and similar on wrapped classes."""
    BLOCKED_ATTRS = {
        '__globals__', '__code__', '__builtins__', '__dict__',
        '__bases__', '__subclasses__', '__init__', '__class__'
    }
    
    def __init__(self, cls):
        object.__setattr__(self, '_cls', cls)
    
    def __call__(self, *args, **kwargs):
        cls = object.__getattribute__(self, '_cls')
        instance = cls(*args, **kwargs)
        return SafeInstance(instance)
    
    def __getattribute__(self, name):
        if name in ('_cls',):
            return object.__getattribute__(self, name)
        
        if name in object.__getattribute__(self, 'BLOCKED_ATTRS'):
            raise AttributeError(f"access to '{name}' is restricted")
        
        if name.startswith('__') and name.endswith('__'):
            if name not in {'__name__', '__doc__', '__call__'}:
                raise AttributeError(f"access to '{name}' is restricted")
        
        cls = object.__getattribute__(self, '_cls')
        return getattr(cls, name)
    
    def __repr__(self):
        cls = object.__getattribute__(self, '_cls')
        return f"<SafeClass({cls.__name__ if hasattr(cls, '__name__') else 'unknown'})>"

class SafeInstance:
    """Blocks introspection on instances while forwarding safe dunders."""
    BLOCKED_ATTRS = {
        '__globals__', '__code__', '__builtins__', '__dict__',
        '__class__', '__bases__', '__subclasses__', '__init__',
        '__loader__', '__spec__', '__package__', '__func__',
        '__self__', '__closure__',
    }
    SAFE_DUNDERS = {
        '__name__', '__doc__', '__str__', '__repr__', '__call__',
        '__len__', '__length_hint__',
        '__getitem__', '__setitem__', '__delitem__', '__contains__',
        '__iter__', '__next__', '__reversed__',
        '__bool__', '__hash__',
        '__add__', '__radd__', '__iadd__',
        '__sub__', '__rsub__', '__isub__',
        '__mul__', '__rmul__', '__imul__',
        '__truediv__', '__rtruediv__', '__itruediv__',
        '__floordiv__', '__rfloordiv__', '__ifloordiv__',
        '__mod__', '__rmod__', '__imod__',
        '__pow__', '__rpow__', '__ipow__',
        '__neg__', '__pos__', '__abs__', '__invert__',
        '__and__', '__rand__', '__iand__',
        '__or__', '__ror__', '__ior__',
        '__xor__', '__rxor__', '__ixor__',
        '__lt__', '__le__', '__eq__', '__ne__', '__gt__', '__ge__',
        '__int__', '__float__', '__complex__', '__index__',
        '__round__', '__trunc__', '__floor__', '__ceil__',
        '__enter__', '__exit__',
        '__format__',
    }
    
    def __init__(self, obj):
        object.__setattr__(self, '_obj', obj)
    
    def __getattribute__(self, name):
        if name == '_obj':
            return object.__getattribute__(self, name)
        
        if name in object.__getattribute__(self, 'BLOCKED_ATTRS'):
            raise AttributeError(f"access to '{name}' is restricted")
        
        if name.startswith('__') and name.endswith('__'):
            if name not in object.__getattribute__(self, 'SAFE_DUNDERS'):
                raise AttributeError(f"access to '{name}' is restricted")
        
        obj = object.__getattribute__(self, '_obj')
        attr = getattr(obj, name)
        
        # Wrap bound methods to prevent __globals__ access
        if callable(attr) and isinstance(attr, types.MethodType):
            return SafeCallable(attr)
        
        return attr
    
    def __setattr__(self, name, value):
        if name == '_obj':
            object.__setattr__(self, name, value)
            return
        obj = object.__getattribute__(self, '_obj')
        setattr(obj, name, value)
    
    # Delegate core protocols to avoid infinite recursion
    def __len__(self):
        return len(object.__getattribute__(self, '_obj'))
    
    def __getitem__(self, key):
        return object.__getattribute__(self, '_obj')[key]
    
    def __setitem__(self, key, value):
        object.__getattribute__(self, '_obj')[key] = value
    
    def __contains__(self, item):
        return item in object.__getattribute__(self, '_obj')
    
    def __iter__(self):
        return iter(object.__getattribute__(self, '_obj'))
    
    def __bool__(self):
        return bool(object.__getattribute__(self, '_obj'))
    
    def __str__(self):
        return str(object.__getattribute__(self, '_obj'))
    
    def __repr__(self):
        return repr(object.__getattribute__(self, '_obj'))

def _freeze(value):
    """Make ctx read-only to macro code: dicts become MappingProxyType and lists
    become tuples, recursively, so a macro cannot mutate shared upstream state."""
    if isinstance(value, dict):
        return types.MappingProxyType({k: _freeze(v) for k, v in value.items()})
    if isinstance(value, list):
        return tuple(_freeze(v) for v in value)
    return value


# Where a macro may read from: the interpreter, whose lazily imported modules open files
# under it, and the helpers. Nothing else on the host, and nowhere at all to write.
READABLE_ROOTS = tuple(
    os.path.realpath(root) for root in (sys.prefix, sys.base_prefix, helpers_path)
)
WRITE_MODE_CHARS = set("wax+")
WRITE_FLAGS = os.O_WRONLY | os.O_RDWR | os.O_CREAT | os.O_TRUNC | os.O_APPEND

# Audit events a macro never raises and an escape always does: sockets and the clients
# built on them, other processes, and anything that changes the filesystem.
DENIED_EVENT_PREFIXES = (
    "socket.",
    "urllib.",
    "http.client.",
    "ftplib.",
    "smtplib.",
    "poplib.",
    "imaplib.",
    "nntplib.",
    "telnetlib.",
    "subprocess.",
    "os.system",
    "os.exec",
    "os.posix_spawn",
    "os.spawn",
    "os.fork",
    "os.kill",
    "os.remove",
    "os.rename",
    "os.rmdir",
    "os.mkdir",
    "os.chmod",
    "os.chown",
    "os.link",
    "os.symlink",
    "os.truncate",
    "os.unlink",
    "os.utime",
    "shutil.",
    "tempfile.",
    "pty.",
    "ctypes.",
    "webbrowser.",
    "sqlite3.",
)


def _open_is_allowed(args):
    path, mode, flags = args[0], args[1], args[2]
    # A descriptor already open came from a read this hook allowed.
    if isinstance(path, int):
        return True
    if not isinstance(path, (str, bytes, os.PathLike)):
        return False

    wants_write = (
        bool(set(mode) & WRITE_MODE_CHARS)
        if isinstance(mode, str)
        else bool((flags or 0) & WRITE_FLAGS)
    )
    if wants_write:
        return False

    real = os.path.realpath(os.fsdecode(path))
    return any(real == root or real.startswith(root + os.sep) for root in READABLE_ROOTS)


def _deny_escapes(event, args):
    """Refuse, at the interpreter, what the injected libraries could otherwise reach.

    pandas reads any path and any URL, numpy saves to any path, and a subprocess with a
    stripped environment still shares the function's user with the runtime that holds its
    credentials. Process isolation is not a boundary against that; this is the layer that
    turns each of those into an error at the call.
    """
    if event == "open":
        if _open_is_allowed(args):
            return
        raise PermissionError(f"a macro may not open {args[0]!r}")
    if event.startswith(DENIED_EVENT_PREFIXES):
        raise PermissionError(f"a macro may not use {event}")


# Installed once the script and its input are read and never removed: from here on this
# process may only compute and print its one line.
sys.addaudithook(_deny_escapes)

class _ItemDeadline(BaseException):
    pass


def _timeout_result(row_id):
    return json.dumps({"id": row_id, "success": False, "errorKind": "timeout",
                       "error": "TimeoutError: Script execution timed out"})


def _emit_results():
    print('{"status":"success","results":[' + ",".join(results) + ']}', flush=True)


def _deadline_expired(signum, frame):
    global deadline_firings
    deadline_firings += 1
    # A loop can catch every alarm. After one second of retries, preserve completed rows
    # before the handler's process timeout discards the whole batch.
    if deadline_firings > 20:
        signal.setitimer(signal.ITIMER_REAL, 0)
        results.append(_timeout_result(row_id))
        for pending in batch_items[len(results):]:
            results.append(json.dumps({
                "id": pending.get("id"), "success": False, "errorKind": "invocation_failed",
                "error": "Not run: an earlier row in this batch exceeded its deadline",
            }))
        _emit_results()
        os._exit(0)
    raise _ItemDeadline


def _run_item(row_id, scope, original_keys):
    row_data = scope["json"]
    try:
        exec(compiled_code, scope)
    except MemoryError:
        raise
    except Exception as error:
        # Even a library exception's message can call user-defined formatting.
        detail = str(error)
        message = type(error).__name__
        if detail:
            message += f": {detail}"
        failure = {"id": row_id, "success": False, "error": message, "errorKind": "runtime_error"}
        if isinstance(error, KeyError):
            key = _missing_input_key(error, row_data, original_keys)
            if key is not None:
                failure["errorKind"] = "missing_input"
                failure["missingKey"] = key
        return json.dumps(failure)

    # Serialize once, before the alarm is disarmed. The final batch must never
    # walk a user-defined container a second time.
    try:
        return json.dumps({"id": row_id, "success": True, "output": scope.get("output", {})},
                          allow_nan=False)
    except MemoryError:
        raise
    except Exception as error:
        return json.dumps({"id": row_id, "success": False, "errorKind": "invalid_output",
                           "error": f"TypeError: output cannot be sent as JSON: {error}"})


signal.signal(signal.SIGALRM, _deadline_expired)
results = []


# 4. EXECUTION LOOP
for item in batch_items:
    row_data = item.get("data")
    original_keys = frozenset(row_data) if isinstance(row_data, dict) else None
    row_id = item.get("id")
    row_context = item.get("context") or {}

    scope = {
        "__builtins__": {
            "abs": abs, "min": min, "max": max, "len": len, "sum": sum,
            "round": round, "int": int, "float": float, "str": str, "list": list,
            "dict": dict, "set": set, "tuple": tuple, "enumerate": enumerate,
            "range": range, "zip": zip, "isinstance": isinstance,
            "sorted": sorted, "reversed": reversed,
            "map": map, "filter": filter, "any": any, "all": all,
            "next": next, "iter": iter,
            # Standard exceptions (needed for error handling)
            "Exception": Exception, "ValueError": ValueError, "TypeError": TypeError,
            "KeyError": KeyError, "IndexError": IndexError, "AttributeError": AttributeError,
            "ZeroDivisionError": ZeroDivisionError, "RuntimeError": RuntimeError,
            "StopIteration": StopIteration, "AssertionError": AssertionError,
            "NameError": NameError,
        },
        "json": row_data,
        "ctx": _freeze(row_context),
        "output": {},
        "ArrayNth": SafeCallable(ArrayNth),
        "ArrayRange": SafeCallable(ArrayRange),
        "ArrayUnZip": SafeCallable(ArrayUnZip),
        "ArrayZip": SafeCallable(ArrayZip),
        "GetIndexByLabel": SafeCallable(GetIndexByLabel),
        "GetLabelLookup": SafeCallable(GetLabelLookup),
        "GetProtocolByLabel": SafeCallable(GetProtocolByLabel),
        "MathLINREG": SafeCallable(MathLINREG),
        "MathLN": SafeCallable(MathLN),
        "MathLOG": SafeCallable(MathLOG),
        "MathMAX": SafeCallable(MathMAX),
        "MathMEAN": SafeCallable(MathMEAN),
        "MathMEDIAN": SafeCallable(MathMEDIAN),
        "MathMIN": SafeCallable(MathMIN),
        "MathROUND": SafeCallable(MathROUND),
        "MathSTDERR": SafeCallable(MathSTDERR),
        "MathSTDEV": SafeCallable(MathSTDEV),
        "MathSTDEVS": SafeCallable(MathSTDEVS),
        "MathSUM": SafeCallable(MathSUM),
        "MathVARIANCE": SafeCallable(MathVARIANCE),
        "MathMULTREG": SafeCallable(MathMULTREG),
        "MathEXPINVREG": SafeCallable(MathEXPINVREG),
        "MathPOLYREG": SafeCallable(MathPOLYREG),
        "TransformTrace": SafeCallable(TransformTrace),
        "calcSunAngle": SafeCallable(calcSunAngle),
        "info": SafeCallable(info),
        "warning": SafeCallable(warning),
        "danger": SafeCallable(danger),
        **{name: SafeModule(module) for name, module in libraries.items()},
        "json_module": SafeModule(json)
    }
    
    result = None
    deadline_firings = 0
    try:
        try:
            signal.setitimer(signal.ITIMER_REAL, 1, 0.05)
            result = _run_item(row_id, scope, original_keys)
        finally:
            signal.setitimer(signal.ITIMER_REAL, 0)
    except _ItemDeadline:
        signal.setitimer(signal.ITIMER_REAL, 0)
    except MemoryError:
        raise
    except Exception:
        result = json.dumps({"id": row_id, "success": False, "errorKind": "runtime_error",
                             "error": "Macro execution failed"})
    results.append(_timeout_result(row_id) if deadline_firings or result is None else result)

# 5. OUTPUT
_emit_results()
