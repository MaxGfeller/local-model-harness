import type { Project } from "../scenario.js";

const entry = `import { select } from "./graph.js";
import { schedule } from "./scheduler.js";

export function run(input) {
  return schedule(select(input), input);
}`;
const graph = `export function select({jobs}) {
  return jobs;
}`;
const schedule = `export function schedule(jobs, options) {
  return jobs.map(j => [j.id]);
}`;
const waves = `export function schedule(jobs, options) {
  const remaining = new Set(jobs);
  const done = new Set();
  const batches = [];
  while (remaining.size) {
    const ready = [...remaining].filter(j => (j.deps ?? []).every(d => done.has(d)));
    if (!ready.length) return {blocked:[...remaining].map(j => j.id)};
    batches.push(ready.map(j => j.id));
    for (const j of ready) {
      remaining.delete(j);
      done.add(j.id);
    }
  }
  return batches;
}`;
const priority = waves.replace(
  "    batches.push",
  `    ready.sort((a,b) => (b.priority ?? 0) - (a.priority ?? 0));
    ready.splice(options.limit ?? ready.length);
    batches.push`,
);
const selection = `export function select({jobs,targets}) {
  if (!targets) return jobs;
  const wanted = new Set(targets);
  for (const id of wanted) {
    const job = jobs.find(j => j.id === id);
    for (const dep of job?.deps ?? []) wanted.add(dep);
  }
  return jobs.filter(j => wanted.has(j.id));
}`;
const locks = priority.replace(
  "    ready.splice",
  `    const held = new Set();
    for (let i = 0; i < ready.length;) {
      const keys = ready[i].locks ?? [];
      if (keys.some(key => held.has(key))) ready.splice(i, 1);
      else { keys.forEach(key => held.add(key)); i++; }
    }
    ready.splice`,
);
const job = (id: string, deps: string[] = [], priority = 0, locks: string[] = []) => ({
  id,
  deps,
  priority,
  locks,
});
const a = job("a"),
  b = job("b"),
  c = job("c", ["a", "b"]),
  d = job("d", ["c"]);
const cycle = [job("x", ["y"]), job("y", ["x"]), job("z", ["x"])];
export const planner: Project = {
  name: "planner",
  starter: {
    "README.md":
      "Build wave scheduler. run({jobs}) returns arrays of job ids, one per wave. Unique ASCII ids, optional deps (ids), no external packages. Use synchronous ESM.",
    "index.js": entry,
    "graph.js": graph,
    "scheduler.js": schedule,
  },
  regression: [
    ["single job", { jobs: [{ id: "a" }] }, [["a"]]],
    ["no jobs", { jobs: [] }, []],
  ],
  stages: [
    {
      id: "waves",
      request:
        "Replace serial scheduling with parallel dependency waves. In each wave emit every job whose deps finished earlier, in input order. If stuck return only {blocked:[...remainingIds]} in input order, including dependents and jobs with missing deps.",
      solution: { "scheduler.js": waves },
      checks: [
        ["diamond", { jobs: [d, c, b, a] }, [["b", "a"], ["c"], ["d"]]],
        ["cycle with dependent", { jobs: [a, ...cycle] }, { blocked: ["x", "y", "z"] }],
        ["missing dependency", { jobs: [a, c, d] }, { blocked: ["c", "d"] }],
      ],
    },
    {
      id: "capacity",
      request:
        "Support an optional positive input.limit per wave and optional numeric job.priority (default 0). Sort all currently ready jobs by descending priority, ties in input order. Re-evaluate after every wave.",
      solution: { "scheduler.js": priority },
      checks: [
        ["reprioritize", { jobs: [a, b, job("h", ["a"], 9)], limit: 1 }, [["a"], ["h"], ["b"]]],
        ["negative priority", { jobs: [job("z", [], -1), a, b] }, [["a", "b", "z"]]],
        ["batch", { jobs: [c, a, b, job("z", [], 4)], limit: 2 }, [["z", "a"], ["b"], ["c"]]],
      ],
    },
    {
      id: "targets",
      request:
        "Add optional targets (job ids). Schedule only known targets and their transitive dependencies. Ignore unknown target names, keep dependencies that are missing as blockers. Account for cycles and preserve the original job order for ties.",
      solution: { "graph.js": selection },
      checks: [
        [
          "closure",
          { jobs: [...cycle, d, c, b, a], targets: ["d", "bad"] },
          [["b", "a"], ["c"], ["d"]],
        ],
        ["empty", { jobs: [a], targets: [] }, []],
        ["partial cycle", { jobs: cycle, targets: ["x"] }, { blocked: ["x", "y"] }],
      ],
    },
    {
      id: "locks",
      request:
        "Jobs may have a locks array of resource names. Greedily scan ready jobs in priority order, skipping conflicts with any lock already used this wave. Skipped jobs consume no capacity or locks. Release everything between waves.",
      solution: { "scheduler.js": locks },
      checks: [
        [
          "backfill",
          {
            jobs: [job("a", [], 2, ["db"]), job("b", [], 1, ["db", "fs"]), job("c", [], 0, ["fs"])],
            limit: 2,
          },
          [["a", "c"], ["b"]],
        ],
        [
          "release",
          { jobs: [job("a", [], 0, ["x"]), job("b", [], 9, ["x"]), job("c", ["b"], 5, ["x"])] },
          [["b"], ["c"], ["a"]],
        ],
      ],
    },
    {
      id: "incremental",
      request:
        "Add incremental scheduling with optional changed (array of ids) and cached (array of ids). Before target filtering, invalidate all changed jobs and every transitive dependent, even via uncached jobs. Drop valid cached jobs and treat their deps on other jobs as irrelevant. For the remaining jobs remove dependencies satisfied by valid cached jobs and apply normal target selection. Unknown cache entries never satisfy missing deps.",
      solution: {
        "index.js": entry.replace(
          "  return schedule",
          `  const dirty = new Set(input.changed);
  for (const id of dirty) {
    for (const j of input.jobs) if (j.deps?.includes(id)) dirty.add(j.id);
  }
  const valid = new Set(input.jobs.filter(j => input.cached?.includes(j.id) && !dirty.has(j.id)).map(j => j.id));
  input = {...input, jobs: input.jobs.filter(j => !valid.has(j.id))
    .map(j => ({...j,deps:j.deps?.filter(id => !valid.has(id))}))};
  return schedule`,
        ),
      },
      checks: [
        [
          "rebuild chain",
          { jobs: [d, c, b, a], cached: ["a", "b", "d"], changed: ["a"], targets: ["d"] },
          [["a"], ["c"], ["d"]],
        ],
        ["cached target", { jobs: [a, b, c, d], cached: ["d"], targets: ["d"] }, []],
        ["unknown cache", { jobs: [c, b], cached: ["a"] }, { blocked: ["c"] }],
        ["clean prerequisites", { jobs: [a, b, c, d], cached: ["a", "b"] }, [["c"], ["d"]]],
      ],
    },
  ],
};
