import { readFile, stat } from "node:fs/promises";
import { stdout } from "node:process";

const appBundlePath = new URL("../dist/app.js", import.meta.url);
const translationsPath = new URL("../dist/messages_en.json", import.meta.url);
const maxBundleSize = 5 * 1024 * 1024;

const bundle = await stat(appBundlePath);
if (bundle.size > maxBundleSize) {
  throw new Error(
    `dist/app.js exceeds Canva's 5 MB limit (${bundle.size} bytes).`,
  );
}

const translations = JSON.parse(await readFile(translationsPath, "utf8"));
if (typeof translations !== "object" || !translations) {
  throw new Error("dist/messages_en.json must contain a JSON object.");
}

stdout.write(
  `Verified dist/app.js (${bundle.size} bytes) and dist/messages_en.json.\n`,
);
