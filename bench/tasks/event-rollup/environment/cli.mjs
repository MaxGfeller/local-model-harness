import { readFileSync } from "node:fs";
import { rollup } from "./rollup.mjs";

const text = readFileSync(process.argv[2], "utf8");
console.log(JSON.stringify(rollup(text.trim().split("\n").map(JSON.parse))));
