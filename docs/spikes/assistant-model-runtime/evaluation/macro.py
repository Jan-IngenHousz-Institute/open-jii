"""Run only inside the evaluator's isolated, resource-limited Python process."""

import ast
import json
import math
import resource
import sys

resource.setrlimit(resource.RLIMIT_CPU, (1, 1))
# Recent CPython builds can reserve over 192 MiB of virtual space at compile time.
resource.setrlimit(resource.RLIMIT_AS, (256 << 20, 256 << 20))
resource.setrlimit(resource.RLIMIT_FSIZE, (0, 0))
resource.setrlimit(resource.RLIMIT_CORE, (0, 0))
resource.setrlimit(resource.RLIMIT_NOFILE, (4, 4))
resource.setrlimit(resource.RLIMIT_NPROC, (0, 0))

allowed = {
    fn.__name__: fn
    for fn in (abs, all, any, bool, enumerate, float, int, len, list, max, min,
               range, reversed, round, sorted, sum, tuple, zip)
}
# Keep the raw grade reproducible. Only report-time replay uses the runtime list.
runtime = {
    fn.__name__: fn
    for fn in (abs, min, max, len, sum, round, int, float, str, list, dict, set, tuple,
               enumerate, range, zip, isinstance, sorted, reversed, map, filter, any,
               all, next, iter, Exception, ValueError, TypeError, KeyError, IndexError,
               AttributeError, ZeroDivisionError, RuntimeError, StopIteration,
               AssertionError, NameError)
}
syntax = (
    ast.Module, ast.FunctionDef, ast.arguments, ast.arg, ast.Return, ast.Expr,
    ast.Assign, ast.AugAssign, ast.For, ast.If, ast.IfExp, ast.Break, ast.Continue,
    ast.Pass, ast.Name, ast.Load, ast.Store, ast.Constant, ast.Call, ast.keyword,
    ast.List, ast.Tuple, ast.Dict, ast.ListComp, ast.GeneratorExp, ast.comprehension,
    ast.Subscript, ast.Slice, ast.BinOp, ast.UnaryOp, ast.BoolOp, ast.Compare,
    ast.Add, ast.Sub, ast.Mult, ast.Div, ast.FloorDiv, ast.Mod, ast.USub, ast.UAdd,
    ast.And, ast.Or, ast.Not, ast.Eq, ast.NotEq, ast.Lt, ast.LtE, ast.Gt, ast.GtE,
    ast.Is, ast.IsNot, ast.In, ast.NotIn,
)


def equal(result, expected):
    if isinstance(expected, dict):
        return (type(result) is dict and result.keys() == expected.keys()
                and all(equal(result[k], v) for k, v in expected.items()))
    if expected is None:
        return result is None
    return type(result) in (int, float) and math.isclose(result, expected, rel_tol=0, abs_tol=1e-8)


def easy_program(source):
    tree = ast.parse(source)
    if len(tree.body) != 1 or not isinstance(tree.body[0], ast.FunctionDef):
        return False
    fn = tree.body[0]
    if fn.name != "analyze" or fn.decorator_list or fn.returns or fn.type_params:
        return False
    if (len(fn.args.args) != 1 or fn.args.args[0].annotation or fn.args.defaults
            or fn.args.posonlyargs or fn.args.kwonlyargs or fn.args.vararg or fn.args.kwarg):
        return False
    for node in ast.walk(tree):
        if not isinstance(node, syntax):
            return False
        if isinstance(node, ast.FunctionDef) and node is not fn:
            return False
        if isinstance(node, ast.Name) and node.id.startswith("__"):
            return False
        if isinstance(node, ast.Call) and (
            not isinstance(node.func, ast.Name) or node.func.id not in allowed
        ):
            return False
    return compile(tree, "<candidate>", "exec")


def check(source, vectors, standard_syntax):
    program = (compile(source, "<candidate>", "exec") if standard_syntax
               else easy_program(source))
    if not program:
        return False
    for args, expected in vectors:
        namespace = {"__builtins__": allowed.copy()}
        exec(program, namespace)
        result = namespace["analyze"](args)
        if not equal(result, expected):
            return False
    return True


try:
    source, vectors, runtime_names, standard_syntax = json.load(sys.stdin)
    if runtime_names is not None:
        if sorted(runtime) != sorted(runtime_names):
            sys.exit(2)
        allowed = runtime
    passed = check(source, vectors, standard_syntax)
except Exception:
    passed = False
sys.exit(0 if passed else 1)
