import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { judges, request } from "./ollama.js";
import { replay, summarize, type Replay } from "./replay.js";
import { history } from "./traces.js";

const { values } = parseArgs({ options: {
  model: { type: "string" },
  fixtures: { type: "boolean" },
  report: { type: "boolean" },
} });
const models = values.model ? [values.model] : judges;
if (models.some(model => !judges.includes(model))) throw new Error("Choose one of " + judges.join(", "));

const dir = "bench-results/decisions";
mkdirSync(dir, { recursive: true });
const trials = values.fixtures || values.report ? [] : history();
for (const model of models) {
  const path = `${dir}/${model}-${values.fixtures ? "fixtures" : "replay"}.json`;
  if (!values.report) {
    const loaded = (await request("/api/ps")).models.some((m: { name: string }) => m.name === model + ":latest");
    try {
      const results = await replay(model, trials);
      writeFileSync(path, JSON.stringify(results, null, 2) + "\n", { mode: 0o600 });
    } finally {
      if (!loaded) execFileSync("ollama", ["stop", model], { stdio: "ignore" });
    }
  }
  const data: Replay = JSON.parse(readFileSync(path, "utf8"));
  console.log(model, data.loaded, data.firstMs);
  for (const threshold of [0.8, 0.5]) console.log(summarize(data, threshold));
}
