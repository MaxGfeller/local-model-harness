import { test } from "node:test";
import assert from "node:assert/strict";
import { rollup } from "./rollup.mjs";

test("signed units are aggregated", () => {
  assert.deepEqual(rollup([
    {tenant:"example", id:"x", units:8},
    {tenant:"example", id:"y", units:-3}
  ]), [{tenant:"example",units:5}]);
});
