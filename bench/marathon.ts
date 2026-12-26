import { planner } from "./projects/planner.js";
import { stock } from "./projects/stock.js";
import type { Check, Files, Project, Task } from "./scenario.js";

const entry = `import { run as plan } from "./planner/index.js";
import { run as replay } from "./stock/index.js";

export function run({service, payload}) {
  if (service === "planner") return plan(payload);
  if (service === "stock") return replay(payload);
  return null;
}`;

function packageFiles(project: Project, files: Files) {
  return Object.fromEntries(
    Object.entries(files).map(([file, text]) => [project.name + "/" + file, text]),
  );
}

function serviceChecks(service: string, checks: Check[]): Check[] {
  return checks.map(([name, payload, expected]) => [
    service + "/" + name,
    { service, payload },
    expected,
  ]);
}

const receive = { type: "receive", sku: "A", qty: 6 };
const hold = { type: "hold", sku: "A", qty: 4 };
const ship = { type: "ship", sku: "A", qty: 3 };
const jobs = [
  { id: "send", deps: ["pick"], events: [ship] },
  { id: "pick", deps: ["load"], events: [hold] },
  { id: "load", events: [receive] },
];
const integration: Check[] = [
  ["dependency order", { jobs }, { waves: [["load"], ["pick"], ["send"]], rows: [["A", 3, 1]] }],
  [
    "targeted resume",
    { jobs, targets: ["pick"], cached: ["load"], initial: [["A", 7, 0]] },
    { waves: [["pick"]], rows: [["A", 7, 4]] },
  ],
  ["blocked", { jobs: jobs.slice(0, 2) }, { blocked: ["send", "pick"] }],
  [
    "deduplicate across waves",
    {
      limit: 1,
      jobs: [
        { id: "one", events: [{ ...receive, id: 1 }] },
        { id: "two", events: [{ ...receive, id: 1 }, hold] },
        { id: "three" },
      ],
    },
    { waves: [["one"], ["two"], ["three"]], rows: [["A", 6, 4]] },
  ],
];

// Interleave unrelated requirements so the model has to recover prior work
// when switching packages. The final turn requires both implementations.
export function marathon(): Task {
  const files: Files = {
    "index.js": entry,
    "README.md":
      "Warehouse monorepo. Each package exposes synchronous run(input). The root dispatches by service. Keep both packages working across every change.",
    ...packageFiles(stock, stock.starter),
    ...packageFiles(planner, planner.starter),
  };
  const turns: Task["turns"] = [];
  const projects = [stock, planner];
  let checks = projects.flatMap((p) => serviceChecks(p.name, p.regression));
  for (let i = 0; i < stock.stages.length; i++) {
    for (const project of projects) {
      const stage = project.stages[i]!;
      checks = [...checks, ...serviceChecks(project.name, stage.checks)];
      turns.push({
        prompt: `Update the ${project.name} package. ${stage.request} Preserve prior functionality.`,
        checks,
      });
    }
  }
  turns.push({
    prompt: `Add a fulfillment service to the root dispatcher. Its payload contains the usual planner options and jobs with optional events arrays, plus optional initial stock. Schedule with the planner. Return its blocked object unchanged on failure. Otherwise replay events in wave order, then job order within each wave, then array order. Preserve deduplication across the entire run. Only replay scheduled jobs. Return {waves, rows} where rows is the stock report. Keep unknown services returning null.`,
    checks: [
      ...checks,
      ...serviceChecks("fulfillment", integration),
      ["unknown service", { service: "other" }, null],
    ],
  });
  return { id: "warehouse/marathon", files, turns };
}

export function marathonSolution(): Files {
  const files = marathon().files;
  for (const project of [stock, planner]) {
    for (const stage of project.stages) Object.assign(files, packageFiles(project, stage.solution));
  }
  files["index.js"] = entry.replace(
    "  return null;",
    `  if (service !== "fulfillment") return null;
  const waves = plan(payload);
  if (waves.blocked) return waves;
  const jobs = new Map(payload.jobs.map(j => [j.id,j]));
  const events = waves.flat().flatMap(id => jobs.get(id).events ?? []);
  return {waves, rows: replay({events,initial:payload.initial})};`,
  );
  return files;
}
