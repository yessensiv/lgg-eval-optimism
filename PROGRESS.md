# Progress

## Current state

Phase 7 passed its available checks. The frontend production build remains unverified under the documented offline-build exception. Resume at Phase 8. The repository uses its isolated Python 3.12.14 environment. All 68 requirements.lock distributions matched the installed versions. The setup log and a fresh import confirm torch 2.14.1+cu130 and torch.cuda.is_available() = True on the RTX 4060 Laptop GPU (driver 610.88).

| Phase | Status |
| --- | --- |
| 0 · Scaffold and environment | Verified |
| 1 · Data and splits | Verified on generated TIFFs, including leakage, seed variation, low-count sites and B_matched partition sizes |
| 2 · Models and training | Synthetic CPU fits and all three demo checkpoints verified |
| 3 · Evaluation and statistics | Verified on 20 complete synthetic OOF runs |
| 4 · Audits | Verified both planted effects in end-to-end synthetic smoke |
| 5 · Clinical pixel analytics | Verified native geometry, brain proxy, conditional calibration and contours |
| 6 · FastAPI | Verified using TestClient, a randomly initialized fixture and three independently trained synthetic demo checkpoints |
| 7 · Dashboard | Implemented. Eight Node tests passed. Registry DNS prevented installing Next.js and verifying the production build and browser rendering. |
| 8 · Documentation | Pending |

## Executed checks

- Full Phase 2 suite: 105 passed in 33.54 seconds. Ruff passed. A repeated completed synthetic fold verified all expected artifacts and scheduled zero remaining training runs.

- The synthetic cohort has 25 patients, five sites and 223 native TIFF pairs for seed 42. Splits and assignments are in results/synthetic/splits/42.
- The Phase 2 fold pilot used protocol B, U-Net, seed 42, fold 0, two CPU epochs. It took 5.07 seconds for the measured run, including scoring. Its validation choice was epoch 2 and threshold 0.4. It saved 47 native-resolution test predictions from five held-out patients. See results/synthetic/pilot/B/unet/seed_42/fold_0/{predictions.csv,run.json} and results/local-checks/phase2-single-fold-cpu.log.
- The synthetic demo trainer published three separate model/sidecar pairs under results/synthetic/checkpoints. Only real-data demo weights belong in results/checkpoints.
- Historical DNS failures and subsequent successful installation logs are retained in results/local-checks. The current full lock is tracked; no network is needed for the synthetic U-Net run with random encoder initialization.

## Commands

Run from the repository root with .venv active. In PowerShell use .\.venv\Scripts\Activate.ps1. For repo-local pytest temporary files, set $env:PYTEST_DEBUG_TEMPROOT to the absolute path of an existing writable directory under .venv.

- python -m pytest
- python -m ruff check --no-cache .
- python -m ml.plan_splits --data synthetic --seed 42
- python -m ml.train --preset smoke --device cpu --protocol B --model unet --seed 42 --fold 0
- python -m ml.train_final --data synthetic --model all --device cpu

## Open issues and assumptions

- data/raw/kaggle_3m/ is absent. The user will supply it. Index only when present, show institution counts and literal CSV headers, then await confirmation before real training. Real estimates and a real-preset duration are unavailable.
- The study groups by the TCGA tissue source site field. Real genomic column mapping awaits local inspection.
- U-Net is the designated primary model. The seed list is 42, 43, 44. Windows training sets DataLoader workers to zero. The binary masks are scored at native resolution. Per-slice normalization is the default.
- Logs, new test fixtures and temporary staging directories are inside this repository. Temporary files created by tests and runners may be cleaned up automatically with user approval already granted for that scope.

## Phase 3 verification

The primary-model smoke cohort produced 892 held-out predictions across four protocols, 25 patients and 20 folds. The report verifies native counts, membership, seed coverage and saved masks. It generated paired contrasts, site intervals for eligible sites, tumor-size summaries and seven plots. The full suite passed 132 tests before the final site-interval case was added. All seven final statistics tests, the final report invocation and Ruff passed. Run python -m ml.evaluate --data synthetic --model unet to regenerate the report from the saved CV outputs.

## Phase 4 verification

151 tests passed in 50.11 seconds and Ruff passed. python -m ml.smoke_pipeline completed training/resume, report and both audits, with 199 permutations and a Holm-adjusted signal check. Synthetic full-image raw site balanced accuracy was 1.0 (chance 0.2, adjusted p=0.035). The planted genomic field had Cramer's V=0.774597 and adjusted p=0.01. The balanced control had V=0 and adjusted p=1. The default standalone audit setting is 999 permutations. The 20 out-of-fold U-Net fits cost 75.51 seconds summed over completed fold manifests. See results/synthetic/smoke_run.json and results/local-checks/science-smoke-final.log.

## Phase 5 verification

17 targeted tests and Ruff passed. The standalone measurement CLI processed a native synthetic TIFF and its provided reference mask, producing results/synthetic/clinical-example/{analytics.json,contour.png,run.json}. It counted 130 mask pixels and 30,881 brain-proxy pixels. With null spacing the output contains no physical area.

## Phase 6 verification

180 tests passed in 54.85 seconds, including all 12 backend tests. Ruff passed. Verified checksum-verified demo artifacts, native-grid preprocessing/thresholding, PNG/JPEG/TIFF handling and errors. The in-process HTTP client exercised the server using all three trained synthetic demo artifacts; health, metrics and each predict call returned HTTP 200. The real metrics endpoint correctly reported generated=false. Request outcomes and sample returned PNGs are in results/synthetic/api-example. Windows asyncio loopback socket initialization blocked in this execution environment even for an empty control app. The tests use genuine FastAPI TestClient with a socket-free wakeup mechanism on Windows; a live TCP service has not been verified here.

## Phase 7 verification

The full Python suite passed 180 tests in 49.28 seconds. Ruff and all eight Node tests passed. The Node tests cover multipart uploads, pending metrics, invalid payloads, independent comparison results, checkpoint errors and stale responses after file replacement. Run `node --test frontend/tests/api.test.mjs frontend/tests/predictions.test.mjs` from the repository root. The dashboard shows native PNG images supplied by the API. The page labels demo provenance and provides a persistent research-use disclaimer.

The repo-local installer used Node v24.19.0 and npm 11.17.0. Dependency installation failed with ENOTFOUND for registry.npmjs.org. The requested npm production build was invoked and exited because the Next.js executable was unavailable. See results/local-checks/phase7-npm-install.log and phase7-next-build.log. Browser rendering remains unverified. To repeat with registry access, activate .venv, run `python -m scripts.setup_frontend`, then `npm --prefix frontend run build`.
