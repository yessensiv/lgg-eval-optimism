# LGG evaluation optimism

Research/educational prototype. Not a medical device. Not for diagnosis.

This evaluation study asks how much the estimated Dice score changes when the test set holds out slices, patients, or whole institutions. A fourth split holds out randomly assigned groups of patients matched in size to the institutions. It provides a control for differences in training-set size.

## Real-data results

**Paper Dice ladder** — run the pipeline to generate

**Site shortcut audit.** A classifier using full images predicted tissue source site with 59.36% balanced accuracy on raw intensities and 59.33% after per-slice normalization. Excluding annotated tumor pixels gave 59.36% and 60.90%, respectively. All six intensity conditions exceeded four-site chance (25.00%) with Holm-adjusted *p* = 0.007. The mask-only classifier scored 27.21% (adjusted *p* = 0.360). The audit covered 109 patients. Site EZ had one patient and could not support a grouped holdout. [All shortcut conditions](results/tables/shortcut_audit.csv)

**Genomic confounding audit.** Across the four eligible sites, none of the seven cluster fields showed a site association at Holm-adjusted *p* < 0.05. OncosignCluster had the largest observed Cramér's V (0.244, adjusted *p* = 0.399). The eligible sample varied by field because some annotations were missing. [Association tests](results/tables/confounding_audit.csv) · [Missingness by site](results/tables/confounding_missingness.csv)

The synthetic cohort exercises the analysis and contains deliberately planted site and cluster effects. To inspect the estimated protocol differences after a real study run, open `results/tables/protocol_contrasts.csv`. Its differences are left protocol minus right protocol in Dice units. A positive A–B estimate means the slice split scored higher than the patient split on the same patients. The B_matched–C contrast compares randomly composed holdouts with whole-site holdouts at matched patient counts.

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

## Supply and inspect the real cohort

The data owner can obtain the release with the Kaggle CLI after accepting its terms.

```shell
kaggle datasets download -d mateuszbuda/lgg-mri-segmentation -p data/raw
python -m zipfile -e data/raw/lgg-mri-segmentation.zip data/raw
python -m ml.data_index --root data/raw/kaggle_3m --output-dir results/real/index
```

The strict index verified 110 patients and 3,929 paired slices across five tissue source sites. EZ has one patient and 24 slices. The configuration maps the seven genomic cluster columns by their literal CSV headers. [Institution counts, headers and mapping](docs/DATA.md#real-institution-counts-and-csv-headers)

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

`make smoke` selects the primary U-Net from the smoke preset and runs all four protocols, the report, and both permutation audits. This fixture has five sites, so one seed requires 20 fits. The standalone command `python -m ml.run_protocols --preset smoke` schedules all three models and performs training only. The integrated check fails if either planted association goes undetected.

Checkpoint selection and early stopping use validation Dice on tumor-positive slices. The default patience is 8 consecutive epochs without improvement. With this patience, smoke and quick reach their 2- and 4-epoch caps. The paper runs can stop earlier than 40 epochs.

On Windows the training commands use `training.num_workers = 0` for train, validation and test loaders, including demo training. The run configuration records the effective value and preserves a nonzero Windows request in `training.num_workers_requested`. On other platforms smoke uses zero workers and the remaining presets use the configured count, which defaults to zero.

Print the job list, or target a single fold for verification.

```shell
python -m ml.run_protocols --preset smoke --plan-only
python -m ml.train --preset smoke --protocol B --model unet --seed 42 --fold 0
```

The runner measures the first unfinished fit before starting the rest of a batch. It bases its time projection on that measurement. A completed run contains `best.pth`, `config.json`, `run.json`, `predictions.csv`, a sample manifest and prediction masks for review. It verifies checksums and the identities of the input files, code and configuration before reusing an existing run. The default output is `results/<dataset>/runs/<preset>`. New experiments with changed settings can specify a separate `--output-dir`.

The real ResNet model starts from the SMP registry's pinned `smp-hub/resnet34.imagenet` weights. The loader looks in `.cache/hf/hub`, requests that revision if needed and loads the encoder tensors strictly. Set `HF_HUB_OFFLINE=1` to use only cached weights. The run manifest records the revision used. Smoke fits use random initialization. Set `training.encoder_weights` to `null` for a random-initialization ablation.

## Measured runtimes

On this workstation the synthetic CPU pilot (B, fold 0, U-Net, seed 42) took **5.07 seconds** for one fit and its scoring. The final fresh end-to-end primary-model CPU smoke run took **110.25 seconds** with 20 fits, reporting and 199 permutations per audit. Each run writes its own measurement. The end-to-end time includes child process startup. [Pilot log](results/local-checks/phase2-single-fold-cpu.log) · [Full smoke timing](results/local-checks/final-cold-smoke/out/synthetic/smoke_run.json)

On the RTX 4060 Laptop GPU, the real four-epoch quick pilot (protocol B, U-Net, seed 42, fold 0) took **167.93 s** for fitting, validation and held-out scoring. The full CLI invocation took **194.95 s**, including indexing, startup and artifact publication. At the measured fold speed the 60-fit quick grid projects to **2.80 h**. Each paper stage uses its own first paper fit for its projection. [Pilot manifest](results/real/runs/quick/B/unet/seed_42/fold_0/complete.json) · [Quick projection](results/real/quick_timing.json)

## Reproduce the tables and figures

Run both paper presets to obtain the primary model's additional seeds and all three models' first seed. Then use the commands below from the repository root. The configuration includes the verified real genomic mapping.

```shell
python -m ml.evaluate --data real --preset paper_stage1 paper_stage2
python -m ml.shortcut_audit --data real
python -m ml.confounding_audit --data real --config configs/config.yaml
```

The paper report writes to `results/`. A quick-only report uses `python -m ml.evaluate --data real --preset quick` and writes to `results/real/reports/quick/all/`. To regenerate the synthetic report, use `python -m ml.evaluate --data synthetic --model unet`; its outputs are in `results/synthetic/`. All paths below are relative to the corresponding report directory.

| Output | Contents and producing command |
| --- | --- |
| `metrics_comparison.csv`, `tables/metrics_comparison.csv` | The report command writes identical study summaries, including patient Dice, all-slice Dice, tumor-positive slice Dice, empty-slice false-positive rate, worst-patient Dice, IoU, precision and recall. |
| `tables/patient_seed.csv`, `tables/patients.csv` | The report pools native test-fold counts by patient and seed, then averages the patient metrics across seeds. |
| `tables/protocol_contrasts.csv` | The report gives paired differences, patient-bootstrap confidence intervals, effect sizes, test names, patient counts and Holm-adjusted p-values. |
| `tables/site_c.csv`, `tables/site_c_intervals.csv`, `tables/tumor_size_tertiles.csv` | The report produces descriptive site results, intervals for eligible sites, and native positive-slice size strata. |
| `plots/ladder.png`, `plots/institution_c.png`, `plots/patient_distributions.png` | The report plots protocol means, site holdouts and patient-level distributions. |
| `plots/prediction_grid_{A,B,B_matched,C}.png` | The report reads saved held-out predictions and draws one grid per protocol alongside the source images and reference masks. |
| `tables/shortcut_audit.csv`, `tables/shortcut_sites.csv`, `tables/shortcut_folds.csv` | The shortcut command writes the seven image/normalization conditions, site eligibility and held-out patient predictions. |
| `tables/confounding_audit.csv`, `tables/confounding_contingencies.csv`, `tables/confounding_missingness.csv` | The confounding command writes cluster associations, observed counts and missing annotation counts. |

The split command writes `results/<dataset>/splits/<seed>/{index,sites,folds,assignments}.csv`. Each training fold saves native-resolution `tp, fp, fn, tn` in `predictions.csv`. The reporter checks the complete model and seed coverage of the requested presets, verifies the fold assignments and checks the source cohort against the training records. `report.json` records the verification method and number of folds checked. The method definitions and the treatment of small sites are in [Evaluation design](docs/PROTOCOL.md).

To measure a supplied image and binary mask without training a model, run `python -m ml.measure_slice --image path/to/slice.tif --mask path/to/slice_mask.tif --output-dir results/local-checks/measurements`. It writes a JSON measurement record and a contour PNG on the original image grid.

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

## Dashboard

From the repository root on Windows, launch the local dashboard and API in two PowerShell windows with the installed dependencies.

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\run_demo.ps1
```

Open `http://127.0.0.1:3000` when Next.js reports that it is ready. The launcher selects `results/checkpoints` for demo weights. Until real demo training and evaluation complete, the API reports unavailable models and pending study metrics. Press Ctrl+C in each service window to stop it.

For a manual start, launch the backend as described above and run the following commands in a second PowerShell session. On a fresh checkout, the installer puts the Node packages in `.venv/frontend-node` and links them into the frontend. It needs the npm registry on the first run. Use Node.js 20.9 or newer. Skip the installer when the packages are already present.

```powershell
.\.venv\Scripts\Activate.ps1
python -m scripts.setup_frontend
$env:NEXT_PUBLIC_API_URL = 'http://127.0.0.1:8000'
npm --prefix frontend run build
npm --prefix frontend run dev
```

Select one slice, choose a demo checkpoint and run segmentation, or compare all models. For a TIFF the server decodes the native preview with the prediction. The metrics panel reads the paper report separately. The frontend logic tests can run offline with `node --test frontend/tests/api.test.mjs frontend/tests/predictions.test.mjs`. The Windows production build passed using one build worker. [Build and API verification](PROGRESS.md#windows-checkout-verification)

## Interpretation and limitations

The indexed TCGA-LGG cohort is uneven across sites. DU contributes 45 patients and EZ contributes one. Adjacent 2D slices from a patient can be nearly identical. Empty reference/prediction pairs score a Dice of one and can raise the all-slice mean. Use patient-pooled Dice and tumor-positive slice Dice alongside that mean. Several folds share training patients, which limits the interpretation of patient-bootstrap intervals and signed-rank p-values. A held-out tissue source site can differ in case mix as well as acquisition. Compare the B_matched control and both audits before interpreting a site effect.

The annotated target is FLAIR abnormality. Native TIFF pixel spacing is unavailable. The brain denominator is a simple nonzero-pixel proxy and the area is reported in pixels. Optional calibrated area requires independently supplied in-plane spacing in the configuration. These 2D data supply no validated volume estimate. The study has no clinical validation. The generated cohort verifies the pipeline only. [Data details and sources](docs/DATA.md) · [Metric and inference definitions](docs/PROTOCOL.md)

## Citations and data use

- Buda M, Saha A, Mazurowski MA. *Association of genomic subtypes of lower-grade gliomas with shape features automatically extracted by a deep learning algorithm*. Computers in Biology and Medicine, 2019. [Published article](https://doi.org/10.1016/j.compbiomed.2019.05.002)
- Mazurowski MA et al. *Radiogenomics of lower-grade glioma*. Journal of Neuro-Oncology, 2017. [Published article](https://doi.org/10.1007/s11060-017-2420-1)
- Pedano N et al. *The Cancer Genome Atlas Low Grade Glioma Collection (TCGA-LGG)*. The Cancer Imaging Archive, 2016. Cite the collection and acknowledge the TCGA Research Network when publishing work with its data. [Collection DOI](https://doi.org/10.7937/K9/TCIA.2016.L4LTD3TK) · [TCIA usage policy](https://www.cancerimagingarchive.net/data-usage-policies-and-restrictions/) · [TCGA acknowledgement and release terms](docs/DATA.md#data-sources-access-and-attribution)

The phase-by-phase checks, measured runs and outstanding verifications are recorded in [PROGRESS.md](PROGRESS.md).
