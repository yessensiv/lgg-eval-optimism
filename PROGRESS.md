# Progress

## Current checkpoint

Phase 1 passed on synthetic data. Resume at Phase 2. Full environment installation is independently blocked by package-index DNS and must pass before training can be verified.

| Phase | Deliverable | Status |
| --- | --- | --- |
| 0 | Structure, config, ignores, lint and test configuration | Passed scaffold tests |
| 1 | Data validation, synthetic cohorts, splits | Passed synthetic tests and end-to-end manifest generation |
| 2 | Models and training | Pending |
| 3 | Evaluation, statistics and plots | Pending |
| 4 | Shortcut and confounding audits | Pending |
| 5 | Pixel analytics | Pending |
| 6 | FastAPI backend | Pending |
| 7 | Next.js dashboard | Pending |
| 8 | Reproduction guide and study documentation | Pending |

## Working commands

- From the repository root on this workstation, `.\.venv\Scripts\python.exe -m pytest -q` passed both scaffold tests. Git ignore checks covered raw TIFF files, checkpoints, node_modules and .next.
- The project environment imports pytest, PyYAML, NumPy, pandas and Pillow. GNU Make is unavailable on this machine, so verification uses the documented Python equivalents.
- `python -m ml.plan_splits --data synthetic --seed 42` produced 223 slice pairs across 25 patients and five synthetic sites. It wrote 20 folds across the four protocols. Independent checks on the exported CSVs confirmed the matched and held-out institution folds have identical patient counts in every role.
- For temporary-file tests on this managed workstation set `$env:PYTEST_DEBUG_TEMPROOT = (Get-Item .pytest_cache).FullName` from the repository root, then use the project interpreter for pytest.
- The full Phase 0–1 suite passed, 41 tests in 9.13 seconds. This is test-suite time on this host.

## Open issues and assumptions

- Real-data counts, acquisition sites, mask properties and CSV headers require validation against the downloaded data.
- Synthetic runs will be identified explicitly. Their outputs cannot answer the study question for TCGA-LGG.
- The package index failed DNS resolution during dependency resolution. PyTorch, torchvision, Albumentations and Ruff were unavailable in local environments and wheel caches. The full `python -m ml.lock_environment` check reported missing imports. Keep `requirements.lock` absent until verification passes. Ruff execution remains pending.
- The starting configuration uses U-Net as the primary model, seeds 42–44 and JSON-compatible YAML. These are design settings, not measured outcomes.
- The user chose to continue with available packages. Phase 1 checks run entirely on generated data. The real CSV's patient and cluster mappings are deliberately unfilled pending direct inspection.
