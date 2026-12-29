// Copies the ID reader's files (tesseract.js worker, its LSTM engine and English data) into public/ocr, so the
// browser loads them from noida.fit only when someone adds an ID photo. Run before dev and build.
import { copyFileSync, mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";

const require = createRequire(import.meta.url);
const from = name => dirname(require.resolve(`${name}/package.json`));
const out = "public/ocr";
mkdirSync(out, { recursive: true });
const files = [
  [join(from("tesseract.js"), "dist/worker.min.js"), "worker.min.js"],
  [join(from("tesseract.js-core"), "tesseract-core-lstm.wasm.js"), "tesseract-core-lstm.wasm.js"],
  [join(from("tesseract.js-core"), "tesseract-core-simd-lstm.wasm.js"), "tesseract-core-simd-lstm.wasm.js"],
  [join(from("@tesseract.js-data/eng"), "4.0.0_best_int/eng.traineddata.gz"), "eng.traineddata.gz"],
];
for (const [source, name] of files) copyFileSync(source, join(out, name));
