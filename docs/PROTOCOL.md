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

## Training and selection

The default preprocessing resizes the input to the model grid, carries forward the native nonzero brain footprint, then computes a z-score per channel over the brain pixels in that slice. The background remains zero. In the optional patient ablation, per-channel moments pool the brain pixels from one patient's slices within one role. This prevents a test slice from affecting training normalization even in A.

Only training uses geometric augmentation. Validation compares candidate thresholds using mean Dice across slices with positive native ground truth. The implementation projects model probabilities onto the native mask grid before thresholding. Ties in threshold score prefer the candidate closest to 0.5, then the smaller threshold. The best validation epoch determines the checkpoint. Its held-out predictions store TP, FP, FN and TN in native pixels. Both-empty slice Dice is 1.0.

In per-slice predictions, `site_low_n` and its alias `low_n` describe the patient's actual tissue source site. `fold_low_n` describes the held-out or size-matched group. These flags can differ in a B_matched fold.

## Outcomes and patient pairing

For each patient and seed, sum TP, FP, FN and TN over all native test slices, including slices from different outer folds in A. Pooled Dice is `2TP / (2TP + FP + FN)`. IoU uses `TP / (TP + FP + FN)`, precision uses `TP / (TP + FP)`, and recall uses `TP / (TP + FN)`. For both-empty foregrounds these ratios return one. For one-sided empty foregrounds they return zero. Average each patient's pooled ratios over seeds within model and protocol. The primary outcome gives every patient equal weight. Worst-patient Dice is the minimum of those seed-averaged patient scores.

The all-slice mean includes the both-empty convention and can therefore appear optimistic. The positive-slice mean includes only slices with positive ground truth. Empty-slice false-positive rate is the fraction of ground-truth-empty slices containing any predicted foreground. For these summaries a distinct eligible slice receives equal weight after averaging over seeds. The native positive mask areas determine empirical tertiles once for the cohort. Equal-sized lesions stay together in the lower qualifying bin. Counts and missing values make empty strata visible.

The contrast tables give the left protocol minus the right protocol in Dice units. A two-sided Wilcoxon signed-rank test uses within-patient differences for the four protocols with identical out-of-fold coverage. Interpreting it as a location test assumes approximately symmetric paired differences. The percentile confidence interval estimates the mean paired difference by resampling whole patient pairs, using the study seed and 10,000 draws by default. The signed rank-biserial effect describes the direction and relative ranks of those differences. Holm correction controls familywise error across the reported protocol contrasts for each model. Both raw and adjusted p-values appear beside the effects and intervals.

A secondary comparison after a patient exclusion can use the shared intersection with its paired method and report the unmatched counts. Two completely disjoint cohorts use Mann–Whitney U, the independent-sample rank-biserial effect and an independent patient bootstrap. For partially overlapping groups the separate descriptive cohort interval preserves shared pairs. A U test compares distributions. The cohort difference in means has its own interval. Reused training patients across outer folds induce additional dependence that this bootstrap does not account for. Treat uncertainty estimates as conditional on the chosen cohort and training procedure.

The site C table and bars are descriptive. Within each eligible C site the report estimates a percentile interval for mean patient Dice by resampling its patients. Low-count sites receive a descriptive mean and counts, with missing interval endpoints. Pooled analyses retain their patients. Plot grids use saved predictions and predetermined example slices. A report never refits a model. It verifies the published result files, reconstructs fold roles and checks the native ground-truth pixel counts.

## Can image content identify the institution?

The shortcut audit predicts the tissue source site from images. Each patient supplies one feature vector and receives one out-of-fold site prediction. Full-image and tumor-zeroed views each use three input conditions. The raw condition keeps the original intensity scale. The normalized conditions compute channel statistics over the nonzero brain pixels of the same patient or the same slice. For the tumor-zeroed view, masked pixels are removed before computing normalization statistics and intensity features. A seventh condition uses binary tumor-mask shape alone.

The intensity features summarize native slices with per-channel means, standard deviations, intensity quantiles and mean absolute differences between neighboring brain pixels along each axis. Slice descriptors are averaged within patient. The mask-shape condition uses lesion presence, pixel area fraction, normalized boundary length, centroid and bounding-box dimensions. Empty masks contribute a zero vector. In each patient-stratified fold, the training patients determine the feature scaling and the centroid for each site. The held-out patient is assigned to the nearest site centroid.

A site with one patient cannot supply examples in both training and evaluation and is excluded. Among the remaining sites, the fold count is the smaller of the requested count and the smallest eligible site's patient count. The audit requires at least two eligible sites. Its output lists the requested and effective fold counts alongside the excluded sites. This audit measures pooled classification performance across the eligible sites, including eligible sites flagged `low_n`. The separate small-site rule for site-specific inference continues to apply.

Balanced accuracy averages site-specific recall, giving each eligible site equal weight. The chance reference is the reciprocal of the number of eligible sites. For the permutation test, the patient's site label is permuted within its fixed fold. This preserves site counts within folds. The classifier is refitted for each permutation. The one-sided Monte Carlo p-value is `(1 + number of null scores at least as high as observed) / (1 + number of permutations)`. The default is 999 permutations, set by `statistics.audit_permutations`. The output includes the seed, number run, accuracy minus chance, raw p-value and Holm-adjusted p-value across the seven settings. A detectable signal shows that image content carries information about the site label. Its source could include acquisition, processing, anatomy or case mix.

Use `python -m ml.shortcut_audit --data synthetic` for the fixture or `--data real` for the imaging cohort. The options `--seed`, `--folds` and `--permutations` can override configured values. Within the dataset's tables directory, `shortcut_audit.csv` compares conditions, `shortcut_sites.csv` explains site eligibility, and `shortcut_folds.csv` lists a held-out prediction per eligible patient for each condition. The same directory contains `shortcut_audit_run.json` with the effective settings.

## Are genomic clusters distributed unevenly across sites?

**Small samples limit these comparisons.** Each patient contributes one genomic label per observed cluster variable. The descriptive contingency tables include all sites and missing-label counts are reported per variable. Inferential comparisons use patients with an observed label at sites that meet `min_patients_per_site`. The threshold uses imaging-cohort patient counts before dropping missing labels. Different cluster variables can therefore have different sample sizes.

For each site-by-cluster table, expected cell counts are computed from its margins. If every expected count is at least five, use the Pearson chi-square test without a continuity correction. With smaller expected counts, use two-sided Fisher's exact test for a 2-by-2 table. For larger tables, permute patient cluster labels across eligible patients, retaining site labels and margins, and compare the observed Pearson statistic with the resulting null distribution. The seeded Monte Carlo p-value includes one extra count in both numerator and denominator. The default is 999 permutations. Output records each field's method and permutation count.

Cramér's V measures association magnitude using the Pearson statistic, even when the p-value comes from an exact or simulated test. If fewer than two nonempty sites or categories remain, the field has no estimable association. Its p-value and effect size are missing. Holm adjustment covers the estimable cluster variables in this audit. Interpret counts, missingness, effect sizes and adjusted p-values together. An association describes the observed cohort. It cannot establish that a genomic subgroup or an institution caused a segmentation performance difference.
