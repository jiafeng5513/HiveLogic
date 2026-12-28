"""Bind the trusted workspace library without adding the project root to sys.path."""

import hashlib
import importlib.util
import sys
from pathlib import Path
from threading import RLock

workspace_lock = RLock()
_binding: tuple[Path, str] | None = None


def indicator_root(script: str) -> Path:
    """Resolve the workspace even when the library was deleted or never existed."""
    path = Path(script).resolve()
    return next((p.parent for p in path.parents if p.name == "indicators"), path.parent)


def version(root: Path, entries: tuple[Path, ...] = ()) -> str:
    digest = hashlib.sha256()
    for path in (*sorted((root / "library").rglob("*.py")), *entries):
        if not path.resolve().is_relative_to(root):
            raise ValueError(f"outside workspace: {path}")
        for data in (path.relative_to(root).as_posix().encode(), path.read_bytes()):
            digest.update(len(data).to_bytes(8, "big"))
            digest.update(data)
    return digest.hexdigest()


def bind_library(root: Path) -> bool:
    """Called under workspace_lock by the server, or in a fresh study process."""
    global _binding
    init = root / "library" / "__init__.py"
    binding = (root, version(root)) if init.is_file() else None
    if _binding == binding:
        return False
    if _binding is None and "library" in sys.modules:
        raise ImportError("library is already bound to an external package")
    for key in list(sys.modules):
        if key == "library" or key.startswith("library."):
            del sys.modules[key]
    _binding = None
    if binding is None:
        return True
    spec = importlib.util.spec_from_file_location("library", init)
    if spec is None or spec.loader is None:
        raise ImportError(str(init))
    module = importlib.util.module_from_spec(spec)
    sys.modules["library"] = module
    try:
        spec.loader.exec_module(module)
    except BaseException:
        for key in list(sys.modules):
            if key == "library" or key.startswith("library."):
                del sys.modules[key]
        raise
    _binding = binding
    return True
