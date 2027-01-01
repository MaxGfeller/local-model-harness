import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { classify, comparePolicies, reviews, ReviewTrace } from "../../src/review-classifier.js";
import { Evidence } from "../../src/verification.js";
import { loadSnapshot } from "./review.js";
import { commits, patch } from "./work-commits.js";
import { cases, type Action } from "./work-fixtures.js";

const { values } = parseArgs({ options: {
  port: { type: "string", default: "11434" },
  suite: { type: "string", default: "cases" },
} });
const port = Number(values.port);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("Invalid local Ollama port");
const decide = (state: string) => classify(state, undefined,
  (_, options) => fetch("http://127.0.0.1:" + port + "/v1/systemone", options));

async function run(prompt: string, actions: Action[]) {
  const trace = new ReviewTrace();
  const evidence = new Evidence();
  for (const [i, { toolName, input, output = {} }] of actions.entries()) {
    const toolCallId = String(i);
    for (const observer of [trace, evidence]) {
      observer.observe({ type: "tool.start", toolCallId, toolName, input });
      observer.observe({ type: "tool.done", toolCallId, toolName, output });
    }
  }
  return comparePolicies(trace, prompt, evidence.substantial, undefined, decide);
}

// Both source reports use simple unquoted fields. Locate columns by name,
// validate grades and only join a trial to its exact captured workspace.
function* trials(second: boolean) {
  const file = second ? "unified-pairs" : "hard-trials";
  const [header, ...rows] = readFileSync("bench/experiments/" + file + ".csv", "utf8").trim().split("\n");
  const keys = header!.split(",");
  for (const line of rows) {
    const fields = line.split(",");
    if (fields.length !== keys.length) throw new Error("Unexpected report columns");
    const row = Object.fromEntries(keys.map((key, i) => [key, fields[i]!]));
    if (second ? !row.audit_trial : row.suite !== "hard" || !/^audit[1-8]$/.test(row.job!)) continue;
    const id = second ? row.base_trial! : row.source!;
    const folder = second ? "coding-after-study/base" + row.round : "hard-study/base" + row.job!.slice(5);
    const before = second ? row.base_score : row.initial;
    const after = second ? row.audit_score : row.score;
    if (!/^[\w-]+$/.test(id) || !/^[01]$/.test(before!) || !/^[01]$/.test(after!)) {
      throw new Error("Invalid paired trial");
    }
    yield { id, path: "bench-results/" + folder + "/" + id + "/agent/session.json",
      initial: Number(before), audit: Number(after),
      eligible: second ? row.audit_reviewed === "1" : Number(row.calls) > 0 };
  }
}

// Reuse one recorded audit per solution so an apparent gain cannot come
// from drawing a luckier second sample. Never expose grades to the judge.
async function replay(second: boolean) {
  for (const { id, path, initial, audit, eligible } of trials(second)) {
    const snapshot = loadSnapshot(path);
    if (!eligible) {
      if (initial !== audit) throw new Error("Skipped trial changed grade");
      console.log(JSON.stringify({ id, initial, audit, skipped: true }));
      continue;
    }
    const pending = new Map<string, Action>();
    const actions: Action[] = [];
    for (const message of snapshot.messages) {
      if (!Array.isArray(message.content)) continue;
      for (const part of message.content) {
        if (part.type === "tool-call") {
          pending.set(part.toolCallId, { toolName: part.toolName, input: part.input as object });
        }
        if (part.type === "tool-result" && part.output.type === "json") {
          const call = pending.get(part.toolCallId);
          if (call) actions.push({ ...call, output: part.output.value as object });
        }
      }
    }
    if (!actions.length) throw new Error("No completed actions for " + id);
    console.log(JSON.stringify({ id, initial, audit, ...await run(snapshot.instruction, actions) }));
  }
}

if (values.suite === "history" || values.suite === "second") await replay(values.suite === "second");
else if (values.suite === "commits") for (const [id, expected, cwd] of commits) {
  const { prompt, actions } = patch(id, cwd);
  console.log(JSON.stringify({ id, expected, target: reviews[expected], ...await run(prompt, actions) }));
}
else if (values.suite === "cases") for (const [id, expected, prompt, ...actions] of cases) {
  console.log(JSON.stringify({ id, expected, target: reviews[expected], ...await run(prompt, actions) }));
}
else throw new Error("Expected --suite cases, commits, history or second");
