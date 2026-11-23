# Evaluation protocol

The primary outcome is the mean of patient-level pooled Dice scores. The contrast A minus B estimates how much higher the slice-level evaluation scores on the same patients. Adjacent axial slices from one examination can be near-duplicates, sharing anatomy, lesion appearance and acquisition characteristics. A places such neighbors on opposite sides of the training/test boundary. The observed contrast can have either sign.

## Assignment and leakage checks

| Protocol | Outer test assignment | Validation assignment |
| --- | --- | --- |
| A | Seeded shuffled K-fold over slices. Every fold must share at least one patient between training and test. | Slices sampled from the remaining development slices |
| B | Seeded round-robin over patients within site. Shuffle site order and patients, start at a random fold offset and continue the rotation across sites. Per-site counts differ by at most one across test folds. | Patients sampled from the remaining development patients |
| C | One fold per observed tissue source site. Every patient from that site is held out. | Patients sampled from other sites |
| B_matched | Permute the entire patient list once per seed. Cut the permutation into disjoint groups with the same patient counts as the ordered C test sites. | Same patient sampling rule as C |

The defaults are five folds for A and B and a validation fraction of 15%. Round the validation count up, retaining at least one training unit. Every protocol tests each slice exactly once per seed. B, B_matched and C also test each patient exactly once and assert pairwise disjoint training, validation and test patient sets. C asserts that the held-out site is absent from both development roles. The institution count comes from the observed data. The site code identifies a TCGA tissue source site. Scanner and acquisition-protocol identities would require separate metadata.

**What the matched control holds fixed.** Every B_matched fold must match its C reference in training, validation and test **patient counts**. Comparisons of outcomes are paired by actual patient across all folds. A patient can belong to a different numbered fold in each protocol. The B_matched minus C contrast measures the observed cost of holding out a site at matched patient counts. Slice counts, lesion burden, patient composition and the institutions represented in training can still differ. This limits causal attribution to acquisition or other site effects.

**Small sites.** Every site receives a C fold, including those below `min_patients_per_site` (default five). B can place a small site's patients into fewer than K folds. All patients remain in pooled estimates. In per-slice predictions, `site_low_n` and its alias `low_n` refer to the patient's actual site. `fold_low_n` refers to the held-out C site or its B_matched size stratum. Protocol C reports descriptive site summaries for every site. Only eligible sites receive within-site patient bootstrap intervals.

Inspect `folds.csv` for patient counts, slice counts and sites in each role, and `assignments.csv` for individual slice roles. Generate both with `python -m ml.plan_splits --data real --strict`.

## Training and selection

The default `per_slice` normalization bilinearly resizes each channel, retains the nearest-resized nonzero brain footprint and z-scores each channel over that slice's brain pixels. A pixel is in the footprint when any input channel is nonzero. Background stays zero. In the optional `per_patient` ablation, the moments pool brain pixels from one patient's slices within the same role. This keeps held-out slices out of training statistics even in A.

Training uses geometric augmentation, binary cross-entropy plus soft Dice loss, AdamW, a cosine learning-rate schedule and gradient clipping. The model scans candidate thresholds on validation data. For each candidate it resizes probabilities bilinearly to the native grid, thresholds them, then averages Dice over slices with positive ground truth. Ties favor the cutoff closest to 0.5, then the smaller cutoff. Checkpointing retains the first epoch attaining the best validation score. Early stopping counts consecutive epochs without improvement. An absence of positive validation slices raises an error.

The selected checkpoint and its threshold receive one held-out scoring pass per fold. TP, FP, FN and TN refer to native pixels, including for models trained at reduced resolution. Thresholds, epoch choice and preprocessing statistics never use held-out masks for selection. The API serves separately fitted demo models with their own patient-grouped validation split. CV estimates describe the evaluation fits.

## Outcomes

For every patient, model, protocol and seed, sum native TP, FP, FN and TN over all out-of-fold slices. This step reunites each A patient's slices across test folds. Compute patient ratios from the sums, then average the ratios across seeds **within patient** before any bootstrap or test. The primary mean gives each patient equal weight. Worst-patient Dice is the minimum of these seed-averaged scores.

| Outcome | Definition |
| --- | --- |
| Dice | `2TP / (2TP + FP + FN)` |
| IoU, precision, recall | `TP / (TP + FP + FN)`, `TP / (TP + FP)`, `TP / (TP + FN)` |
| All-slice mean Dice | Each distinct slice receives equal weight after seed averaging. Both-empty slices score one and can inflate this mean. |
| Tumor-positive slice Dice | Mean limited to slices with positive native ground truth |
| Empty-slice false-positive rate | Fraction of ground-truth-empty slices with at least one predicted foreground pixel |
| Dice by tumor-size tertile | Compute native foreground area for each distinct positive slice once. Compare seed-averaged slice scores by empirical tertile, with ties retained in the lower qualifying band. Both slice-weighted and patient-weighted means are reported. |

For all four overlap ratios, two empty foregrounds score one and a one-sided empty foreground scores zero. A stratum with no eligible observations has a missing estimate and a reported count.

## Inference

Each model has one Holm family of five planned contrasts, reported as left minus right in Dice units. The comparisons are A minus B, B minus C, A minus C, B_matched minus B, and B_matched minus C. The two-sided Wilcoxon signed-rank test uses paired patient scores. Zero differences are omitted from ranking, and tied magnitudes share average ranks. A location-shift interpretation assumes approximately symmetric paired differences. The matched-pairs rank-biserial effect measures the signed balance of ranks. Positive effects favor the left protocol.

A seeded percentile bootstrap draws whole patient pairs with replacement. Its 95% interval estimates the **mean paired Dice difference**, a separate quantity from the signed-rank statistic. The default is 10,000 draws. Intervals are pointwise. Holm adjustment applies to p-values within each model. The table reports the effect, interval, patient counts, raw p-value and adjusted p-value.

The main report requires complete coverage across the four protocols for each included model and seed. A separately constructed filtered analysis can use the shared patient intersection and report unmatched counts. When cohorts are completely disjoint, the helper uses two-sided Mann–Whitney U, an independent-sample rank-biserial effect and an independent patient bootstrap. For partial overlap it preserves shared pairs when bootstrapping the descriptive full-cohort mean difference. Within an eligible C site, the bootstrap resamples its patients to estimate the site's mean patient Dice interval.

Folds reuse training patients, and patients at one site may share acquisition and referral characteristics. The bootstrap conditions on the fitted models and observed patient/site mix. It captures neither variation from retraining on a new cohort nor the full uncertainty of generalization to an unseen institution.

## Secondary audits

**Site prediction.** Each patient contributes one vector and receives one out-of-fold site prediction. Native full-image and tumor-zeroed views each use raw, per-patient and per-slice intensities. Tumor-zeroed features and their normalization use only brain pixels outside the annotation. Slice descriptors capture per-channel location, spread, quantiles and neighbor differences. The mask-only condition uses lesion presence, relative size, boundary length, centroid and bounding-box dimensions. Slice descriptors are averaged within patient. Stratified folds split unique patients. Each training fold supplies the feature means and scales for both classifiers. The primary classifier chooses the nearest site centroid. The sensitivity classifier fits one-vs-rest L2 logistic regression with LIBLINEAR, C=1, a unit-scale penalized intercept and equal patient weights. Both use the same held-out patients and the same permuted labels within each seed.

Singleton sites are excluded. The effective fold count is the smaller of the requested count and the size of the smallest remaining site, with at least two eligible sites required. Eligible small sites contribute to pooled classification performance. The audit lists exclusions and effective folds. Balanced accuracy averages site recalls. Chance is the reciprocal of the eligible site count. Permuting patient labels within fixed folds preserves their site counts. Refitting the classifier for each permutation gives a one-sided p-value with one added to the numerator and denominator. Holm correction covers the seven feature settings separately for each classifier and CV seed. The repeated-CV summary gives the arithmetic mean and observed range of held-out balanced accuracy across seeds. The repeats share patients, and their range describes split sensitivity. The masking table compares the two raw feature matrices and counts paired changes in predicted site for each classifier and seed. Detectability alone cannot identify the source of the site signal.

**Site and genomic clusters. Small samples limit interpretation.** Descriptive contingency tables include all sites and report missing labels by field. Inferential tables include observed labels from sites meeting the configured minimum imaging-cohort patient count. With all expected cells at least five, the audit uses Pearson chi-square without continuity correction. Sparse 2-by-2 tables use two-sided Fisher exact. Larger sparse tables permute cluster labels among eligible patients, preserve both margins and compare Pearson statistics with the observed statistic. The Monte Carlo calculation adds one to both numerator and denominator. The real shortcut CLI defaults to seeds 42 through 46 and 9,999 permutations per seed. The confounding CLI accepts an explicit permutation budget and records the actual method and count for each field.

Cramer's V measures association magnitude. Fewer than two observed sites or categories leaves the association unestimable. Holm adjustment covers the estimable genomic variables as a separate family. The results describe associations within this cohort. Case mix, missing genomic labels and acquisition differences limit interpretation of their relationship to segmentation performance.
