"""Read the supported declaration subset without importing or calling user code."""
from __future__ import annotations

import ast
from collections.abc import Callable, Mapping
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path
from typing import Any, NoReturn

from .authoring import Color
from .inputs import Bool, Choice, ColorInput, Field, Float, Group, Inputs, Int, Text

_FIELDS: dict[str, Callable[..., Field | Group]] = {cls.__name__: cls for cls in (Int, Float, Bool, Text, Choice, ColorInput, Group)}


@dataclass(frozen=True)
class Description:
    script: str
    kind: str
    name: str
    overlay: bool | None
    schema: type[Inputs]
    history: int | str | tuple[str | int, ...]
    script_id: str | None = None
    short_name: str | None = None

    @property
    def fields(self) -> dict[str, Field | Group]:
        """Ordered fields. For a group, inspect its schema for the child fields."""
        return {k: v for k, v in vars(self.schema).items() if isinstance(v, (Field, Group))}

    def resolve(self, overrides: Mapping[str, object] | None = None) -> tuple[Inputs, int]:
        """Return the input snapshot and requested warmup or lookback in bars."""
        inputs = self.schema(overrides, script=self.script)
        if isinstance(self.history, tuple):
            values = inputs.as_dict()
            count = 0
            for key in self.history:
                value = values[key] if isinstance(key, str) else key
                if type(value) is not int or value < 0:
                    raise ValueError(f"{self.script}: {key} 历史需求必须是非负整数")
                count = max(count, value)
        else:
            count = self.history if isinstance(self.history, int) else inputs.as_dict()[self.history]
        if type(count) is not int or count < 0:
            raise ValueError(f"{self.script}: {self.history} 历史需求必须是非负整数")
        return inputs, count


def describe(path: str | Path) -> Description:
    """Parse one UTF-8 module. No import, eval, or traversal of executable bodies."""
    file = Path(path)
    return parse_declaration(file, file.read_text(encoding="utf-8-sig"))


class MigrationRequired(ValueError):
    """A workspace script still uses the retired entry point."""


@lru_cache(maxsize=32)
def parse_declaration(file: Path, source: str) -> Description:
    # Meta and calculation share a parse, even for edits with the same mtime.
    tree = ast.parse(source, filename=str(file))
    schemas: dict[str, type[Inputs]] = {"Inputs": Inputs}
    result = None

    def fail(node: ast.expr | ast.stmt | ast.keyword, reason: str) -> NoReturn:
        raise ValueError(f"{file}:{node.lineno}:{node.col_offset + 1}: {reason}")

    def literal(node: ast.expr, key: str) -> object:
        if isinstance(node, ast.Constant) and type(node.value) in (str, int, float, bool):
            return node.value
        if isinstance(node, ast.UnaryOp) and isinstance(node.op, (ast.USub, ast.UAdd)):
            if isinstance(node.operand, ast.Constant) and type(node.operand.value) in (int, float):
                return ast.literal_eval(node)
        if isinstance(node, (ast.Tuple, ast.List)):
            return tuple(literal(item, key) for item in node.elts)
        if isinstance(node, ast.Attribute) and isinstance(node.value, ast.Name):
            if node.value.id == "Color" and node.attr in Color.__members__:
                return Color[node.attr].value
        fail(node, f"{key}: 仅支持字面量或 Color 常量")

    def keywords(call: ast.Call, key: str) -> dict[str, ast.expr]:
        args = {}
        for kw in call.keywords:
            if kw.arg is None or kw.arg in args:
                fail(kw, f"{key}: 不支持展开或重复关键字")
            args[kw.arg] = kw.value
        return args

    def read_schema(cls: ast.ClassDef) -> type[Inputs]:
        if len(cls.bases) != 1 or cls.keywords or cls.decorator_list or cls.name in schemas:
            fail(cls, "需要同文件独立的 Inputs 类，名称不可重复")
        fields: dict[str, Field | Group] = {}
        for stmt in cls.body:
            if isinstance(stmt, ast.Pass) or (isinstance(stmt, ast.Expr) and
                    isinstance(stmt.value, ast.Constant) and isinstance(stmt.value.value, str)):
                continue
            if not (isinstance(stmt, ast.Assign) and len(stmt.targets) == 1
                    and isinstance(stmt.targets[0], ast.Name)):
                fail(stmt, f"{cls.name}: 请使用 字段名 = 参数声明")
            name = stmt.targets[0].id
            key = f"{cls.name}.{name}"
            if name in fields or name.startswith("_") or hasattr(Inputs, name):
                fail(stmt, f"{key}: 重复或保留字段名")
            call = stmt.value
            if not (isinstance(call, ast.Call) and isinstance(call.func, ast.Name)
                    and call.func.id in _FIELDS):
                fail(call, f"{key}: 未知参数声明")
            constructor = _FIELDS[call.func.id]
            kwargs = {k: literal(v, key) for k, v in keywords(call, key).items()}
            if constructor is Group:
                if len(call.args) != 1 or not isinstance(call.args[0], ast.Name) or call.args[0].id not in schemas:
                    fail(call, f"{key}: Group 需要前面声明的同文件参数类")
                args = [schemas[call.args[0].id]]
            else:
                args = [literal(a, key) for a in call.args]
            try:
                field = constructor(*args, **kwargs)
                if isinstance(field, Field):
                    field.validate(field.default, "默认值")
                fields[name] = field
            except (TypeError, ValueError) as exc:
                fail(call, f"{key}: {exc}")
        # Only trusted descriptors and public field names reach type().
        return type(cls.name, (Inputs,), fields)

    def read_entry(fn: ast.FunctionDef, call: ast.Call, kind: str) -> Description:
        is_indicator = kind == "indicator"
        entry, context, requirement = (
            ("calculate", "IndicatorContext", "lookback") if is_indicator
            else ("on_bar", "StrategyContext", "warmup")
        )
        args = fn.args
        positional = args.posonlyargs + args.args
        if (fn.name != entry or len(fn.decorator_list) != 1 or len(positional) != 1
                or args.kwonlyargs or args.vararg or args.kwarg):
            fail(fn, f"需要单一入口 {entry}(ctx: {context}[Params])")
        ann = positional[0].annotation
        schema = Inputs
        if isinstance(ann, ast.Subscript):
            if not isinstance(ann.slice, ast.Name) or ann.slice.id not in schemas:
                fail(ann, "需要前面声明的同文件参数类")
            schema = schemas[ann.slice.id]
            ann = ann.value
        if not isinstance(ann, ast.Name) or ann.id != context:
            fail(fn, f"{entry} 需要 {context}")
        kwargs = keywords(call, kind)
        ref = kwargs.pop(requirement, None)

        def history_item(ref: ast.expr) -> str | int:
            if not isinstance(ref, ast.Attribute) or not isinstance(ref.value, ast.Name):
                value = literal(ref, requirement)
                if type(value) is not int or value < 0:
                    fail(ref, f"{requirement}: 需要非负整数或 Int 字段")
                return value
            owner = schemas.get(ref.value.id)
            if owner is None or not isinstance(vars(owner).get(ref.attr), Int):
                fail(ref, f"{requirement}: {ref.value.id}.{ref.attr} 需要当前脚本的 Int 字段")
            paths = [ref.attr] if owner is schema else [
                f"{k}.{ref.attr}" for k, v in vars(schema).items()
                if isinstance(v, Group) and v.schema is owner
            ]
            if len(paths) != 1:
                fail(ref, f"{requirement}: 字段未绑定或分组不唯一")
            return paths[0]

        history: int | str | tuple[str | int, ...] = 0
        if is_indicator and isinstance(ref, ast.Tuple) and ref.elts:
            history = tuple(history_item(item) for item in ref.elts)
        elif ref is not None:
            history = history_item(ref)
        if len(call.args) == 1 and "name" not in kwargs:
            kwargs["name"] = call.args[0]
        elif call.args:
            fail(call, "仅名称可作为位置参数")
        if "name" not in kwargs or set(kwargs) - ({"name", "overlay", "id", "short_name"} if is_indicator else {"name"}):
            fail(call, f"@{kind} 缺少名称或存在未知参数")
        name = literal(kwargs["name"], "name")
        if not isinstance(name, str) or not name.strip():
            fail(call, "名称必须为非空文本")
        overlay = literal(kwargs["overlay"], "overlay") if "overlay" in kwargs else True
        if type(overlay) is not bool:
            fail(call, "overlay 需要布尔值")

        def optional_text(key: str) -> str | None:
            if key not in kwargs:
                return None
            text = literal(kwargs[key], key)
            if not isinstance(text, str) or not text.strip():
                fail(kwargs[key], f"{key} 必须为非空文本")
            return text

        desc = Description(str(file), kind, name, overlay if is_indicator else None, schema, history,
                           optional_text("id"), optional_text("short_name"))
        try:
            desc.resolve()
        except ValueError as exc:
            fail(call, str(exc))
        return desc

    def migration_error() -> ValueError:
        strategy = file.parent.name == "strategies" or any(
            isinstance(n, ast.FunctionDef) and n.name == "on_bar" for n in tree.body
        )
        hint = ("@strategy 和 on_bar(ctx: StrategyContext)，参见 strategies/breakout.py"
                if strategy else "@indicator 和 calculate(ctx: IndicatorContext)，参见 indicators/demo.py")
        return MigrationRequired(f"旧版 META 和无装饰器脚本已停用，请迁移到 {hint}")

    for node in tree.body:
        if isinstance(node, (ast.Assign, ast.AnnAssign)):
            targets = node.targets if isinstance(node, ast.Assign) else [node.target]
            if any(isinstance(t, ast.Name) and t.id == "META" for t in targets):
                raise migration_error()
        if isinstance(node, ast.ClassDef) and any(isinstance(b, ast.Name) and b.id == "Inputs" for b in node.bases):
            schemas[node.name] = read_schema(node)
        if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):
            for dec in node.decorator_list:
                target = dec.func if isinstance(dec, ast.Call) else dec
                if isinstance(target, ast.Name) and target.id in ("indicator", "strategy"):
                    if not isinstance(dec, ast.Call) or not isinstance(node, ast.FunctionDef):
                        fail(dec, "需要带名称的装饰器和同步入口")
                    if result is not None:
                        fail(dec, "仅支持一个入口")
                    result = read_entry(node, dec, target.id)
    if result is None:
        raise migration_error()
    return result


_KINDS = {Int: "int", Float: "float", Bool: "bool", Text: "text", Choice: "choice", ColorInput: "color"}


def input_specs(desc: Description) -> dict[str, dict]:
    """Ordered panel fields. Paths remain independent of display labels."""
    specs: dict[str, dict] = {}

    def add(key: str, field: Field) -> None:
        spec: dict[str, Any] = dict(kind=_KINDS[type(field)], default=field.default, label=field.label or key)
        if field.min is not None:
            spec["min"] = field.min
        if field.max is not None:
            spec["max"] = field.max
        if field.options:
            spec["options"] = [dict(value=x, label=x) for x in field.options]
        specs[key] = spec

    for key, field in desc.fields.items():
        if isinstance(field, Group):
            for name, child in vars(field.schema).items():
                if isinstance(child, Field):
                    path = f"{key}.{name}"
                    add(path, child)
                    specs[path].update(group=key, groupLabel=field.label or key)
        else:
            add(key, field)
    return specs
