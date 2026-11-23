# Real-data U-Net epoch profile

Protocol A, fold 0, seed 42, epoch 1, 256 × 256 pixels. The original and cached fits each ran one complete training epoch and validation pass. The test loader was never constructed.

**The fit fell from 77.24 to 60.71 seconds (16.53 s saved, 1.27×).** Building the cache took 41.24 s in the timed fit invocation. For this fold’s 40 archived epochs, repeating the observed epoch difference and charging setup once gives **10.33 minutes per fold**. This is a conditional time equivalent. Measuring full-fold savings would require a complete cached fold. The first cached epoch including setup took 101.95 s.

## Wall-clock measurements

| Stage | Original, seconds | Cached, seconds |
|---|---:|---:|
| Image and mask read/decode | 5.546 | 0.000 |
| Augmentation, including the brain mask | 5.223 | 6.250 |
| Normalization, including lookup and fallback | 25.219 | 13.710 |
| Collate¹ | 0.425 | 0.515 |
| Host-to-device copies, train and validation | 0.462 | 0.490 |
| Forward, BCE + Dice, backward, clipping, optimizer and scaler | 36.827 | 37.176 |
| Validation inference, interpolation and device-to-host copy | 1.876 | 0.923 |
| Threshold sweep and metric computation | 0.039 | 0.031 |
| Checkpoint write | 0.041 | 0.039 |
| **Validation pass, inclusive** | 8.892 | 2.468 |
| **Fit epoch, inclusive** | 77.240 | 60.710 |
| Loader construction and cache preparation, once per fold¹ | 0.028 | 41.239 |
| Run provenance logging, outside the fit | 0.586 | 0.563 |

¹ The cached training run captured collation inside the total fit, but its callback was bound before the stage timer. The cached collation cell comes from a separate CPU replay of the identical batches. The uncached loader-construction cell also comes from that replay. The repeated cache build took 58.10 s, showing setup-time variability.

Stage timers use `time.perf_counter()`. GPU regions synchronize on entry and exit. Stage rows are exclusive except the two marked inclusive. Validation includes its share of input, copies, inference and selection. Epoch totals also include loader iteration, resize, tensor assembly, scheduler and bookkeeping. Provenance logging is a fold-end operation. GPU utilization sampled before the fits was [13, 4, 4]% and [6, 28, 6]%, respectively. The user authorized display activity on the shared GPU. Windows restricted visibility into other GPU clients.

## Optimization and scientific identity

- **Class (a), implemented.** Cache the decoded role-local image and binary mask in RAM. For native uint8 images, record the original float32 normalized value for each observed channel intensity. Build a second table for the horizontally flipped training image because traversal order can affect floating-point reductions. Run the original augmentation on every visit. An exact match to a cached orientation uses its table and restores zero background. All other images use the original normalization. This targets 30.76 s of baseline decoding and normalization.
- **Class (b), excluded from the experiment.** Additional loader workers could overlap CPU preprocessing with model updates, but would change the augmentation RNG stream. Both fits used 0 workers. The original CPU threshold selector took 0.039 s. Both paths use the same CPU counts, score accumulation order and threshold tie-break. AMP was already active.

| One-epoch comparison | Original | Cached |
|---|---:|---:|
| Train loss | 1.0882794473198905 | 1.0882794473198905 |
| Validation threshold | 0.5 | 0.5 |
| Mean positive-slice validation Dice | 0.6835154542611876 | 0.6835154542611876 |

The loss difference was 0.0, with a prespecified absolute tolerance of 1e-07 and zero relative tolerance. Thresholds and Dice were required to match exactly. Reloading the original epoch checkpoint through the cached validation loader returned threshold 0.5 and Dice 0.6835154542611876. All saved model parameter and buffer bytes matched. The original archived first-epoch history also matched. The one-epoch budget leaves later best-epoch and early-stopping outcomes unmeasured.

The tagged loader (`21bd6798acf33747b876e3b07c009d7a2cdf6a89`) and the cache produced identical ordered SHA-256 digests for all 334 training batches (2671 slices) and 59 validation batches (472 slices). The digests include batch boundaries, tensor bytes, shapes, dtypes, masks, patient/site/slice identifiers and positivity flags.

**Use for remaining folds.** The requested data and epoch identity checks passed. The cache is available for pending runs with `training.cache_inputs: true` and defaults to off. Existing folds retain their original pipeline provenance. The scheduler authenticates source/config signatures, so select pending folds explicitly or use a separate output root. The pooled-report verifier currently rejects mixing old and new training settings or code fingerprints.

## Loss and empty ground truth

For logits $z$, binary targets $y$, probabilities $p=\sigma(z)$, batch size $B$ and pixel count $M$ per slice, the implementation accumulates in float32.

$$
L = \operatorname{BCEWithLogits}_{\mathrm{mean}}(z,y)
+ \frac1B\sum_{i=1}^B\left(1-
\frac{2\sum_{j=1}^M p_{ij}y_{ij}+10^{-6}}
{\sum_{j=1}^M p_{ij}+\sum_{j=1}^M y_{ij}+10^{-6}}\right).
$$

BCE averages over every pixel and slice. For an empty ground truth the slice contributes $1-10^{-6}/(\sum_j p_{ij}+10^{-6})$ to the Dice loss. This can be close to one even when every predicted probability is below the chosen validation threshold. Training averages the batch losses weighted by the number of slices as the weights update. The indexed training split contains 1721 empty annotations before augmentation. Validation thresholds predictions on the native grid and averages hard Dice over its 142 positive annotations. In the archived fold at epoch 40, train loss was 0.704567 and positive-slice validation Dice was 0.838713.

## Environment and reproducibility

The fits used an NVIDIA GeForce RTX 4060 Laptop GPU with PyTorch 2.14.1+cu130. Both runs used deterministic algorithms (True), deterministic cuDNN (True), cuDNN benchmarking (False), and AMP (True). The profiler kept batch size 8, initial LR 0.0003, cosine scheduler horizon 40, patience 8, gradient clip 1.0, weight decay 0.0001 and threshold grid [0.3, 0.4, 0.5, 0.6, 0.7]. The epoch limit applies only to the profile loop. Full package versions, seed, Git state and configuration are in the run logs.

| Variable | Effective value |
|---|---|
| `CUBLAS_WORKSPACE_CONFIG` | `:4096:8` |
| `HF_HOME` | `C:\Projects\lgg-eval-optimism\.cache\hf` |
| `TORCH_HOME` | `C:\Projects\lgg-eval-optimism\.cache\torch` |

From the activated repository venv, use `python -m ml.profile_epoch baseline`, `python -m ml.profile_epoch identity`, and `python -m ml.profile_epoch candidate --baseline <baseline-profile-directory>`. Both CUDA commands default to an idle-GPU check. These measurements used `--allow-display-activity` with the user's authorization.

## Startup cleanup

A startup gate and process check guard stale fold cleanup. The runner preserves locks and files for published folds and stages with a completion marker, skips live OS locks and skips cleanup when the process table is inaccessible. Tests exercised idle, active, locked, completed and inaccessible cases in synthetic directories. This shell denied the Windows CIM process query, so the live-process decision paths were tested with controlled process tables. The protected archive was accessed read-only. All 8 completed stage-one locks predate profiling, and all 27 entries in the existing archive hash inventory verified.

All 69 targeted tests passed in 27.34 seconds. Ruff passed.

[Original run](baseline-20261123T044825154182Z/run.json) · [Original timings](baseline-20261123T044825154182Z/timings.json) · [Cached run and checkpoint comparison](candidate-20261123T045250453804Z/run.json) · [Cached timings](candidate-20261123T045250453804Z/timings.json) · [Per-batch identity evidence](identity-20261123T045021678999Z/run.json) · [CPU replay](cached-input-20261123T045514948198Z/timings.json)
