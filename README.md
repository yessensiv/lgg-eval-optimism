# LGG evaluation optimism

Research/educational prototype. Not a medical device. Not for diagnosis.

This evaluation study asks how much the estimated Dice score changes when the test set holds out slices, patients, or whole institutions. A fourth split holds out randomly assigned groups of patients matched in size to the institutions. It provides a control for differences in training-set size.

## Results

run the pipeline to generate

## Development

The phase-by-phase implementation and verification status is in [PROGRESS.md](PROGRESS.md). Run the following commands from the repository root with the project environment activated.

On the verified Windows workstation, `nvidia-smi` reported an RTX 4060 Laptop GPU with driver 610.88 and CUDA driver capability 13.3. From the repository root, run the setup script to use the official PyTorch CUDA 13.0 wheel index, install the study packages into `.venv` and verify the environment. Setup logs are written to `results/local-checks/`. The script also supports an offline run with a complete set of matching wheels under `.venv/wheelhouse/`.

```powershell
.\scripts\setup_windows.ps1
.\.venv\Scripts\Activate.ps1
```

Use `.\scripts\setup_windows.ps1 -Offline` if the wheels are already present. On macOS or Linux create an isolated environment with `python -m venv .venv`, activate it with `source .venv/bin/activate`, install PyTorch and torchvision for your platform and run `python -m pip install -r requirements.txt` followed by `python -m ml.lock_environment`. The lock command checks imports, the PyTorch–NumPy interface, a compiled torchvision operator and pip dependency consistency before freezing the environment. A machine-local wheel URL in `pip freeze` becomes the corresponding installed version pin so that another machine can use the lock. The checked-in lock was verified in the isolated Windows environment.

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
| `make report` | `python -m ml.evaluate --data real` |
| `make smoke` | `python -m ml.smoke_pipeline` |

## Inspect a split before training

```shell
python -m ml.plan_splits --data synthetic --seed 42
python -m ml.plan_splits --data real --strict --seed 42
```

Each command writes the cohort index, site counts, fold sizes, per-slice roles and run provenance to a separate dataset/seed directory. See [Data and identifiers](docs/DATA.md) for the download and CSV mapping, and [Evaluation design](docs/PROTOCOL.md) for the interpretation of the four splits.

## Training

Synthetic CPU forward and backward passes, one-fold training, resume and demo checkpoint publication were verified. The following table gives the preset defaults.

| Preset | Data | Input pixels | Maximum epochs per fold | Seeds | Models | Default device |
| --- | --- | --- | --- | --- | --- | --- |
| `smoke` | Synthetic | 64 × 64 | 2 | 42 | All three | CPU only |
| `quick` | Kaggle | 128 × 128 | 4 | 42 | All three | CUDA if available, otherwise CPU |
| `paper_stage1` | Kaggle | 256 × 256 | 40 | 42 | All three | CUDA if available, otherwise CPU |
| `paper_stage2` | Kaggle | 256 × 256 | 40 | 43 and 44 | `primary_model` (default `unet`) | CUDA if available, otherwise CPU |

Every preset covers all four protocols by default. The table uses the shipped configuration. The two paper presets read their epoch cap from `training.epochs`. Smoke and quick set their own caps. The first configured seed drives smoke, quick and paper stage 1. The other two seeds drive paper stage 2. Use `--config PATH` to choose another configuration and `--device cpu` or `--device cuda` to select a device for real-data runs.

Checkpoint selection and early stopping use validation Dice on tumor-positive slices. The default patience is 8 consecutive epochs without improvement. With this patience, smoke and quick reach their 2- and 4-epoch caps. The paper runs can stop earlier than 40 epochs.

On Windows the training commands use `training.num_workers = 0` for train, validation and test loaders, including demo training. The run configuration records the effective value and preserves a nonzero Windows request in `training.num_workers_requested`. On other platforms smoke uses zero workers and the remaining presets use the configured count, which defaults to zero.

Print the job list, or target a single fold for verification.

```shell
python -m ml.run_protocols --preset smoke --plan-only
python -m ml.train --preset smoke --protocol B --model unet --seed 42 --fold 0
```

The runner measures the first unfinished fit before starting the rest of a batch. It bases its time projection on that measurement. A completed run contains `best.pth`, `config.json`, `run.json`, `predictions.csv`, a sample manifest and prediction masks for review. It verifies checksums and the identities of the input files, code and configuration before reusing an existing run. The default output is `results/<dataset>/runs/<preset>`. New experiments with changed settings can specify a separate `--output-dir`.

The ResNet model uses the torchvision ResNet-34 encoder and the project's U-Net decoder. Set `training.encoder_weights` to `DEFAULT` to request pretrained weights. The default is random initialization. Download failures generate a warning in the run log.

## API

Start the server from the repository root with `python -m uvicorn backend.main:app --host 127.0.0.1 --port 8000`. Inspect the interactive API at `http://127.0.0.1:8000/docs`.

| Endpoint | Response |
| --- | --- |
| `GET /health` | Names and training-data provenance of available demo models |
| `GET /metrics` | Generated real-study cross-validation rows, or a message that the report is pending |
| `POST /predict?model=unet` | Native-resolution original, binary mask and contour PNGs encoded in base64, plus pixel measurements |

Upload one PNG, JPEG or TIFF in the multipart field `file`. The model selector also accepts `resnet_unet` and `attention_unet`. The API uses the normalization and threshold from the verified demo sidecar. A missing demo checkpoint yields HTTP 503. Grayscale or other converted inputs include a channel warning.

For a local demonstration using the explicitly labeled synthetic demo weights, set `$env:LGG_DEMO_CHECKPOINT_DIR = 'results/synthetic/checkpoints'` in the PowerShell that launches Uvicorn. Train those small checkpoints with `python -m ml.train_final --data synthetic --model all --device cpu` if needed. The default server reads `results/checkpoints` for real-data demo weights. The metrics endpoint always reads the real evaluation report.

Demo training uses a patient-level validation holdout from the full cohort. A successful real-data fit writes `results/checkpoints/final_<model>.pth` and its JSON sidecar. Synthetic demo fits use their own `results/synthetic/checkpoints` directory. The demo has no outer test set or cross-validation score.

See PROGRESS.md for the latest validation record, including which runs used synthetic data.
