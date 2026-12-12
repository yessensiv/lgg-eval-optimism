# Study interface assets

## Self-hosted type

Onest sets headings, navigation and explanatory text. IBM Plex Mono sets metrics, axis labels and other technical readouts. Both faces ship in the production build through the pinned Fontsource packages. The font declarations specify WOFF2 and the package’s Unicode ranges for Cyrillic, Cyrillic Extended, Latin and Latin Extended. The browser requests the subsets and weights needed for the displayed text. [Font declarations](../frontend/app/type.css)

| Package | Normal weights shipped | Upstream project | SIL Open Font License 1.1 notice |
| --- | --- | --- | --- |
| [@fontsource/onest 5.3.1](https://www.npmjs.com/package/@fontsource/onest/v/5.3.1) | 400, 500, 600, 700 | [Onest Project Authors](https://github.com/simpals/onest) | [Onest, copyright 2021](../frontend/public/licences/onest-OFL.txt) |
| [@fontsource/ibm-plex-mono 5.3.0](https://www.npmjs.com/package/@fontsource/ibm-plex-mono/v/5.3.0) | 400, 600 | [IBM Plex](https://github.com/IBM/plex) | [IBM Corp., copyright 2017](../frontend/public/licences/ibm-plex-mono-OFL.txt) |

## Character coverage and sizes

Each size below is the sum of the four WOFF2 subset files for that weight. Inspection with fontTools verified a mapped character and a nonempty glyph outline within the declared Unicode ranges for each of **Әә Ғғ Ққ Ңң Өө Ұұ Үү Һһ Іі** at every shipped weight.

| Family | 400 | 500 | 600 | 700 |
| --- | ---: | ---: | ---: | ---: |
| Onest | 38,008 B | 39,304 B | 39,520 B | 39,544 B |
| IBM Plex Mono | 43,324 B | — | 46,992 B | — |

The interface requests tabular numerals. The digits 0–9 in both IBM Plex Mono weights each advance 600 units on a 1,000-unit em.

## Saved axial slices in Data

The seven [axial WebP planes](../frontend/public/atlas/) come from **one TCGA–LGG study participant, `TCGA_HT_7881` (TSS HT)**. The original export used the third longest series in `results/real/index/index.csv`, ordered by the numeric `slice` field. The positions are one-based. The [exported split index](../frontend/public/study/split-membership.json) independently identifies that series. Joining the first entry of each `slices` pair to `patients` yields a single 80-slice series, with consecutive indices 1 through 80. The slider and file suffixes use those same slice numbers, 31, 35, 39, 43, 47, 51 and 55. These indices give the order only. The physical spacing is unknown.

The display uses the second TIFF channel (index 1), with cropped boundaries, local contrast enhancement, a blue intensity map and reduced opacity for dark background pixels. The seven files total 158,446 bytes. The presentation contains no segmentation masks, predictions, embedded identifiers or acquisition metadata. The slider only selects a displayed plane. The report and model selectors control the measurements independently.

## Schematic illustration on the overview

The hero uses a locally generated, MRI-derived point surface. Its source is the same 80-slice series (`TCGA_HT_7881`, channel 1) described above. There is no downloaded 3D mesh or external model generator. The original offline extraction script and its exact threshold values are absent from the frontend, so this describes the recorded procedure without claiming bit-for-bit reproducibility. Slice spacing is unknown. Its renderer draws only the surface, with no tumour, mask or prediction layer. The axial examples in Data have their own caption and controls.

[brain.bin](../frontend/public/atlas/brain.bin) contains 111,144 display samples (889,152 bytes) extracted from the same series. An intensity threshold on the smoothed second channel, morphological erosion, connected-component filtering and dilation isolate an approximate interior surface. Sampling at intensity crossings yields positions, local gradients give normals, and neighbourhood occupancy controls shading. Each eight-byte record holds three packed 10-bit coordinates, a three-byte normal and one byte of ambient shading. Axial display scaling is illustrative. The geometry has no calibrated physical scale and is unsuitable for measurement, diagnosis or model evaluation.

[The poster](../frontend/public/atlas/surface.webp) uses a local CPU projection of those samples. [volume.mjs](../frontend/app/volume.mjs) decodes the binary with `unpackSurface` and implements the CPU projection in `createProjection`. [brain-renderer.mjs](../frontend/app/brain-renderer.mjs) displays the existing samples with WebGL or Canvas 2D. The section on model architectures uses separate schematic stacks of feature maps.

The seven WebP planes, point data and poster are adaptations under [CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/). The SHA-256 hashes of the distributed hero files are listed below.

| File | SHA-256 |
| --- | --- |
| `brain.bin` | `dfcb26ba503a980118a97d93e9622d84cd503dc29f8603cc522ed1317c18362f` |
| `surface.webp` | `b0f90caec7a80ff443748faa3c024483eedc156c1bb1be31690adbb6c5b21f68` |

Adapted from [M. Buda, A. Saha and M. A. Mazurowski, LGG MRI Segmentation](https://www.kaggle.com/datasets/mateuszbuda/lgg-mri-segmentation) and [Pedano et al., TCIA / TCGA Research Network](https://doi.org/10.7937/K9/TCIA.2016.L4LTD3TK). [CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/).

## Interactive segmentation examples

The [viewer](../frontend/app/slice-viewer.jsx) renders the original FLAIR plane, reference mask and saved model masks from the TCGA–LGG cohort credited above. The PNG files named `case-*.png` in [atlas](../frontend/public/atlas/) retain the bytes returned by `backend.study_examples.study_example`. The browser adds the colours, movable divider and reference contour at display time.

For each model the export used dataset `real`, protocol C and archive positions 0, 2, 4, 6 and 8. The loader verified the checksums and computed overlap against the logged counts. Patient, slice, fold, seed, preset, original and reference had to agree across the models before export. [The index](../frontend/lib/archive-cases.mjs) retains recorded slice Dice and flags empty predictions based on mask pixels. It also records the dataset pseudonyms and TSS codes shown by the app’s local fold archive. The five entries were matched by archive position, fold, seed, slice and displayed U-Net Dice, then checked against the exported protocol C test assignments. The selection is non-random. These examples are independent of the active report and include a slice with an empty prediction.

| Archive position | Patient | Held-out TSS | Fold | Slice |
| --- | --- | --- | --- | --- |
| 0 | TCGA_CS_4941 | CS | 0 | 11 |
| 2 | TCGA_DU_5849 | DU | 1 | 19 |
| 4 | TCGA_EZ_7264 | EZ | 2 | 16 |
| 6 | TCGA_FG_5962 | FG | 3 | 21 |
| 8 | TCGA_HT_7473 | HT | 4 | 10 |

The held-out TSS applies to the archived prediction. The upload checkpoint can differ. The viewer checks its model, preset, protocol, seed, fold and SHA-256 before using its training TSS list. Missing or conflicting records are shown as unknown.

Adapted from M. Buda, A. Saha and M. A. Mazurowski and Pedano et al., TCIA / TCGA Research Network. [CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/).
