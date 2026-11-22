# Progress

## Current checkpoint

Resume at the Phase 2 runtime gate. The three model implementations, loaders, trainer, experiment runner and demo trainer are committed as a checkpoint. The package index was unreachable and training dependencies were unavailable locally. The full test suite is red. Phases 3 through 8 have not started.

## Latest local verification (2026-11-22)

The latest setup retry is logged in `results/local-checks/20261122-184701-777-torch-install.log`. Both package hosts again failed DNS resolution. The execution policy rejected the request for network-enabled setup because sandbox permission escalation is disabled. A repository-only check found nine utility/test wheels and no additional source or wheel bundle for the training stack. The 23 focused tests passed again. The real data directory is still absent.

- `nvidia-smi` reported an NVIDIA GeForce RTX 4060 Laptop GPU, 8188 MiB, driver 610.88, CUDA driver capability 13.3. The selected official Windows CPython 3.12 wheel index is `https://download.pytorch.org/whl/cu130`.
- Reused and activated the repository's Python 3.12.14 `.venv`. Its existing `pyvenv.cfg` inherited third-party packages from another environment. Switched `include-system-site-packages` to `false` and bootstrapped pip 25.0.1 in the repository. Earlier test counts below used the inherited packages.
- Both the PyTorch index and PyPI failed DNS in pip with Windows error 11001. The offline installer also checked the repo's `.venv/wheelhouse`; it contains no PyTorch wheel. The environment verifier reported missing dependencies. Torch version, Torch CUDA availability, Ruff, binary compatibility and the dependency lock remain unverified.
- The full `pytest` command stopped at collection. Running with `--continue-on-collection-errors` yielded 23 passing tests and 10 modules with import errors (NumPy, pandas, PyTorch). The 23 isolated tests cover the scaffold, presets, Windows worker selection and lock-file portability. Site counts and split test results from the earlier Phase 1 run remain historical records.
- Ran the single-fold synthetic CPU command. Importing NumPy failed before the trainer or its run logger could start. The console log is `results/local-checks/synthetic-fold.log`. There is no predictions CSV to preview or successful Phase 2 run to time.
- `data/raw/kaggle_3m/` was absent. Real-data indexing, the real institution table, headers, a real-fold measurement and a time projection are pending. Wait for the user's confirmation after showing the index before running **any** real training. No long training or Kaggle download was started.
- Repo-only setup supports online and offline installation. Effective Windows DataLoader workers are zero for every training entry point. The requested/effective distinction is recorded for nonzero Windows configuration overrides.

### Rerun from the repository root in PowerShell

```powershell
.\scripts\setup_windows.ps1
.\.venv\Scripts\Activate.ps1
python -m pytest
python -m ruff check .
python -m ml.train --preset smoke --device cpu --protocol B --model unet --seed 42 --fold 0
$fold = 'results/synthetic/runs/smoke/B/unet/seed_42/fold_0'
Import-Csv "$fold/predictions.csv" | Select-Object -First 5
Get-Content "$fold/run.json"
```

Run setup with `-Offline` to use a complete set of compatible Windows Python 3.12 wheels provided in `.venv/wheelhouse`. The setup command verifies imports, reports the actual Torch version and CUDA availability, and writes the lock on success. Installation, test and single-fold attempt logs from this session are in `results/local-checks/`. Once the dataset is present, the index-only command is `python -m ml.data_index --root data/raw/kaggle_3m --output-dir results/real/index`.

| Phase | Deliverable | Status |
| --- | --- | --- |
| 0 | Structure, config, ignores, lint and test configuration | Passed scaffold tests |
| 1 | Data validation, synthetic cohorts, splits | Passed synthetic tests and end-to-end manifest generation |
| 2 | Models and training | Code checkpoint. Runtime gate blocked by missing dependencies. |
| 3 | Evaluation, statistics and plots | Pending |
| 4 | Shortcut and confounding audits | Pending |
| 5 | Pixel analytics | Pending |
| 6 | FastAPI backend | Pending |
| 7 | Next.js dashboard | Pending |
| 8 | Reproduction guide and study documentation | Pending |

## Earlier checks (before strict virtual environment isolation)

- From the repository root on this workstation, `.\.venv\Scripts\python.exe -m pytest -q` passed both scaffold tests. Git ignore checks covered raw TIFF files, checkpoints, node_modules and .next.
- The project environment imports pytest, PyYAML, NumPy, pandas and Pillow. GNU Make is unavailable on this machine, so verification uses the documented Python equivalents.
- `python -m ml.plan_splits --data synthetic --seed 42` produced 223 slice pairs across 25 patients and five synthetic sites. It wrote 20 folds across the four protocols. Independent checks on the exported CSVs confirmed the matched and held-out institution folds have identical patient counts in every role.
- For temporary-file tests on this managed workstation set `$env:PYTEST_DEBUG_TEMPROOT = (Get-Item .pytest_cache).FullName` from the repository root, then use the project interpreter for pytest.
- The full Phase 0–1 suite passed, 41 tests in 9.13 seconds. This is test-suite time on this host.
- `python -m ml.run_protocols --data synthetic --plan-only` generated a schedule of 60 jobs. `python -m ml.train --help` and `python -m ml.train_final --help` worked without the training stack.
- `python -m compileall -q ml tests` passed. `python -m pytest -q --continue-on-collection-errors --tb=line` returned 68 passed, 5 failed and 1 collection error. The five failures and the collection error all named the missing `torch` module. The passing checks included native-mask preprocessing, pixel metrics, validation threshold selection, staging and resume logic, and grouped demo holdouts.
- Attempted `python -m ml.run_protocols --preset smoke --protocol B --model unet --fold 0` and `python -m ml.train_final --data synthetic --model unet`. Training stopped at dependency imports. The preflight and demo trainer wrote failure logs. Neither produced weights or predictions. No training duration, study estimate, audit result or frontend build has been measured.
- A literal score-pattern search of README, docs and frontend returned no empirical Dice, IoU, precision, recall or accuracy values. The documented empty-Dice convention is a metric definition.

## Open issues and assumptions

- Real-data counts, acquisition sites, mask properties and CSV headers require validation against the downloaded data.
- Synthetic runs will be identified explicitly. Their outputs cannot answer the study question for TCGA-LGG.
- The package index failed DNS resolution during dependency resolution. PyTorch, torchvision, Albumentations and Ruff were unavailable in local environments and wheel caches. The full `python -m ml.lock_environment` check reported missing imports. Keep `requirements.lock` absent until verification passes. Ruff execution remains pending.
- The starting configuration uses U-Net as the primary model, seeds 42–44 and JSON-compatible YAML. These are design settings, not measured outcomes.
- The user chose to continue with available packages. Phase 1 checks run entirely on generated data. The real CSV's patient and cluster mappings are deliberately unfilled pending direct inspection.
- The smoke preset uses 64-pixel training images, all three models and the first seed. Validation and test compare predictions on the native mask grid. The real-data quick preset uses four epochs. Torchvision supplies the ResNet-34 encoder. These choices require verification in a working training environment.

## Resume the gate

1. In an environment with network access or a complete compatible local wheel collection, install `requirements.txt`, then run `python -m ml.lock_environment`. Record the resulting lock.
2. Run `python -m pytest` and `python -m ruff check .`, fix any failures, then run the one-fold smoke training command above. Check the saved checkpoint, predictions, native-grid pixel counts, provenance and successful reuse on rerun.
3. Run the Phase 2 model and demo fits on synthetic data before marking Phase 2 passed. Resume Phase 3 only after that gate is green. The full `make smoke` target, both audits, API endpoints and frontend launch commands belong to later phases.
