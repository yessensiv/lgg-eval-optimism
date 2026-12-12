// Verified protocol C examples from backend.study_examples, positions 0, 2, 4, 6 and 8.
export const archiveCases = [
  {
    "slice": 11,
    "seed": 42,
    "fold": 0,
    "patient": "TCGA_CS_4941",
    "site": "CS",
    "protocol": "C",
    "preset": "paper_stage1",
    "original": "case-0-original.png",
    "reference": "case-0-reference.png",
    "models": {
      "unet": {
        "dice": 0.650713299585826,
        "mask": "case-0-unet.png",
        "empty": false
      },
      "attention_unet": {
        "dice": 0.6297512904739558,
        "mask": "case-0-attention_unet.png",
        "empty": false
      },
      "resnet_unet": {
        "dice": 0.8957425410660409,
        "mask": "case-0-resnet_unet.png",
        "empty": false
      }
    }
  },
  {
    "slice": 19,
    "seed": 42,
    "fold": 1,
    "patient": "TCGA_DU_5849",
    "site": "DU",
    "protocol": "C",
    "preset": "paper_stage1",
    "original": "case-1-original.png",
    "reference": "case-1-reference.png",
    "models": {
      "unet": {
        "dice": 0.5955882352941176,
        "mask": "case-1-unet.png",
        "empty": false
      },
      "attention_unet": {
        "dice": 0.6262886597938144,
        "mask": "case-1-attention_unet.png",
        "empty": false
      },
      "resnet_unet": {
        "dice": 0.5245901639344263,
        "mask": "case-1-resnet_unet.png",
        "empty": false
      }
    }
  },
  {
    "slice": 16,
    "seed": 42,
    "fold": 2,
    "patient": "TCGA_EZ_7264",
    "site": "EZ",
    "protocol": "C",
    "preset": "paper_stage1",
    "original": "case-2-original.png",
    "reference": "case-2-reference.png",
    "models": {
      "unet": {
        "dice": 0.7322475570032573,
        "mask": "case-2-unet.png",
        "empty": false
      },
      "attention_unet": {
        "dice": 0.7368421052631579,
        "mask": "case-2-attention_unet.png",
        "empty": false
      },
      "resnet_unet": {
        "dice": 0.7946741415557113,
        "mask": "case-2-resnet_unet.png",
        "empty": false
      }
    }
  },
  {
    "slice": 21,
    "seed": 42,
    "fold": 3,
    "patient": "TCGA_FG_5962",
    "site": "FG",
    "protocol": "C",
    "preset": "paper_stage1",
    "original": "case-3-original.png",
    "reference": "case-3-reference.png",
    "models": {
      "unet": {
        "dice": 0,
        "mask": "case-3-unet.png",
        "empty": true
      },
      "attention_unet": {
        "dice": 0,
        "mask": "case-3-attention_unet.png",
        "empty": true
      },
      "resnet_unet": {
        "dice": 0,
        "mask": "case-3-resnet_unet.png",
        "empty": true
      }
    }
  },
  {
    "slice": 10,
    "seed": 42,
    "fold": 4,
    "patient": "TCGA_HT_7473",
    "site": "HT",
    "protocol": "C",
    "preset": "paper_stage1",
    "original": "case-4-original.png",
    "reference": "case-4-reference.png",
    "models": {
      "unet": {
        "dice": 0.6804733727810651,
        "mask": "case-4-unet.png",
        "empty": false
      },
      "attention_unet": {
        "dice": 0.7584803256445047,
        "mask": "case-4-attention_unet.png",
        "empty": false
      },
      "resnet_unet": {
        "dice": 0.7713310580204779,
        "mask": "case-4-resnet_unet.png",
        "empty": false
      }
    }
  }
];
