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
| `make quick` | `python -m ml.run_protocols --preset quick` |
| `make paper_stage1` | `python -m ml.run_protocols --preset paper_stage1` |
| `make paper_stage2` | `python -m ml.run_protocols --preset paper_stage2` |
| `make train_final` | `python -m ml.train_final --data real --model all` |

## Inspect a split before training

```shell
python -m ml.plan_splits --data synthetic --seed 42
python -m ml.plan_splits --data real --strict --seed 42
```

Each command writes the cohort index, site counts, fold sizes, per-slice roles and run provenance to a separate dataset/seed directory. See [Data and identifiers](docs/DATA.md) for the download and CSV mapping, and [Evaluation design](docs/PROTOCOL.md) for the interpretation of the four splits.

## Training

Phase 2 has a working job planner. PyTorch model execution still requires verification. The table lists experiment settings. Training times will be available after the first successful fit.

| Preset | Data | Training grid | Jobs before filters |
| --- | --- | --- | --- |
| `smoke` | Seeded synthetic cohort | 64 × 64 | Four protocols, all three models, first seed, CPU, two epochs |
| `quick` | Kaggle cohort | 128 × 128 | Four protocols, all three models, first seed, four epochs |
| `paper_stage1` | Kaggle cohort | 256 × 256 | Four protocols, all three models, first seed |
| `paper_stage2` | Kaggle cohort | 256 × 256 | Four protocols, two additional seeds for the configured primary model |

Print the job list, or target a single fold for verification.

```shell
python -m ml.run_protocols --preset smoke --plan-only
python -m ml.train --preset smoke --protocol B --model unet --seed 42 --fold 0
```

The runner measures the first unfinished fit before starting the rest of a batch. It bases its time projection on that measurement. A completed run contains `best.pth`, `config.json`, `run.json`, `predictions.csv`, a sample manifest and prediction masks for review. It verifies checksums and the identities of the input files, code and configuration before reusing an existing run. The default output is `results/<dataset>/runs/<preset>`. New experiments with changed settings can specify a separate `--output-dir`.

The ResNet model uses the torchvision ResNet-34 encoder and the project's U-Net decoder. Set `training.encoder_weights` to `DEFAULT` to request pretrained weights. The default is random initialization. Download failures generate a warning in the run log.

Demo training uses a patient-level validation holdout from the full cohort. A successful real-data fit writes `results/checkpoints/final_<model>.pth` and its JSON sidecar. Synthetic demo fits use their own `results/synthetic/checkpoints` directory. The demo has no outer test set or cross-validation score.

The current checkpoint ends at the Phase 2 runtime verification gate. The report, audits, clinical pixel analytics, backend and dashboard are pending.
