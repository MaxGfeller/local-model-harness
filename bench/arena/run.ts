import { spawn, execFileSync } from "node:child_process";
import { once } from "node:events";
import {
  existsSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { paired } from "./compare.js";
import { profile } from "../../src/profile.js";
import { agents, launch, type Arm } from "./launch.js";
import { memoryGiB, taskName, tasks, type Task } from "./tasks.js";
import { outcome, summarize, type Outcome } from "./results.js";

const { values } = parseArgs({
  options: {
    profile: { type: "string", default: "recover" },
    task: { type: "string", multiple: true },
    arm: { type: "string", multiple: true },
    run: { type: "string", default: "v1" },
    jobs: { type: "string", default: "4" },
    against: { type: "string" },
    report: { type: "boolean" },
    retry: { type: "boolean" },
    list: { type: "boolean" },
  },
});
const arms = (values.arm ?? Object.keys(agents)).map(a => {
  if (!Object.hasOwn(agents, a)) throw new Error("Unknown arm: " + a);
  return a as Arm;
});
const selected = values.task?.map(taskName) ?? tasks;
const slots = Number(values.jobs);
if (!Number.isSafeInteger(slots) || slots < 1) throw new Error("Expected positive --jobs.");
if (!/^[A-Za-z0-9_-]+$/.test(values.run)) throw new Error("Invalid run name.");
if (new Set(arms).size !== arms.length || new Set(selected).size !== selected.length)
  throw new Error("Duplicate arm or task.");
const variant = profile(values.profile);
if (variant === "elastic" && (arms.length !== 1 || arms[0] !== "local" || values.run === "v1"))
  throw new Error("Elastic response budgets require --arm local and a separate --run.");
const root = join("bench-results/arena", values.run);
const localProfile = join(root, "local-profile.txt");

// Only remove the specific, previously absent tag that this job pulled.
// Other projects, pre-existing images, containers and volumes are untouched.
async function installImage(task: Task) {
  const tag = "alexgshaw/" + task + ":20251031";
  function inspect() {
    try {
      return execFileSync("docker", ["image", "inspect", "--format", "{{.Id}}", tag],
        { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
    } catch { return undefined; }
  }
  if (inspect()) return () => {};
  const pull = spawn("docker", ["pull", "--platform", "linux/amd64", tag],
    { stdio: ["ignore", "ignore", "inherit"] });
  const [code] = await once(pull, "close");
  const id = inspect();
  if (code !== 0 || !id) throw new Error("Could not pull " + tag);
  return () => {
    if (inspect() !== id) return;
    try { execFileSync("docker", ["image", "rm", tag], { stdio: "ignore" }); }
    catch { console.warn("Retained image in use", tag); }
  };
}

function latest(arm: Arm, task: Task, dir = root) {
  const prefix = arm + "-" + task + "-";
  const attempts = readdirSync(dir).filter(f => f.startsWith(prefix))
    .map(f => Number(f.slice(prefix.length).split(".")[0])).filter(Number.isSafeInteger);
  const index = Math.max(0, ...attempts);
  return { index, row: index ? outcome(dir, prefix + index, arm, task) : undefined };
}

function report() {
  const rows: Outcome[] = [];
  for (const task of selected) for (const arm of arms) {
    const { row } = latest(arm, task);
    if (row) rows.push(row);
  }
  console.table(summarize(rows, arms));
  console.log(rows.length, "finished trials,", selected.length * arms.length, "planned");
  if (rows.length) {
    const csv = [Object.keys(rows[0]!).join(",")];
    for (const row of rows) csv.push(Object.values(row).join(","));
    const dest = join(root, "summary-" + arms.join("-") + ".csv");
    const temp = dest + "." + process.pid + ".tmp";
    writeFileSync(temp, csv.join("\n") + "\n");
    renameSync(temp, dest);
  }
}

let stop = false;
async function runTask(task: Task, count: number) {
  const pending = arms.filter(arm => {
    const { index, row } = latest(arm, task);
    return !index || (row?.score == null && values.retry);
  });
  if (!pending.length) return;
  const release = await installImage(task);
  try {
    async function next() {
      while (pending.length && !stop) {
        const arm = pending.shift()!;
        const job = arm + "-" + task + "-" + (latest(arm, task).index + 1);
        const name = join(root, job);
        writeFileSync(name + ".started", new Date().toISOString(), { flag: "wx" });
        console.log(new Date().toISOString(), "start", job);
        await launch(arm, task, root, job, variant);
        const row = outcome(root, job, arm, task);
        console.log(new Date().toISOString(), job, row?.reason ?? "unscored",
          row?.error ?? "", row?.calls ?? 0, "calls", row?.usd ?? "?");
        if (existsSync(name + ".jsonl") && readFileSync(name + ".jsonl", "utf8").includes('"status":402')) {
          console.error("Inference balance exhausted. Stopping after active trials.");
          stop = true;
        }
      }
    }
    const settled = await Promise.allSettled(Array.from({ length: count }, next));
    for (const result of settled) if (result.status === "rejected") throw result.reason;
  } finally {
    release();
  }
}

async function main() {
  if (values.list) return console.log(selected.join("\n"));
  mkdirSync(root, { recursive: true });
  if (values.against !== undefined) {
    if (!/^[A-Za-z0-9_-]+$/.test(values.against) || values.against === values.run)
      throw new Error("Choose a different control run.");
    if (values.arm && (arms.length !== 1 || arms[0] !== "local"))
      throw new Error("--against compares two local harness runs.");
    function localRows(run: string) {
      return selected.flatMap(task => latest("local", task, join("bench-results/arena", run)).row ?? []);
    }
    const { metrics, ...changes } = paired(localRows(values.against), localRows(values.run));
    console.table(metrics);
    console.log(changes);
    return;
  }
  if (values.report) return report();
  if (arms.includes("local")) {
    if (!existsSync(localProfile)) writeFileSync(localProfile, variant, { flag: "wx" });
    if (readFileSync(localProfile, "utf8") !== variant)
      throw new Error("Use a separate --run for each local profile.");
  }
  for (const arm of arms) {
    if (["local", "terminus"].includes(arm)) continue;
    if (!existsSync("bench-results/arena/packages/" + arm + ".tar.gz"))
      throw new Error("Run bash bench/arena/prepare.sh first.");
  }
  // Leave slower images alone when they need more memory. Process a whole
  // task at a time to keep disk use independent of the size of the suite.
  for (const task of selected) {
    if (stop) break;
    const count = Math.max(1, Math.floor(2 * slots / memoryGiB[task]));
    try {
      await runTask(task, count);
    } catch (error) {
      console.error("Unfinished", task, String(error));
      process.exitCode = 1;
    }
  }
  report();
}
await main();
