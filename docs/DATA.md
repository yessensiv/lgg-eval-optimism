# Data and identifiers

Download the archive with a Kaggle account that has accepted its terms. Extract it so that `data/raw/kaggle_3m` directly contains the patient folders and `data.csv`. Some extraction tools create a second nested directory. Point `--root` at the directory containing the case folders.

```shell
kaggle datasets download -d mateuszbuda/lgg-mri-segmentation -p data/raw
python -m zipfile -e data/raw/lgg-mri-segmentation.zip data/raw
python -m ml.data_index --root data/raw/kaggle_3m --output-dir results/real/index --strict
```

The release contains MR images with manually annotated FLAIR abnormality masks. A nonzero mask pixel denotes the annotated abnormality. Anatomical area and clinical tumor volume cannot be inferred from a pixel count alone. [Dataset card](https://www.kaggle.com/datasets/mateuszbuda/lgg-mri-segmentation)

The participant identifier uses the first three underscore-delimited components of the case folder. The second component is the TCGA tissue source site. The study uses it as a grouping variable. Acquisition protocols and scanner identities would need separate metadata. [NCI tissue source site codes](https://gdc.cancer.gov/resources-tcga-users/tcga-code-tables/tissue-source-site-codes)

## Real institution counts and CSV headers

The strict index verified 3,929 paired MRI slices and masks from 110 patients. EZ contributes one patient. Its held-out case remains in protocol C, and its site summary is descriptive. [Index table](../results/real/index/sites.csv)

| TCGA tissue source site | Patients | Paired slices | `low_n` (fewer than five patients) |
| --- | ---: | ---: | --- |
| CS | 16 | 358 | No |
| DU | 45 | 1,878 | No |
| EZ | 1 | 24 | Yes |
| FG | 14 | 640 | No |
| HT | 34 | 1,029 | No |
| **Total** | **110** | **3,929** | |

The literal `data.csv` header, in source order, is recorded in the [index manifest](../results/real/index/run.json).

```csv
Patient,RNASeqCluster,MethylationCluster,miRNACluster,CNCluster,RPPACluster,OncosignCluster,COCCluster,histological_type,neoplasm_histologic_grade,tumor_tissue_site,laterality,tumor_location,gender,age_at_initial_pathologic,race,ethnicity,death01
```

## Genomic metadata mapping

| Input | Patient identifier | Cluster columns | Basis |
| --- | --- | --- | --- |
| Real Kaggle release | `Patient` | `RNASeqCluster`, `MethylationCluster`, `miRNACluster`, `CNCluster`, `RPPACluster`, `OncosignCluster`, `COCCluster` | The local CSV contains 110 distinct patient identifiers. These seven categorical fields represent genomic clusters. |
| Generated fixture | `Patient` | `RNASeqCluster`, `MethylationCluster` | These exact headers were read from the generated CSV. RNASeqCluster has a planted site association. MethylationCluster has the same category frequencies at all sites in the balanced fixture. |

The fixture uses TCGA-style identifiers and artificial image intensities. It exercises the indexing and analysis code without distributing patient images. Data counts and institution labels for the real cohort must come from the local index.

The real mapping is set in `configs/config.yaml`. The audit counts missing annotations separately for each cluster field and keeps the release's category labels.

The synthetic CSV uses hyphenated TCGA-style participant IDs. Imaging folder names use underscores and append a visit date. Each participant contributes one site and one cluster assignment per observed cluster variable.

The audit trims surrounding whitespace, converts identifiers to uppercase and replaces hyphens with underscores before comparing them with the image index. It requires matching patient identifiers one-to-one. Extra sample or aliquot suffixes need a separately verified participant mapping. Missing cluster annotations are handled per field and are counted in the output. Zero cells are retained in the observed site-by-cluster counts.

Run `python -m ml.confounding_audit --data synthetic` on the fixture. For the real cohort, use `python -m ml.confounding_audit --data real --config PATH` with the confirmed mapping. In the dataset's results directory, `tables/confounding_contingencies.csv` contains the descriptive counts, `tables/confounding_missingness.csv` shows the annotation coverage, and `tables/confounding_audit.csv` gives the statistical summaries. The dataset-level `confounding_audit_run.json` records the exact header record, selected columns, case-insensitive missing-value tokens, seed and configuration.

## Native-pixel measurements

The area of the supplied or predicted mask is its total number of positive pixels. The brain proxy comprises native input pixels with at least one channel above zero. The percentage is `100 × overlap_px / brain_area_px`. The output reports off-brain mask pixels separately. When the brain proxy is empty, coverage is zero. An empty lesion has zero area, centroid and bounding-box coordinates.

Centroids use zero-based column (x) and row (y) coordinates. Bounding boxes include their two endpoints. The contour is drawn on the original image grid. With the default null spacing, the output contains pixel measurements only. To request square millimeters, supply independently known native-image `spacing: [row_mm, column_mm]` in the config. The optional `area_mm2` multiplies mask pixels by those two values and represents in-plane area.

## Data sources, access and attribution

Mateusz Buda's Kaggle release lists CC BY-NC-SA 4.0 for the downloadable dataset. It allows noncommercial reuse with attribution. When sharing the material, provide the license link, identify changes and use the same license for adaptations. [Kaggle dataset card](https://www.kaggle.com/datasets/mateuszbuda/lgg-mri-segmentation) · [License terms](https://creativecommons.org/licenses/by-nc-sa/4.0/)

The source collection is Pedano N, Flanders AE, Scarpace L, et al. (2016), *The Cancer Genome Atlas Low Grade Glioma Collection (TCGA-LGG)*, version 3, The Cancer Imaging Archive. TCIA requires citation of the collection DOI and sets access conditions for its individual downloads. Its policy protects participant identities and restricts attempts to identify or contact participants. Consult the collection's current access table before requesting original DICOM files. [Collection DOI](https://doi.org/10.7937/K9/TCIA.2016.L4LTD3TK) · [TCIA collection](https://www.cancerimagingarchive.net/collection/tcga-lgg/) · [TCIA usage policy](https://www.cancerimagingarchive.net/data-usage-policies-and-restrictions/)

For work using the real images or genomic annotations, NCI requests acknowledgement of the TCGA Research Network in publications and presentations. Its guidance gives suggested wording and encourages recognition of specimen donors and research groups. [NCI TCGA acknowledgement guidance](https://www.cancer.gov/about-nci/organization/dcb/research-programs/past-programs/tcga)

## Dataset publications

- Buda M, Saha A, Mazurowski MA. “Association of genomic subtypes of lower-grade gliomas with shape features automatically extracted by a deep learning algorithm.” *Computers in Biology and Medicine*. 2019, volume 109, pages 218–225. [DOI](https://doi.org/10.1016/j.compbiomed.2019.05.002) · [PubMed](https://pubmed.ncbi.nlm.nih.gov/31078126/)
- Mazurowski MA, Clark K, Czarnek NM, Shamsesfandabadi P, Peters KB, Saha A. “Radiogenomics of lower-grade glioma,” a multi-institutional TCGA study of tumor shape, genomic subtypes and patient outcomes. *Journal of Neuro-Oncology*. 2017, volume 133, issue 1, pages 27–35. [DOI](https://doi.org/10.1007/s11060-017-2420-1) · [PubMed](https://pubmed.ncbi.nlm.nih.gov/28470431/)
