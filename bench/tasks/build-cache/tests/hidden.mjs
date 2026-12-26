import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, statSync, unlinkSync, utimesSync, existsSync } from "node:fs";
import { spawnSync } from "node:child_process";

function fixture(jobs) {
  const dir = mkdtempSync("/tmp/build project ");
  const file = name => dir + "/" + name;
  const write = (name, bytes) => writeFileSync(file(name), bytes);
  const manifest = data => write("jobs.json", JSON.stringify(data));
  manifest(jobs);
  mkdirSync(file("src"));
  for (const name of Object.keys(jobs)) write("src/"+name+".txt",name);
  function invoke(...targets) {
    return spawnSync(process.execPath, ["build.mjs", dir, ...targets], {encoding:"utf8",timeout:3000});
  }
  function run(...targets) {
    const result = invoke(...targets);
    assert.equal(result.status,0,result.stderr);
    return JSON.parse(result.stdout);
  }
  return {file,write,manifest,invoke,run};
}

test("target closure and dependency multiplicity", () => {
  const {run,file} = fixture({unused:[],z:["b","a","b"],a:["x"],b:["x"],x:[],bad:["bad"]});
  assert.deepEqual(run("z","x","z"),["x","b","a","z"]);
  assert.equal(readFileSync(file("out/z.txt"),"utf8"),"xbxaxbz");
  assert.equal(existsSync(file("out/unused.txt")),false);
  assert.deepEqual(run("z"),[]);
});

test("content, not clock", () => {
  const {run,file,write} = fixture({a:[],b:["a"],c:["b"],d:[]});
  assert.deepEqual(run(),["a","b","c","d"]);
  const unchanged = statSync(file("out/d.txt")).mtimeMs;
  utimesSync(file("src/c.txt"),5000000000,5000000000);
  assert.deepEqual(run(),[]);
  write("src/a.txt","A");
  utimesSync(file("src/a.txt"),1,1);
  assert.deepEqual(run(),["a","b","c"]);
  assert.equal(readFileSync(file("out/c.txt"),"utf8"),"Abc");
  assert.equal(statSync(file("out/d.txt")).mtimeMs, unchanged);
});

test("reordering, damaged artifacts and same-byte rebuild propagation", () => {
  const {run,file,write,manifest} = fixture({a:[],b:[],c:["a","b"],d:["c"]});
  write("src/b.txt","a");
  run();
  manifest({a:[],b:[],c:["b","a"],d:["c"]});
  assert.deepEqual(run(),["c","d"]);
  unlinkSync(file("out/a.txt"));
  assert.deepEqual(run(),["a","c","d"]);
  write("out/b.txt","corrupt");
  assert.deepEqual(run(),["b","c","d"]);
  assert.deepEqual(run(),[]);
});

test("validation before writes and recovery", () => {
  const {run,invoke,file,write,manifest} = fixture({a:[],b:["a"]});
  run();
  write("src/a.txt","new");
  for (const invalid of [{a:[],b:["x"]},{a:[],b:["c"],c:["b"]}]) {
    manifest(invalid);
    const result = invoke("a","b");
    assert.equal(result.status,2);
    assert.ok(result.stderr.trim());
    assert.equal(readFileSync(file("out/a.txt"),"utf8"),"a");
  }
  manifest({a:[],b:["a"]});
  assert.equal(invoke("unknown").status,2);
  assert.deepEqual(run(),["a","b"]);
});
