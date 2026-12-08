import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { SOURCE_FILES } from "../lib/source-catalog.mjs";
import { readSourceFile } from "../lib/source-reader.mjs";

test("every selectable file is read verbatim, including the actual model package",async()=>{
  for (const file of SOURCE_FILES) {
    const result=await readSourceFile(file);
    assert.equal(result.file,file);
    assert.equal(result.content,await readFile(new URL("../../"+file,import.meta.url),"utf8"));
  }
  assert.equal((await readSourceFile("ml/models.py")).file,"ml/models/__init__.py");
});
test("unknown names and non-canonical paths never enter the source reader",async()=>{
  for(const input of [null,"","__proto__","constructor","../docs/PROVENANCE.md","ml/../ml/metrics.py",
    "ml\\metrics.py","/etc/passwd","C:\\Windows\\win.ini","%2e%2e%2f.git/config",".git/config","results/report.json"]) {
    assert.equal(await readSourceFile(input),null);
  }
});
