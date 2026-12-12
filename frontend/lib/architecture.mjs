import { MODELS } from "./study.mjs";
import parameters from "../public/study/model-parameters.json" with { type: "json" };

export const ARCHITECTURES = {
  unet: { encoder: "Five double-convolution blocks", decoder: "Four upsampling blocks", skip: "Concatenation",
    bias: "Multiscale context and local detail", rationale: "The canonical baseline learns multiscale features from the study images. Its direct skip connections carry high-resolution detail into the decoder." },
  attention_unet: { encoder: "Five double-convolution blocks", decoder: "Four upsampling blocks", skip: "Gated concatenation",
    bias: "Decoder-conditioned spatial selection", rationale: "The encoder, decoder widths and scratch initialization match U-Net. A learned spatial gate on each skip tests the effect of filtering encoder features." },
  resnet_unet: { encoder: "ResNet-34 residual encoder", decoder: "Five upsampling blocks", skip: "Feature and input skips",
    bias: "Residual features and transfer learning", rationale: "We compare Dice on held-out TSS groups. Both the residual encoder and ImageNet initialization change, so their contributions cannot be isolated." },
};

// This manifest aggregates run.json encoder_weights_used, not the requested config.
export function encoderInitialization(model, digest) {
  const entry = parameters.models[model];
  if (digest !== parameters.reportSha256 || !(entry?.verifiedRunLogs > 0)) return "not recorded";
  const used = entry.encoderWeightsUsed;
  if (used === null) return "From scratch";
  if (typeof used !== "string" || !used.trim()) return "not recorded";
  return /imagenet/i.test(used) ? "Pretrained ImageNet encoder used" : used;
}

export function baseWidth(report) {
  const n = report?.config?.training?.base_channels;
  return Number.isInteger(n) && n > 0 && n <= 1024 ? n : 24;
}

export function parameterCount(model, b = 24) {
  if (!Object.hasOwn(MODELS, model) || !Number.isInteger(b) || b < 1 || b > 1024) return null;
  const block = (i, o) => 9*i*o + 9*o*o + 4*o; // Two bias-free 3×3 convolutions and two affine GroupNorm layers.
  const widths = [b, 2*b, 4*b, 8*b, 16*b];
  const resnet = model === "resnet_unet";
  // Sum of parameters in stem and layer1–4 of the repository's ResNet-34 encoder, excluding its classifier.
  let total = resnet ? 21284672 : widths.reduce((sum, w, i) => sum + block(widths[i-1] || 3, w), 0);
  let before = resnet ? 512 : 16*b;
  const skips = resnet ? [256, 128, 64, 64, 3] : [8*b, 4*b, 2*b, b];
  const outputs = [8*b, 4*b, 2*b, b, b];
  for (const [i, skip] of skips.entries()) {
    const out = outputs[i];
    total += before*out + out + block(out + skip, out);
    if (model === "attention_unet") {
      const hidden = Math.max(1, Math.floor(Math.min(skip, out) / 2));
      total += hidden*(skip + out + 3) + 1;
    }
    before = out;
  }
  return total + b + 1;
}
