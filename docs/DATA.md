# Data and identifiers

Download the archive with a Kaggle account that has accepted its terms. Extract it so that `data/raw/kaggle_3m` directly contains the patient folders and `data.csv`. Some extraction tools create a second nested directory. Point `--root` at the directory containing the case folders.

```shell
kaggle datasets download -d mateuszbuda/lgg-mri-segmentation -p data/raw
python -m zipfile -e data/raw/lgg-mri-segmentation.zip data/raw
python -m ml.data_index --root data/raw/kaggle_3m --output-dir results/real/index --strict
```

The release contains MR images with manually annotated FLAIR abnormality masks. A nonzero mask pixel denotes the annotated abnormality. Anatomical area and clinical tumor volume cannot be inferred from a pixel count alone. [Dataset card](https://www.kaggle.com/datasets/mateuszbuda/lgg-mri-segmentation)

The participant identifier uses the first three underscore-delimited components of the case folder. The second component is the TCGA tissue source site. The study uses it as a grouping variable. Acquisition protocols and scanner identities would need separate metadata. [NCI tissue source site codes](https://gdc.cancer.gov/resources-tcga-users/tcga-code-tables/tissue-source-site-codes)

## Genomic metadata mapping

| Input | Patient identifier | Cluster columns | Basis |
| --- | --- | --- | --- |
| Real Kaggle release | Pending inspection | Pending inspection | The local Kaggle archive has not been verified. The index command prints the observed CSV headers. |
| Generated fixture | `Patient` | `RNASeqCluster`, `MethylationCluster` | These exact headers were read from the generated CSV. RNASeqCluster has a planted site association. MethylationCluster has the same category frequencies at all sites in the balanced fixture. |

The fixture uses TCGA-style identifiers and artificial image intensities. It exercises the indexing and analysis code without distributing patient images. Data counts and institution labels for the real cohort must come from the local index.

## Native-pixel measurements

The area of the supplied or predicted mask is its total number of positive pixels. The brain proxy comprises native input pixels with at least one channel above zero. The percentage measures how much of that proxy is covered by the mask: `100 × overlap_px / brain_area_px`. The output reports off-brain mask pixels separately. When the brain proxy is empty, coverage is zero. An empty lesion has zero area, centroid and bounding-box coordinates.

Centroids use zero-based column (x) and row (y) coordinates. Bounding boxes include their two endpoints. The contour is drawn on the original image grid. With the default null spacing, the output contains pixel measurements only. To request square millimeters, supply independently known native-image `spacing: [row_mm, column_mm]` in the config. The optional `area_mm2` multiplies mask pixels by those two values and represents in-plane area.

To configure the real audit, run the index command above and inspect the actual header record. In a study config set `genomics.patient_column` to the observed participant identifier header and `genomics.cluster_columns` to the exact headers of the categorical genomic cluster variables. The shipped real-data mapping is deliberately unset. An age, survival duration, grade or free-text field would answer a different question. Keep the configuration alongside the audit outputs so the analysis can be reproduced.

The synthetic CSV uses hyphenated TCGA-style participant IDs. Imaging folder names use underscores and append a visit date. Each participant contributes one site and one cluster assignment per observed cluster variable.

The audit trims surrounding whitespace, converts identifiers to uppercase and replaces hyphens with underscores before comparing them with the image index. It requires matching patient identifiers one-to-one. Extra sample or aliquot suffixes need a separately verified participant mapping. Missing cluster annotations are handled per field and are counted in the output. Zero cells are retained in the observed site-by-cluster counts.

Run `python -m ml.confounding_audit --data synthetic` on the fixture. For the real cohort, use `python -m ml.confounding_audit --data real --config PATH` with the confirmed mapping. In the dataset's results directory, `tables/confounding_contingencies.csv` contains the descriptive counts, `tables/confounding_missingness.csv` shows the annotation coverage, and `tables/confounding_audit.csv` gives the statistical summaries. The dataset-level `confounding_audit_run.json` records the exact header record, selected columns, case-insensitive missing-value tokens, seed and configuration.
