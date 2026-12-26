import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { writeFileSync } from "node:fs";

const record = (tenant, id, units) => JSON.stringify({tenant, id, units});
const row = record("Z", "42", 10);
function invoke(input, args = []) {
  return spawnSync(process.execPath, ["--max-old-space-size=32","cli.mjs",...args],
    {input, encoding:"utf8",timeout:15000});
}
function check(input, expected, args) {
  const result = invoke(input, args);
  assert.equal(result.status,0,result.stderr);
  assert.ok(result.stdout.endsWith("\n"));
  assert.deepEqual(JSON.parse(result.stdout),expected);
}

test("ids are scoped and names are opaque", () => {
  check(["", row, record("Z","42",40), record("__proto__","42",-2),
    record("😀","42",7), record("Z","a",-4)].join("\r\n"),
    [{tenant:"Z",units:6},{tenant:"__proto__",units:-2},{tenant:"😀",units:7}]);
  check("  \n\r\n", [], ["-"]);
});

test("file input", () => {
  writeFileSync("/tmp/input log",row+"\n"+row);
  check("",[{tenant:"Z",units:10}],["/tmp/input log"]);
});

test("invalid input never produces partial results", () => {
  for (const bad of ["[", "null", record("", "id", 1), record("A", "", 1),
    record("Z","42",0.5),record("Z","43",Number.MAX_SAFE_INTEGER)]) {
    const result = invoke(row+"\n\n"+bad);
    assert.equal(result.status,2);
    assert.equal(result.stdout,"");
    assert.match(result.stderr,/\b3\b/);
  }
});

test("bounded memory with a large repeated stream", () => {
  const line = JSON.stringify({tenant:"t",id:"abc",units:1,extra:"x".repeat(1024)})+"\n";
  check(line.repeat(65536),[{tenant:"t",units:1}]);
});
