import {readFileSync} from "node:fs";
import {devices42} from "./modelOrigins.mjs";

// Offline only. Print model metadata, never the device key or user presets.
const {models} = JSON.parse(readFileSync(process.argv[2], "utf8"));
if (!Array.isArray(models)) throw new Error("Expected Remote library.json with models[]");
const native = models.filter(m => !m.plugin && !m.capture);
let found = 0;
for (const name of devices42.keys()) {
  const matches = native.filter(m => m.name === name);
  const ok = matches.length === 1 && Number.isInteger(matches[0].model) && matches[0].category;
  if (ok) found++;
  console.log(ok ? "OK" : matches.length ? "CHECK" : "MISSING", name,
    ...matches.map(m => [m.model, m.category].join("/")));
}
console.log(found + "/" + devices42.size + " exact native matches");
if (found !== devices42.size) process.exitCode = 1;
