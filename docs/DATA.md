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
| Real Kaggle release | Pending inspection | Pending inspection | The index command prints the headers from the local CSV. Record the confirmed identifiers under `genomics` in the config. |
| Generated fixture | `Patient` | `RNASeqCluster`, `MethylationCluster` | The synthetic generator defines this schema. The former has a planted site association. The latter has the same category distribution within each equal-sized site. |

The fixture uses TCGA-style identifiers and artificial image intensities. It exercises the indexing and analysis code without distributing patient images. Data counts and institution labels for the real cohort must come from the local index.
