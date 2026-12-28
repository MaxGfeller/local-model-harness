import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { cap, maxCalls, model } from "../arena/gateway.js";
import { installImage } from "../arena/image.js";
import { launch } from "../arena/launch.js";
import { revision } from "../arena/tasks.js";
import { csv } from "./export.js";
import { decide, resident } from "./ollama.js";
import { windows } from "./traces.js";
import { analyze, deadlines, plan, readTrial, seconds, thresholds } from "./study.js";

const { values } = parseArgs({ options: {
  task: { type: "string", multiple: true }, repeat: { type: "string" },
  jobs: { type: "string", default: "3" }, run: { type: "string", multiple: true }, csv: { type: "boolean" },
  "audit-controls": { type: "boolean" },
  report: { type: "boolean" }, list: { type: "boolean" },
}});
if (values.list) {
  console.log(Object.keys(deadlines).join("\n"));
  process.exit(0);
}
if (values["audit-controls"] && (!values.report || values.csv))
  throw new Error("Use --audit-controls with --report and without --csv.");
if (values.report && (!values.run || values.task || values.repeat))
  throw new Error("Use --report --run NAME to read the saved plan.");
const names = values.run ?? [new Date().toISOString().replace(/[:.]/g, "-")];
if (!values.report && (names.length > 1 || values.csv))
  throw new Error("Multiple run names and CSV output require --report.");
if (names.some(name => !/^[a-zA-Z0-9_-]+$/.test(name))) throw new Error("Invalid run name.");
const name = names[0]!;
const dir = join("bench-results/strands", name);
const file = join(dir, "plan.json");
const jobs = Number(values.jobs);
if (!Number.isInteger(jobs) || jobs < 1 || jobs > 6) throw new Error("Use 1–6 workers.");
const config = values.report ? JSON.parse(readFileSync(file, "utf8")) : {
  tasks: values.task ?? Object.keys(deadlines), repeat: Number(values.repeat ?? 1),
  jobs, seconds, maxCalls, cap, model, route: "inworld", revision, thresholds, profile: "recover",
  commit: execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim(),
};
const trials = plan(config.tasks, config.repeat);
if (!values.report) console.log(dir, trials.length, "planned");

if (!values.report) {
  mkdirSync(dir, { recursive: true });
  await decide("strands-decider", "Starting a new coding task.");
  config.judge = (await resident("strands-decider")).digest;
  writeFileSync(file, JSON.stringify(config, null, 2), { flag: "wx" });
  const releases = [];
  try {
    for (const task of new Set(trials.map(t => t.task))) releases.push(await installImage(task));
    const queue = trials.slice();
    async function worker() {
      while (queue.length) {
        const trial = queue.shift()!;
        const { task, job, arm } = trial;
        console.log(new Date().toISOString(), "Start", job);
        await launch("local", task, dir, job, "recover", {
          budget: "fixed", strands: thresholds[arm], agentTimeMultiplier: seconds / deadlines[task],
        });
        const row = readTrial(dir, trial);
        console.log(new Date().toISOString(), "Finish", job, row?.reason, row?.tests,
          "tests, reminder on call", row?.deliveredCall, "judge errors", row?.judgeErrors);
        if (!row || !row.calls || (row.requestErrors && !row.output && row.score == null)) {
          queue.length = 0;
          throw new Error("Check infrastructure for " + job);
        }
      }
    }
    const results = await Promise.allSettled(Array.from({ length: jobs }, worker));
    for (const result of results) if (result.status === "rejected") throw result.reason;
  } finally {
    for (const release of releases) release();
  }
}

// Pool disjoint task sets only. Never silently substitute a repeat from a
// different run or combine different judge versions and execution policies.
const sources = new Map<string, string>(config.tasks.map((task: string) => [task, dir]));
const rows = trials.flatMap(t => readTrial(dir, t) ?? []);
let planned = trials.length;
for (const other of names.slice(1)) {
  const root = join("bench-results/strands", other);
  const next = JSON.parse(readFileSync(join(root, "plan.json"), "utf8"));
  for (const field of ["model", "route", "profile", "cap", "maxCalls", "seconds", "thresholds", "revision", "judge", "commit"]) {
    if (JSON.stringify(config[field]) !== JSON.stringify(next[field]))
      throw new Error("Incompatible study setting: " + field);
  }
  for (const task of next.tasks) {
    if (sources.has(task)) throw new Error("Repeated task across runs: " + task);
    sources.set(task, root);
  }
  const batch = plan(next.tasks, next.repeat);
  planned += batch.length;
  rows.push(...batch.flatMap(t => readTrial(root, t) ?? []));
}
const report = analyze(rows);
if (values["audit-controls"]) {
  // Reuse the historical replay rules. A diagnostic flag on an untreated
  // trajectory cannot tell us how that trajectory would have responded.
  const audit = [];
  for (const row of report.trials) {
    if (row.arm !== "control") continue;
    const path = join(sources.get(row.task)!, `control-${row.task}-${row.round}.events`);
    const events = readFileSync(path, "utf8").split("\n").filter(Boolean).map(line => JSON.parse(line));
    const scores: { step: number; score: number }[] = [];
    for (const { step, state, hasResults } of windows(row.task, events)) {
      if (!hasResults) continue;
      const { score } = await decide("strands-decider", state);
      scores.push({ step, score });
    }
    const first = (limit: number) => scores.find(s => s.score >= limit)?.step;
    audit.push({
      task: row.task, round: row.round, included: row.included, score: row.score,
      windows: scores.length, peak: scores.length ? Math.max(...scores.map(s => s.score)) : null,
      strictStep: first(config.thresholds.strict), sensitiveStep: first(config.thresholds.sensitive),
    });
  }
  if (audit.some(r => r.windows) && (await resident("strands-decider")).digest !== config.judge)
    throw new Error("Installed judge differs from the live experiment.");
  console.log(csv(audit));
} else if (values.csv) console.log(csv(report.trials));
else {
  console.table(report.summary);
  console.log("Finished", rows.length, "of", planned, "known USD", rows.reduce((n, r) => n + r.knownUsd, 0).toFixed(5));
  if (names.length === 1) {
    writeFileSync(join(dir, "report.json"), JSON.stringify({ config, ...report }, null, 2));
    if (rows.length) writeFileSync(join(dir, "trials.csv"), csv(report.trials) + "\n");
  }
}
if (report.trials.filter(t => t.included).length < planned) process.exitCode = 1;
