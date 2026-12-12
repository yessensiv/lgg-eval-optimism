import assert from "node:assert/strict";
import { createRequire, register } from "node:module";
import test from "node:test";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { LANGUAGES, translate } from "../lib/locale.mjs";
import { shellMessages } from "../lib/shell-messages.mjs";

register("./jsx-loader.mjs", import.meta.url);
const { IndexShell } = await import("../app/index-shell.jsx");
const { LanguageProvider } = await import("../app/language.jsx");
const { parse } = createRequire(import.meta.url)("next/dist/compiled/node-html-parser");
const render = (locale, props = {}) => renderToStaticMarkup(h(LanguageProvider, { initialLanguage:locale },
  h(IndexShell, { section:"evaluation", selection:{ source:"auto", dataset:"real" }, ...props }, h("h1", {}, "LGG"))));

test("the index keeps all six anchors, identifies the active section and labels the mobile dialog", () => {
  const page = render("en", { section:"code" });
  const navigation = page.match(/<nav\b[^>]*>([\s\S]*?)<\/nav>/)[1];
  for (const anchor of ["overview", "data", "architectures", "rationale", "code", "report"])
    assert.match(navigation, new RegExp('href="#' + anchor + '"'));
  assert.match(navigation, /href="#code" aria-current="page"/);
  assert.equal((navigation.match(/aria-current=/g) || []).length, 1);
  assert.match(page, /aria-haspopup="dialog"/);
  assert.match(page, /<dialog[^>]+aria-labelledby="ix-sheet-title"/);
  assert.match(page, /<main[^>]+id="shell-content"/);
});

test("source and observed seed scope come from the selection, including pending and error states", () => {
  const summary = (props) => parse(render("en", props)).querySelector(".ix-source > button").textContent;
  assert.match(summary(), /Report pending/);
  assert.doesNotMatch(summary(), /seed/i);
  const draft = summary({ selection:{ source:"auto", dataset:"real", activeSource:"draft" }, scopeLabel:"seed 14 only" });
  assert.match(draft, /Draft/);
  assert.match(draft, /seed 14 only/);
  const invalid = summary({ selection:{ source:"final", dataset:"real", error:true, errorStatus:422 } });
  assert.match(invalid, /Could not read selected report/);
});

test("the index exposes a segmented language choice and starts with dark selected", () => {
  for (const language of Object.keys(LANGUAGES)) {
    const rail = parse(render(language)).querySelector(".ix-rail");
    const group = (label) => rail.querySelector(`[role="group"][aria-label="${translate(language, label)}"]`);
    const languages = group("Interface language").querySelectorAll("button");
    assert.deepEqual(languages.map(b => b.textContent.trim()), ["KZ", "RU", "EN"]);
    assert.deepEqual(languages.filter(b => b.getAttribute("aria-pressed") === "true").map(b => b.getAttribute("lang")), [language]);
    const themes = group("Theme").querySelectorAll("button");
    assert.deepEqual(themes.map(b => b.textContent.trim()), ["Dark","Light"].map(key => translate(language, key)));
    assert.deepEqual(themes.map(b => b.getAttribute("aria-pressed")), ["true", "false"]);
  }
});

test("screen, mobile and print keep the medical disclaimer in the selected language", () => {
  const en = "Research/educational prototype. Not a medical device. Not for diagnosis.";
  for (const language of ["kk", "ru", "en"]) {
    const page = render(language);
    const localized = translate(language, en);
    const tree = parse(page);
    const banner = tree.querySelector(".ix-mast .ix-notice");
    assert.equal(banner.textContent, localized);
    assert.equal(banner.hasAttribute("hidden"), false);
    assert.equal(tree.querySelector(".ix-mast details"), null);
    assert.equal(tree.querySelector(".ix-source button").getAttribute("aria-expanded"), "false");
    assert.ok(page.indexOf("ix-notice") < page.indexOf("<main"));
    assert.ok(page.indexOf("ix-print") < page.indexOf("<main"));
    assert.equal(page.split(localized).length - 1, 3);
    assert.ok(page.includes('class="ix-disclaimer ix-print"'));
    if (language !== "en") assert.ok(!page.includes(en));
    const localeColumn = { en:0, kk:1, ru:2 }[language];
    const indexTitle = shellMessages.find(([key]) => key === "Study index")[localeColumn];
    assert.ok(page.includes(indexTitle));
    assert.doesNotMatch(page, /\{\w+\}/);
  }
});
