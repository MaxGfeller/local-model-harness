import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { run } from "/app/index.js";

const checks = JSON.parse(readFileSync("/tests/cases.json", "utf8"));
for (const [name, input, expected] of checks) {
  test(name, () => {
    const actual = JSON.parse(JSON.stringify(run(input)));
    assert.deepEqual(actual, expected);
  });
}
