import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const babel = require("next/dist/compiled/babel/core");
const react = require("next/dist/compiled/babel/preset-react");

export async function resolve(specifier, context, next) {
  if (context.parentURL?.endsWith(".jsx") && specifier.startsWith(".") && !/\.\w+$/.test(specifier)) {
    return next(specifier + ".jsx",context);
  }
  return next(specifier, context);
}
export async function load(url,context,next) {
  if (!url.endsWith(".jsx")) return next(url,context);
  const code = await readFile(new URL(url),"utf8");
  return {format:"module",shortCircuit:true,source:babel.transformSync(code,{
    babelrc:false,configFile:false,presets:[[react,{runtime:"automatic"}]],
  }).code};
}
