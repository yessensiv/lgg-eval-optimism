# Training provenance for the pooled paper report

The published manifests in `results/real/runs` were checked on 2026-12-08. `complete.json.code_sha256` identifies the training sources that entered the fold signature. `run.json.git_hash` identifies the checkout at training time. A dirty checkout can have a different training fingerprint from the committed tree.

| Paper runs | Folds | Published `code_sha256` |
| --- | ---: | --- |
| `paper_stage1`, A/unet, seed 42, folds 0–4 | 5 | `29922af14380cf5a2c1264cc479cddc2398e0664ec2c9da79dba7ddf9d728f2f` |
| `paper_stage1`, A/resnet_unet, seed 42, folds 0–2 | 3 | `29922af14380cf5a2c1264cc479cddc2398e0664ec2c9da79dba7ddf9d728f2f` |
| All remaining `paper_stage1` folds, seed 42 | 52 | `3094e6c78d46120fc5efd32ee99547dc9beb87be6188592edd2f05abe72cae92` |
| `paper_stage2`, unet, seed 43, A/B/B_matched/C, folds 0–4 | 20 | `3094e6c78d46120fc5efd32ee99547dc9beb87be6188592edd2f05abe72cae92` |

All 20 seed-43 logs record `git_hash=50af4561e7fa3f779abb5cd33515209b5474abe1` and `git_dirty=false`. There were no published seed-44 folds at verification time. The combined preset requires seed 44 for unet. The separate `quick/B/unet/seed_42/fold_0` also carries the older fingerprint and falls outside the allowlist.

## Restored A/resnet_unet run logs

For `paper_stage1/A/resnet_unet`, seed 42, folds 0–2, `run.json:git_hash` was manually set to `24a0df4e` (full commit `24a0df4e92fbadd972af8467726670d0c9c7be36`) to pass a resume check. The original value `e3109161023eaa23e30266998f6f35cd48544382` was restored on 2026-11-26 at 18:47 local time. All three file mtimes read 18:47:53 (UTC+05:00), and the restored logs record `git_dirty=true`.

For each fold, the SHA-256 of the restored log matches `complete.json.artifacts["run.json"]`. Both `baseline_hashes.csv` and `final60_hashes.csv` under `results/real/` confirm the digests of the restored log and its manifest.

The edited log digests appear in both `after2_hashes.csv` and `after_eval_hashes.csv`. Replacing only the original `git_hash` with the full 40-character commit ID shown for the manual edit reproduces all three edited digests in memory. Every other entry in those two inventories matches the on-disk file.

| Fold | Restored `run.json` SHA-256 | `complete.json` SHA-256 | Edited `run.json` SHA-256 |
| ---: | --- | --- | --- |
| 0 | `47593d0928bb37195efe2d1a280207e6d8d26fb0fbff622729d1a6a7cd9cf547` | `973e4a8657f110db9189d5127e6b93a48278915d227e38ea63f0246a0de67f8d` | `12e2b948c299a8bc26a5faf2e76d67842778dc921f1ba24dc50085e5cd2c1dd1` |
| 1 | `8e06c2bc5ebe917bcce773cb4e3616d12d30f7192bebb887a636973f2941687d` | `524be1e2ab27024c6e65d774a622cecac67ccaf582ff57ddc4a45da5796ab82a` | `981ba7c4d5b1a49dac4b10a20856cdbfb112074339d14c643bb68a616d732fbc` |
| 2 | `3ddec5bab2bad61471ed4da0a3d6bcb4f25fec72d9a67ac01372c87148414687` | `17cc959c67cc2df6df619d1912fe34f238c18bab284e65ef43e705dda4e2bd38` | `c8a24688cee43ebb02646b953401b35e83f123342ece75b6f5dcbfbdfaf2a3dd` |

## Fold-0 evidence and scope

The generator reads `results/real/runs/paper_stage1/A/<model>/seed_42/fold_0` and `results/real/verify_head/A/<model>/seed_42/fold_0`. It hashes `predictions.csv` and `best.pth` from both directories, checks the published digests, and compares the training histories and best epochs. It validates both model pairs before writing either JSON record. The record date is the UTC completion date of the verification run.

| Record | Best epoch in both runs | Interpretation |
| --- | ---: | --- |
| [A/unet](equivalence/A_unet.json) | 32 | equivalence verified byte-for-byte on fold 0 only; remaining folds covered by extrapolation |
| [A/resnet_unet](equivalence/A_resnet_unet.json) | 21 | equivalence verified byte-for-byte on fold 0 only; remaining folds covered by extrapolation |

During reporting, the fold-0 equivalence check re-hashes only the original `predictions.csv` and `best.pth` on disk and checks their digests against the original fold manifest. It reads the `verify_head` digests from the JSON records in `docs/equivalence/` that must be tracked with the verifier.

Independent end-to-end re-verification requires archiving or publishing both `results/real/runs` and `results/real/verify_head` because Git ignores `results/real/`. With both archives in place, run `python -m scripts.generate_fold_equivalence` from the project root and compare the regenerated records with the version in Git.

For the eight listed folds, the verifier substitutes the newer fingerprint only in the training-settings comparison. Each affected group in `report.json` under `cohort_verification.training_code_equivalence` retains both fingerprints, the list of folds carrying the original fingerprint and the scope of the comparison.
