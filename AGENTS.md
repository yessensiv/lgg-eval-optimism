# Non-negotiable rules

1. NEVER hardcode, invent, or estimate any metric or result. All numbers in results/README/docs/UI come from code that actually ran. Before real runs, results sections say "run the pipeline to generate".
2. No pixel spacing exists in this dataset. Report area in pixels and percent only. mm values only if the user sets spacing in `configs/config.yaml` (default null). Never claim mm/mm3.
3. All randomness is seeded (python, numpy, torch, dataloader workers). Log seed, git hash, config, and package versions for every run.
4. Selection rules. Thresholds, checkpoint choice and early stopping use VALIDATION data only; test data is touched once per fold.
   - Protocol A ONLY: validation is also slice-level, to stay faithful to the leaky baseline.
   - Protocols B, B_matched, C: train/val/test strictly patient-disjoint; in C the test institution never appears in train or val.
5. Normalization is configurable: `normalization: per_slice | per_patient`. DEFAULT per_slice (z-score per channel over non-zero brain pixels of that single slice), because the backend receives single images. per_patient is an optional ablation using only that patient's own data.
6. Fail loudly with assertions: patient/site parsing failure, patient overlap in B/B_matched/C, institution overlap in C, unexpected counts. Each check has a unit test.
7. README and the app UI must carry: "Research/educational prototype. Not a medical device. Not for diagnosis." Do not claim novelty anywhere; describe this as an evaluation study.
8. Environment: do NOT invent version pins. Install mutually compatible versions of torch, numpy, albumentations, scikit-learn, etc. (avoid numpy 2.x vs library conflicts), verify imports run, then write `requirements.lock` from `pip freeze`. If there is no network, say so and stop that step.
9. Cross-platform: use pathlib; every Makefile target must have a documented `python -m ...` equivalent in the README (Windows PowerShell has no `make`).
10. Honesty in the app: never return fake predictions or fake metrics. Demo models are NOT the evaluated models (see Phase 6).
