import { readFileSync } from "node:fs";
import { reviews } from "../../src/review-classifier.js";
import { cases } from "./work-fixtures.js";
import { commits } from "./work-commits.js";

// Read the compact checked-in results without requiring a model, repositories
// or any private session captures. The file has no quoted fields.
const [header, ...lines] = readFileSync("bench/experiments/work-classification.csv", "utf8").trim().split("\n");
const keys = header!.split(",");
const rows = lines.map(line => {
  const fields = line.split(",");
  if (fields.length !== keys.length) throw new Error("Wrong field count");
  return Object.fromEntries(keys.map((key, i) => [key, fields[i]!]));
});
const policies = ["heuristic", "strands", "hybrid"];
const labeled = rows.filter(r => r.target !== "");
const labels = new Map([...cases, ...commits].map(([id, kind]) => [id, kind]));
if (labels.size !== labeled.length || new Set(labeled.map(r => r.id)).size !== labels.size) {
  throw new Error("Missing or duplicate labeled trials");
}
for (const row of labeled) {
  const expected = labels.get(row.id!);
  if (!expected || row.expected !== expected || row.target !== String(reviews[expected])) {
    throw new Error("Label mismatch for " + row.id);
  }
}

console.table(policies.map(policy => {
  const count = (suite: string) => labeled.filter(r => r.suite === suite && r[policy] === r.target).length;
  return {
    policy, cases: count("cases"), commits: count("commits"),
    exact: labeled.filter(r => r[policy] === r.target).length,
    binary: labeled.filter(r => (r[policy] === "0") === (r.target === "0")).length,
    under: labeled.filter(r => Number(r[policy]) < Number(r.target)).length,
    over: labeled.filter(r => Number(r[policy]) > Number(r.target)).length,
  };
}));

for (const suite of ["history", "second"]) {
  const trials = rows.filter(r => r.suite === suite);
  const threshold = suite === "history" ? 1 : 2;
  console.log(suite, trials.length, "paired attempts");
  console.table(["skip", ...policies, "always"].map(policy => {
    let selected = 0, passed = 0, rescued = 0, regressed = 0;
    for (const row of trials) {
      const run = !row.skipped && (policy === "always" || Number(row[policy]) >= threshold);
      const grade = Number(run ? row.audit : row.initial);
      selected += Number(run);
      passed += grade;
      rescued += Number(grade > Number(row.initial));
      regressed += Number(grade < Number(row.initial));
    }
    return { policy, selected, passed, rescued, regressed };
  }));
}
