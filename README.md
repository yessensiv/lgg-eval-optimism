# LGG evaluation optimism

Research/educational prototype. Not a medical device. Not for diagnosis.

This evaluation study asks how much the estimated Dice score changes when the test set holds out slices, patients, or whole institutions. A fourth split holds out randomly assigned groups of patients matched in size to the institutions. It provides a control for differences in training-set size.

## Results

run the pipeline to generate

## Development

The phase-by-phase implementation and verification status is in [PROGRESS.md](PROGRESS.md). Run the following commands from the repository root with the project environment activated.

For a fresh installation in PowerShell, use a Python interpreter with wheels available for PyTorch and torchvision on your platform.

```powershell
python -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install -r requirements.txt
python -m ml.lock_environment
```

On macOS or Linux activate with `source .venv/bin/activate`. The lock command checks imports, the PyTorch–NumPy interface, a compiled torchvision operator and pip dependency consistency before writing the output of `pip freeze`. The initial workstation could run the scaffold tests offline. Its full environment and lock are pending.

| Make target | Windows PowerShell or other shell |
| --- | --- |
| `make test` | `python -m pytest` |
| `make lint` | `python -m ruff check .` |
| `make index` | `python -m ml.data_index --root data/raw/kaggle_3m --output-dir results/real/index` |
| `make splits` | `python -m ml.plan_splits --data real --strict` |

## Inspect a split before training

```shell
python -m ml.plan_splits --data synthetic --seed 42
python -m ml.plan_splits --data real --strict --seed 42
```

Each command writes the cohort index, site counts, fold sizes, per-slice roles and run provenance to a separate dataset/seed directory. See [Data and identifiers](docs/DATA.md) for the download and CSV mapping, and [Evaluation design](docs/PROTOCOL.md) for the interpretation of the four splits.
