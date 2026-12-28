import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { alongside, compare, stop } from "./alongside.js";
import { csv, replayRows, throughputRows } from "./export.js";
import { judges, request } from "./ollama.js";
import { replay, summarize, type Replay } from "./replay.js";
import { history } from "./traces.js";

const { values } = parseArgs({ options: {
  model: { type: "string" },
  alongside: { type: "boolean" },
  fixtures: { type: "boolean" },
  csv: { type: "boolean" },
  report: { type: "boolean" },
} });
const models = values.model ? [values.model] : judges;
if (models.some(model => !judges.includes(model))) throw new Error("Choose one of " + judges.join(", "));

if (values.csv && !values.report) throw new Error("Use --csv with --report");
const exported: object[] = [];
const dir = "bench-results/decisions";
mkdirSync(dir, { recursive: true });
if (values.fixtures && values.alongside) throw new Error("Choose either --fixtures or --alongside");
const trials = values.alongside || values.fixtures || values.report ? [] : history();
for (const model of models) {
  if (values.alongside) {
    const path = `${dir}/${model}-alongside.json`;
    if (!values.report) {
      const data = await alongside(model);
      writeFileSync(path, JSON.stringify(data, null, 2) + "\n", { mode: 0o600 });
    }
    const results = JSON.parse(readFileSync(path, "utf8"));
    if (values.csv) exported.push(...throughputRows(results));
    else console.log(compare(results));
    continue;
  }
  const path = `${dir}/${model}-${values.fixtures ? "fixtures" : "replay"}.json`;
  if (!values.report) {
    const loaded = (await request("/api/ps")).models.some((m: { name: string }) => m.name === model + ":latest");
    try {
      const results = await replay(model, trials);
      writeFileSync(path, JSON.stringify(results, null, 2) + "\n", { mode: 0o600 });
    } finally {
      if (!loaded) stop(model);
    }
  }
  const data: Replay = JSON.parse(readFileSync(path, "utf8"));
  if (values.csv) {
    exported.push(...replayRows(data));
    continue;
  }
  console.log(model, data.loaded, data.firstMs);
  for (const threshold of [0.8, 0.5]) console.log(summarize(data, threshold));
}
if (values.csv) console.log(csv(exported));
