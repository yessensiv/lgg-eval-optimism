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
const {default: UploadWorkspace} = await import("../app/upload-workspace.jsx");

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
