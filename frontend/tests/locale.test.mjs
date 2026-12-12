import assert from "node:assert/strict";
import test from "node:test";
import { LANGUAGES, preferredLanguage, serviceMessage, translate } from "../lib/locale.mjs";
import { messages } from "../lib/messages.mjs";
import { weightLabel } from "../lib/predictions.mjs";
import { studyFormats } from "../lib/study.mjs";

test("the saved language wins over the browser and unsupported preferences fall back to English", () => {
  assert.deepEqual(Object.keys(LANGUAGES), ["kk", "ru", "en"]);
  assert.equal(preferredLanguage("kk", "ru-RU,en;q=0.8"), "kk");
  assert.equal(preferredLanguage(null, "fr-FR,ru;q=0.4,kk-KZ;q=0.9"), "kk");
  assert.equal(preferredLanguage("invalid", "ru-RU,kk;q=0.8"), "ru");
  assert.equal(preferredLanguage(null, "kk;q=0,en;q=0.1"), "en");
  assert.equal(preferredLanguage("toString", "de"), "en");
  assert.equal(preferredLanguage(undefined, null), "en");
});

test("every translated message preserves its named values", () => {
  const keys = new Set();
  const placeholders = (value) => [...value.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
  for (const [source, kk, ru] of messages) {
    assert(!keys.has(source), source);
    assert.doesNotMatch([source, kk, ru].join(" "), /\b(?:centers?|centres?|institutions)\b|центр(?!оид)|орталық|бастапқы мән|начальн\S+ значени/iu);
    keys.add(source);
    for (const [language, text] of Object.entries({ en: source, kk, ru })) {
      assert(text.trim());
      assert.deepEqual(placeholders(text), placeholders(source), source);
      assert.equal(translate(language, source), text);
    }
  }
  assert.equal(translate("kk", "training TSS codes: {sites}", { sites: "DU, EZ" }), "оқытудағы TSS кодтары: DU, EZ");
  assert.equal(translate("ru", "An unrecognised archive note."), "An unrecognised archive note.");
});

test("scientific numbers and permutation bounds keep the same meaning in every language", () => {
  for (const language of ["en", "ru", "kk"]) {
    const f = studyFormats(language);
    const separator = language === "en" ? "." : ",";
    assert.equal(f.score(0.25), "0" + separator + "250");
    assert.equal(f.score(null), "—");
    assert.equal(f.permutationProbability(0.00006, 49999, 3), "< 0" + separator + "0001");
    assert.equal(f.permutationProbability(0.03, 99, 3),
      translate(language, "≤ {value} (permutation floor)", { value: "0" + separator + "03" }));
    assert.equal(f.probability(0.000012), "< 0" + separator + "0001");
    assert.equal(f.permutationProbability(0.03125, 319, 3), "0" + separator + "03125");
  }
});

test("localized diagnostics preserve the server's image mode, URL, HTTP status and model identifiers", () => {
  const warning = "Converted L image to RGB. The models were trained on 3-channel MRI slices (pre-contrast / FLAIR / post-contrast). Arbitrary images are out of distribution.";
  assert.equal(serviceMessage("en", warning), warning);
  assert.match(serviceMessage("kk", warning), /^L кескіні RGB/);
  assert.match(serviceMessage("ru", warning), /^Изображение L преобразовано в RGB/);
  const error = "Checkpoint for unet is unavailable. Invalid demo checkpoint for unet. (HTTP 503)";
  assert.match(serviceMessage("ru", error), /^Веса модели unet.*демонстрационные веса модели unet\. \(HTTP 503\)$/);
  assert.match(serviceMessage("kk", "Could not reach the study API at http://localhost:8000. Check that the backend is running."), /http:\/\/localhost:8000/);
  assert.equal(serviceMessage("kk", "Unknown server detail"), "Unknown server detail");
  assert.match(weightLabel({ purpose: "evaluation", protocol: "C", fold: 0 }, "ru"), /Протокол C \(фолд 0\)/);
});
