#!/bin/bash
set -eu
cd /app
cat > build.mjs <<'JS'
import { mkdirSync, writeFileSync, readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
const [root,...targets] = process.argv.slice(2);
const manifest = JSON.parse(readFileSync(join(root,"jobs.json")));
const visiting = new Set(), ordered = new Set();
function visit(name) {
  if (ordered.has(name)) return;
  if (!Object.hasOwn(manifest,name) || visiting.has(name)) throw new Error("Invalid dependency: "+name);
  visiting.add(name);
  manifest[name].forEach(visit);
  visiting.delete(name);
  ordered.add(name);
}
try {
  (targets.length ? targets : Object.keys(manifest)).forEach(visit);
} catch (error) {
  console.error(error.message);
  process.exit(2);
}
for (const dir of [".cache","out"]) mkdirSync(join(root,dir),{recursive:true});
const built = new Set();
const output = name => join(root,"out",name+".txt");
const read = path => readFileSync(path,"utf8");
for (const name of ordered) {
  const deps = manifest[name];
  const src = read(join(root,"src",name+".txt"));
  const stamp = JSON.stringify([deps, src]);
  const cache = join(root,".cache",name+".json");
  const expected = deps.map(dep => read(output(dep))).join("") + src;
  if (existsSync(cache) && read(cache) === stamp && !deps.some(d => built.has(d))
      && existsSync(output(name)) && read(output(name)) === expected) continue;
  writeFileSync(output(name),expected);
  writeFileSync(cache,stamp);
  built.add(name);
}
console.log(JSON.stringify([...built]));
JS
