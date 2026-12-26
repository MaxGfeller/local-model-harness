import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";

test("clean rebuild", () => {
  const project = mkdtempSync("/tmp/project-");
  mkdirSync(project + "/src");
  writeFileSync(project + "/jobs.json", JSON.stringify({a:[],b:["a"]}));
  for (const name of ["a","b"]) writeFileSync(project + "/src/" + name + ".txt",name);
  const run = () => JSON.parse(execFileSync("node",["build.mjs",project]));
  assert.deepEqual(run(),["a","b"]);
  assert.deepEqual(run(),[]);
  assert.equal(readFileSync(project + "/out/b.txt","utf8"),"ab");
});
