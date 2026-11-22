"""Verify the installed study environment before freezing its dependencies."""

import importlib
import os
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
IMPORTS = (
    "torch", "torchvision", "numpy", "PIL", "yaml", "pandas", "scipy.stats",
    "sklearn.linear_model", "albumentations", "matplotlib.pyplot", "fastapi",
    "uvicorn", "multipart", "httpx", "pytest", "ruff",
)


def main():
    problems = []
    for name in IMPORTS:
        try:
            importlib.import_module(name)
        except (ImportError, OSError, RuntimeError, ValueError, AttributeError) as exc:
            problems.append(f"{name}: {exc}")
    if problems:
        raise SystemExit("Environment verification failed:\n" + "\n".join(problems))

    import numpy as np
    import torch
    from torchvision.ops import nms

    # Exercise binary interfaces that have failed with mismatched wheels.
    assert torch.from_numpy(np.array([1], dtype=np.float32)).numpy().item() == 1
    assert nms(torch.tensor([[0.0, 0.0, 1.0, 1.0]]), torch.tensor([0.9]), 0.5).tolist() == [0]
    subprocess.run([sys.executable, "-m", "pip", "check"], check=True)
    subprocess.run([sys.executable, "-m", "ruff", "--version"], check=True)
    frozen = subprocess.check_output([sys.executable, "-m", "pip", "freeze"], text=True)
    with tempfile.NamedTemporaryFile(
        mode="w", encoding="utf-8", newline="\n", dir=ROOT, delete=False
    ) as stream:
        stream.write(frozen)
    os.replace(stream.name, ROOT / "requirements.lock")
    print("Verified dependencies and wrote requirements.lock.")


if __name__ == "__main__":
    main()
