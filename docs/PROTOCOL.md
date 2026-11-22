# Evaluation design

The unit of generalization changes across protocols. Adjacent axial slices from the same examination often look nearly identical. A test slice can therefore have a close anatomical neighbor in training under a slice-level split. The size and direction of the resulting performance difference require out-of-fold predictions.

| Protocol | Outer test unit | Validation unit | Question |
| --- | --- | --- | --- |
| A | Shuffled slices | Slices from the remaining pool | What does a leaky slice-level evaluation report? |
| B | Patients allocated across folds within site | Patients from the remaining pool | How well does the model generalize to other patients drawn from represented sites? |
| C | A whole tissue source site | Patients from the remaining sites | What happens when an entire site's cases are held out? |
| B_matched | A randomly composed group with the size of one C test site | Same patient rule as C | How much of the change persists at matched train, validation and test patient counts? |

For B_matched, each seed gives one permutation of the full patient list. Consecutive groups in that permutation have the corresponding C test-set patient counts. Every patient receives exactly one outer test assignment. A pseudo-group's matching site identifies its size stratum. Its patients retain their actual site labels. Matching patient counts does not guarantee matching slice counts, disease mix or tumor burden.

B shuffles site order and the patients within each site. It deals patients to successive folds, beginning at a seeded random offset and continuing across site boundaries. Within any site, outer test counts differ by at most one. In every protocol the validation set has the ceiling of the configured fraction of the development pool, capped to retain at least one training unit. The units are slices for A and patients for the other protocols.

Each outer fold partitions slices into train, validation and test roles. A permits patient overlap and explicitly checks that leakage actually occurred. The three patient-level protocols assert pairwise disjoint patient sets. C also checks the held-out site against both development roles. The study reserves threshold selection, early stopping and checkpoint selection for validation. Overlapping training data across folds can correlate patient-level estimates.

## Small institutions

All sites receive a C fold, including a site below `min_patients_per_site`. Counts below this cutoff receive a `low_n` flag. Their patients contribute to pooled patient analyses. Site-level inference excludes low-count sites. B can place a small site's patients in fewer than K folds.

## Split manifests

`folds.csv` records patient and slice counts plus the sites in every role. `assignments.csv` records each slice's role. Reproduce the split before training with `python -m ml.plan_splits --data real --strict`. Use `--data synthetic` to check the split logic against generated images.
