"""Verify the installed study environment before freezing its dependencies."""

import importlib
import importlib.util
import os
import site
import subprocess
import sys
import tempfile
from importlib.metadata import distributions, version
from pathlib import Path
from urllib.parse import urlsplit

ROOT = Path(__file__).resolve().parents[1]
IMPORTS = (
    "torch", "torchvision", "numpy", "PIL", "yaml", "pandas", "scipy.stats",
    "sklearn.linear_model", "albumentations", "matplotlib.pyplot", "fastapi",
    "uvicorn", "multipart", "httpx", "pytest", "ruff", "segmentation_models_pytorch",
    "tifffile", "cv2", "pip",
)


def isolated_prefix():
    prefix = Path(sys.prefix).resolve()
    if prefix == Path(sys.base_prefix).resolve() or not (prefix / "pyvenv.cfg").is_file():
        raise SystemExit("Environment verification requires an isolated Python virtual environment.")
    if prefix != (ROOT / ".venv").resolve():
        raise SystemExit("Activate this repository's .venv before writing the lock.")
    settings = {}
    for line in (prefix / "pyvenv.cfg").read_text(encoding="utf-8").splitlines():
        key, separator, value = line.partition("=")
        if separator:
            settings[key.strip().lower()] = value.strip().lower()
    if settings.get("include-system-site-packages") != "false" or site.ENABLE_USER_SITE:
        raise SystemExit("Create a clean virtual environment without --system-site-packages.")
    return prefix


def verify_origin(name, prefix):
    spec = importlib.util.find_spec(name)
    if spec is None:
        raise ImportError("module is not installed")
    locations = list(spec.submodule_search_locations or ())
    if spec.origin:
        locations.append(spec.origin)
    if not locations or any(not Path(p).resolve().is_relative_to(prefix) for p in locations):
        raise ImportError(f"module must be installed inside {prefix}")


def portable_freeze(frozen):
    """Represent installed local wheels by their recorded version on other machines."""
    lines = []
    for line in frozen.splitlines():
        if line.startswith("-e "):
            raise ValueError("Replace editable installations with a wheel before locking.")
        name, separator, url = line.partition(" @ ")
        if separator and url.startswith("file:"):
            if not urlsplit(url).path.lower().endswith(".whl"):
                raise ValueError(f"Cannot lock local source or editable dependency: {name}")
            line = f"{name}=={version(name)}"
        lines.append(line)
    return "\n".join(lines) + "\n"


def main():
    prefix = isolated_prefix()
    problems = []
    for name in IMPORTS:
        try:
            verify_origin(name.partition(".")[0], prefix)
            verify_origin(name, prefix)
            importlib.import_module(name)
        except (ImportError, OSError, RuntimeError, ValueError, AttributeError) as exc:
            problems.append(f"{name}: {exc}")
    if problems:
        raise SystemExit("Environment verification failed:\n" + "\n".join(problems))
    external = [
        dist.metadata["Name"] for dist in distributions()
        if not Path(dist.locate_file("")).resolve().is_relative_to(prefix)
    ]
    if external:
        raise SystemExit("Distributions outside the virtual environment: " + ", ".join(external))

    import numpy as np
    import torch
    from torchvision.ops import nms

    # Exercise binary interfaces that have failed with mismatched wheels.
    if torch.from_numpy(np.array([1], dtype=np.float32)).numpy().item() != 1:
        raise RuntimeError("PyTorch–NumPy conversion check failed.")
    if nms(torch.tensor([[0.0, 0.0, 1.0, 1.0]]), torch.tensor([0.9]), 0.5).tolist() != [0]:
        raise RuntimeError("Torchvision compiled operator check failed.")
    subprocess.run([sys.executable, "-m", "pip", "check"], check=True)
    subprocess.run([sys.executable, "-m", "ruff", "--version"], check=True)
    frozen = portable_freeze(
        subprocess.check_output([sys.executable, "-m", "pip", "freeze"], text=True)
    )
    with tempfile.NamedTemporaryFile(
        mode="w", encoding="utf-8", newline="\n", dir=ROOT, delete=False
    ) as stream:
        stream.write(frozen)
    os.replace(stream.name, ROOT / "requirements.lock")
    print(f"torch.__version__ = {torch.__version__}")
    print(f"torch.cuda.is_available() = {torch.cuda.is_available()}")
    print("Verified dependencies and wrote requirements.lock.")


if __name__ == "__main__":
    main()
