import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { join } from "node:path";
import { needsBuild } from "./cache.mjs";

const root = process.argv[2];
const jobs = JSON.parse(readFileSync(join(root, "jobs.json")));
const built = [];
mkdirSync(join(root, "out"), {recursive:true});

for (const [name, deps] of Object.entries(jobs)) {
  const src = join(root, "src", name + ".txt");
  const out = join(root, "out", name + ".txt");
  if (existsSync(out) && !needsBuild(src, out)) continue;
  const inputs = deps.map(d => readFileSync(join(root, "out", d + ".txt"), "utf8"));
  writeFileSync(out, inputs.join("") + readFileSync(src, "utf8"));
  built.push(name);
}
console.log(JSON.stringify(built));
