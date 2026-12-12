import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import { register } from "node:module";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import sharp from "sharp";
import { archiveCases } from "../lib/archive-cases.mjs";
import { MODEL_NAMES } from "../lib/api.mjs";
import { labMessages } from "../lib/lab-messages.mjs";
import { translate } from "../lib/locale.mjs";

register("./jsx-loader.mjs", import.meta.url);
const {LanguageProvider} = await import("../app/language.jsx");
const {SliceViewer, effectiveUploadView, uploadViews} = await import("../app/slice-viewer.jsx");
const {default: UploadWorkspace, Comparison} = await import("../app/upload-workspace.jsx");

async function pixels(name) {
  const {data,info} = await sharp(fileURLToPath(new URL("../public/atlas/"+name,import.meta.url)))
    .greyscale().raw().toBuffer({resolveWithObject:true});
  return {data, size:[info.width,info.height]};
}

test("every archived prediction reproduces its measured slice Dice, including empty masks", async () => {
  assert.ok(archiveCases.length>0);
  for (const sample of archiveCases) {
    const scan = await pixels(sample.original);
    const truth = await pixels(sample.reference);
    assert.deepEqual(scan.size,truth.size);
    assert.deepEqual(Object.keys(sample.models).sort(),[...MODEL_NAMES].sort());
    for (const {mask,dice,empty} of Object.values(sample.models)) {
      const pred = await pixels(mask);
      assert.deepEqual(pred.size,truth.size);
      let predicted=0, reference=0, overlap=0;
      for(let i=0;i<pred.data.length;i++) {
        const p=pred.data[i]>0, r=truth.data[i]>0;
        predicted+=Number(p);
        reference+=Number(r);
        overlap+=Number(p && r);
      }
      assert.equal(empty,predicted===0);
      assert.equal(dice, predicted+reference ? 2*overlap/(predicted+reference) : 1);
    }
  }
});

test("the workspace opens a localized, usable example without a live model server", () => {
  for (const language of ["en","ru","kk"]) {
    for (const [key,kk,ru] of labMessages) {
      assert.equal(translate(language,key), {en:key,kk,ru}[language]);
    }
    const html = renderToStaticMarkup(createElement(LanguageProvider,{initialLanguage:language},
      createElement(UploadWorkspace,{health:{error:"offline"}})));
    assert.ok(html.includes(translate(language,"MRI segmentation")));
    assert.ok(html.includes(translate(language,"Move the comparison divider")));
    assert.ok(html.includes(archiveCases[0].original));
    assert.ok(html.includes(archiveCases[0].models.unet.mask));
    assert.equal((html.match(/class="model-mark"/g)||[]).length, MODEL_NAMES.length+1);
    assert.doesNotMatch(html,/type="file"|offline|NaN|undefined|\{\w+\}/);
  }
});

test("custom uploads support original, mask and overlay views in viewer and 3-model comparison without error analysis or Dice", () => {
  assert.deepEqual(uploadViews(true, true), ["wipe", "original", "overlay", "mask"]);
  assert.deepEqual(uploadViews(false, true), ["mask"]);
  assert.deepEqual(uploadViews(true, false), []);
  assert.equal(effectiveUploadView("errors", true, true), "overlay");
  assert.equal(effectiveUploadView("reference", true, true), "overlay");
  assert.equal(effectiveUploadView("original", true, true), "original");
  assert.equal(effectiveUploadView("mask", true, true), "mask");
  assert.equal(effectiveUploadView("overlay", false, true), "mask");
  assert.equal(effectiveUploadView("overlay", true, false), "original");

  const uploadProps = {
    sample: null,
    file: { name: "patient-slice.tif", size: 1024, lastModified: 1 },
    model: "unet",
    original: "blob:http://127.0.0.1/uploaded-slice",
    images: { original: "/api-original.png", mask: "/api-mask.png", overlay: "/api-overlay.png" },
    result: { model: "unet", dataset: "real", purpose: "evaluation", protocol: "C", fold: 0, seed: 42, threshold: 0.5, analytics: { area_px: 120 } },
    opacity: 65,
  };
  const runs = {
    unet: {
      result: { model: "unet", dataset: "real", purpose: "evaluation", preset: "draft_stage1", protocol: "C", fold: 0, seed: 42, threshold: 0.5, analytics: { area_px: 120 } },
      images: { original: "/unet-original.png", mask: "/unet-mask.png", overlay: "/unet-overlay.png" },
    },
    resnet_unet: {
      result: { model: "resnet_unet", dataset: "real", purpose: "evaluation", preset: "draft_stage1", protocol: "C", fold: 0, seed: 42, threshold: 0.5, analytics: { area_px: 96 } },
      images: { original: "/resnet-original.png", mask: "/resnet-mask.png", overlay: "/resnet-overlay.png" },
    },
    attention_unet: { error: "Checkpoint unavailable." },
  };

  for (const language of ["en", "ru", "kk"]) {
    const overlayHtml = renderToStaticMarkup(createElement(LanguageProvider, { initialLanguage: language },
      createElement(SliceViewer, { ...uploadProps, view: "overlay" })));
    assert.ok(overlayHtml.includes("blob:http://127.0.0.1/uploaded-slice"));
    assert.ok(overlayHtml.includes("/api-mask.png"));
    assert.match(overlayHtml, /opacity:0\.65/);
    assert.match(overlayHtml, /data-mode="original"/);
    assert.match(overlayHtml, /data-mode="overlay" aria-pressed="true"/);
    assert.match(overlayHtml, /data-mode="mask"/);
    assert.match(overlayHtml, /class="ea-tab" disabled="" aria-pressed="false"/);
    assert.doesNotMatch(overlayHtml, /data-mode="reference"|Reference outline|Dice|NaN|undefined|\{\w+\}/);

    const originalHtml = renderToStaticMarkup(createElement(LanguageProvider, { initialLanguage: language },
      createElement(SliceViewer, { ...uploadProps, view: "original" })));
    assert.match(originalHtml, /src="blob:http:\/\/127\.0\.0\.1\/uploaded-slice"/);
    assert.doesNotMatch(originalHtml, /ws-stack-mask|\/api-mask\.png/);

    const maskHtml = renderToStaticMarkup(createElement(LanguageProvider, { initialLanguage: language },
      createElement(SliceViewer, { ...uploadProps, view: "mask" })));
    assert.match(maskHtml, /src="\/api-mask\.png"/);
    assert.doesNotMatch(maskHtml, /uploaded-slice/);

    const cmpOverlay = renderToStaticMarkup(createElement(LanguageProvider, { initialLanguage: language },
      createElement(Comparison, { runs, selected: "unet", selectModel: () => {}, original: "blob:http://127.0.0.1/uploaded-slice", view: "overlay", opacity: 45, onOpacity: () => {} })));
    assert.equal((cmpOverlay.match(/class="comparison-frame"/g) || []).length, 2);
    assert.equal((cmpOverlay.match(/src="blob:\/\/|src="blob:http:\/\/127\.0\.0\.1\/uploaded-slice"/g) || []).length, 2);
    assert.ok(cmpOverlay.includes("/unet-mask.png") && cmpOverlay.includes("/resnet-mask.png"));
    assert.equal((cmpOverlay.match(/opacity:0\.45/g) || []).length, 2);
    assert.ok(cmpOverlay.includes(translate(language, "Checkpoint unavailable.")));
    assert.doesNotMatch(cmpOverlay, /Dice|\bTP\b|\bFP\b|\bFN\b|NaN|undefined|\{\w+\}/);

    const cmpOriginal = renderToStaticMarkup(createElement(LanguageProvider, { initialLanguage: language },
      createElement(Comparison, { runs, selected: "unet", selectModel: () => {}, original: "blob:http://127.0.0.1/uploaded-slice", view: "original", opacity: 45 })));
    assert.equal((cmpOriginal.match(/src="blob:http:\/\/127\.0\.0\.1\/uploaded-slice"/g) || []).length, 2);
    assert.doesNotMatch(cmpOriginal, /comparison-mask-layer|\/unet-mask\.png|\/resnet-mask\.png/);

    const cmpMask = renderToStaticMarkup(createElement(LanguageProvider, { initialLanguage: language },
      createElement(Comparison, { runs, selected: "unet", selectModel: () => {}, original: "blob:http://127.0.0.1/uploaded-slice", view: "mask", opacity: 45 })));
    assert.ok(cmpMask.includes('src="/unet-mask.png"') && cmpMask.includes('src="/resnet-mask.png"'));
    assert.doesNotMatch(cmpMask, /uploaded-slice/);
  }
});
