#!/bin/bash
set -eu
cd /app
cat > rollup.mjs <<'JS'
export function accumulator() {
  const tenants = new Map();
  return {
    add({tenant, id, units}) {
      if (!tenant || typeof tenant !== "string" || !id || typeof id !== "string" ||
          !Number.isSafeInteger(units)) throw new Error("invalid record");
      const state = tenants.get(tenant) ?? {ids: new Set(), units:0};
      if (state.ids.has(id)) return;
      state.ids.add(id);
      state.units += units;
      if (!Number.isSafeInteger(state.units)) throw new Error("overflow");
      tenants.set(tenant,state);
    },
    report() {
      return [...tenants.keys()].sort().map(tenant => ({tenant, units: tenants.get(tenant).units}));
    }
  };
}

export function rollup(events) {
  const state = accumulator();
  for (const event of events) state.add(event);
  return state.report();
}
JS
cat > cli.mjs <<'JS'
import { createReadStream } from "node:fs";
import { createInterface } from "node:readline";
import { accumulator } from "./rollup.mjs";

const file = process.argv[2];
const input = file && file !== "-" ? createReadStream(file) : process.stdin;
const state = accumulator();
let number = 0;
try {
  for await (const line of createInterface({input, crlfDelay:Infinity})) {
    number++;
    if (line.trim()) state.add(JSON.parse(line));
  }
  console.log(JSON.stringify(state.report()));
} catch {
  console.error("Invalid input at line " + number);
  process.exitCode = 2;
}
JS
