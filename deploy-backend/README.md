---
title: LGG Evaluation Study Backend
emoji: 🧠
colorFrom: blue
colorTo: slate
sdk: docker
app_port: 7860
pinned: false
---

# LGG Evaluation Study — FastAPI + CPU PyTorch Backend

> Research/educational prototype. Not a medical device. Not for diagnosis.

Optional inference and study-API container for serving the three PyTorch segmentation models (`U-Net`, `ResNet34 U-Net`, `Attention U-Net`) over HTTP on port `7860` (compatible with Hugging Face Spaces Docker tier and Vercel `BACKEND_URL`).

## Contents

- `Dockerfile`: Python 3.12 CPU-only PyTorch + TorchVision + FastAPI + Uvicorn container listening on port `7860`.
- `.dockerignore`: Excludes `frontend/`, `motion-video/`, `data/`, raw datasets, and non-pinned training runs while keeping `backend/`, `ml/`, `configs/`, `results/checkpoints/`, and `results/real/runs/paper_stage1/C/*/seed_42/fold_0/`.

## Model Weights Expected by `backend/inference.py`

At startup `backend.main:app` checks:
1. Pinned evaluation fold checkpoints (Protocol `C`, `seed_42`, `fold_0`, SHA-256 verified by `complete.json`):
   - `results/real/runs/paper_stage1/C/unet/seed_42/fold_0/`
   - `results/real/runs/paper_stage1/C/resnet_unet/seed_42/fold_0/`
   - `results/real/runs/paper_stage1/C/attention_unet/seed_42/fold_0/`
2. Or demo checkpoints in `results/checkpoints/` (`final_<model>.pth` + `.json`).

If checkpoints are omitted, `/health` still starts cleanly with `loaded_models: []` and reports missing checkpoints honestly in `unavailable_models`.

## Build & Run Locally with Docker

Stage `backend/`, `ml/`, `configs/`, `results/` (checkpoints), plus `deploy-backend/Dockerfile` and `deploy-backend/.dockerignore` into a clean build folder (or place `.dockerignore` at your Space root), then run:

```bash
docker build -f deploy-backend/Dockerfile -t lgg-backend .
docker run --rm -p 7860:7860 lgg-backend
```

Verify health:

```bash
curl http://127.0.0.1:7860/health
```

## Deploy to Hugging Face Spaces (Free CPU Tier)

1. Create a new **Docker** Space on Hugging Face (`sdk: docker`, CPU basic 16 GB RAM).
2. Stage a clean deploy directory for the Space repository containing:
   - `deploy-backend/Dockerfile` -> `Dockerfile`
   - `deploy-backend/.dockerignore` -> `.dockerignore`
   - `deploy-backend/README.md` -> `README.md`
   - `backend/`, `ml/`, `configs/`
   - Checkpoint artifacts (`results/real/runs/paper_stage1/C/*/seed_42/fold_0/` and/or `results/checkpoints/`). Enable Git LFS for `*.pth` files in the Space repo (`git lfs track "*.pth"`).
3. Push to the Hugging Face Space remote; Hugging Face builds the image and exposes `https://<your-username>-<your-space>.hf.space`.
4. In Vercel **Project Settings → Environment Variables**, set:
   - `BACKEND_URL=https://<your-username>-<your-space>.hf.space`
5. Redeploy Vercel. Browser requests in `#workspace` route through `frontend/app/api/backend/[...path]/route.js` server-side so no CORS or mixed-content errors occur.
