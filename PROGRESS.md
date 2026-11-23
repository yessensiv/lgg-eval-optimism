# Progress

## Current state

The strict real-data index and the RTX 4060 Laptop GPU pilot have completed. The paper design schedules 60 fits in stage 1 and 40 in stage 2. Stage 1 started on the verified cohort. [Real data index and genomic mapping](docs/DATA.md#real-institution-counts-and-csv-headers) · [Pilot timings](README.md#measured-runtimes)

The four-epoch quick pilot took 167.93 seconds including held-out scoring, or 194.95 seconds for the CLI. Both real audits finished. Site prediction exceeded chance for all six intensity conditions (adjusted *p* = 0.007 for each). The mask-only condition scored 27.21% against 25% chance (adjusted *p* = 0.360). Across seven genomic fields the smallest adjusted *p* was 0.399. [Audit results](README.md#real-data-results)

All 204 Python tests passed with one legacy-fixture warning. Ruff passed and Next.js completed the production build with exit code 0. The current execution writes stdout, stderr and command wall times under `results/logs/`. The paper runner verifies completed fold manifests on restart. [Shortcut table](results/tables/shortcut_audit.csv) · [Confounding table](results/tables/confounding_audit.csv)

The pretrained encoder preflight loaded `smp-hub/resnet34.imagenet` from the local Hugging Face cache at revision `7a57b34f723329ff020b3f8bc41771163c519d0c`. The cached safetensors file had SHA-256 `6549ccd46a2d20a0a74fca866cfc5c6f9b3672d468b0a92aa94a58545a61103e`.

| Phase | Status |
| --- | --- |
| 0 · Scaffold and environment | Verified |
| 1 · Data and splits | Verified on generated TIFFs, including leakage, seed variation, low-count sites and B_matched partition sizes |
| 2 · Models and training | Synthetic CPU fits and all three demo checkpoints verified |
| 3 · Evaluation and statistics | Verified on 20 complete synthetic OOF runs |
| 4 · Audits | Verified both planted effects in end-to-end synthetic smoke |
| 5 · Clinical pixel analytics | Verified native geometry, brain proxy, conditional calibration and contours |
| 6 · FastAPI | Verified using TestClient, a randomly initialized fixture and three independently trained synthetic demo checkpoints |
| 7 · Dashboard | Eight Node tests passed. A fresh production build generated the static dashboard. Live browser rendering awaits verification. |
| 8 · Documentation | Verified Make equivalents, required notices, local links, measured timings, source attribution and commands for the study outputs. |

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

- The real index passed strict count checks, and the seven genomic cluster columns are mapped in `configs/config.yaml`. The study groups by TCGA tissue source site. EZ has a single patient.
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

The repo-local installer used Node v24.19.0 and npm 11.17.0. The initial dependency installation failed with ENOTFOUND for registry.npmjs.org. The build at that time exited because the Next.js executable was unavailable. See results/local-checks/phase7-npm-install.log and phase7-next-build.log. Browser rendering remains unverified. To repeat with registry access, activate .venv, run `python -m scripts.setup_frontend`, then `npm --prefix frontend run build`.

## Phase 8 verification

The README gives every Make target and its Windows-compatible module command, the four preset grids, measured timing, the Kaggle owner download/index workflow, separate demo fitting, API/dashboard setup, and the producing command for each table and figure. DATA.md records source publications, usage terms and the observed synthetic headers. PROTOCOL.md describes the leakage and small-site checks, seed averaging, paired inference, audit methods, and limits of interpretation.

A final reproduction review found and fixed three issues. The reporter now fails if a requested model or seed is absent and separates a stage-2-only table from the canonical paper report. Newly published fold manifests bind the source cohort, training code, dependency versions and device to the run signature, including equivalent underscore/hyphen spellings in package metadata. The ResNet34 U-Net prefers the installed SMP encoder and its existing published synthetic checkpoint produced identical native probabilities and masks for the checked slice. The tests also exercised strict pretrained-state loading without a network download.

The full suite passed 204 tests in 55.26 seconds. The single warning belongs to a deliberately older synthetic fixture that lacks image fingerprints. Eight Node tests passed and Ruff passed. A check of README, docs and UI sources found no numeric hardcoded empirical metric assignments. The documentation tests verified each Make recipe and the disclaimer. Actual TestClient requests returned HTTP 200 for health, metrics and all three synthetic demo predictions. The stored canonical primary-model CV partition verified all 20 historical signatures. A fresh partition independently verified all 20 new manifests, with 892 held-out rows and no unverifiable folds.

The final cold smoke run used an empty output directory, trained all 20 folds, generated seven plots and passed both planted-signal assertions. It took 110.25 seconds. See `results/local-checks/final-cold-smoke/smoke.log` and `results/local-checks/final-cold-smoke/out/synthetic/{smoke_run,report}.json`. The standard `python -m ml.smoke_pipeline` also completed against the canonical output directory. Repeating the release check with the same settings reused all verified folds.

The real MRI folder is absent at verification time. No real data, institutional counts, CSV header mapping, training time, protocol results or GPU fits have been verified. Once the data owner supplies the files, run the index only and obtain confirmation before the real pilot/quick batch. At that stage the live server, browser rendering and production build still awaited verification. See the Phase 6 and Phase 7 records for the underlying runtime and npm errors.

## Network access recheck

After the data owner enabled network access, the repository’s virtual environment retried the frontend installer. npm returned `ENOTFOUND registry.npmjs.org` and a direct DNS lookup from the execution session returned Windows error 11001. The repo-local npm cache contained zero Next.js entries. The production build command exited before compilation because the Next.js executable was unavailable. All eight dashboard logic tests passed. See `results/local-checks/network-retry-1795359979607/{install,registry,build,node-tests}.log`.

A localhost control bound and listened successfully, but connecting to that listener returned Windows socket error 10013. Uvicorn stalled while asyncio initialized its loopback socket pair, before application startup. Live HTTP and browser rendering remain unverified in this session. See `results/local-checks/net-on-loopback-20261122-200638878.log` and `results/local-checks/net-on-live-asgi-20261122-200638865.log`. The real-data folder was still absent on this recheck.

After the owner confirmed computer access, the shell again verified access to the repository and returned DNS error 11001 for the npm registry. Neither the project nor its virtual environment contained an installed Next.js package. The execution service automatically rejected a request to run the repo-local installer with network access because sandbox escalation is disabled for this session. At that point the build still required registry access or a complete set of local dashboard dependencies.

## Fresh dashboard build verification

The npm install log records exit code 0. On 2026-11-22, the frontend sources from checkout `6d476e1` and the dependencies installed in `.venv/frontend-node/node_modules` were copied to a temporary directory for verification. The original checkout was read-only. The build started without a `.next` directory or prior build cache.

`npm --prefix frontend run build` exited 0 using Next.js 16.4.6 and webpack. It completed static generation for `/` and `/_not-found`. The new `frontend/.next/BUILD_ID` was `8DXMJFzQ6fNYZXmC8ZQWL`, and the generated dashboard at `frontend/.next/server/app/index.html` was 10,743 bytes. A live browser check is still pending.

`data/raw/kaggle_3m` was absent. Indexing was skipped, so there are no institution counts or CSV headers to report.

## Windows checkout verification

On 2026-11-22 the Python executable in `C:\Projects\lgg-eval-optimism\.venv` reported torch 2.14.1+cu130 and CUDA available on the NVIDIA GeForce RTX 4060 Laptop GPU. The raw-data directory contained only its tracked placeholder. Python's request to the Kaggle archive and pip's attempt to install kagglehub from PyPI each failed during DNS resolution (Windows error 11001). The official dataset page was reachable in Chrome.

**Real study results** — run the pipeline to generate. Index counts, CSV headers, cluster mapping, pilot and paper runtimes, cross-validation Dice, both audits and real demo checkpoints are pending the cohort.

The full Python suite passed 204 tests with one warning from the legacy synthetic fixture. Ruff passed, and all eight frontend tests passed. Next.js 16.4.6 built the production dashboard in this checkout with exit code 0. Parallel prerendering had failed with `EPERM` while creating a segment output directory. The successful invocation set `CIRCLE_NODE_TOTAL=1`, `UV_THREADPOOL_SIZE=1` and `CI=1` in the build process. See [build output](results/local-checks/real-study-verification/build-serial.log) and [Python test output](results/local-checks/real-study-verification/pytest.log).

Uvicorn stalled while Windows initialized asyncio's loopback socket pair. Actual TCP requests to `127.0.0.1:8000/health` and `/metrics` each returned socket error 10013 before an HTTP response. The verification process exited. In a separate FastAPI TestClient check, both endpoints returned HTTP 200 for both configured frontend origins. Health listed zero loaded models and metrics returned `generated=false` with an empty list. The launcher command and working directory for each of its two PowerShell windows were checked with process creation intercepted. [Live attempt](results/local-checks/real-study-verification/uvicorn.log) · [In-process responses](results/local-checks/real-study-verification/api-in-process.log)
